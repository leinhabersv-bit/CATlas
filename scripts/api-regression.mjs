// Run after build:server. All upstream traffic is synthetic; only loopback HTTP is used.
import assert from 'node:assert/strict';
import https from 'node:https';
import {EventEmitter} from 'node:events';
process.env.NODE_ENV='test';
delete process.env.DATABASE_URL;delete process.env.VERCEL;
const {app,appSessions,repository}=await import('../dist/server.js');
const {VtopConnector}=await import('../dist/connectors/vtop/vtopConnector.js');
const {VtopParser}=await import('../dist/connectors/vtop/vtopParser.js');
const {MoodleClient}=await import('../dist/connectors/moodle/moodleClient.js');
const {EventNormalizer}=await import('../dist/adapters/normalizer.js');
const original=https.request;
const replies=[];const requests=[];
https.request=(options,callback)=>{
  const req=new EventEmitter();let body='';req.write=data=>{body+=data;};req.destroy=()=>{};
  req.end=()=>{requests.push({options,body});const reply=replies.shift();assert(reply,`Unexpected upstream request ${options.path}`);
    const res=new EventEmitter();res.statusCode=reply.status??200;res.headers=reply.headers??{};callback(res);if(reply.body)res.emit('data',Buffer.from(reply.body));res.emit('end');};return req;
};
const semester='CH20262701';
const menu=`<select id="semesterSubId"><option value="${semester}">Fall Semester 2026-27</option></select>`;
const tt='<table><thead><tr><th>Course</th><th>Class Nbr</th><th>Faculty Details</th></tr></thead><tbody><tr><td><span>TEST1001</span> Synthetic Course</td><td>CH0001</td><td>9001 - Iris Example</td></tr></tbody></table>';
const exam='<table class="customTable"><tr><th>Course Code</th><th>Course Title</th><th>Class ID</th><th>Exam Date</th><th>Exam Time</th><th>Reporting Time</th><th>Notice</th></tr><tr><td>TEST1001</td><td>Synthetic Course</td><td>CH0001</td><td>12-Dec-2099</td><td>02:00 PM - 05:00 PM</td><td>01:30 PM</td><td></td></tr></table>';
const protectedPage='<input id="authorizedID" value="private-upstream-id"><input name="_csrf" value="private-csrf"><a>Sign out</a>';
const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const req=(route,cookie,options={})=>fetch(base+route,{...options,headers:{...(cookie?{Cookie:cookie}:{}),...options.headers}});
const post=(value)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
const cookieFrom=(response,name)=>response.headers.getSetCookie().map(c=>c.split(';')[0]).filter(c=>c.startsWith(`${name}=`)&&c.length>name.length+1).at(-1);
try {
  assert.deepEqual(VtopParser.parseRegistrations(tt),[{courseCode:'TEST1001',classId:'CH0001',faculty:'9001 - Iris Example',courseTitle:'Synthetic Course'}]);
  const ready=await req('/api/v1/status');assert.equal((await ready.json()).provider,'self-hosted');
  for(const path of ['workspace','semesters','timetable','events','exams','assignments','quizzes','changes','sources'])assert.equal((await req('/api/v1/'+path)).status,401,path);
  replies.push({headers:{'set-cookie':['JSESSIONID=initial; Path=/vtop']},body:'<form id="stdForm"><input name="_csrf" value="initial-csrf"></form>'},
    {status:302,headers:{location:'/vtop/login','set-cookie':['JSESSIONID=student; Path=/vtop']}},
    {body:'<form action="/vtop/login"><input name="_csrf" value="form-csrf"><input name="username"><input name="password"><input name="captchaStr"><div id="captchaBlock"><img src="data:image/png;base64,c3ludGhldGlj"></div></form>'});
  const challenge=await req('/api/v1/login/challenge');assert.equal(challenge.status,200);const c=await challenge.json();const challengeCookie=cookieFrom(challenge,'catalyst_login');assert(challengeCookie);assert.equal(c.success,true);
  const credentials={sessionId:c.sessionId,username:'STUDENT_A',password:'fictional password',captchaStr:'MANUAL'};
  assert.equal((await req('/api/v1/login',undefined,post(credentials))).status,403);
  replies.push({status:302,headers:{location:'/vtop/open/page','set-cookie':['JSESSIONID=private-vtop']}},{body:protectedPage},{body:menu},{body:menu},{body:tt},{body:menu},{body:exam});
  const login=await req('/api/v1/login',challengeCookie,post(credentials));const auth=await login.json();assert.equal(login.status,200,JSON.stringify(auth));assert.equal(auth.protectedResourceVerified,true);assert.equal(auth.syncSuccess,true,JSON.stringify({syncError:auth.syncError,message:auth.message,paths:requests.map(r=>r.options.path)}));const cookie=cookieFrom(login,'catalyst_session');assert(cookie);assert(!JSON.stringify(auth).match(/private-upstream-id|private-csrf|private-vtop|fictional password/));
  const timetable=await (await req('/api/v1/timetable',cookie)).json();assert.equal(timetable.semesterId,semester);assert.equal(timetable.registrations.length,1);
  repository.saveEvent(EventNormalizer.normalizeExam({courseCode:'TEST1001',classId:'CH0001',examDate:'2099-12-12',semesterId:semester},'STUDENT_B'));
  const exams=await req('/api/v1/exams?studentId=STUDENT_B',cookie);const body=await exams.json();assert.equal(exams.headers.get('cache-control'),'no-store');assert.equal(body.count,1);assert.equal(body.events[0].ownerUserId,'STUDENT_A');
  assert.equal((await req('/api/v1/sync',cookie,{...post({source:'lms'}),headers:{'Content-Type':'application/json',Origin:'https://foreign.example'}})).status,403);
  // Exam menu failure still allows verified timetable; failed timetable refresh preserves the previous verified snapshot.
  replies.push({body:menu},{status:503},{status:503},{body:tt});
  const connector=new VtopConnector();connector.setSession({source:'vtop',cookies:'JSESSIONID=fictional',csrfToken:'fictional',authorizedId:'fictional',createdAt:new Date().toISOString()});
  const failed=await connector.sync({studentId:'TEST'});assert.equal(failed.success,false);assert.equal(connector.getVerifiedTimetable()?.semesterId,semester);
  replies.push({status:503},{status:503});await connector.sync({studentId:'TEST'});assert.equal(connector.getVerifiedTimetable()?.semesterId,semester);
  // Use mock Moodle session and calendar transport; production connector and route remain real.
  const session=[...appSessions.values()].find(s=>s.user.studentId==='STUDENT_A');
  for(const source of ['lms','vitol'])session.connectors[source].setSession({source,cookies:'MoodleSession=fictional',csrfToken:'fictional',authorizedId:'42',createdAt:new Date().toISOString()});
  MoodleClient.prototype.enrolledCourses=async()=>[{id:7,fullname:'TEST1001',shortname:'TEST1001'},{id:8,fullname:'TEST1001',shortname:'TEST1001'}];
  MoodleClient.prototype.courseTeachers=async(_,id)=>id===7?'Teacher: Iris Example':'Teacher: Wrong Person';
  const assignment={id:1,name:'Synthetic DA',component:'mod_assign',eventtype:'due',timestart:4102444800,course:{id:7,shortname:'TEST1001'}};
  MoodleClient.prototype.calendar=async function(){return this.host.startsWith('vitol')?[{...assignment,component:'mod_quiz',eventtype:'close',action:{url:`https://${this.host}/mod/quiz/view.php?id=25`}}]:[assignment,{...assignment,id:2,course:{id:8,shortname:'TEST1001'}}];};
  MoodleClient.prototype.activity=async()=>({courseId:7,courseName:'TEST1001',title:'Synthetic quiz',deadline:'2100-01-01T00:00:00.000Z',isCompleted:true});
  for(const [source,path] of [['lms','assignments'],['vitol','quizzes']]){
    const r=await req('/api/v1/sync',cookie,post({source}));assert([200,502].includes(r.status));const out=await (await req('/api/v1/'+path,cookie)).json();assert.equal(out.count,source==='lms'?2:1,JSON.stringify(out));const matched=out.events.find(event=>event.semesterId===semester);assert.equal(matched?.classId,'CH0001');assert.equal(matched?.ownerUserId,'STUDENT_A');if(source==='lms')assert.equal(out.events.find(event=>!event.semesterId)?.semesterVerification,'unverified');
  }
  assert.equal(replies.length,0);assert(requests.every(r=>r.options.hostname==='vtopcc.vit.ac.in'&&r.options.rejectUnauthorized===true));
  const logout=await req('/api/v1/logout',cookie,post({}));assert.equal(logout.status,200);assert.equal((await req('/api/v1/exams',cookie)).status,401);
  console.log('PASS: versioned HTTP API, attended synthetic login, challenge binding, timetable, exam isolation, cross-origin rejection, timetable recovery/fail-closed, LMS and VITOL filtering, logout');
} finally {https.request=original;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
