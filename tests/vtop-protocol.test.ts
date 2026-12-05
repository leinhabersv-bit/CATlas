import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {authenticateVtop, initVtopSession, sessionMap, makeHttpsRequest, mergeCookies, inputValue, extractAuthorizedIDX} from '../src/connectors/vtop/vtopAuth.js';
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

  it('rejects HTTP 200 containing the public login form',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
    upstream([{body:'<form><input name="username"><input name="password"></form>'},
      {body:'<form><input name="username"><input name="password"></form>'}]);
    expect((await authenticateVtop('attempt','SYNTHETIC','password','MANUAL')).success).toBe(false);
    expect(sessionMap.has('attempt')).toBe(false);
  });

  it('preserves the exact password and verifies a separate protected resource',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=prelogin'],csrf:'csrf',createdAt:Date.now()});
    const requests=upstream([
      {status:302,headers:{location:'/vtop/open/page','set-cookie':['JSESSIONID=authenticated; Path=/vtop']}},
      {body:protectedPage}, {body:protectedPage},
    ]);
    const result=await authenticateVtop('attempt','SYNTHETIC',' password with spaces ','MANUAL');
    expect(new URLSearchParams(requests[0]!.body).get('password')).toBe(' password with spaces ');
    expect(requests.filter(r=>r.options.path==='/vtop/open/page')).toHaveLength(1);
    expect(requests.filter(r=>r.options.path==='/vtop/content')).toHaveLength(1);
    expect(requests[2]!.options.headers.Cookie).toBe('JSESSIONID=authenticated');
    expect(result.success).toBe(true);
    expect(result.authorizedID).toBe('server-issued-id');
    expect(result.csrf).toBe('rotated-csrf');
  });

  it('rejects wrong credentials even when the upstream returns HTTP 200',async()=>{
    sessionMap.set('attempt',{cookies:['JSESSIONID=synthetic'],csrf:'csrf',createdAt:Date.now()});
    upstream([{body:'<p>Invalid Login ID / Password</p>'}]);
    expect((await authenticateVtop('attempt','SYNTHETIC','wrong','MANUAL')).error).toBe('INVALID_CREDENTIALS');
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
    expect(requests.at(-1)?.options.path).toBe('/vtop/content');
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

  it('discovers only authenticated semester options and continues rotated cookies/CSRF',async()=>{
    const requests=upstream([
      {body:'<select id="semesterSubId"><option value="CH20262701">Fall Semester 2026-27</option></select>'},
      {headers:{'set-cookie':['JSESSIONID=rotated']},body:'<input name="_csrf" value="new-csrf"><select id="semesterSubId"><option value="">Select</option><option value="CH20262726">Fall Semester (Industry) 2026-27</option><option value="CH20262701">Fall Semester 2026-27</option></select>'},
      {body:'<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td></tr></table>'},
      {body:table(row())},
    ]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.success).toBe(true);
    expect(requests[0]!.options.path).toBe('/vtop/academics/common/StudentTimeTableChn');
    expect(requests[1]!.options.path).toBe('/vtop/examinations/StudExamSchedule');
    expect(requests[3]!.options.headers.Cookie).toBe('JSESSIONID=rotated');
    expect(new URLSearchParams(requests[3]!.body).get('_csrf')).toBe('new-csrf');
    expect(new URLSearchParams(requests[3]!.body).get('authorizedID')).toBe('server-id');
    expect(new URLSearchParams(requests[3]!.body).get('semesterSubId')).toBe('CH20262701');
    expect(result.normalizedEvents[0]?.semesterId).toBe('CH20262701');
  });

  it('reports the failed VTOP page and status without exposing the upstream response', async () => {
    upstream([{status: 502, body: '<p>private diagnostic</p>'}, {status: 403, body: '<p>private diagnostic</p>'}]);
    const connector = new VtopConnector();
    connector.setSession({source:'vtop', authorizedId:'server-id', csrfToken:'csrf', cookies:'JSESSIONID=old', createdAt:new Date().toISOString()});

    const result = await connector.sync({studentId:'SYNTHETIC'});
    expect(result).toMatchObject({
      success: false, errorClassification: 'UPSTREAM_5XX',
      errorMessage: 'VTOP returned HTTP 502 for the timetable semester list. Try syncing again later.',
      normalizedEvents: [],
    });
    await expect(connector.fetchPortalAccount('lms')).rejects.toMatchObject({
      code: 'INVALID_CONFIG', message: 'VTOP returned HTTP 403 for the private credentials page. Sign in to VTOP again, then retry.',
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
      {body:table(row())},
    ]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'old-csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    expect((await connector.sync({studentId:'SYNTHETIC'})).normalizedEvents).toHaveLength(1);
    expect(requests[1]!.options.path).toBe('/vtop/content');
    expect(requests[2]!.options.path).toBe(requests[0]!.options.path);
    expect(requests[2]!.options.headers.Cookie).toBe('JSESSIONID=refreshed');
    expect(new URLSearchParams(requests[2]!.body).get('_csrf')).toBe('rotated-csrf');
  });

  it('asks for attended reconnect when a timetable 404 is followed by a login redirect',async()=>{
    const requests=upstream([{status:404},{status:302,headers:{location:'/vtop/login'}}]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-issued-id',csrfToken:'old-csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    expect(await connector.sync({studentId:'SYNTHETIC'})).toMatchObject({success:false,errorClassification:'AUTH_EXPIRED',normalizedEvents:[]});
    expect(connector.getStatusReport().status).toBe('auth_required');
    expect(requests).toHaveLength(2);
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
      {body:'<select id="semesterSubId"><option value="CH20262701">Fall</option><option value="CH20262702" selected>Winter</option></select>'},
      {body:'<select id="semesterSubId"><option value="CH20262701">Fall</option></select>'},
      {body:'<table><tr><th>Course</th><th>Class Id</th><th>Faculty Details</th></tr><tr><td>TEST1001 Synthetic Course</td><td>CH0001</td><td>9001 - Iris Example</td></tr></table>'},
    ]);
    const connector=new VtopConnector();
    connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=old',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.errorMessage).toContain('timetable was verified');
    expect(new URLSearchParams(requests[2]?.body).get('semesterSubId')).toBe('CH20262702');
    expect(connector.getVerifiedTimetable()).toMatchObject({semesterId:'CH20262702',registrations:[{faculty:'9001 - Iris Example'}]});
    expect(requests).toHaveLength(3);
  });
  it('refuses exam rows belonging to a class absent from the personal timetable',async()=>{
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    (connector as any).registrations=[{classId:'CH0002',courseCode:'TEST1001'}];
    vi.spyOn(connector as any,'fetchLiveExamSchedule').mockResolvedValue(table(row()));
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.success).toBe(false);expect(result.normalizedEvents).toEqual([]);
    expect(result.errorMessage).toContain('did not match your personal');
  });
  it('never guesses the first semester when multiple personal semesters remain eligible',async()=>{
    const form='<select id="semesterSubId"><option value="CH20262701">Fall</option><option value="CH20252605">Winter</option></select>';
    const requests=upstream([{body:form},{body:form}]);
    const connector=new VtopConnector();connector.setSession({source:'vtop',authorizedId:'server-id',csrfToken:'csrf',cookies:'JSESSIONID=synthetic',createdAt:new Date().toISOString()});
    const result=await connector.sync({studentId:'SYNTHETIC'});
    expect(result.success).toBe(false);expect(requests).toHaveLength(2);
    expect(connector.getStatusReport().semesters).toHaveLength(2);
  });

  it('clears stale exam sync counts and verifiedSession when switching to a semester without exam schedule', async () => {
    upstream([
      { body: '<select id="semesterSubId"><option value="CH20262701">Fall</option></select>' },
      { body: '<select id="semesterSubId"><option value="CH20262701">Fall</option></select>' },
      { body: '<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic</td><td>CH0001</td></tr></table>' },
      { body: '<table class="customTable"><tr><th>Course Code</th><th>Course Title</th><th>Class ID</th><th>Exam Date</th><th>Exam Time</th><th>Seat No</th><th>Notice</th></tr><tr><td>TEST1001</td><td>Synthetic</td><td>CH0001</td><td>12-Dec-2026</td><td>02:00 PM - 05:00 PM</td><td>A12</td><td></td></tr></table>' },
    ]);
    const connector = new VtopConnector();
    connector.setSession({ source: 'vtop', authorizedId: 'server-id', csrfToken: 'csrf', cookies: 'JSESSIONID=old', createdAt: new Date().toISOString() });
    const first = await connector.sync({ studentId: 'SYNTHETIC' });
    expect(first.success).toBe(true);
    expect(connector.getStatusReport()).toMatchObject({ semesterId: 'CH20262701', itemsDetected: 1, seatingCount: 1, registrationVerified: true });

    upstream([
      { body: '<select id="semesterSubId"><option value="CH20262701">Fall</option><option value="CH20262702" selected>Winter</option></select>' },
      { body: '<select id="semesterSubId"><option value="CH20262701">Fall</option></select>' },
      { body: '<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST2002 Winter Course</td><td>CH0002</td></tr></table>' },
    ]);
    const second = await connector.sync({ studentId: 'SYNTHETIC' });
    expect(second.success).toBe(false);
    expect(second.errorMessage).toContain('timetable was verified');
    expect(connector.getStatusReport()).toMatchObject({
      semesterId: 'CH20262702',
      itemsDetected: 0,
      seatingCount: 0,
      registrationVerified: false,
    });
  });
});

describe('Schedule parser integrity',()=>{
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

  it('handles nested tables, colspan/rowspan, Sept/full months, dot/range times, benign notes, unpublished dashes, lab kind, and canonical CAT series',()=>{
    const html=`
      <style>.x{content:"session expired"}</style>
      <template><input name="username"></template>
      <table class="layoutWrapper"><tr><td>
        <h2>Continuous Assessment Test - I</h2>
        <table>
          <tr><th>Course Code</th><th>Course Title</th><th>Class ID</th><th>Exam Date</th><th>Session</th><th>Exam Time</th><th>Notice</th></tr>
          <tr><td colspan="7">Note: Carry your ID card.</td></tr>
          <tr><td rowspan="2">CS-101</td><td rowspan="2">Systems</td><td rowspan="2">VL202601</td><td>12-Sept-2026 (Saturday)</td><td>AN</td><td>2:00 - 4:00 PM</td><td></td></tr>
          <tr><td>15 September 2026 - Forenoon</td><td>FN</td><td>09.30 A.M. - 11.00 A.M.</td><td></td></tr>
          <tr><td>CS-102</td><td>Networks</td><td>VL202602</td><td>-</td><td>-</td><td>N/A</td><td></td></tr>
        </table>
        <h2>Lab FAT</h2>
        <table>
          <tr><th>Course Code</th><th>Exam Date</th><th>Exam Time</th></tr>
          <tr><td>CS-103</td><td>20-Dec-2026</td><td>09:00 AM - 12:00 PM</td></tr>
        </table>
      </td></tr></table>
    `;
    const parsed=VtopParser.parseExamHtml(html);
    expect(parsed.success).toBe(true);
    expect(parsed.isPartial).toBe(false);
    expect(parsed.exams).toHaveLength(4);
    expect(parsed.exams[0]).toMatchObject({courseCode:'CS-101',classId:'VL202601',examDate:'2026-09-12',examTime:'14:00',examEndTime:'16:00',kind:'cat'});
    expect(parsed.exams[1]).toMatchObject({courseCode:'CS-101',classId:'VL202601',examDate:'2026-09-15',examTime:'09:30',examEndTime:'11:00',kind:'cat'});
    expect(parsed.exams[2]).toMatchObject({courseCode:'CS-102',examDate:undefined,examSession:undefined,examTime:undefined});
    expect(parsed.exams[3]).toMatchObject({courseCode:'CS-103',kind:'lab'});

    const catRoman=VtopParser.parseExamHtml('<h2>CAT - I</h2>'+table(row()));
    const catNum=VtopParser.parseExamHtml('<h2>CAT 1</h2>'+table(row()));
    expect(catRoman.exams[0]?.sourceEventId).toBe(catNum.exams[0]?.sourceEventId);
    const catII=VtopParser.parseExamHtml('<h2>CAT II</h2>'+table(row()));
    expect(catII.exams[0]?.sourceEventId).not.toBe(catNum.exams[0]?.sourceEventId);

    const regs=VtopParser.parseRegistrations('<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>CS-101 Intro Systems</td><td>VL202601</td></tr></table>');
    expect(regs).toEqual([{courseCode:'CS-101',classId:'VL202601',courseTitle:'Intro Systems'}]);
  });

  it('skips pre-header non-th rows and prevents stale section headings from leaking across tables', () => {
    const html = `
      <div><strong>CAT - 1</strong></div>
      <table>
        <tr><td>Metadata</td><td>CS101 Banner</td></tr>
        <tr><td>Course Code</td><td>Exam Date</td></tr>
        <tr><td>CS101</td><td>12-Dec-2026</td></tr>
      </table>
      <div class="section-title">General Examination</div>
      <table>
        <tr><td>Course Code</td><td>Exam Date</td></tr>
        <tr><td>CS102</td><td>14-Dec-2026</td></tr>
      </table>
      <p><strong>Final Assessment Test</strong></p>
      <table>
        <tr><td>Course Code</td><td>Exam Date</td></tr>
        <tr><td>CS103</td><td>18-Dec-2026</td></tr>
      </table>
    `;
    const parsed = VtopParser.parseExamHtml(html);
    expect(parsed.success).toBe(true);
    expect(parsed.isPartial).toBe(false);
    expect(parsed.exams).toHaveLength(3);
    expect(parsed.exams[0]?.kind).toBe('cat');
    expect(parsed.exams[1]?.kind).toBe('exam');
    expect(parsed.exams[2]?.kind).toBe('fat');
  });
});

describe('VTOP security and protocol hardening regressions', () => {
  it('enforces a total request deadline even if response data trickles slowly', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(https, 'request').mockImplementation(((_options: any, callback: any) => {
        const request = new EventEmitter() as any;
        request.write = vi.fn();
        request.destroy = vi.fn();
        request.end = () => {
          const response = new EventEmitter() as any;
          response.statusCode = 200;
          response.headers = {};
          callback(response);
          response.emit('data', Buffer.from('partial'));
        };
        return request;
      }) as any);

      const reqPromise = makeHttpsRequest('/vtop/login', { timeoutMs: 500 });
      const rejection = expect(reqPromise).rejects.toThrow(/timed out after 500ms/);
      await vi.advanceTimersByTimeAsync(500);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });

  it('deletes cookies for Max-Age <= 0 and ignores empty cookie entries', () => {
    expect(mergeCookies(['A=1', 'B=2', 'C=3'], ['A=x; Max-Age = -1', 'B=y; max-age=00'])).toEqual(['C=3']);
    expect(mergeCookies(''.split(/;\s*/), ['JSESSIONID=abc; Path=/'])).toEqual(['JSESSIONID=abc']);
    expect(mergeCookies(''.split(/;\s*/), undefined)).toEqual([]);
  });

  it('extracts attributes across quoted > and skips empty inputs and hidden markup', () => {
    const html = `
      <!-- <input name="_csrf" value="comment-csrf"> -->
      <script>const x = '<input name="_csrf" value="script-csrf">';</script>
      <template><input name="authorizedID" value="template-id"></template>
      <input name="_csrf" value="">
      <input title="a > b" name="_csrf" value="real&lt;&gt;&#39;1&#39;&#x21;">
      <input data-x="1 > 2" id="authorizedID" value="ID&amp;42">
    `;
    expect(inputValue(html, ['_csrf'])).toBe("real<>'1'!");
    expect(extractAuthorizedIDX(html)).toBe('ID&42');
  });

  it('rejects interactive challenges (h-captcha, cf-turnstile, OTP, and g-recaptcha+captchaStr)', async () => {
    for (const challenge of [
      '<div class="g-recaptcha"></div><input name="captchaStr">',
      '<div class="h-captcha"></div>',
      '<div class="cf-turnstile"></div>',
      '<input name="otpCode">',
    ]) {
      sessionMap.set('attempt', { cookies: ['JSESSIONID=synthetic'], csrf: 'csrf', createdAt: Date.now() });
      upstream([{ body: `<form><input name="username"><input name="password">${challenge}</form>` }]);
      expect(await authenticateVtop('attempt', 'SYNTHETIC', 'pw', 'MANUAL')).toMatchObject({
        success: false,
        error: 'VTOP_INTERACTIVE_CHALLENGE',
      });
    }
  });

  it('resolves relative redirect/protocol-relative captcha URLs, checks image content-type, and merges image cookies', async () => {
    const requests = upstream([
      { headers: { 'set-cookie': ['JSESSIONID=1'] }, body: '<input name="_csrf" value="c1">' },
      { status: 302, headers: { location: '/vtop/init/step' } },
      { status: 302, headers: { location: 'login' } },
      { body: '<form action="/vtop/login"><input name="_csrf" value="c2"><input name="username"><input name="password"><input name="captchaStr"><div id="captchaBlock"><img src="//vtopcc.vit.ac.in/vtop/captcha/img"></div></form>' },
      { status: 200, headers: { 'content-type': 'image/png', 'set-cookie': ['CAPTCHA=xyz'] }, body: 'pngbytes' },
    ]);
    const res = await initVtopSession();
    expect(requests[3]!.options.path).toBe('/vtop/init/login');
    expect(requests[4]!.options.path).toBe('/vtop/captcha/img');
    expect(res.captchaImage).toMatch(/^data:image\/png;base64,/);
    expect(sessionMap.get(res.sessionId)?.cookies).toEqual(['JSESSIONID=1', 'CAPTCHA=xyz']);

    upstream([
      { body: '<input name="_csrf" value="c1">' },
      { status: 200, body: '<form action="/vtop/login"><input name="_csrf" value="c2"><input name="username"><input name="password"><div id="captchaBlock"><img src="/vtop/captcha"></div></form>' },
      { status: 500, headers: { 'content-type': 'text/html' }, body: '<html>error</html>' },
    ]);
    await expect(initVtopSession()).rejects.toThrow('VTOP_CAPTCHA_IMAGE_INVALID');
  });

  it('blocks 307/308 on login POST, preserves visitedLoginAgain across hops, reads studentName from protectedHtml, and detects 3-month password expiry', async () => {
    sessionMap.set('a307', { cookies: ['JSESSIONID=1'], csrf: 'c', createdAt: Date.now() });
    upstream([{ status: 307, headers: { location: '/vtop/open/page' } }]);
    expect(await authenticateVtop('a307', 'SYNTHETIC', 'pw', 'MANUAL')).toMatchObject({
      success: false,
      error: 'AUTH_RESPONSE_UNRECOGNIZED',
    });

    sessionMap.set('ahop', { cookies: ['JSESSIONID=1'], csrf: 'c', createdAt: Date.now() });
    upstream([
      { status: 302, headers: { location: '/vtop/login/retry' } },
      { status: 302, headers: { location: '/vtop/open/page' } },
      { body: '<p>Welcome Wrong Page</p>' },
    ]);
    expect(await authenticateVtop('ahop', 'SYNTHETIC', 'pw', 'MANUAL')).toMatchObject({
      success: false,
      error: 'AUTH_FAILED',
    });

    sessionMap.set('aname', { cookies: ['JSESSIONID=1'], csrf: 'c', createdAt: Date.now() });
    upstream([
      { status: 302, headers: { location: '/vtop/open/page' } },
      { body: '<p>Welcome Wrong Redirect Name</p>' },
      { body: protectedPage + '<p>Welcome Real Student</p>' },
    ]);
    expect(await authenticateVtop('aname', 'SYNTHETIC', 'pw', 'MANUAL')).toMatchObject({
      success: true,
      studentName: 'Real Student',
    });

    sessionMap.set('aexp', { cookies: ['JSESSIONID=1'], csrf: 'c', createdAt: Date.now() });
    upstream([{ body: '<p>Your password must be changed every 3 months</p>' }]);
    expect(await authenticateVtop('aexp', 'SYNTHETIC', 'pw', 'MANUAL')).toMatchObject({
      success: false,
      error: 'PASSWORD_EXPIRED',
    });
  });

  it('hardens VtopConnector session lifecycle, status checks, and state preservation', async () => {
    const connector = new VtopConnector();
    connector.setSession({ source: 'vtop', authorizedId: 'server-id', csrfToken: 'csrf', cookies: 'JSESSIONID=old', createdAt: new Date().toISOString(), expiresAt: 'invalid-date' });
    const expiredRes = await connector.sync({ studentId: 'SYNTHETIC' });
    expect(expiredRes).toMatchObject({ success: false, errorClassification: 'AUTH_EXPIRED' });
    expect(connector.getStatusReport().status).toBe('auth_required');
    connector.clearSession();
    expect(connector.getStatusReport().status).toBe('unconfigured');

    // 5xx body mentioning "session expired" does not wipe session
    connector.setSession({ source: 'vtop', authorizedId: 'server-id', csrfToken: 'csrf', cookies: 'JSESSIONID=old', createdAt: new Date().toISOString() });
    upstream([{ status: 502, body: '<p>Gateway session expired</p>' }]);
    const res502 = await connector.sync({ studentId: 'SYNTHETIC' });
    expect(res502).toMatchObject({ success: false, errorClassification: 'UPSTREAM_5XX' });
    expect(connector.getSession()?.cookies).toBe('JSESSIONID=old');

    // Ignores "session expired" in <script> and preserves prior verified state on failure
    upstream([
      { body: '<select id="semesterSubId"><option value="CH20262701">Fall</option></select>' },
      { body: '<select id="semesterSubId"><option value="CH20262701">Fall</option></select>' },
      { body: '<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST1001 Synthetic</td><td>CH0001</td></tr></table>' },
      { body: '<script>const msg="session expired";</script>' + table(row()) },
    ]);
    expect((await connector.sync({ studentId: 'SYNTHETIC' })).success).toBe(true);
    expect(connector.getVerifiedTimetable()?.semesterId).toBe('CH20262701');

    // Now simulate a new semester whose exam fetch fails with 502: prior CH20262701 timetable must stay intact
    upstream([
      { body: '<select id="semesterSubId"><option value="CH20262702">Winter</option></select>' },
      { body: '<select id="semesterSubId"><option value="CH20262702">Winter</option></select>' },
      { body: '<table><tr><th>Course</th><th>Class Nbr</th></tr><tr><td>TEST2002 New</td><td>CH0002</td></tr></table>' },
      { status: 502, body: 'bad gateway' },
    ]);
    expect((await connector.sync({ studentId: 'SYNTHETIC' })).success).toBe(false);
    expect(connector.getVerifiedTimetable()).toMatchObject({
      semesterId: 'CH20262701',
      registrations: [{ courseCode: 'TEST1001', classId: 'CH0001' }],
    });

    // Guard setSession() mid-sync
    let resolvePending!: (val: string) => void;
    vi.spyOn(connector as any, 'fetchLiveExamSchedule').mockReturnValue(new Promise<string>((r) => { resolvePending = r; }));
    const inFlight = connector.sync({ studentId: 'SYNTHETIC' });
    connector.setSession({ source: 'vtop', authorizedId: 'new-id', csrfToken: 'new-csrf', cookies: 'JSESSIONID=new', createdAt: new Date().toISOString() });
    resolvePending('<p>session expired</p>');
    const midRes = await inFlight;
    expect(midRes.success).toBe(false);
    expect(connector.getSession()?.authorizedId).toBe('new-id');
    expect(connector.getStatusReport().lastErrorMessage).toBeUndefined();
  });
});
