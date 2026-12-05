import {EventNormalizer,RawAssignmentItem,RawQuizItem} from '../../adapters/normalizer.js';
import {computeMaterialHash} from '../../domain/crypto.js';
import type {ISourceConnector,SourceAuthSession,SourceStatusReport,SyncOptions,SourceConnectorResult,ConnectorErrorCode,MatchedPortalCourse} from '../types.js';
import {MOODLE_HOSTS,MoodleClient,MoodleError,MoodleSession} from './moodleClient.js';
import type {PortalAccount} from '../vtop/vtopPortalCredentials.js';
import {courseCandidates,matchCourses} from './matchCourses.js';

const COURSE_CODE_RE = /\b([A-Z]{3,5}\d{3,4}[A-Z]?)\b/i;

function isAllowedHostForSource(id: 'lms' | 'vitol', host: string): boolean {
  return id === 'lms'
    ? host === MOODLE_HOSTS.lms
    : host === MOODLE_HOSTS.vitol || host === MOODLE_HOSTS.vitolcc1 || host === MOODLE_HOSTS.vitolcc2;
}

export function parsePersonalCalendar(events:unknown[],source:'lms'|'vitol',host?:string) {
  const items:Array<RawAssignmentItem & RawQuizItem>=[];
  for(const unknownEvent of events){
    const ev=unknownEvent as any;
    if(!ev || typeof ev!=='object' || !Number.isSafeInteger(ev.id))throw new MoodleError('PARSER_ERROR','University returned an invalid calendar record.');
    const module=ev.component || (ev.modulename?`mod_${ev.modulename}`:'');
    if(module !== (source==='lms'?'mod_assign':'mod_quiz'))continue;
    if(typeof ev.name!=='string' || !ev.name.trim() || !Number.isSafeInteger(ev.course?.id) || ev.course.id<=0 || !Number.isSafeInteger(ev.timestart) || ev.timestart<=0)
      throw new MoodleError('PARSER_ERROR','University returned an incomplete assessment record.');
    const date=new Date(ev.timestart*1000);
    if(!Number.isFinite(date.getTime()))throw new MoodleError('PARSER_ERROR','University returned an invalid assessment time.');
    const iso=date.toISOString();
    const courseName=ev.course.fullname || ev.course.shortname;
    const courseCode=(
      String(ev.course.shortname || '').match(COURSE_CODE_RE)?.[1]
      || String(ev.course.fullname || '').match(COURSE_CODE_RE)?.[1]
      || 'UNKNOWN'
    ).toUpperCase();
    const common={source,sourceEventId:`${source}:moodle:event:${ev.id}`,courseCode,courseName,classId:`COURSE-${ev.course.id}`};
    const activity = source === 'lms' ? 'assign' : 'quiz';
    const submissionUrl = host ? activityLink(ev.action?.url, host, activity) ?? activityLink(ev.url, host, activity) : undefined;
    if(source==='lms'){
      if(ev.eventtype!=='due')continue;
      items.push({...common,assignmentName:ev.name,deadline:iso,submissionUrl});
    }else{
      if(!['open','close','due'].includes(ev.eventtype))continue;
      items.push({...common,quizTitle:ev.name,submissionUrl,...(ev.eventtype==='open'?{openDate:iso,opensAt:iso}:{dueDate:iso})});
    }
  }
  return items;
}

function activityLink(raw: unknown, host: string, activity: 'assign' | 'quiz'): string | undefined {
  if (typeof raw !== 'string') return undefined;
  try {
    const url = new URL(raw.replace(/&amp;/g, '&'), `https://${host}`);
    const id = url.searchParams.get('id');
    if (url.origin !== `https://${host}` || url.username || url.password ||
        url.pathname !== `/mod/${activity}/view.php` || !id || !/^[1-9]\d*$/.test(id)) return undefined;
    const query = new URLSearchParams({id});
    if (activity === 'assign' && url.searchParams.get('action') === 'editsubmission') query.set('action','editsubmission');
    return `${url.origin}${url.pathname}?${query}`;
  } catch {
    return undefined;
  }
}

/** Shared Moodle protocol, isolated instance and cookie jar for each app user and source. */
export class MoodleConnector implements ISourceConnector<RawAssignmentItem & RawQuizItem> {
  readonly displayName:string;
  private session?:MoodleSession;
  private createdAt?:string;
  private lastAttemptAt?:string;
  private lastSuccessfulSyncAt?:string;
  private lastErrorMessage?:string;
  private lastErrorCode?:ConnectorErrorCode;
  private status:SourceStatusReport['status']='unconfigured';
  private itemsDetected=0;
  private busy=false;
  private generation=0;
  private credentialsVerified=false;
  private matchedCourses?: MatchedPortalCourse[];
  private verifiedAssignmentIds = new Set<string>();
  private syncedSemester?: string;
  host:string;
  constructor(readonly id:'lms'|'vitol'){
    this.host=MOODLE_HOSTS[id];this.displayName=id==='lms'?'Moodle LMS (Digital Assignments)':'VITOL (Online Quizzes)';
  }
  async authenticate(username:string,password:string,site?:string){
    if(this.busy)throw new MoodleError('RATE_LIMITED','A source request is already running.');
    this.busy=true;
    const generation=this.generation;
    this.lastAttemptAt=new Date().toISOString();
    try{
      const host=this.id==='vitol' && site==='vitolcc1'?MOODLE_HOSTS.vitolcc1:this.id==='vitol' && site==='vitolcc2'?MOODLE_HOSTS.vitolcc2:MOODLE_HOSTS[this.id];
      const session=await new MoodleClient(host).login(username,password);
      if(generation!==this.generation)throw new MoodleError('AUTH_EXPIRED','Source was disconnected during login.');
      this.host=host;
      this.session=session;
      this.createdAt=new Date().toISOString();
      this.status='connected';
      this.lastErrorMessage=undefined;
      this.lastErrorCode=undefined;
      this.credentialsVerified=false;
      this.matchedCourses=undefined;
      this.syncedSemester=undefined;
      this.verifiedAssignmentIds.clear();
      this.itemsDetected=0;
      this.lastSuccessfulSyncAt=undefined;
    }catch(error){
      if(generation===this.generation){
        this.lastErrorMessage=error instanceof MoodleError?error.message:'University login failed.';
        this.lastErrorCode=error instanceof MoodleError?error.code as ConnectorErrorCode:'PARSER_ERROR';
        this.status=this.lastErrorCode==='AUTH_EXPIRED'?'auth_required':'degraded';
      }
      throw error;
    }finally{this.busy=false;}
  }
  async authenticatePublished(account:PortalAccount){
    if(!isAllowedHostForSource(this.id,account.host))throw new MoodleError('INVALID_CONFIG','VTOP account host does not match this source.');
    await this.authenticate(account.username,account.password,account.host.split('.')[0]);
    if(this.host!==account.host){this.clearSession();throw new MoodleError('INVALID_CONFIG','VTOP account host does not match this source.');}
    this.credentialsVerified=true;
  }
  recordFailure(code:ConnectorErrorCode,message:string){this.lastErrorCode=code;this.lastErrorMessage=message;this.status=code==='AUTH_EXPIRED'?'auth_required':'degraded';}
  // Internal session interface only; browser routes never accept university cookies or tokens.
  setSession(session:SourceAuthSession){
    const cookies=session.cookies?session.cookies.split(';').map(s=>s.trim()).filter(Boolean):[];
    const userId=Number(session.authorizedId);
    if(!cookies.length || !session.csrfToken || !session.authorizedId || !Number.isFinite(userId) || !Number.isSafeInteger(userId) || userId<=0){
      this.session=undefined;
      this.status='unconfigured';
      this.lastErrorCode='INVALID_CONFIG';
      this.lastErrorMessage='Invalid Moodle session parameters.';
      return;
    }
    if(session.expiresAt!==undefined){
      const expiresMs=Date.parse(session.expiresAt);
      if(!Number.isFinite(expiresMs) || expiresMs<=Date.now()){
        this.session=undefined;
        this.status='auth_required';
        this.lastErrorCode='AUTH_EXPIRED';
        this.lastErrorMessage='University session expired. Sign in again.';
        return;
      }
    }
    this.session={
      host:this.host,
      cookies,
      sesskey:session.csrfToken,
      userId,
      ...(session.expiresAt?{expiresAt:session.expiresAt}:{}),
    };
    this.createdAt=session.createdAt || new Date().toISOString();
    this.status='connected';
    this.lastErrorMessage=undefined;
    this.lastErrorCode=undefined;
  }
  clearSession(){this.generation++;this.session=undefined;this.status='unconfigured';this.createdAt=undefined;this.lastSuccessfulSyncAt=undefined;this.itemsDetected=0;this.lastErrorMessage=undefined;this.lastErrorCode=undefined;this.credentialsVerified=false;this.matchedCourses=undefined;this.syncedSemester=undefined;this.verifiedAssignmentIds.clear();}
  hasVerifiedAssignment(sourceEventId: string, semesterId: string) {
    return this.syncedSemester === semesterId && this.verifiedAssignmentIds.has(sourceEventId);
  }
  getSession():SourceAuthSession|undefined{return this.session?{source:this.id,cookies:this.session.cookies.join('; '),csrfToken:this.session.sesskey,authorizedId:String(this.session.userId),createdAt:this.createdAt!,...(this.session.expiresAt?{expiresAt:this.session.expiresAt}:{})}:undefined;}
  getStatusReport():SourceStatusReport{return {source:this.id,displayName:this.displayName,host:this.host,credentialsVerified:this.credentialsVerified,connectionMethod:this.session?'attended_session':'unconfigured',status:this.status,isConfigured:!!this.session,lastAttemptAt:this.lastAttemptAt,lastSuccessfulSyncAt:this.lastSuccessfulSyncAt,lastErrorMessage:this.lastErrorMessage,itemsDetected:this.itemsDetected,matchedCourses:this.matchedCourses,semesterId:this.syncedSemester};}
  exportState() {
    return {session:this.getSession(),report:this.getStatusReport(),
      verifiedAssignmentIds:[...this.verifiedAssignmentIds],lastErrorCode:this.lastErrorCode};
  }
  restoreState(state: ReturnType<MoodleConnector['exportState']>) {
    const report = state.report;
    if (!isAllowedHostForSource(this.id, report.host)) {
      throw new MoodleError('INVALID_CONFIG', 'Unsupported university portal host in saved state.');
    }
    this.host = report.host;
    if (state.session) {
      this.setSession(state.session);
    } else {
      this.session = undefined;
      this.status = report.status === 'auth_required' || report.status === 'degraded' ? report.status : 'unconfigured';
    }
    const sessionRejected = this.status === 'auth_required' || this.status === 'unconfigured';
    if (!sessionRejected) {
      this.status = report.status;
      this.lastErrorMessage = report.lastErrorMessage;
      this.lastErrorCode = state.lastErrorCode;
    } else if (!state.session) {
      this.lastErrorMessage = report.lastErrorMessage;
      this.lastErrorCode = state.lastErrorCode;
    }
    this.credentialsVerified = !!report.credentialsVerified;
    this.syncedSemester = report.semesterId;
    this.matchedCourses = report.matchedCourses;
    this.itemsDetected = report.itemsDetected;
    this.lastAttemptAt = report.lastAttemptAt;
    this.lastSuccessfulSyncAt = report.lastSuccessfulSyncAt;
    this.verifiedAssignmentIds = new Set(state.verifiedAssignmentIds);
  }
  async sync(options:SyncOptions):Promise<SourceConnectorResult<RawAssignmentItem & RawQuizItem>>{
    const fetchedAt=new Date().toISOString();this.lastAttemptAt=fetchedAt;
    const failure=(code:ConnectorErrorCode,message:string):SourceConnectorResult<RawAssignmentItem & RawQuizItem>=>{
      this.lastErrorCode=code;this.lastErrorMessage=message;this.status=!this.session && message==='Source not connected'?'unconfigured':code==='AUTH_EXPIRED'?'auth_required':'degraded';
      return {source:this.id,success:false,items:[],normalizedEvents:[],isPartial:false,errorClassification:code,errorMessage:message,sourceStatus:this.status,connectionMethod:this.session?'attended_session':'unconfigured',fetchedAt};
    };
    if(!this.session)return failure(this.lastErrorCode || 'AUTH_EXPIRED',this.lastErrorMessage || 'Source not connected');
    if(this.busy)return failure('RATE_LIMITED','A source request is already running.');
    const session=this.session;
    if(session.expiresAt && Date.parse(session.expiresAt)<=Date.now()){
      this.session=undefined;
      return failure('AUTH_EXPIRED','University session expired. Sign in again.');
    }
    this.busy=true;
    try{
      const client = new MoodleClient(this.host);
      const timetable = options.timetable;
      let matched: ReturnType<typeof matchCourses> | undefined;
      let enrolledCount = 0;
      if (timetable) {
        const enrolled = await client.enrolledCourses(session, options.timeoutMs);
        enrolledCount = enrolled.length;
        const candidates = enrolled.filter(course => courseCandidates(course, timetable.registrations).length);
        if (candidates.length > 25) throw new MoodleError('PARSER_ERROR','Too many enrolled course matches to verify in one sync.');
        const batchSize = 3;
        for (let start = 0; start < candidates.length; start += batchSize) {
          if (this.session !== session) throw new MoodleError('AUTH_EXPIRED','Source was disconnected during synchronization.');
          const batch = candidates.slice(start, start + batchSize);
          // Finish active requests before releasing the session or starting another batch.
          const results = await Promise.allSettled(batch.map(async course => {
            try {
              course.teachers = await client.courseTeachers(session, course.id, options.timeoutMs);
            } catch (error) {
              if (error instanceof MoodleError && (error.httpStatus === 403 || error.httpStatus === 404)) {
                course.teachers = undefined;
                return;
              }
              throw error;
            }
          }));
          const failed = results.find(result => result.status === 'rejected');
          if (failed) throw failed.reason;
        }
        matched = matchCourses(candidates, timetable.registrations, this.id === 'lms');
        if (timetable.registrations.length > 0 && enrolledCount > 0 && matched.size === 0) {
          throw new MoodleError('PARSER_ERROR', 'None of your enrolled portal courses matched your verified VTOP timetable.');
        }
      }
      const events = matched?.size === 0 ? [] : await client.calendar(session, options.timeoutMs);
      const matchedEvents = matched ? events.filter(event => matched.has((event as {course?:{id:number}} | null)?.course?.id ?? 0)) : events;
      const items=parsePersonalCalendar(matchedEvents,this.id,this.host)
        .map(item=>this.id==='vitol'?{...item,sourceEventId:item.sourceEventId!.replace('vitol:',`vitol:${this.host}:`)}:item);
      if(this.session!==session)return failure('AUTH_EXPIRED','Source was disconnected during synchronization.');
      const normalizedEvents=items.map(raw=>{
        const registration = matched?.get(Number(raw.classId?.slice('COURSE-'.length)));
        const rawForNorm = registration && raw.courseCode === 'UNKNOWN'
          ? {...raw, courseCode: registration.courseCode}
          : raw;
        const event = this.id==='lms'?EventNormalizer.normalizeAssignment(rawForNorm,options.studentId,fetchedAt):EventNormalizer.normalizeQuiz(rawForNorm,options.studentId,fetchedAt);
        if (!registration) return event;
        let title = event.title;
        const prevCode = raw.courseCode || event.courseCode;
        if (prevCode !== registration.courseCode) {
          if (title === `${prevCode} Assignment`) title = `${registration.courseCode} Assignment`;
          else if (title === `${prevCode} Quiz`) title = `${registration.courseCode} Quiz`;
          else if (prevCode !== 'UNKNOWN') {
            const escaped = prevCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            title = title.replace(new RegExp(`^${escaped}\\b`, 'i'), registration.courseCode);
          }
        }
        const updated = {...event, ...registration, title, semesterId:timetable?.semesterId};
        return {
          ...updated,
          materialHash: computeMaterialHash({
            title: updated.title,
            startsOn: updated.startsOn,
            startsAt: updated.startsAt,
            endsAt: updated.endsAt,
            reportingAt: updated.reportingAt,
            dueAt: updated.dueAt,
            venue: updated.venue,
            seatLocation: updated.seatLocation,
            seatNo: updated.seatNo,
            slot: updated.slot,
            faculty: updated.faculty,
            submissionUrl: updated.submissionUrl,
            cancellationReason: updated.cancellationReason,
            status: updated.status,
          }),
        };
      });
      this.matchedCourses = matched && [...matched].map(([id, registration]) => ({
        ...registration, url:`https://${this.host}/course/view.php?id=${id}`,
      }));
      this.syncedSemester = timetable?.semesterId;
      if (this.id === 'lms' && matched) this.verifiedAssignmentIds = new Set(normalizedEvents.map(event=>event.sourceEventId));
      this.lastSuccessfulSyncAt=new Date().toISOString();this.lastErrorMessage=undefined;this.lastErrorCode=undefined;this.status='live_synced';this.itemsDetected=items.length;
      return {source:this.id,success:true,items,normalizedEvents,isPartial:false,sourceStatus:'live_synced',connectionMethod:'attended_session',fetchedAt};
    }catch(error){
      const code=error instanceof MoodleError?error.code as ConnectorErrorCode:'PARSER_ERROR';
      const message=error instanceof MoodleError?error.message:'University assessment response could not be verified.';
      if(this.session!==session){
        return {source:this.id,success:false,items:[],normalizedEvents:[],isPartial:false,errorClassification:'AUTH_EXPIRED',errorMessage:'Source session changed during synchronization.',sourceStatus:this.status,connectionMethod:this.session?'attended_session':'unconfigured',fetchedAt};
      }
      if(code==='AUTH_EXPIRED' && this.session===session)this.session=undefined;
      const result=failure(code,message);if(code==='AUTH_EXPIRED'){this.status='auth_required';result.sourceStatus='auth_required';}return result;
    }finally{this.busy=false;}
  }
}
