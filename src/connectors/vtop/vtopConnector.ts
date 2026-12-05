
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
import { CanonicalEvent } from '../../domain/types.js';
import { VTOP_HOST, makeHttpsRequest, mergeCookies, inputValue, extractAuthorizedIDX, visibleMarkup } from './vtopAuth.js';
import {parsePortalAccount,PortalCredentialError} from './vtopPortalCredentials.js';

const vtopPages = {
  '/vtop/academics/common/StudentTimeTableChn': 'timetable semester list',
  '/vtop/examinations/StudExamSchedule': 'exam semester list',
  '/vtop/processViewTimeTable': 'personal timetable',
  '/vtop/examinations/doSearchExamScheduleForStudent': 'exam schedule',
  '/vtop/proctor/viewStudentCredentials': 'private credentials page',
} as const;

class VtopRequestError extends Error {
  constructor(readonly code: ConnectorErrorCode, message: string, readonly status?: number) {
    super(message);
  }
}

function isSessionExpired(expiresAt?: string): boolean {
  if (!expiresAt) return false;
  const exp = Date.parse(expiresAt);
  return !Number.isFinite(exp) || exp <= Date.now();
}

function needsVtopLogin({statusCode, headers, body}: Awaited<ReturnType<typeof makeHttpsRequest>>) {
  const cleanBody = visibleMarkup(body);
  const loginInput = (name: string) =>
    new RegExp(`<input\\b(?:"[^"]*"|'[^']*'|[^>"'])*\\b(?:name|id)\\s*=\\s*["']${name}["']`, 'i').test(cleanBody);
  return statusCode === 401 ||
    (statusCode >= 300 && statusCode < 400 && typeof headers.location === 'string' &&
      /^(?:https:\/\/vtopcc\.vit\.ac\.in)?\/vtop\/login(?:[/?#]|$)/i.test(headers.location)) ||
    loginInput('captchaStr') || (loginInput('username') && loginInput('password')) ||
    /session\s*(?:has\s*)?expired/i.test(cleanBody);
}

export class VtopConnector implements ISourceConnector<RawExamItem> {
  public readonly id = 'vtop';
  public readonly displayName = 'VTOP Student Academic Portal';
  public readonly host = VTOP_HOST;

  private session: SourceAuthSession | undefined;
  private lastAttemptAt: string | undefined;
  private lastSuccessfulSyncAt: string | undefined;
  private lastErrorMessage: string | undefined;
  private lastItemsDetected = 0;
  private verifiedSession = false;
  private authExpired = false;
  private semesters: Array<{id: string; label: string}> = [];
  private semesterId: string | undefined;
  private preferredSemesterId: string | undefined;
  private seatingCount = 0;
  private syncing = false;
  private parserDiagnostic: ReturnType<typeof VtopParser.inspectStructure> | undefined;
  private registrations: TimetableRegistration[] = [];
  private pendingTimetable:
    | { semesterId: string; registrations: TimetableRegistration[]; preferredSemesterId?: string }
    | undefined;

  constructor() {}

  public setSession(session: SourceAuthSession): void {
    this.verifiedSession = false;
    this.authExpired = false;
    this.lastErrorMessage = undefined;
    this.session = {
      ...session,
      source: 'vtop',
      createdAt: session.createdAt || new Date().toISOString(),
    };
  }

  public clearSession(): void {
    this.session = undefined;
    this.verifiedSession = false;
    this.authExpired = false;
    this.semesters = [];
    this.semesterId = undefined;
    this.preferredSemesterId = undefined;
    this.lastItemsDetected = 0;
    this.seatingCount = 0;
    this.registrations = [];
    this.pendingTimetable = undefined;
    this.parserDiagnostic = undefined;
    this.lastSuccessfulSyncAt = undefined;
    this.lastErrorMessage = undefined;
  }

  public getSession(): SourceAuthSession | undefined {
    return this.session ? { ...this.session } : undefined;
  }

  public exportState() {
    return {session:this.getSession(), report:this.getStatusReport(), registrations:this.registrations,
      preferredSemesterId:this.preferredSemesterId, verifiedSession:this.verifiedSession};
  }

  public restoreState(state: ReturnType<VtopConnector['exportState']>) {
    this.session = state.session;
    this.registrations = state.registrations;
    this.preferredSemesterId = state.preferredSemesterId;
    this.verifiedSession = state.verifiedSession;
    const report = state.report;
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
    if (!this.session || !this.semesterId || !this.registrations.length) return undefined;
    return { semesterId: this.semesterId, registrations: this.registrations.map(row => ({...row})) };
  }

  public async fetchPortalAccount(source:'lms'|'vitol') {
    const state=this.session;
    if(!state?.cookies || !state.csrfToken || !state.authorizedId || this.authExpired ||
      isSessionExpired(state.expiresAt)) throw new PortalCredentialError('AUTH_EXPIRED','Sign in to VTOP to read your private portal credentials.');
    if(this.syncing)throw new PortalCredentialError('RATE_LIMITED','A VTOP request is already running. Wait for it to finish.');
    this.syncing=true;
    try{
      const html=await this.makeHttpsPost('/vtop/proctor/viewStudentCredentials',state.cookies,new URLSearchParams({_csrf:state.csrfToken,authorizedID:state.authorizedId,verifyMenu:'true',nocache:Date.now().toString()}).toString(),10000);
      if(this.session!==state)throw new PortalCredentialError('AUTH_EXPIRED','VTOP was disconnected during credentials retrieval.');
      return parsePortalAccount(html,source,this.semesters.find(s=>s.id===this.semesterId)?.label);
    }catch(error){
      if (error instanceof PortalCredentialError) throw error;
      if (error instanceof VtopRequestError) {
        if (error.code === 'AUTH_EXPIRED' && this.session === state) {
          this.authExpired = true;
          this.session = undefined;
        }
        throw new PortalCredentialError(error.code, error.message);
      }
      throw new PortalCredentialError('PARSER_ERROR', 'VTOP could not read the private credentials page. Try syncing again.');
    }finally{this.syncing=false;}
  }

  public getStatusReport(): SourceStatusReport {
    const isConfigured = !!(this.session?.cookies && this.session.cookies.length > 0);
    let connectionMethod: SourceConnectionMethod = 'unconfigured';
    let status: ConnectorDataSourceStatus = 'unconfigured';

    if (isConfigured) {
      connectionMethod = 'attended_session';
      status = this.lastErrorMessage ? 'degraded' : this.verifiedSession ? 'live_synced' : 'connected';
    } else {
      connectionMethod = 'unconfigured';
      status = 'unconfigured';
    }

    if (this.authExpired) status = 'auth_required';
    return {
      registeredClassCount: new Set(this.registrations.map(r=>r.classId)).size,
      registrationVerified: this.verifiedSession && this.registrations.length > 0,
      parserDiagnostic: this.parserDiagnostic,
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
    const activeSession = this.session;
    const cookies = activeSession.cookies || '';
    this.syncing = true;
    this.clearPendingTimetable();
    // Requests are sequential within each user's upstream session.
    try {
      if (isSessionExpired(activeSession.expiresAt)) throw new Error('AUTH_EXPIRED');
      const authorizedID = activeSession.authorizedId;
      if (!authorizedID || !activeSession.csrfToken) throw new Error('INVALID_CONFIG: VTOP session is missing server-issued identifiers');
      const csrf = activeSession.csrfToken || '';
      const html = await this.fetchLiveExamSchedule(
        cookies,
        authorizedID,
        csrf,
        options.semesterId,
        options.timeoutMs || 10000
      );
      if (this.session !== activeSession) throw new Error('SESSION_REPLACED');

      const visibleHtml = visibleMarkup(html);
      // Check for session expiry or auth challenges on visible markup only
      if (/(?:session\s*(?:has\s*)?expired|unauthorized)/i.test(visibleHtml) ||
        /<form\b(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?\bcaptchaStr\b/i.test(visibleHtml) ||
        /<input\b(?:"[^"]*"|'[^']*'|[^>"'])*\b(?:name|id)\s*=\s*["']username["']/i.test(visibleHtml)) {
        const msg = 'VTOP session expired or captcha challenged. Attended re-authentication required.';
        if (this.session === activeSession) {
          this.authExpired = true;
          this.session = undefined;
          this.lastErrorMessage = msg;
        }
        return {
          source: 'vtop',
          success: false,
          items: [],
          normalizedEvents: [],
          isPartial: false,
          errorClassification: 'AUTH_EXPIRED',
          errorMessage: msg,
          sourceStatus: 'auth_required',
          connectionMethod: 'attended_session',
          fetchedAt: now,
        };
      }

      const parseResult = VtopParser.parseExamHtml(html);
      const diagnostic = VtopParser.inspectStructure(html);
      if (this.session === activeSession) {
        this.parserDiagnostic = diagnostic;
      }

      if (!parseResult.success || parseResult.isPartial) {
        console.warn('[VTOP schedule structure]', JSON.stringify(diagnostic));
        const msg = 'VTOP returned an unrecognized exam schedule response. No data was changed.';
        if (this.session === activeSession) {
          this.lastErrorMessage = msg;
        }
        return {
          source: 'vtop', success: false, items: [], normalizedEvents: [], isPartial: true,
          errorClassification: 'PARSER_ERROR', errorMessage: msg,
          sourceStatus: 'degraded', connectionMethod: 'attended_session', fetchedAt: now,
        };
      }

      const pending = this.pendingTimetable;
      const activeRegistrations = pending?.registrations ?? this.registrations;
      const activeSemesterId = pending?.semesterId ?? this.semesterId;

      // University exam menus may list global semesters. Never import a row merely
      // because it shares a semester or course prefix with the student's degree.
      if (parseResult.exams.some(exam => !activeRegistrations.some(registration =>
        registration.classId === exam.classId && registration.courseCode === exam.courseCode))) {
        throw new Error('PERSONAL_REGISTRATION_MISMATCH');
      }

      if (this.session !== activeSession) throw new Error('SESSION_REPLACED');
      if (pending) {
        this.semesterId = pending.semesterId;
        this.registrations = pending.registrations;
        if (pending.preferredSemesterId) {
          this.preferredSemesterId = pending.preferredSemesterId;
        }
        this.clearPendingTimetable();
      }

      // Only recognized, fully parsed empty schedules count as successful empty results.
      if (parseResult.exams.length === 0) {
        this.verifiedSession = true;
        this.lastSuccessfulSyncAt = new Date().toISOString();
        this.lastErrorMessage = undefined;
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

      // Live sync successful with real exams found!
      this.verifiedSession = true;
      this.lastSuccessfulSyncAt = new Date().toISOString();
      this.lastErrorMessage = undefined;
      this.lastItemsDetected = parseResult.exams.length;
      this.seatingCount = parseResult.exams.filter(e => e.seatNo).length;

      const normalized = parseResult.exams.map((raw) =>
        EventNormalizer.normalizeExam({...raw, semesterId: activeSemesterId, sourceEventId:`${raw.sourceEventId}:${activeSemesterId}`}, options.studentId, now)
      );

      return {
        source: 'vtop',
        success: true,
        items: parseResult.exams,
        normalizedEvents: normalized,
        isPartial: false,
        sourceStatus: 'live_synced',
        connectionMethod: 'attended_session',
        fetchedAt: now,
        metadata: {
          semesterId: activeSemesterId,
          examinationType: parseResult.examinationType,
          warnings: parseResult.warnings,
        },
      };
    } catch (err) {
      const errStr = err instanceof Error ? err.message : '';
      if (errStr === 'SESSION_REPLACED' || this.session !== activeSession) {
        return {
          source: 'vtop',
          success: false,
          items: [],
          normalizedEvents: [],
          isPartial: false,
          errorClassification: 'AUTH_EXPIRED',
          errorMessage: 'The VTOP connection changed during sync. Sign in to VTOP again.',
          sourceStatus: 'auth_required',
          connectionMethod: 'attended_session',
          fetchedAt: now,
        };
      }

      let classification: ConnectorErrorCode = 'PARSER_ERROR';
      if (err instanceof VtopRequestError) classification = err.code;
      else if (errStr === 'AUTH_EXPIRED') classification = 'AUTH_EXPIRED';
      else if (/INVALID_CONFIG|SEMESTER_UNAVAILABLE/.test(errStr)) classification = 'INVALID_CONFIG';

      if (classification === 'AUTH_EXPIRED') {
        this.authExpired = true;
        this.session = undefined;
      }
      let errorMessage = err instanceof VtopRequestError ? err.message
        : classification === 'AUTH_EXPIRED' ? 'Your VTOP session expired. Sign in to VTOP again.'
        : 'CATalystCC could not complete VTOP sync. Saved events were kept.';
      if (/PERSONAL_REGISTRATION_MISMATCH/.test(errStr)) errorMessage = 'Exam rows did not match your personal VTOP course registrations. No data was imported.';
      if (/PERSONAL_TIMETABLE_UNRECOGNIZED/.test(errStr)) errorMessage = 'Your personal course registrations could not be verified. No data was imported.';
      if (/SEMESTER_UNAVAILABLE/.test(errStr)) errorMessage = 'A unique personal examination semester could not be verified. Select an eligible semester in Sources.';
      if (/EXAM_SEMESTER_UNAVAILABLE/.test(errStr)) errorMessage = 'Your timetable was verified, but VTOP has not listed this semester in its examination schedule.';
      this.lastErrorMessage = errorMessage;

      return {
        source: 'vtop',
        success: false,
        items: [],
        normalizedEvents: [],
        isPartial: false,
        errorClassification: classification,
        errorMessage,
        sourceStatus: classification === 'AUTH_EXPIRED' ? 'auth_required' : 'degraded',
        connectionMethod: 'attended_session',
        fetchedAt: now,
      };
    } finally {
      this.pendingTimetable = undefined;
      this.syncing = false;
    }
  }

  private clearPendingTimetable(): void {
    this.pendingTimetable = undefined;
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
    const loadSemesters = () => this.makeHttpsPost('/vtop/academics/common/StudentTimeTableChn', cookies,
      new URLSearchParams({_csrf:csrf,authorizedID,verifyMenu:'true',x:Date.now().toString()}).toString(), timeoutMs);
    const personalHtml = await loadSemesters().catch(async error => {
      if (!(error instanceof VtopRequestError) || error.status !== 404) throw error;
      const content = await makeHttpsRequest('/vtop/content', {
        headers: {Cookie: personalState.cookies || cookies, Referer: `https://${this.host}/vtop/open/page`},
        timeoutMs,
      }).catch(() => undefined);
      if (this.session !== personalState) throw error;
      if (content && needsVtopLogin(content)) {
        throw new VtopRequestError('AUTH_EXPIRED', 'Your VTOP session expired. Reconnect VTOP to update your exams.');
      }
      const freshCsrf = content?.statusCode === 200 && inputValue(content.body, ['_csrf']);
      if (!content || !freshCsrf || extractAuthorizedIDX(content.body) !== authorizedID) throw error;
      personalState.cookies = mergeCookies((personalState.cookies || cookies).split(/;\s*/), content.headers['set-cookie']).join('; ');
      personalState.csrfToken = freshCsrf;
      return loadSemesters();
    });
    const personalSelect = (visibleMarkup(personalHtml).match(/<select\b[^>]*>[\s\S]*?<\/select>/gi) || [])
      .find(tag=>/(?:name|id)\s*=\s*["']semesterSubId["']/i.test(tag));
    const personalOptions = [...(personalSelect || '').matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(o=>({
      id:o[1]!.match(/value\s*=\s*["']([^"']*)["']/i)?.[1] || '',
      label:o[2]!.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').trim(),
      selected:/\bselected(?:\s|=|$)/i.test(o[1]!)
    })).filter(o=>/^CH\d{8,}$/.test(o.id));
    if (!personalOptions.length) throw new Error('SEMESTER_UNAVAILABLE: personal timetable semester discovery failed');

    // Intersect with published exam-form availability; never use its first global option.
    const viewHtml = await this.makeHttpsPost(
      '/vtop/examinations/StudExamSchedule', cookies,
      new URLSearchParams({_csrf:csrf, authorizedID, verifyMenu:'true', x:Date.now().toString()}).toString(), timeoutMs
    );
    const cleanViewHtml = visibleMarkup(viewHtml);
    if (/session\s*(?:has\s*)?expired/i.test(cleanViewHtml) ||
      /<input\b(?:"[^"]*"|'[^']*'|[^>"'])*\b(?:name|id)\s*=\s*["'](?:captchaStr|username)["']/i.test(cleanViewHtml)) {
      throw new Error('AUTH_EXPIRED');
    }
    const select = (cleanViewHtml.match(/<select\b[^>]*>[\s\S]*?<\/select>/gi) || [])
      .find(tag => /(?:name|id)\s*=\s*["']semesterSubId["']/i.test(tag));
    const options = [...(select || '').matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(o => ({
      id: o[1]!.match(/value\s*=\s*["']([^"']*)["']/i)?.[1] || '',
      label: o[2]!.replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').trim(), selected:/\bselected(?:\s|=|$)/i.test(o[1]!)
    })).filter(o => /^CH\d{8,}$/.test(o.id) && personalOptions.some(p=>p.id===o.id));
    if (this.session !== personalState) throw new Error('SESSION_REPLACED');
    this.semesters = personalOptions.map(({id,label}) => ({id,label}));
    const selectedPersonal = personalOptions.filter(option => option.selected);
    const selectedExam = options.filter(option => option.selected);
    const activeSemester = semesterId || personalOptions.find(option => option.id === this.preferredSemesterId)?.id ||
      (selectedPersonal.length === 1 ? selectedPersonal[0]!.id : undefined) ||
      (personalOptions.length === 1 ? personalOptions[0]!.id : undefined) ||
      (selectedExam.length === 1 ? selectedExam[0]!.id : undefined) ||
      (options.length === 1 ? options[0]!.id : undefined);
    if (!activeSemester) throw new Error('SEMESTER_UNAVAILABLE: choose a personal semester from Sources; upstream selection is ambiguous');
    if (!personalOptions.some(o => o.id === activeSemester)) throw new Error('SEMESTER_UNAVAILABLE');
    const timetableHtml = await this.fetchLiveTimeTable(personalState.cookies!,authorizedID,personalState.csrfToken!,activeSemester,timeoutMs);
    const registrations = VtopParser.parseRegistrations(timetableHtml);
    if (!registrations.length || this.session !== personalState) throw new Error('PERSONAL_TIMETABLE_UNRECOGNIZED');
    if (!options.some(o => o.id === activeSemester)) {
      this.semesterId = activeSemester;
      this.registrations = registrations;
      this.verifiedSession = false;
      this.lastItemsDetected = 0;
      this.seatingCount = 0;
      if (semesterId) this.preferredSemesterId = semesterId;
      throw new Error('EXAM_SEMESTER_UNAVAILABLE');
    }
    this.pendingTimetable = { semesterId: activeSemester, registrations, preferredSemesterId: semesterId };
    cookies = this.session?.cookies || cookies;
    csrf = this.session?.csrfToken || csrf;

    // Call real VTOP exam schedule endpoint
    const postBody = new URLSearchParams({
      authorizedID: String(authorizedID),
      semesterSubId: activeSemester || '',
      _csrf: String(csrf),
    }).toString();

    return this.makeHttpsPost(
      '/vtop/examinations/doSearchExamScheduleForStudent',
      cookies,
      postBody,
      timeoutMs
    );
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

    return this.makeHttpsPost(
      '/vtop/processViewTimeTable',
      cookies,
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
      response = await makeHttpsRequest(pathUrl, {
        method: 'POST', timeoutMs,
        headers: {Cookie: cookies, 'Content-Type': 'application/x-www-form-urlencoded', Referer: `https://${this.host}/vtop/open/page`},
      }, body);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      const message = error instanceof Error ? error.message : '';
      const failure = /CERT|TLS|SSL/.test(code || '') ? 'tls'
        : code === 'ETIMEDOUT' || /timed out/.test(message) ? 'timeout'
        : code === 'ECONNRESET' || message === 'UPSTREAM_RESPONSE_ABORTED' ? 'connection_closed'
        : message === 'UPSTREAM_RESPONSE_TOO_LARGE' ? 'response_too_large' : 'connection_failed';
      if (process.env.VERCEL === '1') console.info(JSON.stringify({event: 'vtop_request_failed', page, failure}));
      if (failure === 'tls') {
        throw new VtopRequestError('INVALID_CONFIG', `CATalystCC could not verify VTOP’s HTTPS certificate while loading the ${page}.`);
      }
      if (failure === 'timeout') {
        throw new VtopRequestError('NETWORK_TIMEOUT', `VTOP timed out while loading the ${page}. Try syncing again.`);
      }
      if (failure === 'response_too_large') {
        throw new VtopRequestError('PARSER_ERROR', `VTOP’s response for the ${page} exceeded the size limit.`);
      }
      const reason = failure === 'connection_closed' ? 'closed the connection' : 'could not be reached';
      throw new VtopRequestError('UPSTREAM_5XX', `VTOP ${reason} while loading the ${page}. Try syncing again.`);
    }

    if (this.session !== state) {
      throw new VtopRequestError('AUTH_EXPIRED', 'The VTOP connection changed during sync. Sign in to VTOP again.');
    }
    const status = response.statusCode;
    const isLoginRedirect =
      status >= 300 &&
      status < 400 &&
      typeof response.headers.location === 'string' &&
      /^(?:https:\/\/vtopcc\.vit\.ac\.in)?\/vtop\/login(?:[/?#]|$)/i.test(response.headers.location);
    if (status === 401 || isLoginRedirect) {
      throw new VtopRequestError('AUTH_EXPIRED', 'Your VTOP session expired or requires sign-in. Sign in to VTOP again.');
    }
    if (status < 200 || status >= 300) {
      if (process.env.VERCEL === '1') console.info(JSON.stringify({event: 'vtop_request_failed', page, status}));
      const code = status === 429 ? 'RATE_LIMITED' : status === 408 ? 'NETWORK_TIMEOUT' : status >= 500 ? 'UPSTREAM_5XX' : 'INVALID_CONFIG';
      const action = status === 404 ? 'Reconnect VTOP in Sources and try again.'
        : status === 403 ? 'Sign in to VTOP again, then retry.'
        : status === 429 || status >= 500 || status === 408 ? 'Try syncing again later.' : '';
      throw new VtopRequestError(code, `VTOP returned HTTP ${status} for the ${page}.${action ? ' ' + action : ''}`,status);
    }
    if (needsVtopLogin(response)) {
      throw new VtopRequestError('AUTH_EXPIRED', 'Your VTOP session expired or requires sign-in. Sign in to VTOP again.');
    }
    if (state) {
      state.cookies = mergeCookies(cookies.split(/;\s*/), response.headers['set-cookie']).join('; ');
      state.csrfToken = inputValue(response.body, ['_csrf']) || state.csrfToken;
    }
    return response.body;
  }
}
