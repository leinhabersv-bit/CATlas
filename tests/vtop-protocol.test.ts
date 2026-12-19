import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {authenticateVtop, initVtopSession, sessionMap, makeHttpsRequest, mergeCookies, vtopHttpsAgent} from '../src/connectors/vtop/vtopAuth.js';
import {VtopParser} from '../src/connectors/vtop/vtopParser.js';
import {VtopConnector} from '../src/connectors/vtop/vtopConnector.js';

type Reply = {status?:number; headers?:Record<string,unknown>; body?:string};
function upstream(replies: Reply[]) {
  const requests: Array<{options:any; body:string}> = [];
  vi.spyOn(https,'request').mockImplementation(((options:any, callback:any) => {
    const request = new EventEmitter() as any;
    let body=''; request.write=(data:string)=>{body+=data;};
    request.destroy=vi.fn();
    request.end=()=>{
      requests.push({options,body});
      const reply=replies.shift();
      if (!reply) throw new Error('Unexpected upstream request');
      const response=new EventEmitter() as any;
      response.statusCode=reply.status || 200; response.headers=reply.headers || {};
      callback(response); if (reply.body) response.emit('data',Buffer.from(reply.body)); response.emit('end');
    };
    return request;
  }) as any);
  return requests;
}
const protectedPage='<input id="authorizedID" value="server-issued-id"><input name="_csrf" value="rotated-csrf"><a>Sign out</a>';
function rememberSemester(connector: VtopConnector, id: string) {
  const state = connector.exportState();
  connector.restoreState({...state,report:{...state.report,semesters:[{id,label:'Synthetic semester'}]}});
}
const table=(rows:string)=>`<table class="customTable"><tr><th>Course Code</th><th>Course Title</th><th>Class ID</th><th>Exam Date</th><th>Exam Time</th><th>Reporting Time</th><th>Notice</th></tr>${rows}</table>`;
const row=(date='12-Dec-2026', notice='')=>`<tr><td>TEST1001</td><td>Synthetic Course</td><td>CH0001</td><td>${date}</td><td>02:00 PM - 05:00 PM</td><td>01:30 PM</td><td>${notice}</td></tr>`;

beforeEach(()=>sessionMap.clear());
afterEach(()=>{vi.restoreAllMocks();sessionMap.clear();});

describe('Attended VTOP protocol, synthetic upstream only',()=>{
  it('uses the student form, rotates cookies and uses its current CSRF without solving CAPTCHA',async()=>{
    const requests=upstream([
      {headers:{'set-cookie':['JSESSIONID=initial; Path=/vtop']},body:'<form id="stdForm"><input name="_csrf" value="initial-csrf"></form>'},
      {status:302,headers:{location:'/vtop/login','set-cookie':['JSESSIONID=student; Path=/vtop']}},
      {body:'<form action="/vtop/login"><input name="_csrf" value="form-csrf"><input name="username"><input name="password"><input name="captchaStr"><div id="captchaBlock"><img src="data:image/png;base64,c3ludGhldGlj"></div></form>'},
    ]);
    const result=await initVtopSession();
    expect(requests.map(r=>r.options.path)).toEqual(['/vtop/login','/vtop/prelogin/setup','/vtop/login']);
    expect(new URLSearchParams(requests[1]!.body).get('flag')).toBe('VTOP');
    expect(sessionMap.get(result.sessionId)?.csrf).toBe('form-csrf');
    expect(sessionMap.get(result.sessionId)?.cookies).toEqual(['JSESSIONID=student']);
    expect(requests.every(r=>r.options.rejectUnauthorized === true)).toBe(true);
  });

  it('stops on restricted upstream access without submitting a prelogin request',async()=>{
    const requests=upstream([{status:403,body:'Restricted'}]);
    await expect(initVtopSession()).rejects.toThrow('VTOP_ACCESS_RESTRICTED');
    expect(requests.map(r=>r.options.path)).toEqual(['/vtop/login']);
  });

  it('retains login cookies across the initial redirect',async()=>{
    const requests=upstream([
      {status:302,headers:{location:'/vtop/login?entry=student','set-cookie':['JSESSIONID=redirect; Path=/vtop']}},
      {body:'<form><input name="_csrf" value="initial-csrf"></form>'},
      {body:'<form action="/vtop/login"><input name="_csrf" value="student-csrf"><input name="username"><input name="password"><input name="captchaStr"><img src="data:image/png;base64,c3ludGhldGlj"></form>'},
    ]);
    const result=await initVtopSession();
    expect(requests[1]!.options.headers.Cookie).toBe('JSESSIONID=redirect');
    expect(sessionMap.get(result.sessionId)?.csrf).toBe('student-csrf');
  });

  it('rejects HTTP 200 containing the public login form',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
    upstream([{body:'<form><input name="username"><input name="password"></form>'},
      {body:'<form><input name="username"><input name="password"></form>'}]);
    expect((await authenticateVtop('attempt','SYNTHETIC','password','MANUAL')).success).toBe(false);
    expect(sessionMap.has('attempt')).toBe(false);
  });

  it('preserves the exact password and reuses a conclusive authenticated landing page',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=prelogin'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([
      {status:302,headers:{location:'/vtop/open/page','set-cookie':['JSESSIONID=authenticated; Path=/vtop']}},
      {body:protectedPage},
    ]);
    const result=await authenticateVtop('attempt','SYNTHETIC',' password with spaces ','MANUAL');
    expect(new URLSearchParams(requests[0]!.body).get('password')).toBe(' password with spaces ');
    expect(requests.filter(r=>r.options.path==='/vtop/open/page')).toHaveLength(1);
    expect(requests.filter(r=>r.options.path==='/vtop/content')).toHaveLength(0);
    expect(requests[1]!.options.headers.Cookie).toBe('JSESSIONID=authenticated');
    expect(result.success).toBe(true);
    expect(result.authorizedID).toBe('server-issued-id');
    expect(result.csrf).toBe('rotated-csrf');
  });

  it('verifies the second official page when the first is only an application shell',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=prelogin'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([
      {body:'<main>Loading student workspace</main>'},
      {headers:{'set-cookie':['JSESSIONID=rotated; Path=/vtop']},body:'<main>Loading student workspace</main>'},
      {body:protectedPage},
    ]);
    const result=await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL');
    expect(result).toMatchObject({success:true,authorizedID:'server-issued-id',csrf:'rotated-csrf'});
    expect(requests.map(r=>r.options.path)).toEqual(['/vtop/login','/vtop/open/page','/vtop/content']);
    expect(requests[2]!.options.headers.Cookie).toBe('JSESSIONID=rotated');
    expect(requests.filter(r=>r.options.method==='POST')).toHaveLength(1);
  });

  it('does not try the alternate official page when access is denied',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=prelogin'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([
      {body:'<main>Loading student workspace</main>'},
      {body:'<main>Access denied</main>'},
    ]);
    expect((await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL')).success).toBe(false);
    expect(requests.map(r=>r.options.path)).toEqual(['/vtop/login','/vtop/open/page']);
  });

  it('uses a fresh attempt for one opted-in CAPTCHA retry and never loops',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([{body:'<p>Invalid Captcha</p>'},{body:'<p>Invalid Captcha</p>'}]);
    const retry=vi.fn(async()=>{
      sessionMap.set('fresh',{cookies:['JSESSIONID=fresh'],csrf:'new-csrf',createdAt:Date.now()});
      return {sessionId:'fresh',captcha:'ABC234'};
    });
    const result=await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL',undefined,retry);
    expect(result).toMatchObject({success:false,error:'INVALID_CAPTCHA'});
    expect(retry).toHaveBeenCalledTimes(1);
    expect(requests.filter(r=>r.options.method==='POST')).toHaveLength(2);
    expect(sessionMap.has('fresh')).toBe(false);
  });

  it('can complete sign-in after a single explicitly accepted CAPTCHA retry',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([{body:'<p>Invalid Captcha</p>'},{body:protectedPage}]);
    const retry=vi.fn(async()=>{
      sessionMap.set('fresh',{cookies:['JSESSIONID=fresh'],csrf:'new-csrf',createdAt:Date.now()});
      return {sessionId:'fresh',captcha:'ABC234'};
    });
    expect(await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL',undefined,retry)).toMatchObject({success:true,authorizedID:'server-issued-id'});
    expect(requests.filter(r=>r.options.method==='POST')).toHaveLength(2);
  });

  it('does not retry a rejected password or rate limit',async()=>{
    for(const reply of [{body:'<p>Invalid Password</p>'},{status:429,body:'<p>Invalid Captcha</p>'}]){
      sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
      upstream([reply]);
      const retry=vi.fn();
      expect((await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL',undefined,retry)).success).toBe(false);
      expect(retry).not.toHaveBeenCalled();
    }
  });

  it('rejects wrong credentials even when the upstream returns HTTP 200',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
    upstream([{body:'<p>Invalid Login ID / Password</p>'}]);
    expect((await authenticateVtop('attempt','SYNTHETIC','wrong','MANUAL')).error).toBe('INVALID_CREDENTIALS');
  });

  it('ignores hidden credential errors when VTOP returns a verified session',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=prelogin'],csrf:'csrf',createdAt:Date.now()});
    upstream([{status:302,headers:{location:'/vtop/open/page'}},
      {body:'<div hidden>Invalid Password</div><div style="display:none">Invalid credentials</div>'},
      {body:protectedPage}]);
    expect((await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL')).success).toBe(true);
  });

  it('does not blame credentials when VTOP redirects back to sign-in without a rejection',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([{status:303,headers:{location:'login/error'}},
      {body:'<p>Try again.</p><script>const errors=["Invalid Password"];</script>'}]);
    expect(await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL')).toMatchObject({
      success:false,error:'AUTH_FAILED',
    });
    expect(requests.map(item=>[item.options.method,item.options.path])).toEqual([
      ['POST','/vtop/login'],['GET','/vtop/login/error'],
    ]);
  });

  it('distinguishes an extra verification page returned after submitting credentials',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([{status:302,headers:{location:'/vtop/login'}},
      {body:'<form><input name = "username"><input name="password"><div class="g-recaptcha"></div></form>'}]);
    expect(await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL')).toMatchObject({
      success:false,error:'VTOP_INTERACTIVE_CHALLENGE',
    });
    expect(requests.filter(item=>item.options.method==='POST')).toHaveLength(1);
  });

  it('accepts a verified protected page with an unrelated password field',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=prelogin'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([
      {status:302,headers:{location:'/vtop/open/page','set-cookie':['JSESSIONID=verified']}},
      {body:'<script>const message = "Invalid credentials";</script>'},
      {body:protectedPage+'<form><input name="password"></form>'},
    ]);
    expect(await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL')).toMatchObject({
      success:true,authorizedID:'server-issued-id',csrf:'rotated-csrf',
    });
    expect(requests.at(-1)?.options.path).toBe('/vtop/open/page');
  });

  it('never forwards cookies to a foreign host, HTTP, or a URL with userinfo',async()=>{
    const spy=vi.spyOn(https,'request');
    for (const url of ['https://example.com/vtop/login','http://vtopcc.vit.ac.in/vtop/login','https://user@vtopcc.vit.ac.in/vtop/login']) {
      await expect(makeHttpsRequest(url,{headers:{Cookie:'JSESSIONID=synthetic'}})).rejects.toThrow('VTOP_REDIRECT_REJECTED');
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('honors explicit upstream cookie deletion',()=>{
    expect(mergeCookies(['JSESSIONID=old','SERVERID=node'],['JSESSIONID=; Max-Age=0; Path=/vtop'])).toEqual(['SERVERID=node']);
  });

  it('uses UniCC direct timetable and exam calls without loading any menu',async()=>{
    const requests=upstream([
      {headers:{'set-cookie':['JSESSIONID=rotated']},body:'<input name="_csrf" value="rotated-csrf"><table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table><script>const err="Session expired";</script>'},
      {body:table(row())+'<div hidden>Session expired</div>'},
    ]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    rememberSemester(connector,'CH20262705');
    const result=await connector.sync({studentId:'SYNTHETIC',directSemesterId:'CH20262705'});
    expect(result.success).toBe(true);
    expect(requests.map(r=>r.options.path)).toEqual(['/vtop/processViewTimeTable','/vtop/examinations/doSearchExamScheduleForStudent']);
    expect(requests[1]!.options.headers.Cookie).toBe('JSESSIONID=rotated');
    expect(new URLSearchParams(requests[1]!.body).get('_csrf')).toBe('rotated-csrf');
    expect(result.normalizedEvents[0]?.semesterId).toBe('CH20262705');
  });
  it('keeps a personal exam schedule when a closed modal contains sign-in markup',()=>{
    const modal='<div class="modal fade"><form><input name="username"><input name="password"></form>Session expired</div>';
    expect(VtopParser.parseExamHtml(table(row())+modal).success).toBe(true);
    expect(VtopParser.parseExamHtml(table(row())+modal.replace('modal fade','modal show')).success).toBe(false);
  });
  it('rejects a visible session expiry even when a schedule table exists',()=>{
    expect(VtopParser.parseExamHtml(table(row())+'<div>Session expired</div>').success).toBe(false);
  });
  it('falls back to personal semester discovery if the configured candidate has no verified timetable',async()=>{
    const semester='CH20262701',options='<select id="semesterSubId"><option value="'+semester+'">Fall Semester 2026-27</option></select>';
    const timetable='<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>';
    const requests=upstream([{body:'<p>No timetable available</p>'},{body:options},{body:options},{body:timetable},{body:'<p>Exam menu</p>'},{body:table(row())}]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    rememberSemester(connector,'CH20262705');
    const result=await connector.sync({studentId:'SYNTHETIC',directSemesterId:'CH20262705'});
    expect(result.success).toBe(true);expect(result.normalizedEvents[0]?.semesterId).toBe(semester);expect(requests).toHaveLength(6);
  });
  it('rejects a different upstream identity without attempting discovery',async()=>{
    const requests=upstream([{body:'<input id="authorizedID" value="different-id"><input name="_csrf" value="csrf">'}]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    rememberSemester(connector,'CH20262705');
    expect(await connector.sync({studentId:'SYNTHETIC',directSemesterId:'CH20262705'})).toMatchObject({success:false,errorClassification:'AUTH_EXPIRED'});
    expect(requests).toHaveLength(1);
  });
  it('stops direct retrieval on an actual login redirect',async()=>{
    const requests=upstream([{status:302,headers:{location:'/vtop/login'}}]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    rememberSemester(connector,'CH20262705');
    expect(await connector.sync({studentId:'SYNTHETIC',directSemesterId:'CH20262705'})).toMatchObject({success:false,errorClassification:'AUTH_EXPIRED'});
    expect(requests).toHaveLength(1);
  });
  it('discovers only authenticated semester options and continues rotated cookies/CSRF',async()=>{
    const requests=upstream([
      {body:'<select id="semesterSubId"><option value="CH20262701">Fall Semester 2026-27</option></select>'},
      {headers:{'set-cookie':['JSESSIONID=rotated']},body:'<input name="_csrf" value="new-csrf"><select id="semesterSubId"><option value="">Select</option><option value="CH20262726">Fall Semester (Industry) 2026-27</option><option value="CH20262701">Fall Semester 2026-27</option></select>'},
      {body:'<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>'},
      {body:'<p>Exam menu</p>'},
      {body:table(row())},
    ]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.success).toBe(true);
    expect(requests[0]!.options.path).toBe('/vtop/academics/common/StudentTimeTableChn');
    expect(requests[1]!.options.path).toBe('/vtop/examinations/StudExamSchedule');
    expect(requests[4]!.options.headers.Cookie).toBe('JSESSIONID=rotated');
    expect(new URLSearchParams(requests[4]!.body).get('_csrf')).toBe('new-csrf');
    expect(new URLSearchParams(requests[4]!.body).get('authorizedID')).toBe('server-id');
    expect(new URLSearchParams(requests[4]!.body).get('semesterSubId')).toBe('CH20262701');
    expect(result.normalizedEvents[0]?.semesterId).toBe('CH20262701');
  });

  it('reports the failed VTOP page and status without exposing the upstream response', async () => {
    upstream([{status: 502, body: '<p>private diagnostic</p>'}, {status: 502, body: '<p>private diagnostic</p>'}, {status: 403, body: '<p>private diagnostic</p>'}]);
    const connector = new VtopConnector();
    connector.setSession({source:'vtop', authorizedId:'server-id', csrfToken:'csrf', cookies:'JSESSIONID=old', createdAt:new Date().toISOString()});

    const result = await connector.sync({studentId:'SYNTHETIC'});
    expect(result).toMatchObject({
      success: false, errorClassification: 'UPSTREAM_5XX',
      errorMessage: 'VTOP is temporarily unavailable. Saved academic data is still available.',
      normalizedEvents: [],
    });
    await expect(connector.fetchPortalAccount('lms')).rejects.toMatchObject({
      code: 'ACCESS_DENIED', message: 'VTOP denied access to this page.',
    });
    expect(connector.getSession()?.cookies).toBe('JSESSIONID=old');
  });

  it('recovers a timetable 404 by refreshing the verified VTOP session once',async()=>{
    const semesters='<select id="semesterSubId"><option value="CH20262701">Fall</option></select>';
    const requests=upstream([
      {status:404},
      {body:protectedPage,headers:{'set-cookie':['JSESSIONID=refreshed']}},
      {body:semesters},
      {body:semesters},
      {body:'<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>'},
      {body:'<p>Exam menu</p>'},
      {body:table(row())},
    ]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'old-csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    expect((await connector.sync({studentId:'SYNTHETIC'})).normalizedEvents).toHaveLength(1);
    expect(requests[1]!.options.path).toBe('/vtop/open/page');
    expect(requests[2]!.options.path).toBe(requests[0]!.options.path);
    expect(requests[2]!.options.headers.Cookie).toBe('JSESSIONID=refreshed');
    expect(new URLSearchParams(requests[2]!.body).get('_csrf')).toBe('rotated-csrf');
  });

  it('falls back to an authenticated exam semester candidate but still verifies the personal timetable',async()=>{
    const semesters='<select id="semesterSubId"><option value="CH20262701">Fall</option></select>';
    const requests=upstream([
      {status:404},{body:protectedPage},{status:404},
      {body:semesters},
      {body:'<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>'},
      {body:'<p>Exam menu</p>'},{body:table(row())},
    ]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'old-csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.success).toBe(true);
    expect(requests[4]!.options.path).toBe('/vtop/processViewTimeTable');
    expect(connector.getVerifiedTimetable()?.semesterId).toBe('CH20262701');
  });

  it('recovers the saved semester through the personal endpoints after inconclusive menu verification',async()=>{
    const c=new VtopConnector();
    c.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    const semester='CH20262701';
    const state=c.exportState();
    c.restoreState({...state,timetableVerified:true,registrations:[{classId:'OLD',courseCode:'TEST1001'}],report:{...state.report,semesterId:semester}});
    const requests=upstream([{status:404},{status:404},{status:404},
      {body:'<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>'},
      {body:table(row())}]);
    const result=await c.sync({studentId:'SYNTHETIC'});
    expect(result).toMatchObject({success:true,isPartial:true,normalizedEvents:[{classId:'CH0001',semesterId:semester}]});
    expect(requests.slice(-2).map(r=>r.options.path)).toEqual(['/vtop/processViewTimeTable','/vtop/examinations/doSearchExamScheduleForStudent']);
    expect(c.getStatusReport().lastErrorMessage).toContain('could not confirm the current semester');
  });
  it('retains the VTOP session when an upstream error page contains expiry text',async()=>{
    upstream([{status:503,body:'<div>Session expired</div>'},{status:503,body:'<div>Session expired</div>'}]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    expect(await connector.sync({studentId:'SYNTHETIC'})).toMatchObject({errorClassification:'UPSTREAM_5XX'});
    expect(connector.getStatusReport()).toMatchObject({status:'degraded',isConfigured:true});
  });
  it('checks the protected content page when the open page is only an application shell',async()=>{
    const requests=upstream([{status:404},{body:'<main id="app"></main>'},{body:protectedPage},{status:404}]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'old-csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    await expect(connector.fetchPortalAccount('lms')).rejects.toMatchObject({code:'ENDPOINT_UNAVAILABLE'});
    expect(requests.map(r=>r.options.path)).toEqual(['/vtop/proctor/viewStudentCredentials','/vtop/open/page','/vtop/content','/vtop/proctor/viewStudentCredentials']);
    expect(new URLSearchParams(requests[3]!.body).get('_csrf')).toBe('rotated-csrf');
  });
  it('keeps an authenticated session when the private credentials menu still returns 404',async()=>{
    const requests=upstream([{status:404},{body:protectedPage},{status:404}]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'old-csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    await expect(connector.fetchPortalAccount('vitol')).rejects.toMatchObject({code:'ENDPOINT_UNAVAILABLE'});
    expect(requests[1]!.options.path).toBe('/vtop/open/page');
    expect(connector.getSession()?.csrfToken).toBe('rotated-csrf');
    expect(connector.getStatusReport().status).not.toBe('auth_required');
  });

  it('asks for attended reconnect when a timetable 404 is followed by a login redirect',async()=>{
    const requests=upstream([{status:404},{status:302,headers:{location:'/vtop/login'}}]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'old-csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    expect(await connector.sync({studentId:'SYNTHETIC'})).toMatchObject({success:false,errorClassification:'AUTH_EXPIRED',normalizedEvents:[]});
    expect(connector.getStatusReport().status).toBe('auth_required');
    expect(requests).toHaveLength(2);
  });

  it('honors VTOP retry-after without repeating an authenticated request',async()=>{
    const requests=upstream([{status:429,headers:{'retry-after':'120'}}]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'fixture',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    expect(await connector.sync({studentId:'SYNTHETIC'})).toMatchObject({errorClassification:'RATE_LIMITED'});
    expect(await connector.sync({studentId:'SYNTHETIC'})).toMatchObject({errorClassification:'RATE_LIMITED'});
    expect(requests).toHaveLength(1);
    expect(connector.getStatusReport().retryAfterAt).toBeGreaterThan(Date.now());
  });

  it('classifies failed verification separately from expired authentication and stops after refresh',async()=>{
    const requests=upstream([{status:404},{status:404},{status:404}]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'fixture',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result).toMatchObject({success:false,errorClassification:'SESSION_UNVERIFIED'});
    expect(connector.getSession()?.authorizedId).toBe('server-id');
    expect(connector.getStatusReport()).toMatchObject({status:'degraded',lastErrorCode:'SESSION_UNVERIFIED'});
    expect(requests.map(({options})=>options.path)).toEqual(['/vtop/academics/common/StudentTimeTableChn','/vtop/open/page','/vtop/content']);
  });

  it('requires a new VTOP login when the credentials request redirects to the official login', async () => {
    upstream([{status: 302, headers: {location: '/vtop/login?expired'}}]);
    const connector = new VtopConnector();
    connector.setSession({source:'vtop', authorizedId:'server-id', csrfToken:'csrf', cookies:'JSESSIONID=old', createdAt:new Date().toISOString()});

    await expect(connector.fetchPortalAccount('lms')).rejects.toMatchObject({code: 'AUTH_EXPIRED'});
    expect(connector.getSession()).toBeUndefined();
    expect(connector.getStatusReport().status).toBe('auth_required');
  });

  it('rejects an arbitrary client semester that is absent from the authenticated form',async()=>{
    const requests=upstream([{body:'<select id="semesterSubId"><option value="CH20262701">Fall</option></select>'},{body:'<select id="semesterSubId"><option value="CH20262701">Fall</option></select>'}]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC',semesterId:'CH20000101'});
    expect(result.success).toBe(false);expect(requests).toHaveLength(2);
  });
  it('uses the selected personal timetable semester even if exams are listed for another term',async()=>{
    const requests=upstream([
      {body:'<select id="semesterSubId"><option value="CH20262701">Fall Semester 2026-27</option><option value="CH20262702" selected>Winter Semester 2026-27</option></select>'},
      {body:'<select id="semesterSubId"><option value="CH20262701">Fall</option></select>'},
      {body:'<div class="card-header">CURRENT SEMESTER COURSE REGISTRATION DETAILS WINSEM2026-27</div>'},
      {body:'<table><tr><th>Course</th><th>Class Id</th><th>Faculty Details</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td><td>9001 - Iris Example</td></tr></table>'},
    ]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.errorMessage).toContain('timetable was verified');
    expect(new URLSearchParams(requests[3]?.body).get('semesterSubId')).toBe('CH20262702');
    expect(connector.getVerifiedTimetable()).toMatchObject({semesterId:'CH20262702',registrations:[{faculty:'9001 - Iris Example'}]});
    expect(requests).toHaveLength(4);
  });
  it('refuses exam rows belonging to a class absent from the personal timetable',async()=>{
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    (connector as any).registrations=[{classId:'CH0002',courseCode:'TEST1001'}];
    vi.spyOn(connector as any,'fetchLiveExamSchedule').mockResolvedValue(table(row()));
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.success).toBe(false);expect(result.normalizedEvents).toEqual([]);
    expect(result.errorMessage).toContain('did not match your personal');
  });
  it('automatically selects the authenticated current semester',async()=>{
    vi.useFakeTimers({toFake:['Date']}); vi.setSystemTime(new Date('2026-12-02T00:00:00Z'));
    const form='<select id="semesterSubId"><option value="CH20262701">Fall Semester 2026-27</option><option value="CH20262702">Winter Semester 2026-27</option></select>';
    const timetable='<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>';
    const requests=upstream([{body:form},{body:form},{body:'<div class="card-header">CURRENT SEMESTER COURSE REGISTRATION DETAILS WINSEM2026-27</div>'},{body:timetable},{body:form},{body:table(row('12-Dec-2026'))}]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.success).toBe(true);expect(result.normalizedEvents[0]?.semesterId).toBe('CH20262702');
    expect(requests).toHaveLength(6);expect(requests[2]!.options.path).toBe('/vtop/get/dashboard/current/semester/course/details');vi.useRealTimers();
  });
  it('finds a newly published current-semester exam after an empty schedule',async()=>{
    const form='<select id="semesterSubId"><option value="CH20262701">Fall Semester 2026-27</option><option value="CH20262702">Winter Semester 2026-27</option></select>';
    const dashboard='<div class="card-header">CURRENT SEMESTER COURSE REGISTRATION DETAILS WINSEM2026-27</div>';
    const timetable='<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>';
    const responses=(schedule:string)=>[{body:form},{body:form},{body:dashboard},{body:timetable},{body:form},{body:schedule}];
    upstream([...responses('<h2>Exam Schedule</h2><p>Examination Schedule Details Not Found</p>'),...responses(table(row('12-Dec-2026')))]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    const empty=await connector.sync({studentId:'SYNTHETIC'});
    expect(empty.success).toBe(true);expect(empty.normalizedEvents).toEqual([]);expect(connector.getStatusReport().semesterId).toBe('CH20262702');
    const published=await connector.sync({studentId:'SYNTHETIC'});
    expect(published.success).toBe(true);expect(published.normalizedEvents[0]).toMatchObject({semesterId:'CH20262702',startsOn:'2026-12-12'});
  });
  it('keeps saved data if a candidate schedule cannot be verified',async()=>{
    const form='<select id="semesterSubId"><option value="CH20262701">Fall Semester 2026-27</option><option value="CH20262702">Winter Semester 2026-27</option></select>';
    const timetable='<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>';
    upstream([{body:form},{body:form},{body:'<div class="card-header">CURRENT SEMESTER COURSE REGISTRATION DETAILS WINSEM2026-27</div>'},{body:timetable},{body:form},{body:'<p>unknown response</p>'}]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.success).toBe(false);expect(result.normalizedEvents).toEqual([]);
  });

});

describe('Schedule parser integrity',()=>{
  it('matches the VTOP current-semester marker to a personal option',()=>{
    const html='<div id="course-data"><div class="card-header">CURRENT SEMESTER COURSE REGISTRATION DETAILS WINSEM2026-27 / WINSEMIND2026-27</div></div>';
    expect(VtopParser.currentSemester(html,[{id:'winter',label:'Winter Semester 2026-27'},{id:'fall',label:'Fall Semester 2026-27'}])).toBe('winter');
  });
  it('matches several current semester formats without guessing ambiguous choices',()=>{
    const html=(marker:string)=>`<div class="card-header">CURRENT SEMESTER COURSE REGISTRATION DETAILS ${marker}</div>`;
    expect(VtopParser.currentSemester(html('FALLSEM2027-28'),[{id:'fall',label:'Fall Semester 2027-28'},{id:'winter',label:'Winter Semester 2027-28'}])).toBe('fall');
    expect(VtopParser.currentSemester(html('SUMMERSEM2027-28'),[{id:'summer',label:'Summer Semester 2027-28'}])).toBe('summer');
    expect(VtopParser.currentSemester(html('WINSEMIND2027-28'),[{id:'industry',label:'Winter Semester (Industry) 2027-28'},{id:'regular',label:'Winter Semester 2027-28'}])).toBe('industry');
    expect(VtopParser.currentSemester(html('WINSEM2027-28 / WINSEMIND2027-28'),[{id:'industry',label:'Winter Semester (Industry) 2027-28'},{id:'regular',label:'Winter Semester 2027-28'}])).toBeUndefined();
  });
  it('recognizes VTOP examination schedule details not found as an empty schedule',()=>{
    const result=VtopParser.parseExamHtml('<h2>Exam Schedule</h2><select><option>Semester</option></select><p>Examination Schedule Details Not Found</p>');
    expect(result).toMatchObject({success:true,isPartial:false,exams:[]});
  });

  it('accepts registered common courses without treating the course prefix as a degree filter',()=>{
    const html='<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>BCHY101L Synthetic registered common course</td><td>CH0001</td></tr></table>';
    expect(VtopParser.parseRegistrations(html)).toEqual([{courseCode:'BCHY101L',classId:'CH0001',courseTitle:'Synthetic registered common course'}]);
  });
  it('does not treat a generic no-data error page as a verified empty examination schedule',()=>{
    expect(VtopParser.parseExamHtml('<html><h1>Database query</h1><p>No records found</p></html>').success).toBe(false);
  });
  it('parses the anonymized current VTOP layout without collapsing CAT1/CAT2/FAT/MT',()=>{
    const fixture=readFileSync(new URL('./fixtures/vtop-current-layout.html',import.meta.url),'utf8');
    const result=VtopParser.parseExamHtml(fixture);
    expect(result.success).toBe(true);expect(result.isPartial).toBe(false);
    expect(result.exams).toHaveLength(14);
    expect(new Set(result.exams.map(e=>e.sourceEventId)).size).toBe(14);
    expect(result.exams.filter(e=>e.kind==='cat')).toHaveLength(8);
    expect(result.exams.filter(e=>e.kind==='fat')).toHaveLength(5);
    expect(result.exams.filter(e=>!e.examDate)).toHaveLength(1);
    expect(result.exams.filter(e=>e.seatNo==='42')).toHaveLength(13);
  });
  it('keeps published PM times, end time, and reporting time distinct',()=>{
    const parsed=VtopParser.parseExamHtml(table(row()));
    expect(parsed.exams[0]).toMatchObject({examDate:'2026-12-12',examTime:'14:00',examEndTime:'17:00',reportingTime:'13:30'});
  });
  it('rejects impossible dates and malformed rows without claiming a published empty timetable',()=>{
    const parsed=VtopParser.parseExamHtml(table(row('31-Feb-2026')));
    expect(parsed.success).toBe(false);expect(parsed.isPartial).toBe(true);expect(parsed.exams).toHaveLength(0);
  });
  it('retains verified rows but flags incomplete parsing',()=>{
    const parsed=VtopParser.parseExamHtml(table(row()+row('unknown')));
    expect(parsed.success).toBe(true);expect(parsed.isPartial).toBe(true);expect(parsed.exams).toHaveLength(1);
  });
  it('does not accept an unrelated customTable as a verified empty exam schedule',()=>{
    expect(VtopParser.parseExamHtml('<table class="customTable"><tr><td>Some other data</td></tr></table>').success).toBe(false);
  });
  it('keeps CAT 1 and CAT 2 distinct, independent of mutable examination dates',()=>{
    const section=(n:number)=>`<tr><td colspan="6">Continuous Assessment Test - ${n}</td></tr>`;
    const parsed=VtopParser.parseExamHtml(table(section(1)+row()+section(2)+row()));
    expect(parsed.exams).toHaveLength(2);expect(parsed.exams[0]!.sourceEventId).not.toBe(parsed.exams[1]!.sourceEventId);
  });
  it('only treats an explicit cancellation notice as cancellation',()=>{
    expect(VtopParser.parseExamHtml(table(row('12-Dec-2026','Cancelled by Academic Office'))).exams[0]?.cancellationNotice).toBeDefined();
    expect(VtopParser.parseExamHtml(table(row('12-Dec-2026','Postponed pending a new date'))).exams[0]?.cancellationNotice).toBeUndefined();
  });
  it('structural diagnostics redact student and academic values',()=>{
    const diagnostic=JSON.stringify(VtopParser.inspectStructure(table(row())+'<input name="authorizedID" value="private-token">'));
    for (const value of ['TEST1001','Synthetic Course','12-Dec-2026','02:00','private-token']) expect(diagnostic).not.toContain(value);
  });
  it('inherits trailing AM/PM for two-time ranges when start hour is <= 12',()=>{
    expect(VtopParser.times('02:00 - 03:30 PM')).toEqual(['14:00','15:30']);
    expect(VtopParser.times('09:30 - 11:30 AM')).toEqual(['09:30','11:30']);
    expect(VtopParser.times('14:00 - 03:30 PM')).toEqual(['14:00','15:30']);
  });
});

describe('VTOP keep-alive, pooled agent, and transient retry',()=>{
  it('uses shared keep-alive vtopHttpsAgent and retries transient 503 on idempotent VTOP read POSTs',async()=>{
    const requests=upstream([
      {status:503},
      {body:'<select id="semesterSubId"><option value="CH20262701">Fall Semester 2026-27</option></select>'},
      {body:'<select id="semesterSubId"><option value="CH20262701">Fall Semester 2026-27</option></select>'},
      {body:'<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>'},
      {body:'<p>Exam menu</p>'},
      {body:table(row())},
    ]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    const res=await connector.sync({studentId:'SYNTHETIC'});
    expect(res.success).toBe(true);
    expect(requests.every(r=>r.options.agent===vtopHttpsAgent)).toBe(true);
    expect(requests.slice(0,2).map(r=>r.options.path)).toEqual(['/vtop/academics/common/StudentTimeTableChn','/vtop/academics/common/StudentTimeTableChn']);
  });

  it('ignores hidden modal failure text during login and returns busy or persists retryAfterAt in keepAlive',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=prelogin'],csrf:'csrf',createdAt:Date.now()});
    upstream([
      {status:302,headers:{location:'/vtop/open/page'}},
      {body:'<div class="modal fade">Invalid credentials</div>'},
      {body:protectedPage},
    ]);
    expect((await authenticateVtop('attempt','SYNTHETIC','fixture','MANUAL')).success).toBe(true);

    vi.restoreAllMocks();
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    (connector as any).syncing=true;
    expect(await connector.keepAlive()).toBe('busy');
    (connector as any).syncing=false;

    upstream([{status:429,headers:{'retry-after':'90'}}]);
    expect(await connector.keepAlive()).toBe(false);
    expect(connector.getStatusReport().retryAfterAt).toBeGreaterThan(Date.now());
  });
});
