import {describe,expect,it} from 'vitest';
import {matchCourses,matchCourseSubjects,sameFacultyLabel} from '../src/connectors/moodle/matchCourses.js';
import {VtopParser} from '../src/connectors/vtop/vtopParser.js';

describe('Moodle courses matched to a personal VTOP timetable', () => {
  const timetable = VtopParser.parseRegistrations(`<table>
    <tr><th>Course</th><th>Class Id</th><th>Faculty Details</th></tr>
    <tr><td>TEST1001 - Synthetic Programming</td><td>CH001</td><td>9001 - Iris Example - School</td></tr>
    <tr><td>TEST1001 - Synthetic Programming</td><td>CH002</td><td>9002 - Nila Sample - School</td></tr>
    <tr><td>TEST2000 - Synthetic Computing</td><td>CH003</td><td>9001 - Iris Example - School</td></tr>
  </table>`);
  it('uses faculty to distinguish sections and accepts a course title where its code is absent', () => {
    const matches = matchCourses([
      {id:1, fullname:'TEST1001', shortname:'Section one', summary:'Instructor: Iris Example'},
      {id:2, fullname:'Synthetic Programming', shortname:'Section two', summary:'Instructor: Nila Sample'},
      {id:3, fullname:'Unrelated subject', shortname:'OTHER', summary:'Instructor: Iris Example'},
    ], timetable);
    expect([...matches].map(([id,row])=>[id,row.classId])).toEqual([[1,'CH001'],[2,'CH002']]);
  });
  it('matches Moodle base titles to VTOP embedded subjects without fuzzy faculty matching',()=>{
    const registration={...timetable[0]!,courseTitle:'Synthetic Programming ( Embedded Theory )',faculty:'IRIS EXAMPLE - SCOPE'};
    const course={id:9,fullname:'Synthetic Programming',shortname:'Section A',teachers:'Teacher: Dr. Iris Example (SCOPE)'};
    expect(matchCourses([course],[registration],true).get(9)?.classId).toBe(registration.classId);
    expect(matchCourses([{...course,teachers:'Teacher: Iris Example Smith'}],[registration],true).size).toBe(0);
  });
  it('ignores appended staff identifiers while preserving exact instructor identity',()=>{
    const registration={...timetable[0]!,faculty:'IRIS EXAMPLE - SCOPE'};
    const course={id:7,fullname:'TEST1001',shortname:'TEST1001',teachers:'Teacher: Iris Example 54321'};
    expect(matchCourses([course],[registration],true).get(7)?.classId).toBe(registration.classId);
    expect(matchCourses([{...course,teachers:'Teacher: Iris Example K 54321'}],[registration],true).size).toBe(0);
    expect(sameFacultyLabel('Teacher: Iris Example 54321','Iris Example')).toBe(true);
  });
  it('identifies only a unique enrolled subject and verifies explicit VITOL semester without inventing faculty',()=>{
    const course={id:7,fullname:'Synthetic Programming - TEST1001 / OTHER1001 - Win 2026-2027',shortname:'TEST1001',teachers:'Teacher: Admin User'};
    expect(matchCourseSubjects([course],timetable,'Winter Semester 2026-27',true).get(7)).toBe('TEST1001');
    expect(matchCourseSubjects([course],timetable,'Fall Semester 2026-27',true).size).toBe(0);
    expect(matchCourseSubjects([course,{...course,id:8}],timetable,'Winter Semester 2026-27',true).size).toBe(0);
    expect(matchCourses([course],timetable,true).size).toBe(0);
  });
  it('does not guess between equivalent Moodle shells or timetable sections', () => {
    expect(matchCourses([
      {id:1, fullname:'TEST2000', shortname:'A'},
      {id:2, fullname:'TEST2000', shortname:'B'},
      {id:3, fullname:'TEST1001', shortname:'C'},
    ], timetable).size).toBe(0);
  });
  it('requires LMS to confirm the faculty assigned on the personal timetable', () => {
    const matches = matchCourses([
      {id:1, fullname:'TEST1001', shortname:'A', teachers:'Teacher: Another Faculty\nEditing teacher: Iris Example'},
      {id:2, fullname:'TEST1001 CH001', shortname:'B', teachers:'Teacher: Iris Example Smith'},
      {id:3, fullname:'TEST1001 CH001', shortname:'C', summary:'Instructor: Iris Example'},
      {id:4, fullname:'TEST2000', shortname:'D', teachers:'Teacher: Nila Sample'},
    ], [timetable[0]!, timetable[2]!], true);
    expect([...matches].map(([id, row]) => [id, row.faculty])).toEqual([[1, '9001 - Iris Example - School']]);
  });
  it('recognizes a course code separated by punctuation without weakening faculty matching',()=>{
    expect(matchCourses([{id:11,fullname:'TEST-1001',shortname:'A',teachers:'Teacher: Iris Example'}],[timetable[0]!],true).get(11)?.classId).toBe('CH001');
  });
  it('matches honorifics consistently while keeping exact faculty identity',()=>{
    const registration={...timetable[0]!,faculty:'9001 - Dr. Prof. Iris Example - School'};
    const course={id:7,fullname:'TEST1001',shortname:'TEST1001',teachers:'Teacher: Professor Iris Example'};
    expect(matchCourses([course],[registration],true).get(7)?.classId).toBe(registration.classId);
    expect(matchCourses([{...course,teachers:'Teacher: Iris Example Smith'}],[registration],true).size).toBe(0);
  });
  it('accepts a reordered exact faculty name without fuzzy matching',()=>{
    const matches=matchCourses([{id:7,fullname:'TEST1001',shortname:'A',teachers:'Teacher: Example Iris'}],[timetable[0]!],true);
    expect(matches.get(7)?.classId).toBe(timetable[0]!.classId);
  });
  it('links a single Moodle course to both registered sections when Moodle confirms their shared teacher',()=>{
    const sections = [{...timetable[0]!}, {...timetable[0]!,classId:'CH004'}];
    const course = {id:1, fullname:'TEST1001', shortname:'Synthetic course', teachers:'Teacher: Iris Example'};
    expect(matchCourses([course],sections).get(1)?.classId).toBe('CH001 / CH004');
    expect(matchCourses([course,{...course,id:2}],sections).size).toBe(0);
  });
  it('matches single-word non-numeric faculty names when no multi-word faculty field exists',()=>{
    const singleWordReg = VtopParser.parseRegistrations(`<table>
      <tr><th>Course</th><th>Class Id</th><th>Faculty Details</th></tr>
      <tr><td>TEST3001 - Synthetic Systems</td><td>CH010</td><td>9005 - SENTHILKUMAR - SCOPE</td></tr>
    </table>`);
    const matches = matchCourses([
      {id:1, fullname:'TEST3001', shortname:'Systems', teachers:'Teacher: SENTHILKUMAR'},
    ], singleWordReg, true);
    expect(matches.get(1)?.classId).toBe('CH010');
  });
});
