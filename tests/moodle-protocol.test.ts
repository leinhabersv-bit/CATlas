import {afterEach,describe,it,expect,vi} from 'vitest';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {MoodleClient} from '../src/connectors/moodle/moodleClient.js';
import {parsePersonalCalendar} from '../src/connectors/moodle/moodleConnector.js';
import {LmsConnector} from '../src/connectors/lms/lmsConnector.js';
import {VitolConnector} from '../src/connectors/vitol/vitolConnector.js';
import {computeMaterialHash} from '../src/domain/crypto.js';

const login='<form action="https://lms.vit.ac.in/login/index.php"><input name="logintoken" value="synthetic-token"><input name="username"><input name="password"></form>';
const protectedPage='<script>M.cfg={"sesskey":"syntheticKey","userId":42};</script>';
const event={id:101,name:'Synthetic assignment',component:'mod_assign',eventtype:'due',timestart:Math.floor(Date.now()/1000)+86400,course:{id:7,shortname:'TEST1001',fullname:'Fictional Course'}};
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
  it.each([['lms', LmsConnector], ['vitol', VitolConnector]] as const)(
    'checks %s instructors in bounded batches before fetching assessments',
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
        expect(teachers).toHaveBeenCalledTimes(7);
        expect(active).toBe(0);
        return [];
      });
      const result = await connector.sync({studentId:'SYNTHETIC',timetable:{semesterId:'CH202600001',registrations}});
      expect(result.success).toBe(true);
      expect(peak).toBe(3);
      expect(connector.getStatusReport().matchedCourses).toHaveLength(7);
    },
  );
  it('verifies older Moodle dashboards using one own profile ID and the current logout session key',async()=>{
    const oldPage='<script>M.cfg={"sesskey":"syntheticKey"};</script><a href="/user/profile.php?id=42">Profile</a><a href="/login/logout.php?sesskey=syntheticKey">Logout</a>';
    upstream([{body:login},{body:oldPage},{body:oldPage}]);
    expect((await new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','separate password')).userId).toBe(42);
    vi.restoreAllMocks();const ambiguous=oldPage+'<a href="/user/profile.php?id=43">Other profile</a>';
    upstream([{body:login},{body:ambiguous},{body:ambiguous}]);
    await expect(new MoodleClient('lms.vit.ac.in').login('SYNTHETIC','separate password')).rejects.toMatchObject({code:'AUTH_EXPIRED'});
  });
  it('preserves exact passwords, rotates cookies, verifies a protected page and reads only the session calendar',async()=>{
    const requests=upstream([{body:login,headers:{'set-cookie':['MoodleSession=initial; Path=/']}},
      {status:303,headers:{location:'/my/','set-cookie':['MoodleSession=rotated; Path=/']}},
      {body:protectedPage},{body:protectedPage},{body:protectedPage},
      {body:JSON.stringify([{error:false,data:{events:[event],lastid:101}}])}]);
    const client=new MoodleClient('lms.vit.ac.in');const session=await client.login('SYNTHETIC',' exact password ');
    expect(new URLSearchParams(requests[1]!.body).get('password')).toBe(' exact password ');
    expect(new URLSearchParams(requests[1]!.body).get('logintoken')).toBe('synthetic-token');
    expect(requests[2]!.options.headers.Cookie).toBe('MoodleSession=rotated');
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
    const requests=upstream([{body:dashboard},{body:JSON.stringify([{error:true,exception:{errorcode:'invalidrecord',message:'Private upstream detail'}}])}]);
    expect(await client.enrolledCourses(session)).toEqual([{id:7,fullname:'TEST1001 & Lab',shortname:'TEST1001 & Lab'}]);
    expect(requests[1]?.options.path).toBe('/lib/ajax/service.php?sesskey=syntheticKey');
  });
  it('identifies the rejected resource and keeps arbitrary Moodle error details private',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');
    const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    upstream([{body:protectedPage},{body:JSON.stringify([{error:true,exception:{errorcode:'invalidparameter',message:'Private upstream detail'}}])}]);
    await expect(client.calendar(session)).rejects.toMatchObject({code:'PARSER_ERROR',message:'Moodle rejected the calendar request (invalidparameter).'});
    vi.restoreAllMocks();
    upstream([{body:protectedPage},{body:JSON.stringify([{error:true,exception:{errorcode:'private-student-value'}}])}]);
    await expect(client.enrolledCourses(session)).rejects.toMatchObject({code:'PARSER_ERROR',message:'Moodle rejected the course list request.'});
  });
  it('follows personal calendar pagination and rejects a repeated page',async()=>{
    const client=new MoodleClient('lms.vit.ac.in');const session={host:client.host,cookies:[],sesskey:'syntheticKey',userId:42};
    const page=Array.from({length:50},(_,i)=>({...event,id:i+1}));
    const requests=upstream([{body:protectedPage},{body:JSON.stringify([{error:false,data:{events:page,lastid:50}}])},{body:JSON.stringify([{error:false,data:{events:[],lastid:0}}])}]);
    expect(await client.calendar(session)).toHaveLength(50);expect(JSON.parse(requests[2]!.body)[0].args.aftereventid).toBe(50);
    vi.restoreAllMocks();upstream([{body:protectedPage},{body:JSON.stringify([{error:false,data:{events:page,lastid:50}}])},{body:JSON.stringify([{error:false,data:{events:[page[0]],lastid:1}}])}]);
    await expect(client.calendar(session)).rejects.toMatchObject({code:'PARSER_ERROR'});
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
    const connector = new VitolConnector();
    await connector.authenticatePublished({host: quizHost, username: 'SYNTHETIC', password: 'test-only'});
    const result = await connector.sync({studentId: 'SYNTHETIC'});
    expect(result.normalizedEvents.map(item => item.submissionUrl)).toEqual([quizUrl, quizUrl, undefined]);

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
    const result=await a.sync({studentId:'OWNER_A'});expect(result.success).toBe(true);expect(result.normalizedEvents[0]?.ownerUserId).toBe('OWNER_A');
    expect(b.getSession()).toBeUndefined();expect(vitol.getSession()).toBeUndefined();
    expect(JSON.stringify(a.getStatusReport())).not.toMatch(/privateKey|MoodleSession/);
    a.clearSession();expect((await a.sync({studentId:'OWNER_A'})).success).toBe(false);
  });
  it('cannot restore university cookies after disconnecting during a pending login',async()=>{
    let release:(value:any)=>void=()=>{};
    vi.spyOn(MoodleClient.prototype,'login').mockImplementation(()=>new Promise(resolve=>{release=resolve;}));
    const connector=new LmsConnector();const pending=connector.authenticate('SYNTHETIC','password');connector.clearSession();
    release({host:'lms.vit.ac.in',cookies:['MoodleSession=private'],sesskey:'privateKey',userId:42});
    await expect(pending).rejects.toMatchObject({code:'AUTH_EXPIRED'});expect(connector.getSession()).toBeUndefined();
  });

  it('does not overwrite auth_required or unconfigured status when restoring expired or missing sessions', () => {
    const connector = new LmsConnector();
    connector.setSession({
      source: 'lms',
      cookies: 'MoodleSession=synthetic',
      csrfToken: 'testKey',
      authorizedId: '42',
      createdAt: new Date().toISOString(),
    });
    const exported = connector.exportState();

    const expiredConnector = new LmsConnector();
    expiredConnector.restoreState({
      ...exported,
      session: { ...exported.session!, expiresAt: new Date(Date.now() - 60_000).toISOString() },
      report: { ...exported.report, status: 'live_synced' },
    });
    expect(expiredConnector.getStatusReport().status).toBe('auth_required');
    expect(expiredConnector.getSession()).toBeUndefined();

    const missingSessionConnector = new LmsConnector();
    missingSessionConnector.restoreState({
      ...exported,
      session: undefined,
      report: { ...exported.report, status: 'live_synced' },
    });
    expect(missingSessionConnector.getStatusReport().status).toBe('unconfigured');
    expect(missingSessionConnector.getSession()).toBeUndefined();
  });

  it('recomputes materialHash after updating title and faculty on matched courses', async () => {
    const connector = new LmsConnector();
    connector.setSession({
      source: 'lms',
      cookies: 'MoodleSession=synthetic',
      csrfToken: 'testKey',
      authorizedId: '42',
      createdAt: new Date().toISOString(),
    });
    vi.spyOn(MoodleClient.prototype, 'enrolledCourses').mockResolvedValue([
      { id: 7, shortname: 'CS101', fullname: 'Systems' },
    ]);
    vi.spyOn(MoodleClient.prototype, 'courseTeachers').mockResolvedValue('Teacher: Iris Example');
    vi.spyOn(MoodleClient.prototype, 'calendar').mockResolvedValue([
      {
        id: 101,
        name: 'UNKNOWN Assignment',
        component: 'mod_assign',
        eventtype: 'due',
        timestart: Math.floor(Date.now() / 1000) + 86400,
        course: { id: 7, shortname: 'Systems', fullname: 'Systems' },
      },
    ]);

    const result = await connector.sync({
      studentId: 'SYNTHETIC',
      timetable: {
        semesterId: 'CH202600001',
        registrations: [{ courseCode: 'CS101', classId: 'CH0001', faculty: 'Iris Example' }],
      },
    });
    expect(result.success).toBe(true);
    const saved = result.normalizedEvents[0]!;
    expect(saved.faculty).toBe('Iris Example');
    expect(saved.title).toBe('CS101 Assignment');
    expect(saved.materialHash).toBe(
      computeMaterialHash({
        title: saved.title,
        startsOn: saved.startsOn,
        startsAt: saved.startsAt,
        endsAt: saved.endsAt,
        reportingAt: saved.reportingAt,
        dueAt: saved.dueAt,
        venue: saved.venue,
        seatLocation: saved.seatLocation,
        seatNo: saved.seatNo,
        slot: saved.slot,
        faculty: saved.faculty,
        submissionUrl: saved.submissionUrl,
        cancellationReason: saved.cancellationReason,
        status: saved.status,
      })
    );
  });
});
