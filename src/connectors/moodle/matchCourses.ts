import type {TimetableRegistration} from '../types.js';
import type {MoodleCourse} from './moodleClient.js';

const normalize = (value: string) => value.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const contains = (text: string, value: string) => !!value && ` ${text} `.includes(` ${value} `);
// VIT timetable names carry school codes; Moodle can display the same code
// parenthesized or after a dash. Strip only explicit known school suffixes.
// Moodle's actual teacher labels append the numeric university staff identifier.
export const stripStaffIdentifier = (value:string) => value.replace(/(?<=[\p{L}.])\s+(?:[0-9]{5,6}|\([0-9]{5,6}\))\s*$/u,'').trim();
const normalizeFaculty = (value: string) => normalize(stripStaffIdentifier(value)
  .replace(/\s*(?:[-–]\s*|\(\s*)(?:SCOPE|SENSE|SAS|SCE|SSL|SCHOOL OF ADVANCED SCIENCES)\s*\)?\s*$/i,''))
  .replace(/^(?:(?:DR|PROF|PROFESSOR|MR|MRS|MS)\s+)+/, '').trim();
const academicTitle = (title:string) => normalize(title.replace(/\s*\(\s*(?:embedded\s+(?:theory|lab)|(?:theory|lab)\s+only|online\s+course|project\s+only|practical\s+only)\s*\)\s*$/i,''));

// Section headings are not necessarily faculty names. Compare only known names exactly.
export function sameFacultyLabel(a:string,b:string) {
  const label=(value:string)=>normalizeFaculty(value.replace(/^[^:]*:\s*/, '')).split(' ').filter(Boolean).sort().join(' ');
  return !!label(a) && label(a)===label(b);
}
// Accept separators between the alphabetic prefix and numeric part, not fuzzy subject names.
export function hasCode(title:string,raw:string){
  const code=normalize(raw);const parts=/^([A-Z]+)(\d+[A-Z]?)$/.exec(code);
  return contains(title,code)||!!parts&&contains(title,parts[1]+' '+parts[2]);
}

function facultyName(details = '') {
  const fields = details.split(/\s+[-–]\s+/).map(normalizeFaculty);
  return fields.find(field => /\p{L}/u.test(field) && field.split(' ').length >= 2)
    || fields.find(field => /\p{L}/u.test(field) && !/\d/.test(field))
    || '';
}

export function courseCandidates(course: MoodleCourse, registrations: TimetableRegistration[]) {
  const title = normalize([course.fullname, course.shortname, course.idnumber].filter(Boolean).join(' '));
  return registrations.filter(registration => {
    const courseTitle = academicTitle(registration.courseTitle || '');
    return contains(title, normalize(registration.classId)) || hasCode(title, registration.courseCode) ||
      (courseTitle.length >= 8 && contains(title, courseTitle));
  });
}

/** A unique enrolled Moodle shell can identify a subject, not a faculty section.
 * VITOL also publishes its term in the shell title; require it to match VTOP.
 */
export function matchCourseSubjects(courses:MoodleCourse[], registrations:TimetableRegistration[], semesterLabel?:string, requireTerm=false) {
  const codes=[...new Set(registrations.map(row=>row.courseCode))];
  const term=(value:string)=>{
    const found=/\b(win(?:ter)?|fall|summer)(?:\s+sem(?:ester)?)?\s+(20\d{2})\s*[-/]\s*(?:20)?(\d{2})\b/i.exec(value);
    return found ? [found[1]!.toLowerCase().startsWith('win')?'winter':found[1]!.toLowerCase(),found[2],found[3],/\bindustry\b/i.test(value)?'industry':/\bspecial\b/i.test(value)?'special':'regular'].join(':') : undefined;
  };
  const termKey=semesterLabel?term(semesterLabel):undefined;
  const matches=new Map<number,string>();
  for(const course of courses){
    const title=normalize([course.fullname,course.shortname,course.idnumber].filter(Boolean).join(' '));
    if(requireTerm && (!termKey || term(course.fullname)!==termKey))continue;
    const candidates=codes.filter(code=>hasCode(title,code));
    if(candidates.length===1)matches.set(course.id,candidates[0]!);
  }
  // Remove all duplicated shells, not only the first one.
  return new Map([...matches].filter(([id,code])=>[...matches].filter(([,otherCode])=>otherCode===code).length===1));
}

export function matchCourses(courses: MoodleCourse[], registrations: TimetableRegistration[], requireTimetableFaculty = false) {
  const proposals = new Map<number, {registration: TimetableRegistration; rank: number}>();
  const ambiguous = new Set<number>();
  const uniqueRegistrations = [...new Map(registrations.map(row => [row.classId, row])).values()];

  for (const course of courses) {
    const title = normalize([course.fullname, course.shortname, course.idnumber].filter(Boolean).join(' '));
    const description = normalize(typeof course.summary === 'string' ? course.summary.replace(/<[^>]*>/g, ' ') : '');
    const teacherNames = (course.teachers || '').split('\n')
      .map(teacher => normalizeFaculty(teacher.replace(/^[^:]*:\s*/, '')));
    const scored = courseCandidates(course, uniqueRegistrations).flatMap(registration => {
      const exactClass = contains(title, normalize(registration.classId));
      const code = hasCode(title, registration.courseCode);
      const name = facultyName(registration.faculty);
      const tokens=(value:string)=>value.split(' ').filter(Boolean).sort().join(' ');
      const officialTeacher = requireTimetableFaculty
        ? !!name && teacherNames.some(teacher=>teacher===name||tokens(teacher)===tokens(name))
        : contains(normalize(course.teachers || ''), name);
      if (requireTimetableFaculty && !officialTeacher) return [];
      const facultyMatch = contains(title, name) || contains(description, name);
      return [{registration, rank: exactClass ? 16 : (code ? 8 : 1) + (officialTeacher ? 4 : facultyMatch ? 2 : 0), officialTeacher}];
    }).sort((a,b) => b.rank - a.rank);
    const best = scored[0];
    if (!best) continue;
    const tied = scored.filter(match => match.rank === best.rank);
    if (tied.length === 1) {
      proposals.set(course.id, best);
    } else if (best.officialTeacher && tied.every(({registration, officialTeacher}) =>
      officialTeacher && registration.courseCode === best.registration.courseCode &&
      facultyName(registration.faculty) === facultyName(best.registration.faculty))) {
      // A Moodle shell can serve multiple timetable sections taught by the same faculty.
      const classId = tied.map(match => match.registration.classId).sort().join(' / ');
      proposals.set(course.id, {registration:{...best.registration,classId}, rank:best.rank});
    }
  }

  // A timetable class may have several Moodle shells, including old terms.
  // Keep only a unique strongest match for each class.
  for (const [id, match] of proposals) {
    if ([...proposals].some(([otherId, other]) =>
      id !== otherId && match.registration.classId.split(' / ').some(classId => other.registration.classId.split(' / ').includes(classId)) &&
      other.rank >= match.rank)) {
      ambiguous.add(id);
    }
  }
  return new Map([...proposals].filter(([id]) => !ambiguous.has(id)).map(([id, match]) => [id, match.registration]));
}
