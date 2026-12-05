import https from 'node:https';
import type {IncomingHttpHeaders} from 'node:http';
import {VTOP_CA_BUNDLE,mergeCookies} from '../vtop/vtopAuth.js';

export const MOODLE_HOSTS={lms:'lms.vit.ac.in',vitol:'vitolcc.vit.ac.in',vitolcc1:'vitolcc1.vit.ac.in',vitolcc2:'vitolcc2.vit.ac.in'} as const;
export class MoodleError extends Error {
  constructor(
    public code:string,
    message:string,
    readonly upstreamCode?:string,
    readonly httpStatus?:number
  ){super(message);}
}
export interface MoodleSession {cookies:string[];sesskey:string;userId:number;host:string;expiresAt?:string;}
export interface MoodleCourse {id: number; fullname: string; shortname: string; idnumber?: string; summary?: string; teachers?: string;}
const fail=(code:string,message:string,upstreamCode?:string,httpStatus?:number):never=>{throw new MoodleError(code,message,upstreamCode,httpStatus);};
const unavailableMethods = new Set(['invalidrecord','invalidrecordunknown','invalidfunction','servicenotavailable']);
const fallbackMethods = new Set([...unavailableMethods,'nopermissions','accessexception']);

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntity(_: string, entity: string): string {
  if (entity.startsWith('#')) {
    const n = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  }
  return HTML_ENTITIES[entity.toLowerCase()] ?? '';
}

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, decodeEntity);
}

function visibleMarkup(html: string): string {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
}

/** One university host per session; credentials and cookies never follow cross-host redirects. */
export class MoodleClient {
  constructor(readonly host:string){
    if(!Object.values(MOODLE_HOSTS).includes(host as any))fail('INVALID_CONFIG','Unsupported university portal.');
  }
  async request(
    path:string,
    jar:string[],
    body?:string,
    contentType='application/x-www-form-urlencoded',
    timeout=10000,
    redirects=0,
    deadline=Date.now()+timeout
  ):Promise<string>{
    let url:URL;
    try{url=new URL(path,`https://${this.host}/`);}
    catch{throw new MoodleError('PARSER_ERROR','University portal URL was invalid.');}
    if(url.protocol!=='https:' || url.hostname!==this.host || url.port || url.username || url.password)
      throw new MoodleError('INVALID_CONFIG','University portal redirected outside its approved host.');
    const remainingMs=deadline-Date.now();
    if(remainingMs<=0)throw new MoodleError('NETWORK_TIMEOUT','University connection timed out. Check the network or try again.');

    const response=await new Promise<{status:number;headers:IncomingHttpHeaders;body:string}>((resolve,reject)=>{
      let settled=false;
      let timer:ReturnType<typeof setTimeout>|undefined;
      const finish=(fn:()=>void)=>{
        if(settled)return;
        settled=true;
        if(timer)clearTimeout(timer);
        fn();
      };
      const classifyError=(err:unknown):MoodleError=>{
        if(err instanceof MoodleError)return err;
        const nodeErr=err as NodeJS.ErrnoException|undefined;
        const detail=`${nodeErr?.code||''} ${nodeErr?.message||''}`;
        if(nodeErr?.message==='RESPONSE_LIMIT'){
          return new MoodleError('PARSER_ERROR','University portal response exceeded the size limit.');
        }
        if(/CERT|UNABLE_TO_VERIFY|ERR_TLS|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED|HOSTNAME_MISMATCH|SSL|TLS/i.test(detail)){
          return new MoodleError('INVALID_CONFIG','University portal HTTPS certificate could not be verified.');
        }
        if(/TIMEOUT|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(detail)){
          return new MoodleError('NETWORK_TIMEOUT','University connection timed out. Check the network or try again.');
        }
        if(nodeErr?.code==='ECONNREFUSED' || /ECONNREFUSED/i.test(detail)){
          return new MoodleError('UPSTREAM_5XX','University portal refused the connection. Try again later.');
        }
        return new MoodleError('UPSTREAM_5XX','University connection failed. Check the network or try again.');
      };

      const req=https.request({hostname:this.host,path:url.pathname+url.search,method:body===undefined?'GET':'POST',
        ca:VTOP_CA_BUNDLE,rejectUnauthorized:true,timeout:remainingMs,
        headers:{'User-Agent':'Mozilla/5.0 CATalyst/1.0',Accept:'text/html,application/json',Cookie:jar.join('; '),
          ...(body===undefined?{}:{'Content-Type':contentType,'Content-Length':String(Buffer.byteLength(body))})}},res=>{
        const chunks:Buffer[]=[];let size=0;
        res.on('data',(chunk:Buffer)=>{
          size+=chunk.length;
          if(size>4*1024*1024){
            const err=new Error('RESPONSE_LIMIT');
            req.destroy(err);
            finish(()=>reject(classifyError(err)));
          }else{
            chunks.push(chunk);
          }
        });
        res.on('error',err=>finish(()=>reject(classifyError(err))));
        res.on('aborted',()=>finish(()=>reject(classifyError(new Error('ABORTED')))));
        res.on('end',()=>finish(()=>resolve({status:res.statusCode||0,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')})));
      });
      timer=setTimeout(()=>{
        const err=new Error('TIMEOUT');
        req.destroy(err);
        finish(()=>reject(classifyError(err)));
      },remainingMs);
      req.on('error',err=>finish(()=>reject(classifyError(err))));
      req.on('timeout',()=>{
        const err=new Error('TIMEOUT');
        req.destroy(err);
        finish(()=>reject(classifyError(err)));
      });
      req.end(body);
    });
    jar.splice(0,jar.length,...mergeCookies(jar,response.headers['set-cookie']));
    if([301,302,303,307,308].includes(response.status)){
      if(redirects>=5 || typeof response.headers.location!=='string' || !response.headers.location.trim())throw new MoodleError('PARSER_ERROR','University redirect sequence was not recognized.');
      // Never replay a credential POST through a 307/308 redirect.
      if(body!==undefined && [307,308].includes(response.status))throw new MoodleError('INVALID_CONFIG','University requested an unsupported login redirect.');
      let nextUrl:URL;
      try{nextUrl=new URL(response.headers.location,url);}
      catch{throw new MoodleError('PARSER_ERROR','University redirect location was invalid.');}
      if(nextUrl.protocol!=='https:' || nextUrl.hostname!==this.host || nextUrl.port || nextUrl.username || nextUrl.password){
        throw new MoodleError('INVALID_CONFIG','University portal redirected outside its approved host.');
      }
      return this.request(nextUrl.href,jar,undefined,contentType,timeout,redirects+1,deadline);
    }
    if(response.status===429)fail('RATE_LIMITED','University portal is rate limiting requests. Please wait before retrying.',undefined,429);
    if(response.status===408)fail('NETWORK_TIMEOUT','University portal request timed out (HTTP 408).',undefined,408);
    if(response.status>=500)fail('UPSTREAM_5XX',`University portal is temporarily unavailable (HTTP ${response.status}).`,undefined,response.status);
    if(response.status===401)fail('AUTH_EXPIRED','University portal rejected the session (HTTP 401).',undefined,401);
    if(response.status===403)fail('INVALID_CONFIG','University portal denied access to the requested resource (HTTP 403).',undefined,403);
    if(response.status===400 || response.status===404)fail('PARSER_ERROR',`University portal rejected or could not find the resource (HTTP ${response.status}).`,undefined,response.status);
    if(response.status!==200)fail('PARSER_ERROR',`University portal rejected the request (HTTP ${response.status}).`,undefined,response.status);
    return response.body;
  }
  private identity(html:string){
    const uncommented=html.replace(/<!--[\s\S]*?-->/g,' ');
    const visible=visibleMarkup(html);
    if(/name=["']?password["']?|class=["'][^"']*\bnotloggedin\b/i.test(visible))fail('AUTH_EXPIRED','University returned its login form; no authenticated session was established.');
    const sesskey=/["']sesskey["']\s*:\s*["']([a-zA-Z0-9]+)["']/.exec(uncommented)?.[1]
      || /<input\b(?=[^>]*\bname=["']?sesskey["']?)(?=[^>]*\bvalue=["']([a-zA-Z0-9]+)["'])[^>]*>/i.exec(visible)?.[1];
    let userId=Number(/["']userid["']\s*:\s*["']?(\d+)/i.exec(uncommented)?.[1]);
    if(!Number.isSafeInteger(userId) || userId<=1){
      // Older Moodle versions omit M.cfg.userId. Verify an authenticated logout control
      // and resolve the user's own profile ID from user-menu/data-userid or a unique profile link.
      const profileIds=new Set<number>();
      const userMenuIds=new Set<number>();
      let logout=false;
      for(const anchor of visible.matchAll(/<a\b([^>]*)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi)){
        const attrs=`${anchor[1]||''} ${anchor[3]||''}`;
        let url:URL;try{url=new URL(anchor[2]!.replace(/&amp;/gi,'&'),`https://${this.host}/`);}catch{continue;}
        if(url.hostname!==this.host || url.protocol!=='https:')continue;
        const id=url.searchParams.get('id');
        if(url.pathname==='/user/profile.php' && /^\d+$/.test(id||'')){
          const num=Number(id);
          profileIds.add(num);
          if(/data-title=["']profile["']|\busermenu\b|\buserbutton\b/i.test(attrs))userMenuIds.add(num);
        }
        if(/\/login\/logout\.php$/i.test(url.pathname)){
          const linkKey=url.searchParams.get('sesskey');
          if(linkKey===sesskey || (!url.searchParams.has('sesskey') && (/\blog\s*out\b/i.test(anchor[4]||'') || /data-action=["']logout["']/i.test(attrs)))){
            logout=true;
          }
        }
      }
      if(!logout){
        for(const form of visible.match(/<form\b[^>]*>[\s\S]*?<\/form>/gi)||[]){
          const rawAction=/^<form\b[^>]*\baction=["']([^"']+)["']/i.exec(form)?.[1]?.replace(/&amp;/gi,'&');
          if(!rawAction)continue;
          let url:URL;try{url=new URL(rawAction,`https://${this.host}/`);}catch{continue;}
          if(url.hostname===this.host && url.protocol==='https:' && /\/login\/logout\.php$/i.test(url.pathname)){
            const formSesskey=/<input\b(?=[^>]*\bname=["']?sesskey["']?)(?=[^>]*\bvalue=["']([^"']+)["'])[^>]*>/i.exec(form)?.[1];
            if(!formSesskey || formSesskey===sesskey)logout=true;
          }
        }
      }
      for(const match of visible.matchAll(/<(?:div|nav|span|a|button)[^>]*\b(?:class=["'][^"']*\b(?:usermenu|userbutton|logininfo)\b[^"']*["']|id=["'][^"']*(?:user-menu|usermenu|nav-notification-popover)[^"']*["'])[^>]*data-userid=["'](\d+)["']/gi)){
        const num=Number(match[1]);
        if(Number.isSafeInteger(num) && num>1)userMenuIds.add(num);
      }
      for(const match of visible.matchAll(/<[^>]*\b(?:class=["'][^"']*\b(?:usermenu|userbutton|logininfo)\b[^"']*["']|data-region=["']usermenu["'])[^>]*>[\s\S]{0,1500}?href=["']([^"']*\/user\/profile\.php\?[^"']+)["']/gi)){
        let url:URL;try{url=new URL(match[1]!.replace(/&amp;/gi,'&'),`https://${this.host}/`);}catch{continue;}
        const id=url.searchParams.get('id');
        if(url.hostname===this.host && url.pathname==='/user/profile.php' && /^\d+$/.test(id||''))userMenuIds.add(Number(id));
      }
      if(logout){
        if(userMenuIds.size===1)userId=[...userMenuIds][0]!;
        else if(profileIds.size===1)userId=[...profileIds][0]!;
      }
    }
    if(!sesskey || !Number.isSafeInteger(userId) || userId<=1)fail('AUTH_EXPIRED','University did not verify a personal authenticated session.');
    return {sesskey:sesskey!,userId};
  }
  async login(username:string,password:string):Promise<MoodleSession>{
    const cookies:string[]=[];
    const html=await this.request('/login/index.php',cookies);
    const visibleHtml=visibleMarkup(html);
    if(/g-recaptcha|h-captcha|name=["'][^"']*(?:captcha|otp)/i.test(visibleHtml))fail('CAPTCHA_REQUIRED','University requires a CAPTCHA or OTP. Complete the official attended challenge; no credentials were submitted.');
    const forms=visibleHtml.match(/<form\b[^>]*>[\s\S]*?<\/form>/gi)||[];
    const form=forms.find(f=>
      /<input\b[^>]*\bname\s*=\s*(?:"username"|'username'|username\b)/i.test(f) &&
      /<input\b[^>]*\bname\s*=\s*(?:"password"|'password'|password\b)/i.test(f)
    );
    if(!form)throw new MoodleError('PARSER_ERROR','University student login form was not recognized.');
    const openTag=/^<form\b([^>]*)>/i.exec(form)?.[1]||'';
    const actionAttr=/\baction\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(openTag);
    const rawAction=(actionAttr?.[1]??actionAttr?.[2]??actionAttr?.[3]??'').replace(/&amp;/gi,'&').trim();
    const action=rawAction||'/login/index.php';
    const tokenInput=(form.match(/<input\b[^>]*>/gi)||[]).find(tag=>/\bname\s*=\s*(?:"logintoken"|'logintoken'|logintoken\b)/i.test(tag));
    const tokenMatch=tokenInput?/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tokenInput):null;
    const token=tokenMatch?(tokenMatch[1]??tokenMatch[2]??tokenMatch[3]??''):undefined;
    const params=new URLSearchParams();
    if(token!==undefined)params.set('logintoken',token);
    params.set('username',username);
    params.set('password',password);
    const result=await this.request(action,cookies,params.toString());
    const visibleResult=visibleMarkup(result);
    // Only recognize fixed university messages; never expose arbitrary HTML or user values.
    if(/invalid login,? please try again|invalid username or password/i.test(visibleResult))fail('AUTH_EXPIRED','University rejected the account credentials published in VTOP: invalid login.');
    if(/cookies must be enabled|session has timed out|session error/i.test(visibleResult))fail('AUTH_EXPIRED','University could not verify the login cookie session.');
    if(/invalid login token|login token has expired/i.test(visibleResult))fail('AUTH_EXPIRED','University rejected the login form token.');
    // HTTP 200 or a redirect alone never proves login. Verify the protected personal dashboard.
    const identity=this.identity(await this.request('/my/',cookies));
    return {host:this.host,cookies,...identity};
  }
  async enrolledCourses(session: MoodleSession, timeout = 10000): Promise<MoodleCourse[]> {
    const dashboard = await this.personalDashboard(session, timeout);
    const courses: MoodleCourse[] = [];
    let offset = 0;
    for (let page = 0; page < 10; page++) {
      let data;
      try {
        data = await this.ajax(session, 'course list', 'core_course_get_enrolled_courses_by_timeline_classification',
          {classification:'all', limit:50, offset}, timeout);
      } catch (error) {
        if (offset !== 0 || !(error instanceof MoodleError) || !error.upstreamCode ||
            !fallbackMethods.has(error.upstreamCode)) throw error;
        return this.dashboardCourses(dashboard, error);
      }
      if (!Array.isArray(data?.courses) || data.courses.some((course: MoodleCourse) =>
        !Number.isSafeInteger(course?.id) || course.id <= 0 ||
        typeof course.fullname !== 'string' || typeof course.shortname !== 'string')) {
        fail('PARSER_ERROR','University returned an unrecognized enrolled course list.');
      }
      courses.push(...data.courses);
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
      const name = decodeHtmlEntities(link![2]!.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (!name) fail('PARSER_ERROR','An enrolled course card on the Moodle dashboard was unnamed.');
      courses.set(id, {id, fullname:name, shortname:name});
      if (courses.size > 500) fail('PARSER_ERROR','University enrolled course list exceeded the safe request limit.');
    }
    if (!courses.size) throw serviceError;
    return [...courses.values()];
  }

  async courseTeachers(session: MoodleSession, courseId: number, timeout = 10000) {
    const page = await this.request(`/course/info.php?id=${courseId}`, session.cookies, undefined, undefined, timeout);
    if (/name=["']?password["']?/i.test(visibleMarkup(page))) fail('AUTH_EXPIRED','University session expired. Sign in again.');
    const teachers = /<ul\b[^>]*class=["'][^"']*\bteachers\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(page)?.[1];
    if (!teachers) return undefined;
    return decodeHtmlEntities(
      teachers
        .replace(/<\/li\s*>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]*>/g, ' ')
    )
      .split('\n')
      .map(line => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  private async ajax(session: MoodleSession, resource: 'course list' | 'calendar', methodname: string, args: object, timeout: number) {
    const body = await this.request(`/lib/ajax/service.php?sesskey=${encodeURIComponent(session.sesskey)}`, session.cookies,
      JSON.stringify([{index:0,methodname,args}]), 'application/json', timeout);
    let result;
    try { result = JSON.parse(body); } catch { fail('PARSER_ERROR','University returned an unrecognized data response.'); }
    if (!Array.isArray(result) || result.length !== 1) fail('PARSER_ERROR','University returned an unrecognized data response.');
    if (result[0]?.error === true) {
      const errorcode = result[0].exception?.errorcode ?? result[0].errorcode;
      // Only surface known Moodle codes. Arbitrary upstream messages may contain private data.
      const safeCodes = ['invalidparameter', 'missingparam', 'nopermissions', 'accessexception',
        'restrictedcontextexception', 'codingerror', 'dmlreadexception'];
      const auth = typeof errorcode === 'string' && /^(?:invalidsesskey|notloggedin|requireloginerror|sessionerror)$/.test(errorcode);
      if (auth) fail('AUTH_EXPIRED','University session expired. Sign in again.');
      const code = typeof errorcode === 'string' && (unavailableMethods.has(errorcode) || safeCodes.includes(errorcode)) ? errorcode : undefined;
      throw new MoodleError('PARSER_ERROR', 'Moodle rejected the ' + resource + ' request' + (code ? ' (' + code + ').' : '.'), code);
    }
    return result[0]?.data;
  }

  private async personalDashboard(session: MoodleSession, timeout: number) {
    const dashboard = await this.request('/my/',session.cookies,undefined,undefined,timeout);
    const identity=this.identity(dashboard);
    if(identity.userId!==session.userId)fail('AUTH_EXPIRED','University session identity changed. Reconnect this source.');
    session.sesskey=identity.sesskey;
    return dashboard;
  }

  private async fetchMonthlyView(session: MoodleSession, year: number, month: number, timeout: number): Promise<unknown[]> {
    const data = await this.ajax(session, 'calendar', 'core_calendar_get_calendar_monthly_view', {year, month}, timeout);
    if (!data || !Array.isArray(data.weeks)) {
      fail('PARSER_ERROR', 'University monthly calendar response was incomplete or unrecognized.');
    }
    const events: unknown[] = [];
    for (const week of data.weeks) {
      if (!week || !Array.isArray(week.days)) continue;
      for (const day of week.days) {
        if (!day || !Array.isArray(day.events)) continue;
        for (const event of day.events) events.push(event);
      }
    }
    return events;
  }

  private async monthlyCalendarRange(session: MoodleSession, timesortfrom: number, timeout: number): Promise<unknown[]> {
    const startMs = Math.max(timesortfrom, Math.floor(Date.now() / 1000) - 31 * 86400) * 1000;
    const endMs = Date.now() + 60 * 86400 * 1000;
    const cursor = new Date(startMs);
    cursor.setUTCDate(1);
    const months: Array<{year: number; month: number}> = [];
    while (cursor.getTime() <= endMs && months.length < 4) {
      months.push({year: cursor.getUTCFullYear(), month: cursor.getUTCMonth() + 1});
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    const events: unknown[] = [];
    const seen = new Set<number>();
    for (const {year, month} of months) {
      for (const event of await this.fetchMonthlyView(session, year, month, timeout)) {
        const id = (event as {id?: unknown} | null)?.id;
        if (!Number.isSafeInteger(id) || seen.has(id as number)) continue;
        seen.add(id as number);
        events.push(event);
      }
    }
    return events;
  }

  async monthlyCalendar(session: MoodleSession, year: number, month: number, timeout = 10000): Promise<unknown[]> {
    await this.personalDashboard(session, timeout);
    return this.fetchMonthlyView(session, year, month, timeout);
  }

  async calendar(
    session:MoodleSession,
    timeout=10000,
    timesortfrom=Math.floor(Date.now()/1000)-31*86400,
    options?:{includeMonthly?:boolean}
  ):Promise<unknown[]>{
    await this.personalDashboard(session, timeout);
    const events:unknown[]=[];const seen=new Set<number>();let aftereventid=0;
    let usedFallback=false;
    for(let page=0;page<100;page++){
      let data;
      try{
        data=await this.ajax(session,'calendar','core_calendar_get_action_events_by_timesort',{timesortfrom,aftereventid,limitnum:50},timeout);
      }catch(error){
        if(page===0 && error instanceof MoodleError && error.upstreamCode && fallbackMethods.has(error.upstreamCode)){
          usedFallback=true;
          return this.monthlyCalendarRange(session,timesortfrom,timeout);
        }
        throw error;
      }
      if(!data || !Array.isArray(data.events))fail('PARSER_ERROR','University calendar response was incomplete or unrecognized.');
      for(const event of data.events){
        if(!Number.isSafeInteger(event?.id) || seen.has(event.id))fail('PARSER_ERROR','University calendar pagination contained invalid or repeated records.');
        seen.add(event.id);events.push(event);
      }
      if(data.events.length<50){
        if(options?.includeMonthly && !usedFallback){
          for(const monthlyEvent of await this.monthlyCalendarRange(session,timesortfrom,timeout)){
            const id=(monthlyEvent as {id?:unknown}|null)?.id;
            if(Number.isSafeInteger(id) && !seen.has(id as number)){
              seen.add(id as number);
              events.push(monthlyEvent);
            }
          }
        }
        return events;
      }
      const last=data.lastid;
      if(!Number.isSafeInteger(last) || last<=0 || last===aftereventid)fail('PARSER_ERROR','University calendar pagination did not advance.');
      aftereventid=last;
    }
    return fail('PARSER_ERROR','University calendar exceeded the safe request limit. No records were changed.');
  }
}
