import {LmsConnector} from '../src/connectors/lms/lmsConnector.js';
import {VitolConnector} from '../src/connectors/vitol/vitolConnector.js';
import {beforeAll,afterAll,beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import type {Server} from 'node:http';
import {app,appSessions,repository} from '../src/server.js';
import * as vtopAuth from '../src/connectors/vtop/vtopAuth.js';
import {VtopConnector} from '../src/connectors/vtop/vtopConnector.js';
import {EventNormalizer} from '../src/adapters/normalizer.js';
import {MoodleClient,MoodleError} from '../src/connectors/moodle/moodleClient.js';

let server:Server, base:string;
beforeAll(async()=>{
  server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  base=`http://127.0.0.1:${(server.address() as any).port}`;
});
afterAll(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));});
beforeEach(()=>{appSessions.clear();repository.clearAll();vi.spyOn(MoodleClient.prototype,'login').mockRejectedValue(new MoodleError('AUTH_EXPIRED','Synthetic portal rejection'));});
afterEach(()=>vi.restoreAllMocks());
function loginSession(token:string,student:string,createdAt=Date.now()) {
  const session={token,user:{id:student,studentId:student,name:'Synthetic Student',vtopConnected:false},createdAt};
  appSessions.set(token,session);return session;
}
const request=(path:string,token?:string,options:RequestInit={})=>fetch(base+path,{
  ...options,headers:{...(token?{Cookie:`catalyst_session=${token}`} : {}),...options.headers},
});

describe('Real local HTTP security boundaries (fictional users only)',()=>{
  it('persists opt-in planner alerts and bulk reads for only the authenticated student',async()=>{
    loginSession('alert-a','ALERT_A');
    loginSession('alert-b','ALERT_B');
    const post = (body:unknown):RequestInit => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const create = await request('/api/classrooms','alert-a',post({type:'personal-add',event:{title:'Fictional alert',date,kind:'deadline'}}));
    const {personalEvents} = await create.json();
    const eventId = personalEvents[0].id;
    const edit = {type:'personal-edit',eventId,revision:0,event:{title:'Edited personal deadline',date,kind:'deadline'}};
    expect((await request('/api/classrooms','alert-b',post(edit))).status).toBe(404);
    expect((await request('/api/classrooms','alert-a',post(edit))).status).toBe(200);
    expect((await request('/api/classrooms','alert-a',post(edit))).status).toBe(409);
    for (const user of ['ALERT_A','ALERT_B']) {
      repository.saveNotification({id:'notice-'+user,userId:user,notificationType:'new_event',channel:'in_app',
        title:'Fixture update',body:'Fixture',idempotencyKey:user,isRead:false,createdAt:new Date().toISOString()});
    }
    const workspace = async (token:string) => (await request('/api/workspace',token)).json();
    expect((await workspace('alert-a')).notifications).toHaveLength(1);
    expect((await request('/api/notifications/planner-preference','alert-a',post({enabled:true,studentId:'ALERT_B'}))).status).toBe(200);
    const optedIn = await workspace('alert-a');
    expect(optedIn.plannerAlertsEnabled).toBe(true);
    const alert = optedIn.notifications.find((item:{notificationType:string})=>item.notificationType==='planner_due');
    expect(alert).toMatchObject({title:'Coming up · Edited personal deadline',isRead:false});
    expect((await request('/api/notifications/'+alert.id+'/read','alert-b',post({}))).status).toBe(404);
    expect((await request('/api/notifications/read-all',undefined,post({}))).status).toBe(401);
    const marked = await request('/api/notifications/read-all','alert-a',post({studentId:'ALERT_B'}));
    expect((await marked.json()).ids).toEqual(expect.arrayContaining(['notice-ALERT_A',alert.id]));
    expect((await workspace('alert-a')).notifications.every((item:{isRead:boolean})=>item.isRead)).toBe(true);
    expect((await workspace('alert-b')).notifications).toMatchObject([{id:'notice-ALERT_B',isRead:false}]);
  });

  it('requires a verified session for classroom data and ignores supplied student identities',async()=>{
    loginSession('planner-a','PLANNER_A');
    loginSession('planner-b','PLANNER_B');
    const post = (body:unknown) => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const classroom = (token?:string, body?:unknown) => request('/api/classrooms',token,body ? post(body) : undefined);
    expect((await classroom()).status).toBe(401);
    expect((await classroom(undefined,{type:'create',name:'Sample class'})).status).toBe(401);
    const created = await classroom('planner-a',{type:'create',name:'Sample class',studentId:'PLANNER_B'});
    expect(created.status).toBe(200);
    expect(created.headers.get('cache-control')).toBe('no-store');
    const {roomId,rooms} = await created.json();
    expect(rooms[0]?.userRole).toBe('cr');
    expect((await (await classroom('planner-b')).json()).rooms).toEqual([]);
    const joined = await classroom('planner-b',{type:'join',token:rooms[0].inviteToken,role:'cr'});
    expect((await joined.json()).rooms[0]).toMatchObject({id:roomId,userRole:'member'});
    expect((await classroom('planner-b',{type:'personal-add',event:{title:'Invalid date',date:'2026-02-31',kind:'event'}})).status).toBe(400);
    const deletion = {type:'delete',roomId,name:'Sample class'};
    expect((await classroom('planner-b',deletion)).status).toBe(403);
    expect((await classroom('planner-a',deletion)).status).toBe(200);
    expect((await (await classroom('planner-b')).json()).rooms).toEqual([]);
    expect((await classroom('planner-b',{type:'join',token:rooms[0].inviteToken})).status).toBe(404);
  });

  it('keeps VTOP access denial and rate limiting distinct from an interactive challenge',async()=>{
    const init=vi.spyOn(vtopAuth,'initVtopSession');
    init.mockRejectedValueOnce(new Error('VTOP_ACCESS_RESTRICTED'));
    const denied=await request('/api/v1/login/challenge');
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({error:'VTOP_ACCESS_RESTRICTED'});
    init.mockRejectedValueOnce(new vtopAuth.VtopLoginRateLimit(Date.now()+120000));
    const limited=await request('/api/v1/login/challenge');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await limited.json()).toMatchObject({error:'VTOP_RATE_LIMITED'});
  });
  it('explains an interactive VTOP challenge without exposing the raw error in the sign-in message', async () => {
    vi.spyOn(vtopAuth,'initVtopSession').mockRejectedValue(new Error('VTOP_INTERACTIVE_CHALLENGE_UNSUPPORTED: internal details'));
    const response = await request('/api/sources/vtop/captcha');
    const {message,error} = await response.json();
    expect(response.status).toBe(502);
    expect(error).toBe('VTOP_INTERACTIVE_CHALLENGE');
    expect(message).toContain('official VTOP portal');
    expect(message).not.toMatch(/VTOP_INTERACTIVE|internal details/);
  });
  it('automatically connects selected Moodle sources with VTOP-published credentials and keeps passwords private',async()=>{
    loginSession('token-a','STUDENT_A');loginSession('token-b','STUDENT_B');
    vi.spyOn(VtopConnector.prototype,'getVerifiedTimetable').mockReturnValue({semesterId:'CH202600001',registrations:[{courseCode:'TEST1001',classId:'CH0001',faculty:'Synthetic Faculty'}]});
    const getVtopStatus = VtopConnector.prototype.getStatusReport;
    vi.spyOn(VtopConnector.prototype,'getStatusReport').mockImplementation(function(this:VtopConnector) {
      return {...getVtopStatus.call(this), semesterId:'CH202600001'};
    });
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([
      {id:7,shortname:'TEST1001',fullname:'Synthetic course'},
      {id:8,shortname:'TEST2001',fullname:'Unrelated course'},
      {id:9,shortname:'TEST1001 CH0001',fullname:'Wrong faculty section'},
    ]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockImplementation(async (_session, id) =>
      id === 7 ? 'Teacher: Synthetic Faculty' : 'Teacher: Other Faculty');
    const published=vi.spyOn(VtopConnector.prototype,'fetchPortalAccount').mockResolvedValue({username:'MOODLE_USER',password:'separate Moodle password',host:'lms.vit.ac.in'});
    const auth=vi.spyOn(MoodleClient.prototype,'login').mockResolvedValue({host:'lms.vit.ac.in',cookies:['MoodleSession=privateCookie'],sesskey:'privateKey',userId:42});
    const assignment={id:101,name:'Synthetic DA',component:'mod_assign',eventtype:'due',timestart:2000000000,course:{id:7,shortname:'TEST1001'},action:{url:'https://lms.vit.ac.in/mod/assign/view.php?id=50&action=editsubmission'}};
    vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Synthetic DA',deadline:new Date(assignment.timestart*1000).toISOString()});
    vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([
      assignment,
      {...assignment,id:102,course:{id:8,shortname:'TEST2001'},action:{url:'https://lms.vit.ac.in/mod/assign/view.php?id=51'}},
      {...assignment,id:103,course:{id:9,shortname:'TEST1001'},action:{url:'https://lms.vit.ac.in/mod/assign/view.php?id=52'}},
      {...assignment,id:104,timestart:Math.floor(Date.now()/1000)-3600,action:{url:'https://lms.vit.ac.in/mod/assign/view.php?id=53'}},
    ]);
    const stale = EventNormalizer.normalizeAssignment({
      sourceEventId:'lms:moodle:event:103', courseCode:'TEST1001', classId:'CH0001',
      deadline:new Date(assignment.timestart*1000).toISOString(),
    }, 'STUDENT_A');
    repository.saveEvent({...stale, semesterId:'CH202600001', faculty:'Other Faculty'});
    const getEvents=async()=> (await request('/api/events','token-a')).json();
    expect((await getEvents()).events).toEqual([]);
    const sync=()=>request('/api/sources/sync','token-a',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"source":"lms","studentId":"STUDENT_B"}'});
    const response=await sync();expect(response.status).toBe(200);const data=await response.json();
    expect(data).toMatchObject({partial:true,results:{lms:{state:'partial',importedCount:2}}});
    expect(published).toHaveBeenCalledWith('lms',undefined,expect.any(Object));expect(auth).toHaveBeenCalledWith('MOODLE_USER','separate Moodle password',expect.any(Number));
    expect(data.statusReports.lms.credentialsVerified).toBe(true);expect(data.statusReports.lms.status).toBe('degraded');
    expect(JSON.stringify(data)).not.toMatch(/privateCookie|privateKey|separate Moodle password|MOODLE_USER/);
    expect(JSON.stringify([...appSessions.values()])).not.toContain('separate Moodle password');
    const saved = repository.getAllEvents('STUDENT_A').filter(e=>e.origin==='lms');
    expect(saved).toHaveLength(3);
    const {events} = await getEvents();
    expect(events).toHaveLength(2);
    expect(events.filter((e:any)=>e.semesterVerification==='unverified')).toHaveLength(0);
    expect(events.find((e:any)=>e.sourceEventId.endsWith(':50'))).toMatchObject({sourceEventId:'lms:lms.vit.ac.in:activity:assign:50', semesterId:'CH202600001', classId:'CH0001', faculty:'Synthetic Faculty',submissionUrl:assignment.action.url});
    expect(data.statusReports.lms.matchedCourses.map((course: {url: string})=>course.url)).toEqual(['https://lms.vit.ac.in/course/view.php?id=7']);
    expect(repository.getAllEvents('STUDENT_B')).toHaveLength(0);
    const repeat=await (await sync()).json();expect(repeat.outcomes.lms.itemsAdded).toBe(0);expect(auth).toHaveBeenCalledTimes(1);expect(published).toHaveBeenCalledTimes(1);
  });
  it('returns a genuine personal VITOL quiz even with a known semester and missing faculty metadata',async()=>{
    const session=loginSession('personal-quiz','QUIZ_OWNER');
    const vtop=new VtopConnector(),lms=new LmsConnector(),vitol=new VitolConnector();
    Object.assign(session,{connectors:{vtop,lms,vitol}});
    vitol.setSession({source:'vitol',cookies:'MoodleSession=synthetic',authorizedId:'42',csrfToken:'synthetic',createdAt:new Date().toISOString()});
    const semester='CH202600001';
    vi.spyOn(vtop,'getVerifiedTimetable').mockReturnValue({semesterId:semester,registrations:[{courseCode:'TEST1001',classId:'CH01',faculty:'Synthetic Faculty'}]});
    const status=vtop.getStatusReport();
    vi.spyOn(vtop,'getStatusReport').mockReturnValue({...status,semesterId:semester});
    vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([{id:77,name:'Personal quiz',component:'mod_quiz',eventtype:'close',timestart:2000000000,course:{id:7,shortname:'TEST1001'},action:{url:'/mod/quiz/view.php?id=77'}}]);
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue(undefined);
    vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Personal quiz'});
    vi.spyOn(MoodleClient.prototype,'activityTeacher').mockResolvedValue(undefined);
    const response=await request('/api/v1/sync','personal-quiz',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"source":"vitol"}'});
    expect(response.status).toBe(200);
    const data=await (await request('/api/v1/quizzes','personal-quiz')).json();
    expect(data.events).toHaveLength(1);
    expect(data.events[0]).toMatchObject({title:'Personal quiz',semesterVerification:'unverified',personalCalendarVerified:true});
  });
  it('syncs existing Moodle sessions when VTOP is unavailable and reports a later outage separately',async()=>{
    const session=loginSession('isolated-portals','ISOLATED_A');
    const vtop=new VtopConnector(),lms=new LmsConnector(),vitol=new VitolConnector();
    Object.assign(session,{connectors:{vtop,lms,vitol}});
    const createdAt=new Date().toISOString();
    vtop.setSession({source:'vtop',cookies:'JSESSIONID=fixture',authorizedId:'vtop-fixture',csrfToken:'csrf-fixture',createdAt});
    lms.setSession({source:'lms',cookies:'MoodleSession=lms',authorizedId:'42',csrfToken:'lms-fixture',createdAt});
    vitol.setSession({source:'vitol',cookies:'MoodleSession=vitol',authorizedId:'43',csrfToken:'vitol-fixture',createdAt});
    vi.spyOn(vtop,'sync').mockResolvedValue({source:'vtop',success:false,items:[],normalizedEvents:[],isPartial:false,
      errorClassification:'ENDPOINT_UNAVAILABLE',sourceStatus:'degraded',connectionMethod:'attended_session',fetchedAt:createdAt});
    const credentials=vi.spyOn(vtop,'fetchPortalAccount');
    const calendar=vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([]);
    const run=()=>request('/api/v1/sync','isolated-portals',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"source":"all"}'});
    const first=await run();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({partial:true,results:{
      vtop:{state:'upstream_unavailable'},lms:{state:'verified_empty'},vitol:{state:'verified_empty'},
    }});
    expect(credentials).not.toHaveBeenCalled();
    expect(lms.getSession()).toBeDefined();
    expect(vitol.getSession()).toBeDefined();
    calendar.mockRejectedValue(new MoodleError('UPSTREAM_5XX','Synthetic maintenance.'));
    const second=await run();
    expect(second.status).toBe(502);
    expect(await second.json()).toMatchObject({results:{
      vtop:{state:'upstream_unavailable'},lms:{state:'upstream_unavailable'},vitol:{state:'upstream_unavailable'},
    }});
    expect(credentials).not.toHaveBeenCalled();
  });

  it('keeps VTOP as the only login and does not reuse its password for separate Moodle accounts',async()=>{
    vi.spyOn(vtopAuth,'authenticateVtop').mockResolvedValue({success:true,authorizedID:'privateAuthorized',studentId:'STUDENT_A',cookies:'JSESSIONID=privateVtop',csrf:'privateCsrf'});
    vi.spyOn(VtopConnector.prototype,'sync').mockResolvedValue({source:'vtop',success:true,items:[],normalizedEvents:[],isPartial:false,sourceStatus:'live_synced',connectionMethod:'attended_session',fetchedAt:new Date().toISOString()});
    const auth=vi.spyOn(MoodleClient.prototype,'login');
    const response=await request('/api/sources/vtop/login',undefined,{method:'POST',headers:{Cookie:'catalyst_login=browser-attempt','Content-Type':'application/json'},body:JSON.stringify({sessionId:'browser-attempt',username:'SYNTHETIC',password:' exact VTOP password ',captchaStr:'MANUAL'})});
    expect(response.status).toBe(200);expect(auth).not.toHaveBeenCalled();
    const data=await response.json();expect(data.statusReports.lms.isConfigured).toBe(false);expect(data.statusReports.vitol.isConfigured).toBe(false);
    expect(JSON.stringify(data)).not.toMatch(/privateVtop|privateAuthorized|exact VTOP password/);expect(JSON.stringify([...appSessions.values()])).not.toContain(' exact VTOP password ');
  });
  it('requires user-entered CAPTCHA even when older callers request automatic retry',async()=>{
    const authenticate=vi.spyOn(vtopAuth,'authenticateVtop').mockResolvedValue({success:false,error:'INVALID_CAPTCHA'});
    for(const legacy of [{},{autoCaptchaRetry:false},{autoCaptchaRetry:true}]) {
      const response=await request('/api/sources/vtop/login',undefined,{method:'POST',headers:{Cookie:'catalyst_login=browser-attempt','Content-Type':'application/json'},body:JSON.stringify({sessionId:'browser-attempt',username:'SYNTHETIC',password:'fixture',captchaStr:'MANUAL',...legacy})});
      expect(response.status).toBe(401);
      expect(authenticate.mock.calls.at(-1)?.[5]).toBeUndefined();
    }
  });
  it('does not send credentials to Moodle when VTOP rejects login and rejects separate cookie registration',async()=>{
    loginSession('token-a','STUDENT_A');
    const auth=vi.spyOn(MoodleClient.prototype,'login');
    vi.spyOn(vtopAuth,'authenticateVtop').mockResolvedValue({success:false,error:'INVALID_CREDENTIALS'});
    const response=await request('/api/sources/vtop/login',undefined,{method:'POST',headers:{Cookie:'catalyst_login=browser-attempt','Content-Type':'application/json'},body:JSON.stringify({sessionId:'browser-attempt',username:'SYNTHETIC',password:'wrong',captchaStr:'MANUAL'})});
    expect(response.status).toBe(401);expect(auth).not.toHaveBeenCalled();
    expect((await request('/api/sources/connect','token-a',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"source":"lms","sessionCookie":"fabricated"}'})).status).toBe(409);
    expect(repository.getAllEvents('STUDENT_A')).toHaveLength(0);
  });
  it('requires the HttpOnly app session for every private read',async()=>{
    for(const endpoint of ['/api/workspace','/api/events','/api/updates','/api/notifications','/api/health','/api/sources/status']) {
      expect((await request(endpoint,undefined,{headers:{'x-session-token':'forged','x-student-id':'STUDENT_A'}})).status).toBe(401);
    }
  });
  it('ignores caller-supplied student IDs and returns only the cookie owner',async()=>{
    loginSession('token-a','STUDENT_A');loginSession('token-b','STUDENT_B');
    const raw={courseCode:'TEST1001',classId:'CH0001',examDate:'2026-12-12'};
    repository.saveEvent(EventNormalizer.normalizeExam(raw,'STUDENT_A'));
    repository.saveEvent(EventNormalizer.normalizeExam(raw,'STUDENT_B'));
    const response=await request('/api/events?studentId=STUDENT_B','token-a');
    const data=await response.json();expect(data.events).toHaveLength(1);
    expect(data.events[0].ownerUserId).toBe('STUDENT_A');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('keeps past exams visible while excluding undated source rows',async()=>{
    loginSession('token-a','STUDENT_A');
    repository.saveEvent(EventNormalizer.normalizeExam({sourceEventId:'future',courseCode:'TEST1001',examDate:'2099-12-12'},'STUDENT_A'));
    repository.saveEvent(EventNormalizer.normalizeExam({sourceEventId:'old',courseCode:'TEST1001',examDate:'2001-01-01'},'STUDENT_A'));
    repository.saveEvent(EventNormalizer.normalizeExam({sourceEventId:'unpublished',courseCode:'TEST1001'},'STUDENT_A'));
    const data=await (await request('/api/events','token-a')).json();
    expect(data.events.map((event:any)=>event.sourceEventId).sort()).toEqual(['future','old']);
    expect(repository.getAllEvents('STUDENT_A')).toHaveLength(3);
  });
  it('prevents notification reads across users and persists only the owner read',async()=>{
    loginSession('token-a','STUDENT_A');loginSession('token-b','STUDENT_B');
    repository.saveNotification({id:'notice-a',userId:'STUDENT_A',notificationType:'new_event',channel:'in_app',title:'Synthetic',body:'Synthetic',idempotencyKey:'unique-a',isRead:false,createdAt:new Date().toISOString()});
    expect((await request('/api/notifications/notice-a/read','token-b',{method:'POST'})).status).toBe(404);
    expect((await request('/api/notifications/notice-a/read','token-a',{method:'POST'})).status).toBe(200);
    expect(repository.getAllNotifications('STUDENT_A')[0]?.isRead).toBe(true);
  });
  it('rejects cross-origin writes before invoking a source connector',async()=>{
    loginSession('token-a','STUDENT_A');const sync=vi.spyOn(VtopConnector.prototype,'sync');
    const response=await request('/api/sources/sync','token-a',{method:'POST',headers:{Origin:'https://foreign.example','Content-Type':'application/json'},body:'{"source":"vtop"}'});
    expect(response.status).toBe(403);expect(sync).not.toHaveBeenCalled();
  });
  it('rejects stolen CAPTCHA attempt IDs from a different browser',async()=>{
    const authenticate=vi.spyOn(vtopAuth,'authenticateVtop');
    const response=await request('/api/sources/vtop/login',undefined,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:'another-browser',username:'SYNTHETIC',password:'synthetic',captchaStr:'MANUAL'})});
    expect(response.status).toBe(403);expect(authenticate).not.toHaveBeenCalled();
  });
  it('rotates the application session after verified login and does not expose upstream secrets',async()=>{
    loginSession('old-token','STUDENT_A');
    vi.spyOn(vtopAuth,'authenticateVtop').mockResolvedValue({success:true,authorizedID:'private-authorized-field',studentId:'STUDENT_A',cookies:'JSESSIONID=private-upstream-cookie',csrf:'private-csrf'});
    vi.spyOn(VtopConnector.prototype,'sync').mockResolvedValue({source:'vtop',success:true,items:[],normalizedEvents:[],isPartial:false,sourceStatus:'live_synced',connectionMethod:'attended_session',fetchedAt:new Date().toISOString()});
    const response=await request('/api/sources/vtop/login',undefined,{method:'POST',headers:{Cookie:'catalyst_session=old-token; catalyst_login=browser-attempt','Content-Type':'application/json'},body:JSON.stringify({sessionId:'browser-attempt',username:'SYNTHETIC',password:'synthetic',captchaStr:'MANUAL'})});
    const cookies=response.headers.getSetCookie();const text=await response.text();
    expect(response.status).toBe(200);expect(appSessions.has('old-token')).toBe(false);
    expect(cookies[0]).toContain('HttpOnly');expect(cookies[0]).toContain('SameSite=Lax');
    expect(cookies[0]).not.toContain('old-token');
    for(const secret of ['private-upstream-cookie','private-authorized-field','private-csrf','synthetic']) expect(text).not.toContain(secret);
    const sessions=[...appSessions.values()];expect(sessions).toHaveLength(1);
    expect(sessions[0]?.connectors?.vtop.getSession()?.authorizedId).toBe('private-authorized-field');
  });
  it('logout invalidates the application session; old cookies cannot access events',async()=>{
    loginSession('token-a','STUDENT_A');
    const response=await request('/api/auth/logout','token-a',{method:'POST'});
    expect(response.status).toBe(200);expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await request('/api/events','token-a')).status).toBe(401);
  });
  it('expired application sessions cannot read stored records',async()=>{
    loginSession('expired','STUDENT_A',Date.now()-180*24*60*60*1000);
    expect((await request('/api/events','expired')).status).toBe(401);expect(appSessions.has('expired')).toBe(false);
  });
  it('preserves owner records when a source sync fails',async()=>{
    loginSession('token-a','STUDENT_A');repository.saveEvent(EventNormalizer.normalizeExam({courseCode:'TEST1001',examDate:'2026-12-12'},'STUDENT_A'));
    const response=await request('/api/sources/sync','token-a',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"source":"vtop","studentId":"STUDENT_B"}'});
    expect(response.status).toBe(502);expect(repository.getAllEvents('STUDENT_A')).toHaveLength(1);
    expect(repository.getAllEvents('STUDENT_A')[0]?.status).toBe('scheduled');
  });
  it('rejects legacy direct university-cookie registration',async()=>{
    loginSession('token-a','STUDENT_A');
    expect((await request('/api/sources/connect','token-a',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"source":"vtop","sessionCookie":"JSESSIONID=forged"}'})).status).toBe(409);
  });
  it('validates and serves direct LMS login via POST /api/sources/lms/connect',async()=>{
    loginSession('token-a','STUDENT_A');
    expect((await request('/api/sources/lms/connect','token-a',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status).toBe(400);
    const auth=vi.spyOn(LmsConnector.prototype,'authenticatePublished').mockImplementation(async function(this:LmsConnector){
      this.setSession({source:'lms',cookies:'MoodleSession=test',csrfToken:'k',authorizedId:'42',createdAt:new Date().toISOString()});
    });
    const sync=vi.spyOn(LmsConnector.prototype,'sync').mockResolvedValue({
      source:'lms',success:true,items:[],normalizedEvents:[],isPartial:false,sourceStatus:'live_synced',connectionMethod:'attended_session',fetchedAt:new Date().toISOString(),
    });
    const res=await request('/api/sources/lms/connect','token-a',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"password":"custom-password"}'});
    expect(res.status).toBe(200);
    const body=await res.json() as any;
    expect(body.success).toBe(true);
    expect(body.statusReports).toBeDefined();
    expect(body.health).toBeDefined();
    expect(Array.isArray(body.events)).toBe(true);
    expect(auth).toHaveBeenCalledWith({username:'STUDENT_A',password:'custom-password',host:'lms.vit.ac.in'});
    expect(sync).toHaveBeenCalled();
  });
});
