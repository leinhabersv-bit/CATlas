import {afterEach,describe,expect,it,vi} from 'vitest';
import {LmsConnector} from '../src/connectors/lms/lmsConnector.js';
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
  it('requires module-level faculty evidence in a shared course even when the course already matches',async()=>{
    const connector=connected();
    vi.spyOn(MoodleClient.prototype,'calendar').mockResolvedValue([activity(11),activity(12),activity(13)]);
    vi.spyOn(MoodleClient.prototype,'enrolledCourses').mockResolvedValue([{id:7,fullname:'TEST1001',shortname:'TEST1001'}]);
    vi.spyOn(MoodleClient.prototype,'courseTeachers').mockResolvedValue('Teacher: Iris Example\nTeacher: Other Faculty');
    vi.spyOn(MoodleClient.prototype,'activity').mockResolvedValue({courseId:7,courseName:'TEST1001',title:'Assignment',deadline:'2033-05-18T03:33:20.000Z'});
    vi.spyOn(MoodleClient.prototype,'activityTeacher').mockImplementation(async(_session,_course,module)=>module==='11'?'Iris Example':module==='12'?'Other Faculty':undefined);
    const result=await connector.sync(options);
    expect(result.success).toBe(true);
    expect(result.normalizedEvents.map(e=>e.sourceEventId)).toEqual([key(11)]);
    expect(connector.isAssessmentBlocked(key(12))).toBe(true);
    expect(connector.isAssessmentBlocked(key(13))).toBe(true);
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
  it('recognizes explicit Moodle permission errors even on HTTP 200',()=>{
    const html='<body id="page-mod-assign-view"><div class="alert-danger">You do not have permission to view this activity.</div><h1>DA</h1><ol class="breadcrumb"><a href="/course/view.php?id=7">TEST1001</a></ol></body>';
    expect(()=>assessmentDetails(html,'lms.vit.ac.in','assign')).toThrow('The university portal denied access to this assessment.');
  });
});
