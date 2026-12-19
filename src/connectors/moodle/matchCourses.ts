import type {TimetableRegistration} from '../types.js';
import type {MoodleCourse} from './moodleClient.js';

const normalize = (value: string) => value.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const contains = (text: string, value: string) => !!value && ` ${text} `.includes(` ${value} `);
// VIT timetable names carry school codes; Moodle can display the same code
// parenthesized or after a dash. Strip only explicit known school suffixes.
const normalizeFaculty = (value: string) => normalize(value
  .replace(/\s*(?:[-–]\s*|\(\s*)(?:SCOPE|SENSE|SAS|SCE|SSL|SCHOOL OF ADVANCED SCIENCES)\s*\)?\s*$/i,''))
  .replace(/^(?:(?:DR|PROF|PROFESSOR|MR|MRS|MS)\s+)+/, '').trim();
const academicTitle = (title:string) => normalize(title.replace(/\s*\(\s*(?:embedded\s+(?:theory|lab)|(?:theory|lab)\s+only|online\s+course|project\s+only|practical\s+only)\s*\)\s*$/i,''));

// Section headings are not necessarily faculty names. Compare only known names exactly.
export function sameFacultyLabel(a:string,b:string) {
  const label=(value:string)=>normalizeFaculty(value.replace(/^[^:]*:\s*/, '')).split(' ').filter(Boolean).sort().join(' ');
  return !!label(a) && label(a)===label(b);
}
// Accept separators between the alphabetic prefix and numeric part, not fuzzy subject names.
function hasCode(title:string,raw:string){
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
