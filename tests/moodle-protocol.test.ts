import {afterEach,describe,it,expect,vi} from 'vitest';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {MoodleClient} from '../src/connectors/moodle/moodleClient.js';
import {assessmentDetails, moduleSectionTeacher, publishedDate} from '../src/connectors/moodle/assessmentHtml.js';
import {vtopHttpsAgent} from '../src/connectors/vtop/vtopAuth.js';
import {parsePersonalCalendar} from '../src/connectors/moodle/moodleConnector.js';
import {LmsConnector} from '../src/connectors/lms/lmsConnector.js';
import {VitolConnector} from '../src/connectors/vitol/vitolConnector.js';

const login='<form action="https://lms.vit.ac.in/login/index.php"><input name="logintoken" value="synthetic-token"><input name="username"><input name="password"></form>';
const protectedPage='<script>M.cfg={"sesskey":"syntheticKey","userId":42};</script>';
const event={id:101,name:'Synthetic assignment',component:'mod_assign',eventtype:'due',timestart:1796409000,course:{id:7,shortname:'TEST1001',fullname:'Fictional Course'}};
function upstream(replies:Array<{status?:number;headers?:any;body?:string}>){
  const requests:Array<{options:any;body:string}>=[];
  vi.spyOn(https,'request').mockImplementation(((options:any,callback:any)=>{
    const req=new EventEmitter() as any;req.destroy=vi.fn();req.end=(body='')=>{
      requests.push({options,body});const reply=replies.shift();if(!reply)throw Error('Unexpected upstream request');
      const res=new EventEmitter() as any;res.statusCode=reply.status||200;res.headers=reply.headers||{};callback(res);
      if(reply.body)res.emit('data',Buffer.from(reply.body));res.emit('end');
    };return req;
  }) as any);return requests;
}
afterEach(()=>vi.restoreAllMocks());
describe('Moodle attended protocol with fictional data',()=>{
  it('prefers an explicit unsubmitted status over a generic completion button',()=>{
    const html='<body id="page-mod-assign-view"><h1>Assignment</h1><ol class="breadcrumb"><li><a href="/course/view.php?id=7">TEST1001</a></li></ol><div data-region="completion-info"><button class="btn-success">Done</button></div><table class="submissionstatustable"><tr><td>No submission</td></tr></table></body>';
    expect(assessmentDetails(html,'lms.vit.ac.in','assign').isCompleted).toBe(false);
  });
  it('extracts distinct opening and closing dates from labels in the same activity block',()=>{
    const html='<body id="page-mod-quiz-view"><h1>Quiz</h1><ol class="breadcrumb"><li><a href="/course/view.php?id=7">TEST1001</a></li></ol><div class="activity-dates"><strong>Opens:</strong> 3 December 2026, 09:00 AM <strong>Closes:</strong> 4 December 2026, 10:30 AM</div></body>';
    expect(assessmentDetails(html,'vitolcc.vit.ac.in','quiz')).toMatchObject({opensAt:'2026-12-03T03:30:00.000Z',deadline:'2026-12-04T05:00:00.000Z'});
  });
  it('keeps the old VITOL host and cookies together after a failed portal switch',async()=>{
    const connector=new VitolConnector();
    const login=vi.spyOn(MoodleClient.prototype,'login').mockResolvedValueOnce({host:'vitolcc.vit.ac.in',cookies:['MoodleSession=old'],sesskey:'oldKey',userId:42}).mockRejectedValueOnce(new Error('Synthetic outage'));
    await connector.authenticate('SYNTHETIC','test-only');
    await expect(connector.authenticate('SYNTHETIC','test-only','vitolcc2')).rejects.toThrow('Synthetic outage');
    expect(login).toHaveBeenCalledTimes(2);
    expect(connector.getStatusReport().host).toBe('vitolcc.vit.ac.in');
    expect(connector.getSession()?.cookies).toBe('MoodleSession=old');
  });
  it('refuses to use another host’s session before any network request',async()=>{
    const client=new MoodleClient('vitolcc2.vit.ac.in');
    const requests=upstream([]);
    await expect(client.enrolledCourses({host:'vitolcc.vit.ac.in',cookies:['MoodleSession=old'],sesskey:'oldKey',userId:42})).rejects.toMatchObject({code:'AUTH_EXPIRED'});
    expect(requests).toHaveLength(0);
  });
  it('does not restore stale connection state after a pending login is disconnected',async()=>{
    const connector=new VitolConnector();let reject!: (error:Error)=>void;
    vi.spyOn(MoodleClient.prototype,'login').mockImplementation(()=>new Promise((_resolve,rejectLogin)=>{reject=rejectLogin;}));
    const pending=connector.authenticate('SYNTHETIC','test-only');connector.clearSession();reject(new Error('Synthetic outage'));
    await expect(pending).rejects.toThrow('Synthetic outage');
    expect(connector.getStatusReport().status).toBe('unconfigured');
    expect(connector.getSession()).toBeUndefined();
  });
  it('does not treat a course list with upstream warnings as an authoritative empty list',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    upstream([{body:protectedPage},{body:JSON.stringify([{error:false,data:{courses:[],warnings:[{warningcode:'partial'}]}}])}]);
    await expect(client.enrolledCourses({host:'lms.vit.ac.in',userId:42,sesskey:'syntheticKey',cookies:['MoodleSession=synthetic']})).rejects.toMatchObject({code:'PARSER_ERROR'});
  });
  it('rejects repeated course identities in the enrolled list',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const course={id:7,fullname:'Synthetic Course',shortname:'TEST1001'};
    upstream([{body:protectedPage},{body:JSON.stringify([{error:false,data:{courses:[course,course]}}])}]);
    await expect(client.enrolledCourses({host:'lms.vit.ac.in',userId:42,sesskey:'syntheticKey',cookies:['MoodleSession=synthetic']})).rejects.toMatchObject({code:'PARSER_ERROR'});
  });
  it.each([['lms', LmsConnector], ['vitol', VitolConnector]] as const)(
    'checks %s instructors serially after fetching the personal calendar',
    async (source, Connector) => {
      const connector = new Connector();
      connector.setSession({source,cookies:'MoodleSession=synthetic',csrfToken:'testKey',authorizedId:'42',createdAt:new Date().toISOString()});
      const registrations = Array.from({length:7}, (_, index) => ({
        courseCode: `TEST${1000 + index}`, classId: `CLASS${index}`, faculty:'Iris Example',
      }));
      vi.spyOn(MoodleClient.prototype, 'enrolledCourses').mockResolvedValue(registrations.map((row, index) => ({
        id:index + 1, shortname:row.courseCode, fullname:row.courseCode,
      })));
      let active = 0;
      let peak = 0;
      const teachers = vi.spyOn(MoodleClient.prototype, 'courseTeachers').mockImplementation(async () => {
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        return 'Teacher: Iris Example';
      });
      vi.spyOn(MoodleClient.prototype, 'calendar').mockImplementation(async () => {
        expect(teachers).not.toHaveBeenCalled();
        expect(active).toBe(0);
        return [];
      });
      const result = await connector.sync({studentId:'SYNTHETIC',timetable:{semesterId:'CH202600001',registrations}});
      expect(result.success).toBe(true);
      expect(peak).toBe(1);
      expect(teachers).toHaveBeenCalledTimes(7);
      expect(connector.getStatusReport().matchedCourses).toHaveLength(7);
    },
  );
  it('verifies older Moodle dashboards using one own profile ID and the current logout session key',async()=>{
    const oldPage='<script>M.cfg={"sesskey":"syntheticKey"};</script><a href="/user/profile.php?id=42">Profile</a><a href="/login/logout.php?sesskey=syntheticKey">Logout</a>';
    upstream([{body:login},{body:oldPage},{body:oldPage}]);
    expect((await new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','separate password')).userId).toBe(42);
    vi.restoreAllMocks();const ambiguous=oldPage+'<a href="/user/profile.php?id=43">Other profile</a>';
    upstream([{body:login},{body:ambiguous},{body:ambiguous}]);
    await expect(new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','separate password')).rejects.toMatchObject({code:'SESSION_UNVERIFIED'});
  });
  it('preserves exact passwords, reuses authenticated response, and reads only the session calendar',async()=>{
    const requests=upstream([{body:login,headers:{'set-cookie':['MoodleSession=initial; Path=/']}},
      {status:303,headers:{location:'/my/','set-cookie':['MoodleSession=rotated; Path=/']}},
      {body:protectedPage},{body:protectedPage},
      {body:JSON.stringify([{error:false,data:{events:[event],lastid:101}}])}]);
    const client=new MoodleClient('lms.vit.ac.in');const session=await client.login('SYNTHETIC',' exact password ');
    expect(new URLSearchParams(requests[1]!.body).get('password')).toBe(' exact password ');
    expect(new URLSearchParams(requests[1]!.body).get('logintoken')).toBe('synthetic-token');
    expect(requests[2]!.options.headers.Cookie).toBe('MoodleSession=rotated');
    expect(requests).toHaveLength(3);
    expect(await client.calendar(session)).toHaveLength(1);
    expect(requests.every(r=>r.options.rejectUnauthorized===true && r.options.hostname==='lms.vit.ac.in')).toBe(true);
    const args=JSON.parse(requests.at(-1)!.body)[0].args;expect(args.userid).toBeUndefined();
    expect(args.limitnum).toBe(50);
  });
  it('rejects a public HTTP 200 login page and never calls it a verified empty calendar',async()=>{
    upstream([{body:login},{body:login},{body:login}]);
    await expect(new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','wrong')).rejects.toMatchObject({code:'AUTH_EXPIRED'});
  });
  it('distinguishes explicit upstream invalid-login messages from an unverified session',async()=>{
    const requests=upstream([{body:login},{body:login+'<div role="alert">Invalid login, please try again</div>'}]);
    await expect(new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','wrong')).rejects.toMatchObject({message:'University rejected the account credentials published in VTOP: invalid login.'});
    expect(requests).toHaveLength(2);
  });
  it('does not submit credentials if the portal introduces CAPTCHA',async()=>{
    const requests=upstream([{body:login+'<div class="g-recaptcha"></div>'}]);
    await expect(new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','password')).rejects.toMatchObject({code:'CAPTCHA_REQUIRED'});
    expect(requests).toHaveLength(1);
  });
  it('never forwards credentials or cookies to another host',async()=>{
    const requests=upstream([{status:302,headers:{location:'https://foreign.example/login'}}]);
    await expect(new MoodleClient('vitolcc.vit.ac.in').login('SYNTHETIC','password')).rejects.toMatchObject({code:'INVALID_CONFIG'});
    expect(requests).toHaveLength(1);
  });
  it('rejects identity changes and expired sesskeys',async()=>{
    const client=new MoodleClient('vitolcc.vit.ac.in');const session={host:client.host,cookies:['MoodleSession=synthetic'],sesskey:'syntheticKey',userId:42};
    upstream([{body:protectedPage.replace('42','43')}]);
    await expect(client.calendar(session)).rejects.toMatchObject({code:'AUTH_EXPIRED'});
    vi.restoreAllMocks();upstream([{body:protectedPage},{body:JSON.stringify([{error:true,exception:{errorcode:'invalidsesskey'}}])}]);
    await expect(client.calendar(session)).rejects.toMatchObject({code:'AUTH_EXPIRED'});
  });
  it('distinguishes a verified zero-course response from an unmatched course list',async()=>{
    const connector=new LmsConnector();
    connector.setSession({source:'lms',cookies:'MoodleSession=synthetic',csrfToken:'syntheticKey',authorizedId:'42',createdAt:new Date().toISOString()});
    const enrolled=vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([]);
    const calendar=vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([]);
    const options={studentId:'SYNTHETIC',timetable:{semesterId:'CH202600001',registrations:[{courseCode:'TEST1001',classId:'CH01',faculty:'Iris Example'}]}};
    expect(await connector.sync(options)).toMatchObject({success:true,isPartial:false,normalizedEvents:[]});
    expect(connector.getStatusReport()).toMatchObject({courseAvailability:'empty',enrolledCourseCount:0,status:'live_synced'});
    expect(connector.getStatusReport()).toMatchObject({calendarVerifiedAt:expect.any(String),calendarAssessmentCount:0,courseMapping:[]});
    enrolled.mockResolvedValue([{id:7,fullname:'OTHER2000',shortname:'OTHER2000'}]);
    calendar.mockResolvedValue([{...event,course:{id:7,shortname:'OTHER2000'}}]);
    expect(await connector.sync(options)).toMatchObject({success:true,isPartial:true,normalizedEvents:[{semesterVerification:'unverified'}]});
    expect(connector.getStatusReport()).toMatchObject({courseAvailability:'unmatched',enrolledCourseCount:1,status:'degraded'});
  });

  it('recognizes a verified empty JSON response and rejects unrelated HTML',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    upstream([{body:protectedPage},{body:'[{"error":false,"data":{"events":[],"lastid":0}}]'}]);
    expect(await client.calendar(session)).toEqual([]);
    vi.restoreAllMocks();upstream([{body:protectedPage},{body:'<html>University maintenance</html>'}]);
    await expect(client.calendar(session)).rejects.toMatchObject({code:'PARSER_ERROR'});
  });
  it('reads enrolled courses from the authenticated older dashboard if its course-list service is missing',async()=>{
    const dashboard=protectedPage+'<div data-region="courses-view"><div class="card courses-view-course-item"><h4><a href="/course/view.php?id=7">TEST1001 &amp; Lab</a></h4></div></div>';
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:client.host,cookies:[],sesskey:'oldKey',userId:42};
    const requests=upstream([{body:JSON.stringify([{error:true,exception:{errorcode:'invalidrecord',message:'Private upstream detail'}}])},{body:dashboard}]);
    expect(await client.enrolledCourses(session)).toEqual([{id:7,fullname:'TEST1001 & Lab',shortname:'TEST1001 & Lab'}]);
    expect(requests[0]?.options.path).toBe('/lib/ajax/service.php?sesskey=oldKey');
    expect(requests[1]?.options.path).toBe('/my/');
  });
  it('identifies the rejected resource and keeps arbitrary Moodle error details private',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    upstream([{body:protectedPage},{body:JSON.stringify([{error:true,exception:{errorcode:'invalidparameter',message:'Private upstream detail'}}])}]);
    await expect(client.calendar(session)).rejects.toMatchObject({code:'PARSER_ERROR',message:'Moodle rejected the calendar request (invalidparameter).'});
    vi.restoreAllMocks();
    upstream([{body:JSON.stringify([{error:true,exception:{errorcode:'private-student-value'}}])}]);
    await expect(client.enrolledCourses(session)).rejects.toMatchObject({code:'PARSER_ERROR',message:'Moodle rejected the course list request.'});
  });
  it('verifies the landing-page identity when the dashboard endpoint is missing', async () => {
    const client = new MoodleClient('lms.vit.ac.in');
    const session = {host:client.host,cookies:[],sesskey:'oldKey',userId:42};
    const requests = upstream([{status:404},{body:protectedPage},{body:JSON.stringify([{error:false,data:{events:[event]}}])}]);
    expect(await client.calendar(session)).toEqual([event]);
    expect(requests.map(r=>r.options.path)).toEqual(['/my/','/','/lib/ajax/service.php?sesskey=syntheticKey']);
  });
  it('stops on a Moodle permission error without trying an alternate calendar', async () => {
    const connector = new LmsConnector();
    connector.setSession({source:'lms',cookies:'MoodleSession=synthetic',csrfToken:'oldKey',authorizedId:'42',createdAt:new Date().toISOString()});
    const requests=upstream([{body:protectedPage},{body:JSON.stringify([{error:true,exception:{errorcode:'nopermissions'}}])}]);
    expect(await connector.sync({studentId:'SYNTHETIC'})).toMatchObject({success:false,errorClassification:'ACCESS_DENIED'});
    expect(requests).toHaveLength(2);
  });
  it('uses the UniCC monthly calendar endpoint on the HTML compatibility path',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    const html='<table class="calendartable"><tr><td class="day hasevent"><a href="/mod/assign/view.php?id=31">Assignment</a></td></tr></table>';
    const month={body:JSON.stringify([{error:false,data:{html}}])};
    const requests=upstream([{body:protectedPage},month,month,month]);
    expect(await client.htmlCalendar(session,'assign')).toEqual(['https://lms.vit.ac.in/mod/assign/view.php?id=31']);
    expect(requests.slice(1).every(r=>r.options.path.includes('info=core_calendar_get_calendar_monthly_view'))).toBe(true);
    expect(JSON.parse(requests[1]!.body)[0].args.view).toBe('monthblock');
  });
  it('retains authenticated calendar links when a later month is temporarily unavailable',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    const html='<table class="calendartable"><tr><td class="day hasevent"><a href="/mod/assign/view.php?id=31">Assignment</a></td></tr></table>';
    upstream([{body:protectedPage},{body:JSON.stringify([{error:false,data:{html}}])},{status:503},{status:503}]);
    expect(await client.htmlCalendar(session,'assign')).toEqual(['https://lms.vit.ac.in/mod/assign/view.php?id=31']);
    expect(client.calendarMonthsIncomplete).toBe(true);
  });
  it('does not suppress an access denial on a later calendar month',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    const html='<table class="calendartable"><tr><td class="day hasevent"><a href="/mod/assign/view.php?id=31">Assignment</a></td></tr></table>';
    upstream([{body:protectedPage},{body:JSON.stringify([{error:false,data:{html}}])},{status:403}]);
    await expect(client.htmlCalendar(session,'assign')).rejects.toMatchObject({code:'ACCESS_DENIED'});
  });
  it('follows personal calendar pagination and rejects a repeated page',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    const page=Array.from({length:50},(_,i)=>({...event,id:i+1}));
    const requests=upstream([{body:protectedPage},{body:JSON.stringify([{error:false,data:{events:page,lastid:50}}])},{body:JSON.stringify([{error:false,data:{events:[],lastid:0}}])}]);
    expect(await client.calendar(session)).toHaveLength(50);expect(JSON.parse(requests[2]!.body)[0].args.aftereventid).toBe(50);
    vi.restoreAllMocks();upstream([{body:protectedPage},{body:JSON.stringify([{error:false,data:{events:page,lastid:50}}])},{body:JSON.stringify([{error:false,data:{events:[page[0]],lastid:1}}])}]);
    await expect(client.calendar(session)).rejects.toMatchObject({code:'PARSER_ERROR'});
  });
  it('continues a bounded calendar scan using the same query and a verified cursor',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    const pages=Array.from({length:10},(_,page)=>({body:JSON.stringify([{error:false,data:{
      events:Array.from({length:50},(_,index)=>({...event,id:page*50+index+1})),lastid:(page+1)*50,
    }}])}));
    const requests=upstream([{body:protectedPage},...pages,{body:JSON.stringify([{error:false,data:{events:[{...event,id:501}],lastid:501}}])}]);
    const coverage:import('../src/connectors/moodle/moodleClient.js').CalendarCoverage={partial:false};
    expect(await client.calendar(session,10_000,123,coverage)).toHaveLength(500);
    expect(coverage).toEqual({partial:true,afterEventId:500,from:123});
    expect(await client.calendar(session,10_000,999,coverage)).toHaveLength(1);
    expect(JSON.parse(requests.at(-1)!.body)[0].args).toMatchObject({aftereventid:500,timesortfrom:123});
    expect(coverage.afterEventId).toBeUndefined();
  });

  it('extracts faculty from the selected module, without using an adjacent section',()=>{
    const html='<li id="section-1"><h3 class="sectionname">Dr. Iris Example</h3><ul><li id="module-14"></li></ul></li><li id="section-2"><h3 class="sectionname">Dr. Other Faculty</h3><ul><li id="module-15"></li></ul></li>';
    expect(moduleSectionTeacher(html,'14')).toBe('Iris Example');
    expect(moduleSectionTeacher(html,'99')).toBeUndefined();
  });

  it('uses published event IDs and clocks without invented courses or quiz times',()=>{
    const assignments=parsePersonalCalendar([event,{...event,id:102}], 'lms');
    expect(assignments[0]!.sourceEventId).not.toBe(assignments[1]!.sourceEventId);
    expect(parsePersonalCalendar([{...event,component:'mod_quiz'}],'lms')).toEqual([]);
    const [quiz]=parsePersonalCalendar([{...event,component:'mod_quiz',eventtype:'close',course:{id:7}}],'vitol');
    expect(quiz?.openDate).toBeUndefined();expect(quiz?.courseCode).toBe('UNKNOWN');expect(quiz?.dueDate).toBeDefined();
    expect(()=>parsePersonalCalendar([{...event,timestart:undefined}],'lms')).toThrow();
  });
  it('keeps direct assignment and quiz URLs and rejects dashboards or other hosts', async () => {
    const quizHost = 'vitolcc1.vit.ac.in';
    const quiz = {...event, component: 'mod_quiz', eventtype: 'close'};
    const quizUrl = `https://${quizHost}/mod/quiz/view.php?id=31`;
    vi.spyOn(MoodleClient.prototype, 'login').mockResolvedValue({host: quizHost, cookies: [], sesskey: 'syntheticKey', userId: 42});
    vi.spyOn(MoodleClient.prototype, 'calendar').mockResolvedValue([
      {...quiz, action: {url: '/mod/quiz/view.php?id=31&sesskey=omit-this'}, url: '/my/'},
      {...quiz, id: 102, action: {url: '/my/'}, url: quizUrl},
      {...quiz, id: 103, action: {url: 'https://vitolcc2.vit.ac.in/mod/quiz/view.php?id=31'}, url: '/course/view.php?id=7'},
    ]);
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue('Teacher: Iris Example');
    vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Synthetic quiz'});
    const connector = new VitolConnector();
    await connector.authenticatePublished({host: quizHost, username: 'SYNTHETIC', password: 'test-only'});
    const result = await connector.sync({studentId: 'SYNTHETIC',timetable:{semesterId:'CH202600001',registrations:[{courseCode:'TEST1001',classId:'CH01',faculty:'Iris Example'}]}});
    expect(result.normalizedEvents.map(item => item.submissionUrl)).toEqual([quizUrl, undefined]);

    const [assignment] = parsePersonalCalendar([{
      ...event, action: {url: '/mod/assign/view.php?id=11&amp;action=editsubmission&amp;sesskey=omit-this'},
      url: '/mod/assign/view.php?id=11',
    }], 'lms', 'lms.vit.ac.in');
    expect(assignment?.submissionUrl).toBe('https://lms.vit.ac.in/mod/assign/view.php?id=11&action=editsubmission');
  });
  it('keeps source sessions isolated and reports successful verification only after sync',async()=>{
    vi.spyOn(MoodleClient.prototype,'login').mockResolvedValue({host:'lms.vit.ac.in',cookies:['MoodleSession=private'],sesskey:'privateKey',userId:42});
    vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([event]);
    const a=new LmsConnector(),b=new LmsConnector(),vitol=new VitolConnector();
    await a.authenticate('SYNTHETIC','password');expect(a.getStatusReport().status).not.toBe('live_synced');
    expect(await a.sync({studentId:'OWNER_A'})).toMatchObject({success:true,isPartial:true,normalizedEvents:[{semesterVerification:'unverified'}]});
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue('Teacher: Iris Example');
    const result=await a.sync({studentId:'OWNER_A',timetable:{semesterId:'CH202600001',registrations:[{courseCode:'TEST1001',classId:'CH01',faculty:'Iris Example'}]}});expect(result.success).toBe(true);expect(result.normalizedEvents[0]?.ownerUserId).toBe('OWNER_A');
    expect(b.getSession()).toBeUndefined();expect(vitol.getSession()).toBeUndefined();
    expect(JSON.stringify(a.getStatusReport())).not.toMatch(/privateKey|MoodleSession/);
    a.clearSession();expect(await a.sync({studentId:'OWNER_A'})).toMatchObject({success:false,sourceStatus:'unconfigured',normalizedEvents:[]});
  });
  it('cannot restore university cookies after disconnecting during a pending login',async()=>{
    let release:(value:any)=>void=()=>{};
    vi.spyOn(MoodleClient.prototype,'login').mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
    const connector=new LmsConnector();const pending=connector.authenticate('SYNTHETIC','password');connector.clearSession();
    release({host:'lms.vit.ac.in',cookies:['MoodleSession=private'],sesskey:'privateKey',userId:42});
    await expect(pending).rejects.toMatchObject({code:'AUTH_EXPIRED'});expect(connector.getSession()).toBeUndefined();
  });

  it('allows valid courses and calendar events alongside benign warnings',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:'lms.vit.ac.in',userId:42,sesskey:'syntheticKey',cookies:['MoodleSession=synthetic']};
    const course={id:7,fullname:'Synthetic Course',shortname:'TEST1001'};
    upstream([
      {body:JSON.stringify([{error:false,data:{courses:[course],warnings:[{warningcode:'minor'}]}}])},
      {body:protectedPage},
      {body:JSON.stringify([{error:false,data:{events:[event],lastid:101,warnings:[{warningcode:'minor'}]}}])},
    ]);
    expect(await client.enrolledCourses(session)).toEqual([course]);
    expect(await client.calendar(session)).toEqual([event]);
  });

  it('classifies TLS certificate errors as TLS_FAILURE and ignores passive captcha theme text',async()=>{
    vi.spyOn(https,'request').mockImplementation(((_opts:any,_cb:any)=>{
      const req=new EventEmitter() as any;req.destroy=vi.fn();
      req.end=()=>{const err=new Error('unable to verify the first certificate') as NodeJS.ErrnoException;err.code='UNABLE_TO_VERIFY_LEAF_SIGNATURE';req.emit('error',err);};
      return req;
    }) as any);
    await expect(new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','password')).rejects.toMatchObject({code:'TLS_FAILURE'});
    vi.restoreAllMocks();
    const passiveThemeLogin=login+'<script>var themeConfig = { captchaProvider: "g-recaptcha" };</script>';
    upstream([{body:passiveThemeLogin},{body:protectedPage}]);
    expect((await new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','password')).userId).toBe(42);
  });

  it('reads explicit teacher contacts in newer Moodle markup and ignores manager or participant names',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    upstream([{body:'<div data-region="course-contacts"><p>Instructor: Dr. Iris Example</p><p>Manager: Other Person</p></div><div class="participants">Student: Ignore Person</div>'}]);
    expect(await client.courseTeachers(session,7)).toBe('Teacher: Iris Example');
  });
  it('strips honorifics from courseTeachers, filters empty cookies, resets stale PARSER_ERROR, and refuses to invent a fallback deadline time',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:'lms.vit.ac.in',cookies:['MoodleSession=s'],sesskey:'syntheticKey',userId:42};
    upstream([{body:'<ul class="teachers"><li>Teacher: Prof. Dr. Iris Example</li></ul>'}]);
    expect((await client.courseTeachers(session,7))?.trim()).toBe('Teacher: Iris Example');

    const connector=new LmsConnector();
    connector.setSession({source:'lms',cookies:'MoodleSession=a; ; ',csrfToken:'syntheticKey',authorizedId:'42',createdAt:new Date().toISOString()});
    expect(connector.getSession()?.cookies).toBe('MoodleSession=a');

    connector.recordFailure('PARSER_ERROR','old parse failure');
    (connector as any).session=undefined;
    expect(await connector.sync({studentId:'SYNTHETIC'})).toMatchObject({success:false,errorClassification:'AUTH_EXPIRED'});

    vi.restoreAllMocks();
    const vitol=new VitolConnector();
    vitol.setSession({source:'vitol',cookies:'MoodleSession=s',csrfToken:'syntheticKey',authorizedId:'42',createdAt:new Date().toISOString()});
    const monthHtml='<table class="calendartable"><tr><td class="day hasevent" data-year="2026" data-month="12" data-day="18"><a href="/mod/quiz/view.php?id=88">Quiz 88</a></td></tr></table>';
    const noDatesActivity='<body id="page-mod-quiz-view"><h1>Quiz 88</h1><ol class="breadcrumb"><li><a href="/course/view.php?id=7">TEST1001</a></li></ol></body>';
    upstream([
      {body:protectedPage},
      {body:JSON.stringify([{error:true,exception:{errorcode:'invalidparameter'}}])},
      {body:JSON.stringify([{error:false,data:{html:monthHtml}}])},
      {body:JSON.stringify([{error:false,data:{html:'<table class="calendartable"></table>'}}])},
      {body:noDatesActivity},
    ]);
    const res=await vitol.sync({studentId:'SYNTHETIC'});
    expect(res.success).toBe(true);
    expect(res.isPartial).toBe(true);
    expect(res.normalizedEvents).toHaveLength(1);
    expect(res.normalizedEvents[0]).toMatchObject({calendarDate:'2026-12-18',personalCalendarVerified:true});
    expect(res.normalizedEvents[0]?.dueAt).toBeUndefined();
  });

  it('parses quizinfo available until as deadline and preserves PM with seconds',()=>{
    expect(publishedDate('12 December 2026, 11:59:59 PM')).toBe('2026-12-12T18:29:00.000Z');
    expect(publishedDate('December 12, 2026, 11:59:59 PM')).toBe('2026-12-12T18:29:00.000Z');
    const html='<body id="page-mod-quiz-view"><h1>Quiz</h1><ol class="breadcrumb"><li><a href="/course/view.php?id=7">TEST1001</a></li></ol><div class="quizinfo"><p>This quiz opened on 10 December 2026, 09:00:00 AM</p><p>Available until 12 December 2026, 11:59:59 PM</p></div></body>';
    expect(assessmentDetails(html,'vitolcc.vit.ac.in','quiz')).toMatchObject({
      opensAt:'2026-12-10T03:30:00.000Z',
      deadline:'2026-12-12T18:29:00.000Z',
    });
  });

  it('maps login HTML returned to ajax() as AUTH_EXPIRED and retries transient 503 on read calls',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:'lms.vit.ac.in',cookies:['MoodleSession=s'],sesskey:'syntheticKey',userId:42};
    upstream([
      {status:503},
      {body:protectedPage},
      {body:'<form><input name="username"><input name="password"></form>'},
    ]);
    await expect(client.calendar(session)).rejects.toMatchObject({code:'AUTH_EXPIRED'});

    vi.restoreAllMocks();
    const session2={...session};
    const requests=upstream([
      {body:protectedPage},
      {status:503},
      {body:JSON.stringify([{error:false,data:{events:[event],lastid:101}}])},
    ]);
    expect(await client.calendar(session2)).toHaveLength(1);
    expect(requests.every(r=>r.options.agent===vtopHttpsAgent)).toBe(true);
  });
});
