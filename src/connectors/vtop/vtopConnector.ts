import {retryAfterAt} from '../retryAfter.js';

import {
  ISourceConnector,
  SourceAuthSession,
  SyncOptions,
  SourceConnectorResult,
  SourceStatusReport,
  ConnectorErrorCode,
  ConnectorDataSourceStatus,
  SourceConnectionMethod,
  TimetableRegistration,
} from '../types.js';
import { RawExamItem, EventNormalizer } from '../../adapters/normalizer.js';
import { VtopParser } from './vtopParser.js';
import { AcademicCalendarEntry, AcademicCalendarGroup, CanonicalEvent } from '../../domain/types.js';
import {
  mergeCalendarGroups,
  VtopAcademicCalendarConnector,
  parseCalendarClassGroups,
  parseCalendarSemesters,
  resolveCalendarClassGroup,
} from './academicCalendarConnector.js';
import { VTOP_HOST, makeHttpsRequest, mergeCookies, inputValue, extractAuthorizedIDX, isVtopLoginMarkup, isTransientHttpStatus, isTransientNetError } from './vtopAuth.js';
import {parsePortalAccount,readPortalAccounts,readMicrosoftEmail,PortalCredentialError} from './vtopPortalCredentials.js';

const vtopPages = {
  '/vtop/academics/common/StudentTimeTableChn': 'timetable semester list',
  '/vtop/academics/common/CalendarPreview': 'academic calendar menu',
  '/vtop/processViewCalendar': 'academic calendar',
  '/vtop/get/dashboard/current/semester/course/details': 'current semester dashboard',
  '/vtop/examinations/StudExamSchedule': 'exam semester list',
  '/vtop/processViewTimeTable': 'personal timetable',
  '/vtop/examinations/doSearchExamScheduleForStudent': 'exam schedule',
  '/vtop/proctor/viewStudentCredentials': 'private credentials page',
} as const;

class VtopRequestError extends Error {
  constructor(readonly code: ConnectorErrorCode, message: string, readonly status?: number, readonly retryAfterAt?: number) {
    super(message);
  }
}

class VtopPageUnverified extends VtopRequestError {
  constructor() {
    super('SESSION_UNVERIFIED','VTOP could not confirm your session. Your saved exams are available. Retry sync or reconnect VTOP.');
  }
}

function needsVtopLogin({statusCode, headers, body}: Awaited<ReturnType<typeof makeHttpsRequest>>) {
  return statusCode === 401 ||
    (statusCode >= 300 && statusCode < 400 && typeof headers.location === 'string' &&
      /^(?:https:\/\/vtopcc\.vit\.ac\.in)?\/vtop\/login(?:[/?#]|$)/i.test(headers.location)) ||
    (statusCode >= 200 && statusCode < 300 && isVtopLoginMarkup(body));
}

export class VtopConnector implements ISourceConnector<RawExamItem> {
  public readonly id = 'vtop';
  public readonly displayName = 'VTOP Student Academic Portal';
  public readonly host = VTOP_HOST;

  private session: SourceAuthSession | undefined;
  private lastAttemptAt: string | undefined;
  private lastSuccessfulSyncAt: string | undefined;
  private lastErrorMessage: string | undefined;
  private lastErrorCode?: ConnectorErrorCode;
  private deadlineAt?: number;
  private retryAfterAt?: number;
  private lastItemsDetected = 0;
  private verifiedSession = false;
  private authenticated = false;
  private authExpired = false;
  private semesters: Array<{id: string; label: string}> = [];
  private semesterId: string | undefined;
  private preferredSemesterId: string | undefined;
  private seatingCount = 0;
  private syncing = false;
  private parserDiagnostic: ReturnType<typeof VtopParser.inspectStructure> | undefined;
  private registrations: TimetableRegistration[] = [];
  private timetableVerified = false;
  private academicCalendar: AcademicCalendarEntry[] = [];
  private academicCalendarGroups: AcademicCalendarGroup[] = [];
  private academicCalendarGroupId = 'ALL';
  private academicCalendarByGroup: Record<string, AcademicCalendarEntry[]> = {};
  private readonly calendarConnector = new VtopAcademicCalendarConnector();

  constructor() {}

  public setSession(session: SourceAuthSession, preserveVerifiedTimetable = false, authenticated = false): void {
    this.verifiedSession = false;
    this.authenticated = authenticated;
    if (!preserveVerifiedTimetable) {
      this.timetableVerified = false; this.registrations = []; this.semesterId = undefined;
      this.semesters = []; this.preferredSemesterId = undefined; this.academicCalendar = [];
      this.academicCalendarGroups = []; this.academicCalendarGroupId = 'ALL'; this.academicCalendarByGroup = {};
    }
    this.authExpired = false;
    this.lastErrorMessage = undefined;
    this.lastErrorCode = undefined;
    this.session = {
      ...session,
      source: 'vtop',
      createdAt: session.createdAt || new Date().toISOString(),
    };
  }

  public clearSession(): void {
    this.session = undefined;
    this.authenticated = false;
    this.authExpired = false;
    this.parserDiagnostic = undefined;
    this.verifiedSession = false;
    this.semesters = [];
    this.semesterId = undefined;
    this.preferredSemesterId = undefined;
    this.lastItemsDetected = 0;
    this.seatingCount = 0;
    this.registrations = [];
    this.timetableVerified = false;
    this.academicCalendar = [];
    this.academicCalendarGroups = [];
    this.academicCalendarGroupId = 'ALL';
    this.academicCalendarByGroup = {};
    this.retryAfterAt = undefined;
    this.lastSuccessfulSyncAt = undefined;
    this.lastErrorMessage = undefined;
    this.lastErrorCode = undefined;
  }

  public getSession(): SourceAuthSession | undefined {
    return this.session ? { ...this.session } : undefined;
  }

  public exportState() {
    return {session:this.getSession(), report:this.getStatusReport(), registrations:this.registrations,
      academicCalendar:this.academicCalendar,
      academicCalendarGroups:this.academicCalendarGroups,
      academicCalendarGroupId:this.academicCalendarGroupId,
      academicCalendarByGroup:this.academicCalendarByGroup,
      preferredSemesterId:this.preferredSemesterId, authenticated:this.authenticated, verifiedSession:this.verifiedSession, timetableVerified:this.timetableVerified};
  }

  public restoreState(state: ReturnType<VtopConnector['exportState']>) {
    this.session = state.session;
    this.registrations = state.registrations ?? [];
    this.academicCalendar = Array.isArray(state.academicCalendar) ? state.academicCalendar : [];
    this.academicCalendarGroups = Array.isArray(state.academicCalendarGroups) ? state.academicCalendarGroups : [];
    this.academicCalendarGroupId = typeof state.academicCalendarGroupId === 'string' && state.academicCalendarGroupId ? state.academicCalendarGroupId : 'ALL';
    this.academicCalendarByGroup = state.academicCalendarByGroup && typeof state.academicCalendarByGroup === 'object' ? state.academicCalendarByGroup : {};
    this.timetableVerified = state.timetableVerified === true;
    this.preferredSemesterId = state.preferredSemesterId;
    this.verifiedSession = state.verifiedSession;
    this.authenticated = state.authenticated ?? state.verifiedSession;
    const report = state.report;
    this.lastErrorCode = report.lastErrorCode;
    this.retryAfterAt = report.retryAfterAt;
    this.authExpired = report.status === 'auth_required';
    this.semesterId = report.semesterId;
    this.semesters = report.semesters ?? [];
    this.seatingCount = report.seatingCount ?? 0;
    this.lastAttemptAt = report.lastAttemptAt;
    this.lastSuccessfulSyncAt = report.lastSuccessfulSyncAt;
    this.lastErrorMessage = report.lastErrorMessage;
    this.lastItemsDetected = report.itemsDetected;
  }

  public getVerifiedTimetable() {
    if (!this.timetableVerified || !this.semesterId || !this.registrations.length) return undefined;
    return { semesterId: this.semesterId, semesterLabel:this.semesters.find(s=>s.id===this.semesterId)?.label, registrations: this.registrations.map(row => ({...row})) };
  }

  public getAcademicCalendar(): AcademicCalendarEntry[] {
    return this.academicCalendar.map(entry => ({...entry}));
  }

  public getAcademicCalendarGroups(): AcademicCalendarGroup[] {
    return mergeCalendarGroups(this.academicCalendarGroups).map(g => ({...g}));
  }

  public getAcademicCalendarGroupId(): string {
    return this.academicCalendarGroupId;
  }

  public getAcademicCalendarByGroup(): Record<string, AcademicCalendarEntry[]> {
    const copy: Record<string, AcademicCalendarEntry[]> = {};
    for (const [k, list] of Object.entries(this.academicCalendarByGroup)) {
      if (Array.isArray(list)) copy[k] = list.map(entry => ({...entry}));
    }
    if (!copy[this.academicCalendarGroupId] && this.academicCalendar.length) {
      copy[this.academicCalendarGroupId] = this.getAcademicCalendar();
    }
    return copy;
  }

  /** Fetch Academics -> Academic Calendar for the automatically selected verified semester and class group. */
  public async syncAcademicCalendar(
    inputState: SourceAuthSession,
    timeoutMs = 12000,
    requestedGroupId?: string,
    discoverSemesterIfMissing = false
  ): Promise<{ groupId: string; groups: AcademicCalendarGroup[]; entries: AcademicCalendarEntry[]; byGroup: Record<string, AcademicCalendarEntry[]> }> {
    const cached = () => ({
      groupId: this.academicCalendarGroupId,
      groups: this.getAcademicCalendarGroups(),
      entries: this.getAcademicCalendar(),
      byGroup: this.getAcademicCalendarByGroup(),
    });
    const sessionMatches = !!this.session && (
      this.session === inputState ||
      (inputState.cookies === this.session.cookies && inputState.authorizedId === this.session.authorizedId)
    );
    const state = sessionMatches ? this.session! : inputState;
    if (!state.cookies || !state.authorizedId || !state.csrfToken || this.syncing || (this.retryAfterAt && this.retryAfterAt > Date.now())) {
      return cached();
    }

    this.syncing = true;
    this.deadlineAt = Date.now() + timeoutMs;
    try {
      const postWithAuthGuard = async (path: keyof typeof vtopPages, body: string, reqTimeout: number) => {
        try {
          return await this.retryMenuOn404(path, state, body, reqTimeout);
        } catch (error) {
          if (error instanceof VtopRequestError && this.session === state) {
            if (error.code === 'AUTH_EXPIRED') {
              this.authExpired = true;
              this.session = undefined;
              this.lastErrorCode = 'AUTH_EXPIRED';
              this.lastErrorMessage = error.message;
            } else if (error.code === 'RATE_LIMITED' && error.retryAfterAt) {
              this.retryAfterAt = error.retryAfterAt;
              this.lastErrorCode = 'RATE_LIMITED';
              this.lastErrorMessage = error.message;
            }
          }
          throw error;
        }
      };
      const post = (path: '/vtop/processViewCalendar' | '/vtop/academics/common/CalendarPreview', body: string, reqTimeout: number) =>
        postWithAuthGuard(path, body, reqTimeout);

    if (!this.semesterId && discoverSemesterIfMissing) {
      let semOptions: Array<{ id: string; label: string; selected: boolean }> = [];
      try {
        const previewBody = new URLSearchParams({
          verifyMenu: 'true',
          authorizedID: state.authorizedId,
          _csrf: state.csrfToken,
          nocache: Date.now().toString(),
        }).toString();
        const previewHtml = await postWithAuthGuard('/vtop/academics/common/CalendarPreview', previewBody, Math.min(timeoutMs, 8000));
        const discoveredGroups = parseCalendarClassGroups(previewHtml);
        if (this.session === state && discoveredGroups.length > 0) {
          this.academicCalendarGroups = mergeCalendarGroups(discoveredGroups);
        }
        semOptions = parseCalendarSemesters(previewHtml);
      } catch {
        if (this.authExpired) return cached();
      }

      if (!semOptions.length) {
        try {
          const ttBody = new URLSearchParams({
            _csrf: state.csrfToken,
            authorizedID: state.authorizedId,
            verifyMenu: 'true',
            x: Date.now().toString(),
            nocache: Date.now().toString(),
          }).toString();
          const ttHtml = await postWithAuthGuard('/vtop/academics/common/StudentTimeTableChn', ttBody, Math.min(timeoutMs, 8000));
          semOptions = parseCalendarSemesters(ttHtml);
        } catch {
          if (this.authExpired) return cached();
        }
      }

      let resolvedSem: string | undefined;
      if (semOptions.length > 1) {
        try {
          const dashBody = new URLSearchParams({
            authorizedID: state.authorizedId,
            _csrf: state.csrfToken,
            x: new Date().toUTCString(),
          }).toString();
          const dashHtml = await postWithAuthGuard('/vtop/get/dashboard/current/semester/course/details', dashBody, Math.min(timeoutMs, 8000));
          resolvedSem = VtopParser.currentSemester(dashHtml, semOptions);
        } catch {
          if (this.authExpired) return cached();
        }
      }
      resolvedSem =
        resolvedSem ||
        semOptions.find(option => option.selected)?.id ||
        semOptions.find(option => option.id === this.preferredSemesterId)?.id ||
        semOptions[0]?.id;

      if (this.session === state && resolvedSem) {
        this.semesterId = resolvedSem;
        if (!this.semesters.length) {
          this.semesters = semOptions.map(({ id, label }) => ({ id, label }));
        }
      }
    }

    if (!this.semesterId || this.authExpired) {
      return cached();
    }

    if (!this.academicCalendarGroups.length) {
      const discovered = await this.calendarConnector.discoverClassGroups(post, {
        authorizedId: state.authorizedId,
        csrfToken: state.csrfToken,
        timeoutMs,
      });
      if (this.authExpired) return cached();
      if (this.session === state) this.academicCalendarGroups = discovered;
    }

    const groups = this.getAcademicCalendarGroups();
    const cleanRequested = requestedGroupId?.trim();
    const isAllGroups = !cleanRequested || cleanRequested === '__ALL_GROUPS__';

    if (isAllGroups) {
      const primaryGroup = resolveCalendarClassGroup(
        this.semesterId,
        this.academicCalendarGroupId || groups[0]?.id || 'ALL',
        groups
      );
      const existingPrimary = this.academicCalendarByGroup[primaryGroup];
      if (cleanRequested === '__ALL_GROUPS__' && Array.isArray(existingPrimary) && existingPrimary.length > 0) {
        if (this.session === state) {
          this.academicCalendarGroupId = primaryGroup;
          if (!this.academicCalendar.length) {
            this.academicCalendar = existingPrimary;
          }
        }
      } else {
        let primaryEntries: AcademicCalendarEntry[];
        try {
          primaryEntries = await this.calendarConnector.fetchSemesterCalendar(post, {
            semesterId: this.semesterId,
            authorizedId: state.authorizedId,
            csrfToken: state.csrfToken,
            classGroupId: primaryGroup,
            availableGroups: groups,
            timeoutMs,
            deadlineAt: this.deadlineAt,
          });
        } catch (err) {
          if (this.authExpired) return cached();
          throw err;
        }
        if (this.authExpired) {
          return cached();
        }
        if (this.session === state) {
          this.academicCalendarGroupId = primaryGroup;
          this.academicCalendarByGroup[primaryGroup] = primaryEntries;
          if (primaryEntries.length > 0 || !this.academicCalendar.length) {
            this.academicCalendar = primaryEntries;
          }
        }
      }

      if (!this.semesterId.endsWith('07') && !this.authExpired && !(this.retryAfterAt && this.retryAfterAt > Date.now())) {
        const remainingGroups = groups.filter(
          g => g.id !== primaryGroup && !Array.isArray(this.academicCalendarByGroup[g.id])
        );
        const groupBatchSize = 2;
        for (let i = 0; i < remainingGroups.length; i += groupBatchSize) {
          if (this.authExpired || (this.retryAfterAt && this.retryAfterAt > Date.now())) break;
          if (this.deadlineAt !== undefined && Date.now() >= this.deadlineAt - 2000) break;
          const batch = remainingGroups.slice(i, i + groupBatchSize);
          await Promise.all(
            batch.map(async (g) => {
              if (this.authExpired || (this.retryAfterAt && this.retryAfterAt > Date.now())) return;
              if (this.deadlineAt !== undefined && Date.now() >= this.deadlineAt - 2000) return;
              try {
                const groupEntries = await this.calendarConnector.fetchSemesterCalendar(post, {
                  semesterId: this.semesterId!,
                  authorizedId: state.authorizedId!,
                  csrfToken: state.csrfToken!,
                  classGroupId: g.id,
                  availableGroups: groups,
                  timeoutMs: Math.min(timeoutMs, 8000),
                  deadlineAt: this.deadlineAt,
                });
                if (!this.authExpired && this.session === state) {
                  this.academicCalendarByGroup[g.id] = groupEntries;
                }
              } catch {
                // Individual optional track failure should not abort primary calendar sync.
              }
            })
          );
        }
      }

      return {
        groupId: this.academicCalendarGroupId,
        groups: this.getAcademicCalendarGroups(),
        entries: this.getAcademicCalendar(),
        byGroup: this.getAcademicCalendarByGroup(),
      };
    }

    const groupId = resolveCalendarClassGroup(
      this.semesterId,
      cleanRequested,
      groups
    );
    let entries: AcademicCalendarEntry[];
    try {
      entries = await this.calendarConnector.fetchSemesterCalendar(post, {
        semesterId: this.semesterId,
        authorizedId: state.authorizedId,
        csrfToken: state.csrfToken,
        classGroupId: groupId,
        availableGroups: groups,
        timeoutMs,
        deadlineAt: this.deadlineAt,
      });
    } catch (err) {
      if (this.authExpired) return cached();
      throw err;
    }
    if (this.authExpired) {
      return cached();
    }
    if (this.session === state) {
      this.academicCalendarGroupId = groupId;
      this.academicCalendarByGroup[groupId] = entries;
      if (entries.length > 0 || !this.academicCalendar.length) {
        this.academicCalendar = entries;
      }
    }
      return {
        groupId: this.academicCalendarGroupId,
        groups: this.getAcademicCalendarGroups(),
        entries: this.getAcademicCalendar(),
        byGroup: this.getAcademicCalendarByGroup(),
      };
    } finally {
      this.deadlineAt = undefined;
      this.syncing = false;
    }
  }

  public async keepAlive(timeoutMs = 8000): Promise<boolean | 'busy'> {
    const state = this.session;
    if (!state?.cookies || this.authExpired) return false;
    if (this.syncing) return 'busy';
    this.syncing = true;
    this.deadlineAt = Date.now() + timeoutMs;
    try {
      await this.refreshAuthenticatedPage(state, timeoutMs);
      return true;
    } catch (error) {
      if (error instanceof VtopRequestError && this.session === state) {
        if (error.code === 'AUTH_EXPIRED') {
          this.authExpired = true;
          this.session = undefined;
          this.lastErrorCode = 'AUTH_EXPIRED';
          this.lastErrorMessage = error.message;
        } else if (error.code === 'RATE_LIMITED' && error.retryAfterAt) {
          this.retryAfterAt = error.retryAfterAt;
          this.lastErrorCode = 'RATE_LIMITED';
          this.lastErrorMessage = error.message;
        }
      }
      return false;
    } finally {
      this.deadlineAt = undefined;
      this.syncing = false;
    }
  }

  private requestTimeout(timeoutMs: number) {
    if (this.retryAfterAt && this.retryAfterAt > Date.now()) throw new VtopRequestError('RATE_LIMITED','VTOP is limiting requests. Wait before trying again.',429,this.retryAfterAt);
    const remaining = this.deadlineAt === undefined ? timeoutMs : this.deadlineAt - Date.now();
    if (remaining <= 0) throw new VtopRequestError('NETWORK_TIMEOUT', 'VTOP synchronization timed out.');
    return Math.min(timeoutMs, remaining);
  }

  private async requestWithTransientRetry(
    urlPath: string,
    options: { method?: string; headers?: Record<string, string>; timeoutMs: number },
    postData: string | Buffer | null = null
  ) {
    const callDeadline = this.deadlineAt ?? (Date.now() + options.timeoutMs);
    try {
      const res = await makeHttpsRequest(urlPath, { ...options, timeoutMs: this.requestTimeout(options.timeoutMs) }, postData);
      if (!isTransientHttpStatus(res.statusCode) || callDeadline - Date.now() <= 350) return res;
    } catch (err) {
      if (!isTransientNetError(err) || callDeadline - Date.now() <= 350) throw err;
    }
    await new Promise((r) => setTimeout(r, 300));
    const remaining = callDeadline - Date.now();
    if (remaining <= 0) throw new VtopRequestError('NETWORK_TIMEOUT', 'VTOP synchronization timed out.');
    return makeHttpsRequest(urlPath, { ...options, timeoutMs: this.requestTimeout(Math.min(options.timeoutMs, remaining)) }, postData);
  }

  private async refreshAuthenticatedPage(state: SourceAuthSession, timeoutMs: number) {
    let response: Awaited<ReturnType<typeof makeHttpsRequest>>;
    for (const path of ['/vtop/open/page', '/vtop/content']) {
      let target = new URL(path,`https://${this.host}`);
      for (let redirects = 0;; redirects++) {
        try {
          response = await this.requestWithTransientRetry(target.href, {
            headers: {Cookie:state.cookies!, Referer:`https://${this.host}/vtop/open/page`},
            timeoutMs,
          });
        } catch (error) {
          throw this.transportFailure(error, 'authenticated page');
        }
        if (![301,302,303,307,308].includes(response.statusCode) || needsVtopLogin(response) ||
            typeof response.headers.location !== 'string' || redirects >= 3) break;
        this.applyResponseCookies(state,response);
        const next = new URL(response.headers.location,target);
        if (next.origin !== target.origin || next.username || next.password) {
          throw new VtopRequestError('ACCESS_DENIED','VTOP requested a redirect outside its university host.');
        }
        target = next;
      }
      this.applyResponseCookies(state, response);
      if (needsVtopLogin(response)) {
        throw new VtopRequestError('AUTH_EXPIRED', 'Your VTOP session expired. Reconnect VTOP to update your exams.');
      }
      if ([404,405].includes(response.statusCode)) continue;
      this.assertResponseStatus(response.statusCode,'authenticated page',response.headers['retry-after']);
      const csrf = inputValue(response.body, ['_csrf']);
      const identity = extractAuthorizedIDX(response.body);
      if (identity && identity !== state.authorizedId) {
        throw new VtopRequestError('AUTH_EXPIRED', 'VTOP returned a different session identity. Reconnect VTOP.');
      }
      if (identity && csrf) {
        state.csrfToken = csrf;
        this.authenticated = true;
        return response.body;
      }
    }
    throw new VtopPageUnverified();
  }

  private applyResponseCookies(state: SourceAuthSession, response: Awaited<ReturnType<typeof makeHttpsRequest>>) {
    if (this.session !== state) throw new VtopRequestError('AUTH_EXPIRED', 'The VTOP connection changed during sync.');
    state.cookies = mergeCookies(state.cookies?.split(/;\s*/).filter(Boolean) ?? [], response.headers['set-cookie']).join('; ');
  }

  private assertResponseStatus(status: number, page: string, retryAfter?: string | string[]) {
    if (status >= 200 && status < 300) return;
    if (process.env.VERCEL === '1') console.info(JSON.stringify({event:'vtop_request_failed', page, status}));
    const code = status === 403 ? 'ACCESS_DENIED' : status === 404 || status === 405 ? 'ENDPOINT_UNAVAILABLE'
      : status === 429 ? 'RATE_LIMITED' : status === 408 ? 'NETWORK_TIMEOUT'
      : status >= 500 ? 'UPSTREAM_5XX' : 'SESSION_UNVERIFIED';
    const message = code === 'ACCESS_DENIED' ? 'VTOP denied access to this page.'
      : code === 'ENDPOINT_UNAVAILABLE' ? 'This VTOP page is temporarily unavailable.'
      : code === 'RATE_LIMITED' ? 'VTOP is limiting requests. Wait before trying again.'
      : code === 'SESSION_UNVERIFIED' ? 'VTOP could not confirm your session. Your saved exams are available. Retry sync or reconnect VTOP.'
      : 'VTOP is temporarily unavailable. Saved academic data is still available.';
    throw new VtopRequestError(code,message,status,status===429 ? retryAfterAt(retryAfter) : undefined);
  }

  private transportFailure(error: unknown, page: string) {
    if (error instanceof VtopRequestError) return error;
    const code = (error as NodeJS.ErrnoException)?.code || '';
    const message = error instanceof Error ? error.message : '';
    const failure = /CERT|TLS|SSL/.test(code) ? 'TLS_FAILURE'
      : code === 'ETIMEDOUT' || /timed out/.test(message) ? 'NETWORK_TIMEOUT'
      : message === 'UPSTREAM_RESPONSE_TOO_LARGE' ? 'PARSER_ERROR' : 'UPSTREAM_5XX';
    if (process.env.VERCEL === '1') console.info(JSON.stringify({event:'vtop_request_failed', page, failure}));
    const explanation = failure === 'TLS_FAILURE' ? 'CATlas could not verify the VTOP HTTPS certificate.'
      : failure === 'NETWORK_TIMEOUT' ? 'VTOP did not respond in time.'
      : failure === 'PARSER_ERROR' ? 'The VTOP response exceeded the size limit.'
      : 'VTOP could not be reached. Saved academic data is still available.';
    return new VtopRequestError(failure, explanation);
  }

  private async retryMenuOn404(path: keyof typeof vtopPages,state:SourceAuthSession,body:string,timeoutMs:number) {
    try {return await this.makeHttpsPost(path,state.cookies!,body,timeoutMs);}
    catch(error){
      if(!(error instanceof VtopRequestError) || error.status!==404)throw error;
      await this.refreshAuthenticatedPage(state,timeoutMs);
      return this.makeHttpsPost(path,state.cookies!,body,timeoutMs);
    }
  }

  public async fetchPortalAccount(source:'lms'|'vitol',choice?:{label:string;host:string}, cache?: { page?: Promise<string>; deadlineAt: number }) {
    const semesterLabel = this.semesters.find(s=>s.id===this.semesterId)?.label;
    if (cache) {
      cache.page ??= this.withPortalCredentials(source, html=>html, cache.deadlineAt);
      return parsePortalAccount(await cache.page,source,semesterLabel,choice);
    }
    return this.withPortalCredentials(source,html=>parsePortalAccount(html,source,semesterLabel,choice));
  }

  public async fetchPortalAccountOptions(source:'lms'|'vitol') {
    return this.withPortalCredentials(source,html=>readPortalAccounts(html,source).map(({label,host})=>({label,host})));
  }

  public async fetchMicrosoftEmail(){
    return this.withPortalCredentials('microsoft',readMicrosoftEmail);
  }

  private async withPortalCredentials<T>(source:'lms'|'vitol'|'microsoft',select:(html:string)=>T, deadlineAt?: number):Promise<T> {
    const state=this.session;
    if(!state?.cookies || !state.csrfToken || !state.authorizedId || this.authExpired ||
      (state.expiresAt && Date.parse(state.expiresAt) <= Date.now())) throw new PortalCredentialError('AUTH_EXPIRED','Sign in to VTOP to read your private portal credentials.');
    if(this.syncing)throw new PortalCredentialError('RATE_LIMITED','A VTOP request is already running. Wait for it to finish.');
    this.syncing=true;
    this.deadlineAt=deadlineAt;
    try{
      const html=await this.retryMenuOn404('/vtop/proctor/viewStudentCredentials',state,new URLSearchParams({_csrf:state.csrfToken,authorizedID:state.authorizedId,verifyMenu:'true',nocache:Date.now().toString()}).toString(),10000);
      if(this.session!==state)throw new PortalCredentialError('AUTH_EXPIRED','VTOP was disconnected during credentials retrieval.');
      return select(html);
    }catch(error){
      if (error instanceof PortalCredentialError) throw error;
      if (error instanceof VtopRequestError) {
        if (error.code === 'AUTH_EXPIRED' && this.session === state) {
          this.authExpired = true;
          this.session = undefined;
        }
        if (this.session === state || this.authExpired) {
          this.lastErrorCode = error.code;
          this.retryAfterAt = error.retryAfterAt;
          this.lastErrorMessage = error.message;
        }
        throw new PortalCredentialError(error.code,error.message,error.retryAfterAt);
      }
      throw new PortalCredentialError('PARSER_ERROR', 'VTOP could not read the private credentials page. Try syncing again.');
    }finally{this.deadlineAt=undefined;this.syncing=false;}
  }

  public getStatusReport(): SourceStatusReport {
    const isConfigured = !!(this.session?.cookies && this.session.cookies.length > 0);
    let connectionMethod: SourceConnectionMethod = 'unconfigured';
    let status: ConnectorDataSourceStatus = 'unconfigured';

    if (isConfigured) {
      connectionMethod = 'attended_session';
      status = this.lastErrorMessage ? 'degraded' : this.verifiedSession ? 'live_synced' : this.authenticated ? 'connected' : 'degraded';
    } else {
      connectionMethod = 'unconfigured';
      status = 'unconfigured';
    }

    if (this.authExpired) status = 'auth_required';
    return {
      registeredClassCount: new Set(this.registrations.map(r=>r.classId)).size,
      registrationVerified: !!this.getVerifiedTimetable(),
      semesterId: this.semesterId,
      semesters: this.semesters.map(s => ({...s})),
      seatingCount: this.seatingCount,
      source: 'vtop',
      displayName: this.displayName,
      host: this.host,
      connectionMethod,
      status,
      isConfigured,
      lastAttemptAt: this.lastAttemptAt,
      lastSuccessfulSyncAt: this.lastSuccessfulSyncAt,
      lastErrorMessage: this.lastErrorMessage,
      lastErrorCode: this.lastErrorCode,
      retryAfterAt: this.retryAfterAt,
      itemsDetected: this.lastItemsDetected,
    };
  }

  public async sync(options: SyncOptions): Promise<SourceConnectorResult<RawExamItem>> {
    const now = new Date().toISOString();
    this.lastAttemptAt = now;

    if (!this.session?.cookies) {
      this.lastErrorMessage = 'Source not connected';
      return {
        source: 'vtop',
        success: false,
        items: [],
        normalizedEvents: [],
        isPartial: false,
        errorClassification: 'AUTH_EXPIRED',
        errorMessage: 'Source not connected',
        sourceStatus: 'unconfigured',
        connectionMethod: 'unconfigured',
        fetchedAt: now,
      };
    }

    if (this.syncing) return {source:'vtop', success:false, items:[], normalizedEvents:[], isPartial:false,
      errorClassification:'RATE_LIMITED', errorMessage:'A VTOP sync is already running.', sourceStatus:'degraded', connectionMethod:'attended_session', fetchedAt:now};
    const state = this.session;
    // A transient refresh failure must not destroy the last verified timetable.
    this.syncing = true;
    this.deadlineAt = options.deadlineAt;
    // Requests are sequential within each user's upstream session.
    try {
      if (this.session.expiresAt && Date.parse(this.session.expiresAt) <= Date.now()) throw new Error('AUTH_EXPIRED');
      const authorizedID = this.session.authorizedId;
      if (!authorizedID || !this.session.csrfToken) throw new Error('INVALID_CONFIG: VTOP session is missing server-issued identifiers');
      const csrf = this.session.csrfToken || '';
      const timeout=options.timeoutMs||10000;
      let html:string;
      let usedSavedSemester = false;
      const directSemester = options.directSemesterId ?? options.semesterId ?? this.preferredSemesterId;
      if (directSemester) {
        try{html=await this.fetchDirectSchedule(state,directSemester,timeout);}
        catch(error){
          if(this.session!==state || !(error instanceof Error) ||
            !/^(?:PERSONAL_TIMETABLE_UNRECOGNIZED|SEMESTER_UNAVAILABLE: unknown semester candidate)$/.test(error.message))throw error;
          // The reference configuration is only a candidate; discover the student's actual semester.
          html=await this.fetchLiveExamSchedule(state.cookies!,state.authorizedId!,state.csrfToken!,options.semesterId ?? this.preferredSemesterId,timeout);
        }
      } else {
        const savedSemester = this.getVerifiedTimetable()?.semesterId;
        try {
          html = await this.fetchLiveExamSchedule(state.cookies!,authorizedID,csrf,undefined,timeout);
        } catch (error) {
          // A menu refresh can be inconclusive while the personal data endpoints still work.
          // Verify the saved semester's registrations again before reading any exams.
          if (!savedSemester || this.session !== state || !(error instanceof VtopPageUnverified)) throw error;
          html = await this.fetchDirectSchedule(state,savedSemester,timeout,false);
          usedSavedSemester = true;
        }
      }
      if (options.semesterId && this.semesterId === options.semesterId) this.preferredSemesterId = options.semesterId;
      const parseResult = VtopParser.parseExamHtml(html);
      this.parserDiagnostic = VtopParser.inspectStructure(html);

      // Check for session expiry or auth challenges
      if (isVtopLoginMarkup(html)) {
        this.authExpired = true;
        this.session = undefined;
        this.lastErrorCode = 'AUTH_EXPIRED';
        this.lastErrorMessage = 'VTOP session expired or captcha challenged. Attended re-authentication required.';
        return {
          source: 'vtop',
          success: false,
          items: [],
          normalizedEvents: [],
          isPartial: false,
          errorClassification: 'AUTH_EXPIRED',
          errorMessage: this.lastErrorMessage,
          sourceStatus: 'auth_required',
          connectionMethod: 'attended_session',
          fetchedAt: now,
        };
      }

      if (!parseResult.success) {
        if (process.env.VERCEL === '1') console.warn('[VTOP schedule structure]', JSON.stringify(this.parserDiagnostic));
        this.lastErrorCode = 'PARSER_ERROR';
        this.lastErrorMessage = 'VTOP returned an unrecognized exam schedule response. No data was changed.';
        return {
          source: 'vtop', success: false, items: [], normalizedEvents: [], isPartial: true,
          errorClassification: 'PARSER_ERROR', errorMessage: this.lastErrorMessage,
          sourceStatus: 'degraded', connectionMethod: 'attended_session', fetchedAt: now,
        };
      }

      // University exam menus may list global semesters. Never import a row merely
      // because it shares a semester or course prefix with the student's degree.
      const verifiedExams=parseResult.exams.flatMap(exam=>{
        const registration=this.registrations.find(row=>row.classId===exam.classId && row.courseCode===exam.courseCode);
        return registration ? [{...exam,faculty:registration.faculty,slot:exam.slot ?? registration.slot}] : [];
      });
      if(parseResult.exams.length && !verifiedExams.length)throw new Error('PERSONAL_REGISTRATION_MISMATCH');
      if(verifiedExams.length!==parseResult.exams.length){parseResult.exams=verifiedExams;parseResult.isPartial=true;}

      // Only recognized, fully parsed empty schedules count as successful empty results.
      if (parseResult.exams.length === 0 && !parseResult.isPartial && !usedSavedSemester) {
        this.verifiedSession = true;
        this.lastSuccessfulSyncAt = new Date().toISOString();
        this.lastErrorMessage = undefined;
        this.lastErrorCode = undefined;
        this.lastItemsDetected = 0;
        this.seatingCount = 0;

        return {
          source: 'vtop',
          success: true,
          items: [],
          normalizedEvents: [],
          isPartial: false,
          sourceStatus: 'live_synced',
          connectionMethod: 'attended_session',
          fetchedAt: now,
          metadata: {
            message: 'No official examinations currently published upstream on VTOP',
          },
        };
      }

      if (usedSavedSemester) parseResult.isPartial = true;
      this.verifiedSession = true;
      this.lastErrorCode = undefined;
      if (!parseResult.isPartial) this.lastSuccessfulSyncAt = new Date().toISOString();
      this.lastErrorMessage = usedSavedSemester ? 'Your saved semester’s exam schedule was refreshed. VTOP could not confirm the current semester.' : parseResult.isPartial ? 'Some examination rows could not be verified; previous records were retained.' : undefined;
      this.lastItemsDetected = parseResult.exams.length;
      this.seatingCount = parseResult.exams.filter(e => e.seatNo).length;

      const normalized = parseResult.exams.map((raw) =>
        EventNormalizer.normalizeExam({...raw, semesterId:this.semesterId, sourceEventId:`${raw.sourceEventId}:${this.semesterId}`}, options.studentId, now)
      );

      return {
        source: 'vtop',
        success: true,
        items: parseResult.exams,
        normalizedEvents: normalized,
        isPartial: parseResult.isPartial,
        sourceStatus: parseResult.isPartial ? 'degraded' : 'live_synced',
        connectionMethod: 'attended_session',
        fetchedAt: now,
        metadata: {
          semesterId: this.semesterId,
          examinationType: parseResult.examinationType,
          warnings: parseResult.warnings,
        },
      };
    } catch (err) {
      if(this.session!==state)return {source:'vtop',success:false,items:[],normalizedEvents:[],isPartial:false,errorClassification:'AUTH_EXPIRED',errorMessage:'VTOP connection changed during sync.',sourceStatus:this.getStatusReport().status,connectionMethod:this.getStatusReport().connectionMethod,fetchedAt:now};
      const errStr = err instanceof Error ? err.message : '';
      if (process.env.VERCEL === '1' && errStr.startsWith('SEMESTER_UNAVAILABLE:')) {
        const reason = errStr.includes('no unique dated') ? 'no_unique_dated_schedule' : errStr.includes('schedule could not be verified') ? 'unrecognized_schedule' : errStr.includes('unable to determine') ? 'unsupported_candidate_count' : 'discovery';
        console.info(JSON.stringify({event:'vtop_semester_selection_failed',reason}));
      }
      let classification: ConnectorErrorCode = 'PARSER_ERROR';
      if (err instanceof VtopRequestError) classification = err.code;
      else if (errStr === 'AUTH_EXPIRED') classification = 'AUTH_EXPIRED';
      else if (/SEMESTER_UNAVAILABLE/.test(errStr)) classification = 'SEMESTER_UNVERIFIED';
      else if (/INVALID_CONFIG/.test(errStr)) classification = 'SESSION_UNVERIFIED';
      this.lastErrorCode = classification;
      if (err instanceof VtopRequestError) this.retryAfterAt = err.retryAfterAt;

      if (classification === 'AUTH_EXPIRED' && this.session === state) {
        this.authExpired = true;
        this.session = undefined;
      }
      this.lastErrorMessage = err instanceof VtopRequestError ? err.message
        : classification === 'AUTH_EXPIRED' ? 'Your VTOP session expired. Sign in to VTOP again.'
        : 'CATlas could not complete VTOP sync. Saved events were kept.';
      if (/PERSONAL_REGISTRATION_MISMATCH/.test(errStr)) this.lastErrorMessage = 'Exam rows did not match your personal VTOP course registrations. No data was imported.';
      if (/PERSONAL_TIMETABLE_UNRECOGNIZED/.test(errStr)) this.lastErrorMessage = 'Your personal course registrations could not be verified. No data was imported.';
      if (/SEMESTER_UNAVAILABLE/.test(errStr)) this.lastErrorMessage = 'CATlas could not determine a unique personal examination semester. Saved exams were kept.';
      if (/EXAM_SEMESTER_UNAVAILABLE/.test(errStr)) this.lastErrorMessage = 'Your timetable was verified, but VTOP has not listed this semester in its examination schedule.';

      return {
        source: 'vtop',
        success: false,
        items: [],
        normalizedEvents: [],
        isPartial: false,
        errorClassification: classification,
        errorMessage: this.lastErrorMessage,
        sourceStatus: classification === 'AUTH_EXPIRED' ? 'auth_required' : 'degraded',
        connectionMethod: 'attended_session',
        fetchedAt: now,
      };
    } finally {
      this.deadlineAt = undefined;
      this.syncing = false;
    }
  }

  /** UniCC's direct timetable + exam requests, without prerequisite menu POSTs. */
  private async fetchDirectSchedule(state:SourceAuthSession,id:string,timeoutMs:number,refreshOn404=true):Promise<string> {
    if(!this.semesters.some(option=>option.id===id) && this.getVerifiedTimetable()?.semesterId!==id)
      throw new Error('SEMESTER_UNAVAILABLE: unknown semester candidate');
    const authorizedID=state.authorizedId!;
    const timetableBody=new URLSearchParams({authorizedID,semesterSubId:id,_csrf:state.csrfToken!,x:Date.now().toString()}).toString();
    const post = (path:keyof typeof vtopPages,body:string) => refreshOn404
      ? this.retryMenuOn404(path,state,body,timeoutMs)
      : this.makeHttpsPost(path,state.cookies!,body,timeoutMs);
    const timetableHtml=await post('/vtop/processViewTimeTable',timetableBody);
    const registrations=VtopParser.parseRegistrations(timetableHtml);
    if(!registrations.length||this.session!==state)throw new Error('PERSONAL_TIMETABLE_UNRECOGNIZED');
    // The candidate is personal only after successful timetable retrieval.
    this.semesterId=id;this.registrations=registrations;this.timetableVerified=true;
    if(!this.semesters.some(option=>option.id===id))this.semesters.push({id,label:id});
    const body=new URLSearchParams({authorizedID,semesterSubId:id,_csrf:state.csrfToken!}).toString();
    return post('/vtop/examinations/doSearchExamScheduleForStudent',body);
  }

  private async fetchLiveExamSchedule(
    cookies: string,
    authorizedID: string,
    csrf: string,
    semesterId?: string,
    timeoutMs: number = 10000
  ): Promise<string> {
    // Timetable semester availability is scoped by the authenticated registration.
    const personalState = this.session!;
    let personalMenuUnavailable=false;
    const personalHtml = await this.retryMenuOn404('/vtop/academics/common/StudentTimeTableChn',personalState,
      new URLSearchParams({_csrf:csrf,authorizedID,verifyMenu:'true',x:Date.now().toString(),nocache:Date.now().toString()}).toString(),timeoutMs).catch(error=>{
      if(!(error instanceof VtopRequestError)||error.status!==404||error.code==='AUTH_EXPIRED')throw error;
      personalMenuUnavailable=true;
      return '';
    });
    const personalSelect = (personalHtml.match(/<select\b[^>]*>[\s\S]*?<\/select>/gi) || [])
      .find(tag=>/(?:name|id)\s*=\s*["']semesterSubId["']/i.test(tag));
    let personalOptions = [...(personalSelect || '').matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(o=>({
      id:o[1]!.match(/value\s*=\s*["']([^"']*)["']/i)?.[1] || '',
      label:o[2]!.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').trim(),
      selected:/\bselected(?:\s|=|$)/i.test(o[1]!)
    })).filter(o=>/^CH\d{8,}$/.test(o.id));
    if (!personalOptions.length && !personalMenuUnavailable) throw new Error('SEMESTER_UNAVAILABLE: personal timetable semester discovery failed');

    // Intersect with published exam-form availability; never use its first global option.
    let examMenuError: unknown;
    const viewHtml = await this.retryMenuOn404(
      '/vtop/examinations/StudExamSchedule', personalState,
      new URLSearchParams({_csrf:String(personalState.csrfToken), authorizedID, verifyMenu:'true', x:Date.now().toString()}).toString(), timeoutMs
    ).catch(error => {
      if (error instanceof VtopRequestError && error.code === 'AUTH_EXPIRED') throw error;
      examMenuError = error;
      return '';
    });
    if (isVtopLoginMarkup(viewHtml)) throw new Error('AUTH_EXPIRED');
    const select = (viewHtml.match(/<select\b[^>]*>[\s\S]*?<\/select>/gi) || [])
      .find(tag => /(?:name|id)\s*=\s*["']semesterSubId["']/i.test(tag));
    const publishedOptions = [...(select || '').matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(o => ({
      id: o[1]!.match(/value\s*=\s*["']([^"']*)["']/i)?.[1] || '',
      label: o[2]!.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').trim(), selected:/\bselected(?:\s|=|$)/i.test(o[1]!)
    })).filter(o => /^CH\d{8,}$/.test(o.id));
    if(personalMenuUnavailable){
      // Exam-menu options are only candidates, not proof of enrolment.
      // Reuse a previously verified personal semester if possible; otherwise
      // confirm the current semester and load its actual personal timetable.
      if(examMenuError)throw examMenuError;
      const prior=this.getVerifiedTimetable();
      const priorOption=prior && publishedOptions.find(o=>o.id===prior.semesterId);
      personalOptions=priorOption && (!semesterId||semesterId===priorOption.id) ? [priorOption] : publishedOptions;
      if(!personalOptions.length)throw new Error('SEMESTER_UNAVAILABLE: no published semester candidates');
    }
    const options = publishedOptions.filter(o=>personalOptions.some(p=>p.id===o.id));
    if(!personalMenuUnavailable)this.semesters = personalOptions.map(({id,label}) => ({id,label}));
    let currentSemester: string | undefined;
    if (!semesterId && personalOptions.length > 1) {
      const dashboard = await this.retryMenuOn404('/vtop/get/dashboard/current/semester/course/details',personalState,new URLSearchParams({authorizedID,_csrf:String(personalState.csrfToken),x:new Date().toUTCString()}).toString(),timeoutMs);
      currentSemester = VtopParser.currentSemester(dashboard,personalOptions);
      if (!currentSemester) throw new Error('SEMESTER_UNAVAILABLE: current semester could not be verified');
    }
    const selectedPersonal = personalOptions.filter(option => option.selected);
    const selectedExam = options.filter(option => option.selected);
    let activeSemester = semesterId || currentSemester || personalOptions.find(option => option.id === this.preferredSemesterId)?.id ||
      (selectedPersonal.length === 1 ? selectedPersonal[0]!.id : undefined) ||
      (personalOptions.length === 1 ? personalOptions[0]!.id : undefined) ||
      (selectedExam.length === 1 ? selectedExam[0]!.id : undefined) ||
      (options.length === 1 ? options[0]!.id : undefined);
    if (activeSemester && !personalOptions.some(o => o.id === activeSemester)) throw new Error('SEMESTER_UNAVAILABLE');
    const fetchCandidate = async (id:string) => {
      const timetableHtml = await this.fetchLiveTimeTable(personalState.cookies!,authorizedID,personalState.csrfToken!,id,timeoutMs);
      const registrations = VtopParser.parseRegistrations(timetableHtml);
      if (!registrations.length || this.session !== personalState) throw new Error('PERSONAL_TIMETABLE_UNRECOGNIZED');
      if (activeSemester===id) {
        this.semesterId=id; this.registrations=registrations; this.timetableVerified=true;
        if(personalMenuUnavailable)this.semesters=personalOptions.filter(option=>option.id===id).map(({id,label})=>({id,label}));
      }
      if (examMenuError) throw examMenuError;
      if (!options.some(o => o.id === id)) throw new Error('EXAM_SEMESTER_UNAVAILABLE');
      // Loading a timetable changes VTOP's active menu. Reopen exams before searching.
      await this.retryMenuOn404('/vtop/examinations/StudExamSchedule',personalState,new URLSearchParams({_csrf:String(personalState.csrfToken),authorizedID,verifyMenu:'true',x:Date.now().toString()}).toString(),timeoutMs);
      const postBody = new URLSearchParams({authorizedID:String(authorizedID), semesterSubId:id, _csrf:String(personalState.csrfToken)}).toString();
      const html = await this.retryMenuOn404('/vtop/examinations/doSearchExamScheduleForStudent',personalState,postBody,timeoutMs);
      return {id, registrations, html};
    };
    let candidate: Awaited<ReturnType<typeof fetchCandidate>>;
    if (activeSemester) {
      // Retain a verified timetable even if the examination menu is temporarily unavailable.
      if (examMenuError || !options.some(o => o.id === activeSemester)) {
        const timetable = await this.fetchLiveTimeTable(personalState.cookies!,authorizedID,personalState.csrfToken!,activeSemester,timeoutMs);
        const registrations = VtopParser.parseRegistrations(timetable);
        if (!registrations.length || this.session !== personalState) throw new Error('PERSONAL_TIMETABLE_UNRECOGNIZED');
        this.semesterId = activeSemester; this.registrations = registrations; this.timetableVerified = true;
        if (examMenuError) throw examMenuError;
        throw new Error('EXAM_SEMESTER_UNAVAILABLE');
      }
      candidate = await fetchCandidate(activeSemester);
    } else {
      // Compare only personal semesters, and require every response to be understood.
      // A failed candidate must never be mistaken for an empty schedule.
      if (examMenuError) throw examMenuError;
      if (!options.length || options.length > 4) throw new Error('SEMESTER_UNAVAILABLE: unable to determine the active examination semester');
      const candidates: Array<{candidate:Awaited<ReturnType<typeof fetchCandidate>>; dates:string[]}> = [];
      for (const option of options) {
        const item = await fetchCandidate(option.id);
        const parsed = VtopParser.parseExamHtml(item.html);
        if (!parsed.success || parsed.isPartial) {
          if (process.env.VERCEL === '1') console.info('[VTOP candidate structure]', JSON.stringify(VtopParser.inspectStructure(item.html)));
          throw new Error('SEMESTER_UNAVAILABLE: examination schedule could not be verified');
        }
        const matched = parsed.exams.filter(exam => item.registrations.some(registration => registration.classId === exam.classId && registration.courseCode === exam.courseCode));
        if (parsed.exams.length && !matched.length) throw new Error('PERSONAL_REGISTRATION_MISMATCH');
        candidates.push({candidate:item, dates:matched.map(exam=>exam.examDate).filter((date):date is string => !!date)});
      }
      const today = new Date(Date.now()+330*60000).toISOString().slice(0,10);
      const upcoming = candidates.flatMap(item=>item.dates.filter(date=>date>=today).map(date=>({item,date}))).sort((a,b)=>a.date.localeCompare(b.date));
      const past = candidates.flatMap(item=>item.dates.filter(date=>date<today).map(date=>({item,date}))).sort((a,b)=>b.date.localeCompare(a.date));
      const best = upcoming[0] || past[0];
      const ranked = upcoming.length ? upcoming : past;
      if (!best || ranked.some(item=>item.date===best.date && item.item.candidate.id!==best.item.candidate.id)) throw new Error('SEMESTER_UNAVAILABLE: no unique dated personal examination schedule');
      candidate = best.item.candidate;
      activeSemester = candidate.id;
    }
    this.semesterId = activeSemester;
    this.registrations = candidate.registrations;
    this.timetableVerified = true;
    if(personalMenuUnavailable)this.semesters=personalOptions.filter(option=>option.id===activeSemester).map(({id,label})=>({id,label}));
    if (semesterId) this.preferredSemesterId = semesterId;
    return candidate.html;
  }

  public async fetchLiveTimeTable(
    cookies: string,
    authorizedID: string,
    csrf: string,
    semesterId: string = '',
    timeoutMs: number = 10000
  ): Promise<string> {
    const postBody = new URLSearchParams({
      authorizedID: String(authorizedID),
      semesterSubId: semesterId,
      _csrf: String(csrf),
      x: Date.now().toString(),
    }).toString();

    const state = this.session ?? { source: 'vtop' as const, cookies, authorizedId: authorizedID, csrfToken: csrf, createdAt: '' };
    return this.retryMenuOn404(
      '/vtop/processViewTimeTable',
      state,
      postBody,
      timeoutMs
    );
  }

  private async makeHttpsPost(
    pathUrl: keyof typeof vtopPages,
    cookies: string,
    body: string,
    timeoutMs: number
  ): Promise<string> {
    const state = this.session;
    const page = vtopPages[pathUrl];
    cookies = state?.cookies || cookies;
    if (state?.csrfToken) {
      const fields = new URLSearchParams(body);
      fields.set('_csrf', state.csrfToken);
      body = fields.toString();
    }

    let response: Awaited<ReturnType<typeof makeHttpsRequest>>;
    try {
      response = await this.requestWithTransientRetry(pathUrl, {
        method: 'POST', timeoutMs,
        headers: {Cookie: cookies, 'Content-Type': 'application/x-www-form-urlencoded', Referer: `https://${this.host}/vtop/open/page`},
      }, body);
    } catch (error) {
      throw this.transportFailure(error, page);
    }

    if (state) this.applyResponseCookies(state, response);
    if (needsVtopLogin(response)) {
      throw new VtopRequestError('AUTH_EXPIRED', 'Your VTOP session expired. Sign in to VTOP again.');
    }
    this.assertResponseStatus(response.statusCode,page,response.headers['retry-after']);
    if (state) {
      const returnedId = extractAuthorizedIDX(response.body);
      if (returnedId && returnedId !== state.authorizedId) {
        throw new VtopRequestError('AUTH_EXPIRED','VTOP returned a different session identity. Reconnect VTOP.');
      }
      state.csrfToken = inputValue(response.body, ['_csrf']) || state.csrfToken;
    }
    return response.body;
  }
}
