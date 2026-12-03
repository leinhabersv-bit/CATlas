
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
import { VTOP_HOST, makeHttpsRequest, mergeCookies, inputValue, extractAuthorizedIDX, isVtopLoginMarkup } from './vtopAuth.js';
import {parsePortalAccount,readPortalAccounts,readMicrosoftEmail,PortalCredentialError} from './vtopPortalCredentials.js';

const vtopPages = {
  '/vtop/academics/common/StudentTimeTableChn': 'timetable semester list',
  '/vtop/get/dashboard/current/semester/course/details': 'current semester dashboard',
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

function needsVtopLogin({statusCode, headers, body}: Awaited<ReturnType<typeof makeHttpsRequest>>) {
  return statusCode === 401 ||
    (statusCode >= 300 && statusCode < 400 && typeof headers.location === 'string' &&
      /^(?:https:\/\/vtopcc\.vit\.ac\.in)?\/vtop\/login(?:[/?#]|$)/i.test(headers.location)) ||
    isVtopLoginMarkup(body);
}

// UniCC config.json and Main.tsx select the penultimate configured semester.
// This is a candidate only: the authenticated personal timetable is required.
export const UNICC_DEFAULT_SEMESTER = 'CH20262705';
const UNICC_DEFAULT_SEMESTER_LABEL = 'Winter Semester 2026-27';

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
  private timetableVerified = false;

  constructor() {}

  public setSession(session: SourceAuthSession, preserveVerifiedTimetable = false): void {
    this.verifiedSession = false;
    if (!preserveVerifiedTimetable) {
      this.timetableVerified = false; this.registrations = []; this.semesterId = undefined;
      this.semesters = []; this.preferredSemesterId = undefined;
    }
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
    this.lastSuccessfulSyncAt = undefined;
    this.lastErrorMessage = undefined;
  }

  public getSession(): SourceAuthSession | undefined {
    return this.session ? { ...this.session } : undefined;
  }

  public exportState() {
    return {session:this.getSession(), report:this.getStatusReport(), registrations:this.registrations,
      preferredSemesterId:this.preferredSemesterId, verifiedSession:this.verifiedSession, timetableVerified:this.timetableVerified};
  }

  public restoreState(state: ReturnType<VtopConnector['exportState']>) {
    this.session = state.session;
    this.registrations = state.registrations ?? [];
    this.timetableVerified = state.timetableVerified === true;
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
    if (!this.timetableVerified || !this.semesterId || !this.registrations.length) return undefined;
    return { semesterId: this.semesterId, registrations: this.registrations.map(row => ({...row})) };
  }

  private async refreshAuthenticatedPage(state:SourceAuthSession, timeoutMs:number) {
    // The authenticated landing page is /open/page (also used by UniCC).
    // /content is not a reliable independent authentication test on every VTOP version.
    let response = await makeHttpsRequest('/vtop/open/page', {
      headers:{Cookie:state.cookies!,Referer:`https://${this.host}/vtop/open/page`},timeoutMs,
    });
    if(this.session!==state)throw new VtopRequestError('AUTH_EXPIRED','VTOP connection changed during sync.');
    if ([404,405].includes(response.statusCode)) {
      state.cookies=mergeCookies(state.cookies!.split(/;\s*/),response.headers['set-cookie']).join('; ');
      response=await makeHttpsRequest('/vtop/content',{
        headers:{Cookie:state.cookies,Referer:`https://${this.host}/vtop/open/page`},timeoutMs,
      });
    }
    if (this.session!==state) throw new VtopRequestError('AUTH_EXPIRED','VTOP connection changed during sync.');
    if (needsVtopLogin(response)) throw new VtopRequestError('AUTH_EXPIRED','Your VTOP session expired. Reconnect VTOP to update your exams.');
    const csrf=inputValue(response.body,['_csrf']);
    if(response.statusCode!==200 || !csrf || extractAuthorizedIDX(response.body)!==state.authorizedId)
      throw new VtopRequestError('INVALID_CONFIG','VTOP could not refresh the authenticated page. Saved data was kept.',response.statusCode);
    state.cookies=mergeCookies(state.cookies!.split(/;\s*/),response.headers['set-cookie']).join('; ');
    state.csrfToken=csrf;
    return response.body;
  }

  private async retryMenuOn404(path: keyof typeof vtopPages,state:SourceAuthSession,body:string,timeoutMs:number) {
    try {return await this.makeHttpsPost(path,state.cookies!,body,timeoutMs);}
    catch(error){
      if(!(error instanceof VtopRequestError) || error.status!==404)throw error;
      await this.refreshAuthenticatedPage(state,timeoutMs);
      return this.makeHttpsPost(path,state.cookies!,body,timeoutMs);
    }
  }

  public async fetchPortalAccount(source:'lms'|'vitol',choice?:{label:string;host:string}) {
    return this.withPortalCredentials(source,html=>parsePortalAccount(html,source,this.semesters.find(s=>s.id===this.semesterId)?.label,choice));
  }

  public async fetchPortalAccountOptions(source:'lms'|'vitol') {
    return this.withPortalCredentials(source,html=>readPortalAccounts(html,source).map(({label,host})=>({label,host})));
  }

  public async fetchMicrosoftEmail(){
    return this.withPortalCredentials('microsoft',readMicrosoftEmail);
  }

  private async withPortalCredentials<T>(source:'lms'|'vitol'|'microsoft',select:(html:string)=>T):Promise<T> {
    const state=this.session;
    if(!state?.cookies || !state.csrfToken || !state.authorizedId || this.authExpired ||
      (state.expiresAt && Date.parse(state.expiresAt) <= Date.now())) throw new PortalCredentialError('AUTH_EXPIRED','Sign in to VTOP to read your private portal credentials.');
    if(this.syncing)throw new PortalCredentialError('RATE_LIMITED','A VTOP request is already running. Wait for it to finish.');
    this.syncing=true;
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
      registrationVerified: !!this.getVerifiedTimetable(),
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
    const state = this.session;
    // A transient refresh failure must not destroy the last verified timetable.
    this.syncing = true;
    // Requests are sequential within each user's upstream session.
    try {
      if (this.session.expiresAt && Date.parse(this.session.expiresAt) <= Date.now()) throw new Error('AUTH_EXPIRED');
      const authorizedID = this.session.authorizedId;
      if (!authorizedID || !this.session.csrfToken) throw new Error('INVALID_CONFIG: VTOP session is missing server-issued identifiers');
      const csrf = this.session.csrfToken || '';
      const timeout=options.timeoutMs||10000;
      let html:string;
      if(options.directSemesterId){
        try{html=await this.fetchDirectSchedule(state,options.directSemesterId,timeout);}
        catch(error){
          if(this.session!==state || !(error instanceof Error) ||
            !/^(?:PERSONAL_TIMETABLE_UNRECOGNIZED|SEMESTER_UNAVAILABLE: unknown semester candidate)$/.test(error.message))throw error;
          // The reference configuration is only a candidate; discover the student's actual semester.
          html=await this.fetchLiveExamSchedule(state.cookies!,state.authorizedId!,state.csrfToken!,options.semesterId,timeout);
        }
      }else html=await this.fetchLiveExamSchedule(state.cookies!,authorizedID,csrf,options.semesterId,timeout);
      const parseResult = VtopParser.parseExamHtml(html);
      this.parserDiagnostic = VtopParser.inspectStructure(html);

      // Check for session expiry or auth challenges
      if (isVtopLoginMarkup(html)) {
        this.authExpired = true;
        this.session = undefined;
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

      if (!parseResult.success || parseResult.isPartial) {
        console.warn('[VTOP schedule structure]', JSON.stringify(this.parserDiagnostic));
        this.lastErrorMessage = 'VTOP returned an unrecognized exam schedule response. No data was changed.';
        return {
          source: 'vtop', success: false, items: [], normalizedEvents: [], isPartial: true,
          errorClassification: 'PARSER_ERROR', errorMessage: this.lastErrorMessage,
          sourceStatus: 'degraded', connectionMethod: 'attended_session', fetchedAt: now,
        };
      }

      // University exam menus may list global semesters. Never import a row merely
      // because it shares a semester or course prefix with the student's degree.
      const verifiedExams=parseResult.exams.filter(exam=>this.registrations.some(registration=>
        registration.classId===exam.classId && registration.courseCode===exam.courseCode));
      if(parseResult.exams.length && !verifiedExams.length)throw new Error('PERSONAL_REGISTRATION_MISMATCH');
      if(verifiedExams.length!==parseResult.exams.length){parseResult.exams=verifiedExams;parseResult.isPartial=true;}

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
      this.verifiedSession = !parseResult.isPartial;
      if (!parseResult.isPartial) this.lastSuccessfulSyncAt = new Date().toISOString();
      this.lastErrorMessage = parseResult.isPartial ? 'Some examination rows could not be verified; previous records were retained.' : undefined;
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
      else if (/INVALID_CONFIG|SEMESTER_UNAVAILABLE/.test(errStr)) classification = 'INVALID_CONFIG';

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
      this.syncing = false;
    }
  }

  /** UniCC's direct timetable + exam requests, without prerequisite menu POSTs. */
  private async fetchDirectSchedule(state:SourceAuthSession,id:string,timeoutMs:number):Promise<string> {
    if(id!==UNICC_DEFAULT_SEMESTER && !this.semesters.some(option=>option.id===id) && this.getVerifiedTimetable()?.semesterId!==id)
      throw new Error('SEMESTER_UNAVAILABLE: unknown semester candidate');
    const authorizedID=state.authorizedId!;
    const timetableBody=new URLSearchParams({authorizedID,semesterSubId:id,_csrf:state.csrfToken!,x:Date.now().toString()}).toString();
    const timetableHtml=await this.retryMenuOn404('/vtop/processViewTimeTable',state,timetableBody,timeoutMs);
    const registrations=VtopParser.parseRegistrations(timetableHtml);
    if(!registrations.length||this.session!==state)throw new Error('PERSONAL_TIMETABLE_UNRECOGNIZED');
    // The candidate is personal only after successful timetable retrieval.
    this.semesterId=id;this.registrations=registrations;this.timetableVerified=true;
    if(!this.semesters.some(option=>option.id===id))this.semesters.push({id,label:id===UNICC_DEFAULT_SEMESTER?UNICC_DEFAULT_SEMESTER_LABEL:id});
    const body=new URLSearchParams({authorizedID,semesterSubId:id,_csrf:state.csrfToken!}).toString();
    return this.retryMenuOn404('/vtop/examinations/doSearchExamScheduleForStudent',state,body,timeoutMs);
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
    const viewHtml = await this.makeHttpsPost(
      '/vtop/examinations/StudExamSchedule', cookies,
      new URLSearchParams({_csrf:csrf, authorizedID, verifyMenu:'true', x:Date.now().toString()}).toString(), timeoutMs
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
      await this.refreshAuthenticatedPage(personalState,timeoutMs);
      const dashboard = await this.makeHttpsPost('/vtop/get/dashboard/current/semester/course/details',personalState.cookies!,new URLSearchParams({authorizedID,_csrf:String(personalState.csrfToken),x:new Date().toUTCString()}).toString(),timeoutMs);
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
      await this.makeHttpsPost('/vtop/examinations/StudExamSchedule',personalState.cookies!,new URLSearchParams({_csrf:String(personalState.csrfToken),authorizedID,verifyMenu:'true',x:Date.now().toString()}).toString(),timeoutMs);
      const postBody = new URLSearchParams({authorizedID:String(authorizedID), semesterSubId:id, _csrf:String(personalState.csrfToken)}).toString();
      const html = await this.makeHttpsPost('/vtop/examinations/doSearchExamScheduleForStudent',personalState.cookies!,postBody,timeoutMs);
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
        throw new VtopRequestError('INVALID_CONFIG', `CATlas could not verify VTOP’s HTTPS certificate while loading the ${page}.`);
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
    if (needsVtopLogin(response)) {
      throw new VtopRequestError('AUTH_EXPIRED', 'Your VTOP session expired or requires sign-in. Sign in to VTOP again.');
    }
    if (status < 200 || status >= 300) {
      if (process.env.VERCEL === '1') console.info(JSON.stringify({event: 'vtop_request_failed', page, status}));
      const code = status === 429 ? 'RATE_LIMITED' : status === 408 ? 'NETWORK_TIMEOUT' : status >= 500 ? 'UPSTREAM_5XX' : 'INVALID_CONFIG';
      const action = status === 404 ? 'This portal menu is unavailable. Try syncing later.'
        : status === 403 ? 'Sign in to VTOP again, then retry.'
        : status === 429 || status >= 500 || status === 408 ? 'Try syncing again later.' : '';
      throw new VtopRequestError(code, `VTOP returned HTTP ${status} for the ${page}.${action ? ' ' + action : ''}`,status);
    }
    if (state) {
      const returnedId=extractAuthorizedIDX(response.body);
      if(returnedId && returnedId!==state.authorizedId)throw new VtopRequestError('AUTH_EXPIRED','VTOP returned a different session identity. Reconnect VTOP.');
      state.cookies = mergeCookies(cookies.split(/;\s*/), response.headers['set-cookie']).join('; ');
      state.csrfToken = inputValue(response.body, ['_csrf']) || state.csrfToken;
    }
    return response.body;
  }
}
