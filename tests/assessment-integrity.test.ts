import {afterEach,describe,expect,it,vi} from 'vitest';
import {LmsConnector} from '../src/connectors/lms/lmsConnector.js';
import {VitolConnector} from '../src/connectors/vitol/vitolConnector.js';
import {MoodleClient,MoodleError} from '../src/connectors/moodle/moodleClient.js';
import {assessmentDetails} from '../src/connectors/moodle/assessmentHtml.js';

afterEach(()=>vi.restoreAllMocks());
const options={studentId:'STUDENT_A',timetable:{semesterId:'CH202600001',registrations:[{courseCode:'TEST1001',classId:'CH01',faculty:'Iris Example'}]}};
const activity=(id:number)=>({id,name:'DA '+id,component:'mod_assign',eventtype:'due',timestart:2000000000,course:{id:7,shortname:'TEST1001'},action:{url:'/mod/assign/view.php?id='+id}});
const key=(id:number)=>'lms:lms.vit.ac.in:activity:assign:'+id;
function connected(){
  const connector=new LmsConnector();
  connector.setSession({source:'lms',cookies:'MoodleSession=synthetic',csrfToken:'synthetic',authorizedId:'42',createdAt:new Date().toISOString()});
  return connector;
}
describe('Student-specific assessment integrity',()=>{
  it('excludes known wrong faculty but preserves accessible shared-course activities with unknown faculty',async()=>{
    const connector=connected();
    vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([activity(11),activity(12),activity(13)]);
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue('Teacher: Iris Example\nTeacher: Other Faculty');
    vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Assignment',deadline:'2033-05-18T03:33:20.000Z'});
    vi.spyOn(MoodleClient.prototype,'activityTeacher').mockImplementation(async(_session,_course,module)=>module==='11'?'Iris Example':module==='12'?'Other Faculty':undefined);
    const result=await connector.sync(options);
    expect(result.success).toBe(true);
    expect(result.normalizedEvents.map(e=>e.sourceEventId)).toEqual([key(11),key(13)]);
    expect(result.normalizedEvents[1]).toMatchObject({semesterVerification:'unverified',personalCalendarVerified:true});
    expect(connector.isAssessmentBlocked(key(12))).toBe(true);
    expect(connector.isAssessmentBlocked(key(13))).toBe(false);
    const restored=new LmsConnector();
    restored.restoreState(connector.exportState());
    expect(restored.isAssessmentBlocked(key(12))).toBe(true);
  });
  it('revokes a cached assignment on access denial and restores it only after a successful activity read',async()=>{
    const connector=connected();
    vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([activity(11)]);
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue('Teacher: Iris Example');
    const details=vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Assignment',deadline:'2033-05-18T03:33:20.000Z'});
    expect((await connector.sync(options)).normalizedEvents).toHaveLength(1);
    details.mockRejectedValue(new MoodleError('ACCESS_DENIED','Denied'));
    expect((await connector.sync(options)).normalizedEvents).toHaveLength(0);
    expect(connector.isAssessmentBlocked(key(11))).toBe(true);
    expect(connector.hasVerifiedAssignment(key(11),options.timetable.semesterId)).toBe(false);
    details.mockRejectedValue(new MoodleError('NETWORK_TIMEOUT','Timeout'));
    expect((await connector.sync(options)).normalizedEvents).toHaveLength(0);
    details.mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Assignment',deadline:'2033-05-18T03:33:20.000Z'});
    expect((await connector.sync(options)).normalizedEvents).toHaveLength(1);
    expect(connector.isAssessmentBlocked(key(11))).toBe(false);
  });
  it('keeps VITOL quizzes visible from the authenticated personal calendar even when faculty data is missing',async()=>{
    const connector=new VitolConnector();
    connector.setSession({source:'vitol',cookies:'MoodleSession=synthetic',csrfToken:'synthetic',authorizedId:'42',createdAt:new Date().toISOString()});
    const quiz={...activity(21),component:'mod_quiz',eventtype:'close',action:{url:'/mod/quiz/view.php?id=21'}};
    vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([quiz]);
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue(undefined);
    vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Quiz 21'});
    vi.spyOn(MoodleClient.prototype,'activityTeacher').mockResolvedValue(undefined);
    const result=await connector.sync(options);
    expect(result.normalizedEvents).toHaveLength(1);
    expect(result.normalizedEvents[0]).toMatchObject({semesterVerification:'unverified',personalCalendarVerified:true,dueAt:new Date(quiz.timestart*1000).toISOString()});
    expect(connector.getStatusReport()).toMatchObject({status:'degraded',lastErrorMessage:expect.stringContaining('some assessments could not be mapped')});
    const restored=new VitolConnector();
    restored.restoreState(connector.exportState());
    expect(restored.getStatusReport().lastErrorMessage).toBe(connector.getStatusReport().lastErrorMessage);
  });
  it('verifies a complete empty calendar independently of an admin-only course shell and maps an explicit quiz faculty',async()=>{
    const connector=new VitolConnector();
    connector.setSession({source:'vitol',cookies:'MoodleSession=synthetic',csrfToken:'synthetic',authorizedId:'42',createdAt:new Date().toISOString()});
    const termOptions={...options,timetable:{...options.timetable,semesterLabel:'Winter Semester 2026-27'}};
    const calendar=vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([]);
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001 - Win 2026-2027',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue('Teacher: Admin User');
    vi.spyOn(MoodleClient.prototype,'activityTeacher').mockResolvedValue(undefined);
    expect(await connector.sync(termOptions)).toMatchObject({success:true,isPartial:false});
    expect(connector.getStatusReport()).toMatchObject({status:'live_synced',courseMapping:[{state:'course_only'}],calendarAssessmentCount:0});
    expect(connector.getStatusReport().matchedCourses).toEqual([]);
    const quiz={...activity(21),component:'mod_quiz',eventtype:'close',action:{url:'/mod/quiz/view.php?id=21'}};
    calendar.mockResolvedValue([quiz]);
    const detail=vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Quiz Faculty Name : Other Faculty / Iris Example',deadline:new Date(quiz.timestart*1000).toISOString()});
    expect((await connector.sync(termOptions)).normalizedEvents[0]).toMatchObject({semesterVerification:'verified',classId:'CH01'});
    detail.mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Quiz Faculty Name : Iris Example Smith',deadline:new Date(quiz.timestart*1000).toISOString()});
    expect((await connector.sync(termOptions)).normalizedEvents[0]).toMatchObject({semesterVerification:'unverified'});
  });
  it('repairs a legacy false block when an accessible generic section is confirmed',async()=>{
    const connector=connected();
    const previous=connector.exportState();
    connector.restoreState({...previous,blockedAssignmentIds:[key(11)]});
    vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([activity(11)]);
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue('Teacher: Iris Example\nTeacher: Other Faculty');
    vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Assignment'});
    vi.spyOn(MoodleClient.prototype,'activityTeacher').mockResolvedValue('Week 1');
    const result=await connector.sync(options);
    expect(result.normalizedEvents[0]).toMatchObject({personalCalendarVerified:true,semesterVerification:'unverified'});
    expect(connector.isAssessmentBlocked(key(11))).toBe(false);
  });
  it('recognizes explicit Moodle permission errors even on HTTP 200',()=>{
    const html='<body id="page-mod-assign-view"><div class="alert-danger">You do not have permission to view this activity.</div><h1>DA</h1><ol class="breadcrumb"><a href="/course/view.php?id=7">TEST1001</a></ol></body>';
    expect(()=>assessmentDetails(html,'lms.vit.ac.in','assign')).toThrow('The university portal denied access to this assessment.');
  });
});
