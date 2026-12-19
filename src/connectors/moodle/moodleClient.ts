import {retryAfterAt} from '../retryAfter.js';
import https from 'node:https';
import { assessmentDetails, calendarLinkDates, moduleSectionTeacher } from './assessmentHtml.js';
import type {IncomingHttpHeaders} from 'node:http';
import {vtopHttpsAgent,isTransientHttpStatus,isTransientNetError,mergeCookies,inputValue} from '../vtop/vtopAuth.js';

export const MOODLE_HOSTS={lms:'lms.vit.ac.in',vitol:'vitolcc.vit.ac.in',vitolcc1:'vitolcc1.vit.ac.in',vitolcc2:'vitolcc2.vit.ac.in'} as const;
export class MoodleError extends Error {
  constructor(public code:string,message:string,readonly upstreamCode?:string, readonly retryAfterAt?:number){super(message);}
}
export interface MoodleSession {cookies:string[];sesskey:string;userId:number;host:string;}
export interface CalendarCoverage {partial:boolean; afterEventId?:number; from?:number;}
export interface MoodleCourse {id: number; fullname: string; shortname: string; idnumber?: string; summary?: string; teachers?: string;}
const fail=(code:string,message:string):never=>{throw new MoodleError(code,message);};
const unavailableMethods = new Set(['invalidrecord','invalidrecordunknown','invalidfunction','servicenotavailable']);

/** One university host per session; credentials and cookies never follow cross-host redirects. */
export class MoodleClient {
  constructor(readonly host:string){
    if(!Object.values(MOODLE_HOSTS).includes(host as any))fail('INVALID_CONFIG','Unsupported university portal.');
  }
  async request(path:string,jar:string[],body?:string,contentType='application/x-www-form-urlencoded',timeout=10000,redirects=0,deadline=Date.now()+timeout):Promise<string>{
    const url=new URL(path,`https://${this.host}/`);
    if(url.protocol!=='https:' || url.hostname!==this.host || url.port || url.username || url.password)
      fail('INVALID_CONFIG','University portal redirected outside its approved host.');
    const idempotent = body === undefined || url.pathname === '/lib/ajax/service.php';
    let response!: {status:number;headers:IncomingHttpHeaders;body:string};
    for (let attempt = 0; ; attempt++) {
      const remaining=deadline-Date.now();
      if(remaining<=0)fail('NETWORK_TIMEOUT','University portal request timed out. Try again.');
      try {
        response=await new Promise<{status:number;headers:IncomingHttpHeaders;body:string}>((resolve,reject)=>{
          let timer:ReturnType<typeof setTimeout>|undefined;
          const stop=()=>{if(timer)clearTimeout(timer);};
          const req=https.request({hostname:this.host,path:url.pathname+url.search,method:body===undefined?'GET':'POST',
            agent:vtopHttpsAgent,rejectUnauthorized:true,timeout:remaining,
            headers:{'User-Agent':'Mozilla/5.0 CATlas/1.0',Accept:'text/html,application/json',Cookie:jar.join('; '),
              ...(body===undefined?{}:{'Content-Type':contentType,'Content-Length':String(Buffer.byteLength(body))})}},res=>{
            const chunks:Buffer[]=[];let size=0;
            res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>4*1024*1024)req.destroy(new Error('RESPONSE_LIMIT'));else chunks.push(chunk);});
            res.on('error',()=>{stop();reject(new MoodleError('NETWORK_TIMEOUT','University response was interrupted.'));});res.on('aborted',()=>{stop();reject(new MoodleError('NETWORK_TIMEOUT','University response was interrupted.'));});
            res.on('end',()=>{stop();resolve({status:res.statusCode||0,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')});});
          });
          timer=setTimeout(()=>req.destroy(new Error('TIMEOUT')),remaining);
          req.once('close',stop);
          req.on('error',error=>{
            stop();
            if(error.message==='RESPONSE_LIMIT'){reject(new MoodleError('PARSER_ERROR','University response exceeded the safe size limit.'));return;}
            const code=(error as NodeJS.ErrnoException).code||'';
            if(['DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','CERT_HAS_EXPIRED','ERR_TLS_CERT_ALTNAME_INVALID'].includes(code)||/certificate|ssl|tls/i.test(error.message||'')){
              reject(new MoodleError('TLS_FAILURE','University portal TLS certificate verification failed.'));
              return;
            }
            reject(Object.assign(new MoodleError('NETWORK_TIMEOUT','University connection failed. Check the network or try again.'),{cause:error}));
          });
          req.on('timeout',()=>req.destroy(new Error('TIMEOUT')));req.end(body);
        });
        if (idempotent && attempt === 0 && isTransientHttpStatus(response.status) && deadline - Date.now() > 350) {
          await new Promise(r => setTimeout(r, 300));
          continue;
        }
        break;
      } catch (err) {
        const transient = isTransientNetError(err) || isTransientNetError((err as Error)?.cause);
        if (idempotent && attempt === 0 && transient && deadline - Date.now() > 350) {
          await new Promise(r => setTimeout(r, 300));
          continue;
        }
        if (err instanceof MoodleError) throw err;
        throw new MoodleError('NETWORK_TIMEOUT','University connection failed. Check the network or try again.');
      }
    }
    jar.splice(0,jar.length,...mergeCookies(jar,response.headers['set-cookie']));
    if([301,302,303,307,308].includes(response.status)){
      if(redirects>=5 || typeof response.headers.location!=='string')fail('PARSER_ERROR','University redirect sequence was not recognized.');
      // Never replay a credential POST through a 307/308 redirect.
      if(body!==undefined && [307,308].includes(response.status))fail('INVALID_CONFIG','University requested an unsupported login redirect.');
      return this.request(new URL(response.headers.location!,url).href,jar,undefined,contentType,timeout,redirects+1,deadline);
    }
    if (response.status===429) throw new MoodleError('RATE_LIMITED','University portal is limiting requests. Wait before retrying.',undefined,retryAfterAt(response.headers['retry-after']));
    if(response.status>=500)fail('UPSTREAM_5XX','University portal is temporarily unavailable.');
    if(response.status===403)fail('ACCESS_DENIED','The university portal denied access to this page.');
    if(response.status===401)fail('AUTH_EXPIRED','The university session requires sign-in.');
    if(response.status===404)fail('ENDPOINT_UNAVAILABLE','This university portal page is temporarily unavailable.');
    if(response.status!==200)fail('PARSER_ERROR',`University portal returned HTTP ${response.status}.`);
    return response.body;
  }
  private identity(html:string){
    if(/name=["']password["']|class=["'][^"']*notloggedin/i.test(html))fail('AUTH_EXPIRED','University returned its login form; no authenticated session was established.');
    const sesskey=/["']sesskey["']\s*:\s*["']([a-zA-Z0-9]+)["']/.exec(html)?.[1];
    let userId=Number(/["']userid["']\s*:\s*["']?(\d+)/i.exec(html)?.[1]);
    if(!Number.isSafeInteger(userId) || userId<=1){
      // Older Moodle versions omit M.cfg.userId. Require one same-host personal
      // profile identity AND an authenticated logout link carrying the current sesskey.
      const profileIds=new Set<number>();let logout=false;
      for(const anchor of html.matchAll(/<a\b[^>]*href=["']([^"']+)["']/gi)){
        let url:URL;try{url=new URL(anchor[1]!.replace(/&amp;/g,'&'),`https://${this.host}/`);}catch{continue;}
        if(url.hostname!==this.host || url.protocol!=='https:')continue;
        const id=url.searchParams.get('id');
        if(url.pathname==='/user/profile.php' && /^\d+$/.test(id||''))profileIds.add(Number(id));
        if(url.pathname==='/login/logout.php' && url.searchParams.get('sesskey')===sesskey)logout=true;
      }
      if(logout && profileIds.size===1)userId=[...profileIds][0]!;
    }
    if(!sesskey || !Number.isSafeInteger(userId) || userId<=1)fail('SESSION_UNVERIFIED','The university session could not be verified. Reconnect this source.');
    return {sesskey:sesskey!,userId};
  }
  async login(username:string,password:string,timeout=20000):Promise<MoodleSession>{
    const deadline=Date.now()+timeout;
    const cookies:string[]=[];
    const html=await this.request('/login/index.php',cookies,undefined,undefined,timeout,0,deadline);
    if(/<input[^>]+name=["'][^"']*(?:captcha|otp)|class=["'][^"']*(?:g-recaptcha|h-captcha)|<div[^>]+data-sitekey/i.test(html))fail('CAPTCHA_REQUIRED','University requires a CAPTCHA or OTP. Complete the official attended challenge; no credentials were submitted.');
    const form=/<form\b[^>]*action=["']([^"']+)["'][^>]*>[\s\S]*?name=["']logintoken["'][\s\S]*?<\/form>/i.exec(html);
    const token=inputValue(form?.[0]||'', ['logintoken']);
    if(!form || !token || !/name=["']username["']/.test(form[0]) || !/name=["']password["']/.test(form[0]))fail('PARSER_ERROR','University student login form was not recognized.');
    const result=await this.request(form![1]!.replace(/&amp;/g,'&'),cookies,new URLSearchParams({logintoken:token!,username,password}).toString(),undefined,timeout,0,deadline);
    // Only recognize fixed university messages; never expose arbitrary HTML or user values.
    if(/invalid login,? please try again|invalid username or password/i.test(result))fail('AUTH_EXPIRED','University rejected the account credentials published in VTOP: invalid login.');
    if(/cookies must be enabled|session has timed out|session error/i.test(result))fail('AUTH_EXPIRED','University could not verify the login cookie session.');
    if(/invalid login token|login token has expired/i.test(result))fail('AUTH_EXPIRED','University rejected the login form token.');
    // UniCC-style flow: use the authenticated response if it already provides
    // the personal identity and session key. Fetch /my/ only if inconclusive.
    let identity: ReturnType<MoodleClient['identity']>;
    try { identity=this.identity(result); }
    catch (error) {
      if (!(error instanceof MoodleError) || error.code !== 'SESSION_UNVERIFIED') throw error;
      identity=this.identity(await this.request('/my/',cookies,undefined,undefined,timeout,0,deadline));
    }
    return {host:this.host,cookies,...identity};
  }
  async enrolledCourses(session: MoodleSession, timeout = 10000): Promise<MoodleCourse[]> {
    if(session.host!==this.host)fail('AUTH_EXPIRED','University session belongs to another portal. Reconnect this source.');
    const deadline=Date.now()+timeout;
    const remaining=()=>{const ms=deadline-Date.now();if(ms<=0)fail('NETWORK_TIMEOUT','University course retrieval timed out.');return ms;};
    const courses: MoodleCourse[] = [];
    const seen=new Set<number>();
    let offset = 0;
    for (let page = 0; page < 10; page++) {
      let data;
      try {
        data = await this.ajax(session, 'course list', 'core_course_get_enrolled_courses_by_timeline_classification',
          {classification:'all', limit:50, offset}, remaining());
      } catch (error) {
        if (offset !== 0 || !(error instanceof MoodleError) || !error.upstreamCode ||
            !unavailableMethods.has(error.upstreamCode)) throw error;
        return this.dashboardCourses(await this.personalDashboard(session,remaining()), error);
      }
      if (!Array.isArray(data?.courses) || (Array.isArray(data.warnings)&&data.warnings.length>0&&courses.length===0&&data.courses.length===0) || data.courses.some((course: MoodleCourse) =>
        !Number.isSafeInteger(course?.id) || course.id <= 0 ||
        typeof course.fullname !== 'string' || typeof course.shortname !== 'string')) {
        fail('PARSER_ERROR','University returned an unrecognized enrolled course list.');
      }
      for(const course of data.courses){
        if(seen.has(course.id))fail('PARSER_ERROR','University enrolled course pagination repeated a course.');
        seen.add(course.id);courses.push(course);
      }
      if (data.courses.length < 50) return courses;
      if (!Number.isSafeInteger(data.nextoffset) || data.nextoffset <= offset) {
        fail('PARSER_ERROR','University enrolled course pagination did not advance.');
      }
      offset = data.nextoffset;
    }
    return fail('PARSER_ERROR','University enrolled course list exceeded the safe request limit.');
  }

  private dashboardCourses(html: string, serviceError: MoodleError): MoodleCourse[] {
    const overview = /<[^>]+\bdata-region=["']courses-view["'][^>]*>/i.exec(html);
    if (!overview) throw serviceError;
    const courses = new Map<number, MoodleCourse>();
    const cards = html.slice(overview.index).split(/<div\b[^>]*class=["'][^"']*\bcourses-view-course-item\b[^"']*["'][^>]*>/i);
    for (const card of cards.slice(1)) {
      const link = /<h4\b[^>]*>\s*<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(card);
      if (!link) fail('PARSER_ERROR','An enrolled course card on the Moodle dashboard could not be verified.');
      let url: URL;
      try { url = new URL(link![1]!.replace(/&amp;/gi, '&'), 'https://' + this.host); }
      catch { return fail('PARSER_ERROR','An enrolled course link on the Moodle dashboard was invalid.'); }
      const id = Number(url.searchParams.get('id'));
      if (url.origin !== 'https://' + this.host || url.username || url.password ||
          url.pathname !== '/course/view.php' || !Number.isSafeInteger(id) || id <= 0) {
        fail('PARSER_ERROR','An enrolled course link on the Moodle dashboard was invalid.');
      }
      const name = link![2]!.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();
      if (!name) fail('PARSER_ERROR','An enrolled course card on the Moodle dashboard was unnamed.');
      courses.set(id, {id, fullname:name, shortname:name});
      if (courses.size > 500) fail('PARSER_ERROR','University enrolled course list exceeded the safe request limit.');
    }
    if (!courses.size) throw serviceError;
    return [...courses.values()];
  }

  async courseTeachers(session: MoodleSession, courseId: number, timeout = 10000) {
    if(session.host!==this.host)fail('AUTH_EXPIRED','University session belongs to another portal. Reconnect this source.');
    const page = await this.request(`/course/info.php?id=${courseId}`, session.cookies, undefined, undefined, timeout);
    if (/name=["']password["']/i.test(page)) fail('AUTH_EXPIRED','University session expired. Sign in again.');
    const teachers = /<ul\b[^>]*class=["'][^"']*\bteachers\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(page)?.[1];
    return teachers?.replace(/\s+/g, ' ').replace(/<\/li\s*>/gi, '\n')
      .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\b(?:Dr|Prof|Mr|Mrs|Ms)(?:\.\s*|\s+)/gi, '');
  }

  private readonly coursePages = new Map<number, string>();

  async activityTeacher(session: MoodleSession, courseId: number, moduleId: string, timeout: number) {
    if (session.host !== this.host) fail('AUTH_EXPIRED','University session belongs to another portal.');
    let html = this.coursePages.get(courseId);
    if (html === undefined) {
      html = await this.request(`/course/view.php?id=${courseId}`,session.cookies,undefined,undefined,timeout);
      // Course pages can be large. Avoid retaining an unbounded set of responses.
      if (this.coursePages.size < 10 && html.length < 512_000) this.coursePages.set(courseId,html);
    }
    return moduleSectionTeacher(html,moduleId);
  }

  private async ajax(session: MoodleSession, resource: 'course list' | 'calendar', methodname: string, args: object, timeout: number) {
    const info=methodname==='core_calendar_get_calendar_monthly_view'?'&info=core_calendar_get_calendar_monthly_view':'';
    const body = await this.request(`/lib/ajax/service.php?sesskey=${encodeURIComponent(session.sesskey)}${info}`, session.cookies,
      JSON.stringify([{index:0,methodname,args}]), 'application/json', timeout);
    let result;
    try { result = JSON.parse(body); } catch {
      if (/name=["']password["']|class=["'][^"']*notloggedin/i.test(body)) fail('AUTH_EXPIRED','University session expired.');
      fail('PARSER_ERROR','University returned an unrecognized data response.');
    }
    if (!Array.isArray(result) || result.length !== 1) fail('PARSER_ERROR','University returned an unrecognized data response.');
    if (result[0]?.error === true) {
      const errorcode = result[0].exception?.errorcode ?? result[0].errorcode;
      // Only surface known Moodle codes. Arbitrary upstream messages may contain private data.
      const safeCodes = ['invalidparameter', 'missingparam', 'nopermissions', 'accessexception',
        'restrictedcontextexception', 'codingerror', 'dmlreadexception'];
      const auth = typeof errorcode === 'string' && /^(?:invalidsesskey|notloggedin|requireloginerror|sessionerror)$/.test(errorcode);
      if (['nopermissions','accessexception','restrictedcontextexception'].includes(errorcode))
        fail('ACCESS_DENIED','The university portal denied access to this resource.');
      if (auth) fail('AUTH_EXPIRED','University session expired. Sign in again.');
      const code = typeof errorcode === 'string' && (unavailableMethods.has(errorcode) || safeCodes.includes(errorcode)) ? errorcode : undefined;
      throw new MoodleError('PARSER_ERROR', 'Moodle rejected the ' + resource + ' request' + (code ? ' (' + code + ').' : '.'), code);
    }
    return result[0]?.data;
  }

  private dashboards = new WeakMap<MoodleSession, string>();

  private async personalDashboard(session: MoodleSession, timeout: number) {
    if(session.host!==this.host)fail('AUTH_EXPIRED','University session belongs to another portal. Reconnect this source.');
    const cached = this.dashboards.get(session);
    if (cached !== undefined) return cached;
    const deadline = Date.now() + timeout;
    let dashboard: string;
    let identity: ReturnType<MoodleClient['identity']>;
    try {
      dashboard = await this.request('/my/',session.cookies,undefined,undefined,timeout,0,deadline);
      identity = this.identity(dashboard);
    } catch (error) {
      if (!(error instanceof MoodleError) || !['ENDPOINT_UNAVAILABLE','SESSION_UNVERIFIED'].includes(error.code)) throw error;
      dashboard = await this.request('/',session.cookies,undefined,undefined,timeout,0,deadline);
      identity = this.identity(dashboard);
    }
    if(identity.userId!==session.userId)fail('AUTH_EXPIRED','University session identity changed. Reconnect this source.');
    session.sesskey=identity.sesskey;
    this.dashboards.set(session,dashboard);
    return dashboard;
  }

  async activity(session:MoodleSession, url:string, activity:'assign'|'quiz', timeout=8000) {
    if(session.host!==this.host)fail('AUTH_EXPIRED','University session belongs to another portal. Reconnect this source.');
    const page = await this.request(url,session.cookies,undefined,undefined,timeout);
    return assessmentDetails(page,this.host,activity);
  }

  readonly calendarLinkDates = new Map<string, string>();
  calendarMonthsIncomplete = false;

  /** Compatibility path for Moodle versions with unavailable calendar AJAX services.
   * Calendar links belong to the authenticated user's own calendar, not a public course search. */
  async htmlCalendar(session:MoodleSession, activity:'assign'|'quiz', timeout=8000) {
    const deadline=Date.now()+timeout;
    const remaining=()=>{const ms=deadline-Date.now();if(ms<=0)fail('NETWORK_TIMEOUT','University calendar retrieval timed out.');return ms;};
    const dashboard = await this.personalDashboard(session,remaining());
    const links=new Set<string>();
    this.calendarLinkDates.clear();
    const recordLinks = (html: string, fallbackMonth?: { year: number; month: number }) => {
      for (const [link, date] of calendarLinkDates(html, this.host, activity, fallbackMonth)) {
        links.add(link);
        if (date && !this.calendarLinkDates.has(link)) this.calendarLinkDates.set(link, date);
      }
    };
    const now=new Date(Date.now()+330*60000);
    let haveCurrentMonth = false;
    this.calendarMonthsIncomplete = false;
    try {
      recordLinks(dashboard, { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 });
      haveCurrentMonth = links.size > 0;
    } catch (error) {
      if (!(error instanceof MoodleError) || error.code !== 'PARSER_ERROR') throw error;
    }
    // UniCC uses the landing page for the current month and the monthly calendar for the next.
    for (const offset of haveCurrentMonth ? [1] : [0, 1]) {
      const month=Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+offset,1,0,0)-330*60000;
      const date=new Date(month+330*60000);
      const fallbackMonth = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
      let html:string;
      try {
        try {
          // UniCC monthly calendar retrieval (MIT). Use the authenticated personal calendar.
          const data=await this.ajax(session,'calendar','core_calendar_get_calendar_monthly_view',
            {year:String(date.getUTCFullYear()),month:String(date.getUTCMonth()+1),courseid:1,day:1,view:'monthblock'},remaining());
          if(typeof data?.html!=='string'||!data.html.trim()) fail('PARSER_ERROR','Monthly calendar HTML missing.');
          html=data.html;
          recordLinks(html, fallbackMonth);
        } catch(error) {
          if(!(error instanceof MoodleError)||!['PARSER_ERROR','ENDPOINT_UNAVAILABLE'].includes(error.code))throw error;
          html=await this.request(`/calendar/view.php?view=month&time=${Math.floor(month/1000)}`,session.cookies,undefined,undefined,remaining());
          recordLinks(html, fallbackMonth);
        }
      } catch(error) {
        // Keep only the month already read. Do not suppress authentication,
        // access denial or rate-limit responses.
        if (!links.size || !(error instanceof MoodleError) || !['NETWORK_TIMEOUT','UPSTREAM_5XX','ENDPOINT_UNAVAILABLE','PARSER_ERROR'].includes(error.code)) throw error;
        this.calendarMonthsIncomplete = true;
        break;
      }
    }
    return [...links];
  }

  async calendar(session:MoodleSession,timeout=10000,timesortfrom=Math.floor(Date.now()/1000)-31*86400,coverage?:CalendarCoverage):Promise<unknown[]>{
    const deadline=Date.now()+timeout;
    const remaining=()=>{const ms=deadline-Date.now();if(ms<=0)fail('NETWORK_TIMEOUT','University calendar retrieval timed out.');return ms;};
    await this.personalDashboard(session, remaining());
    const events:unknown[]=[];const seen=new Set<number>();let aftereventid=coverage?.afterEventId ?? 0;
    if (coverage?.from) timesortfrom=coverage.from;
    for(let page=0;page<10;page++){
      const data=await this.ajax(session,'calendar','core_calendar_get_action_events_by_timesort',{timesortfrom,aftereventid,limitnum:50},remaining());
      if(!data || !Array.isArray(data.events) || (Array.isArray(data.warnings)&&data.warnings.length>0&&events.length===0&&data.events.length===0))fail('PARSER_ERROR','University calendar response was incomplete or unrecognized.');
      for(const event of data.events){
        if(!Number.isSafeInteger(event?.id) || seen.has(event.id))fail('PARSER_ERROR','University calendar pagination contained invalid or repeated records.');
        seen.add(event.id);events.push(event);
      }
      if (data.events.length<50) {
        if (coverage) coverage.afterEventId=undefined;
        return events;
      }
      const last=data.lastid;
      if(!Number.isSafeInteger(last) || last<=0 || last===aftereventid)fail('PARSER_ERROR','University calendar pagination did not advance.');
      aftereventid=last;
    }
    if (coverage) {
      coverage.partial = true;
      coverage.afterEventId = aftereventid;
      coverage.from = timesortfrom;
      return events;
    }
    return fail('PARSER_ERROR','University calendar exceeded the safe request limit.');
  }
}
