import type {TimetableRegistration} from '../types.js';
import type {MoodleCourse} from './moodleClient.js';

const normalize = (value: string) => value.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const contains = (text: string, value: string) => !!value && ` ${text} `.includes(` ${value} `);
const TITLE_TOKENS = new Set(['DR', 'PROF', 'PROFESSOR', 'MR', 'MRS', 'MS', 'MISS', 'MX', 'ER', 'SHRI', 'SMT', 'SIR', 'MADAM']);
const SCHOOL_OR_DEPT_RE = /^(?:SCHOOL|DEPT|DEPARTMENT|CENTRE|CENTER|INSTITUTE|DIVISION|ACADEMY|SCOPE|SENSE|SELECT|SMEC|SCE|SAS|SSL|VITSOL|VITBS|SCORE|SBST|SCHEME|VAIAL|HOT)$|\b(?:SCHOOL|DEPARTMENT|DEPT|CENTRE|CENTER|INSTITUTE)\s+OF\b/;

function stripTitleTokens(tokens: string[]): string[] {
  let start = 0;
  while (start < tokens.length - 1 && TITLE_TOKENS.has(tokens[start]!)) {
    start++;
  }
  return tokens.slice(start);
}

function tokenizeFaculty(raw: string): string[] {
  const tokens = normalize(raw).split(/\s+/).filter(Boolean);
  return stripTitleTokens(tokens);
}

export function facultyName(details = ''): string {
  let fields = details.split(/\s+[-–—]\s+/);
  if (fields.length === 1 && /[-–—]/.test(details)) {
    const splitCompact = details.split(/\s*[-–—]\s*/);
    if (splitCompact.length >= 2) fields = splitCompact;
  }
  const cleaned = fields
    .map(field => tokenizeFaculty(field).join(' '))
    .filter(field => field && !/^\d+$/.test(field) && !SCHOOL_OR_DEPT_RE.test(field));
  return cleaned.find(field => /\p{L}/u.test(field) && field.split(' ').length >= 2)
    || cleaned.find(field => /\p{L}/u.test(field))
    || '';
}

function isSubsequence(shorter: string[], longer: string[]): boolean {
  let idx = 0;
  for (const item of longer) {
    if (idx < shorter.length && shorter[idx] === item) idx++;
  }
  return idx === shorter.length;
}

function facultyMatches(aRaw: string, bRaw: string): boolean {
  const a = tokenizeFaculty(aRaw);
  const b = tokenizeFaculty(bRaw);
  if (!a.length || !b.length) return false;
  if (a.join(' ') === b.join(' ')) return true;

  if (a.length === b.length) {
    let hasFullMatch = false;
    const allPosMatch = a.every((token, i) => {
      const other = b[i]!;
      if (token === other) {
        if (token.length >= 2) hasFullMatch = true;
        return true;
      }
      return (token.length === 1 && other.startsWith(token)) || (other.length === 1 && token.startsWith(other));
    });
    if (allPosMatch && hasFullMatch) return true;
  }

  const aFull = a.filter(t => t.length >= 2);
  const bFull = b.filter(t => t.length >= 2);
  if (aFull.length > 0 && aFull.length === bFull.length && aFull.every((t, i) => t === bFull[i])) {
    const aInit = a.filter(t => t.length === 1);
    const bInit = b.filter(t => t.length === 1);
    const [shorter, longer] = aInit.length <= bInit.length ? [aInit, bInit] : [bInit, aInit];
    return isSubsequence(shorter, longer);
  }

  return false;
}

function textMentionsFaculty(normalizedText: string, name: string): boolean {
  if (!name || !normalizedText) return false;
  if (contains(normalizedText, name)) return true;
  const targetTokens = tokenizeFaculty(name);
  if (!targetTokens.length) return false;
  const textTokens = normalizedText.split(/\s+/).filter(Boolean);
  for (let i = 0; i < textTokens.length; i++) {
    for (let len = Math.max(1, targetTokens.length - 1); len <= targetTokens.length + 1 && i + len <= textTokens.length; len++) {
      const slice = textTokens.slice(i, i + len).join(' ');
      if (facultyMatches(slice, name)) return true;
    }
  }
  return false;
}

export function courseCandidates(course: MoodleCourse, registrations: TimetableRegistration[]) {
  const title = normalize([course.fullname, course.shortname, course.idnumber].filter(Boolean).join(' '));
  return registrations.filter(registration => {
    const courseTitle = normalize(registration.courseTitle || '');
    return contains(title, normalize(registration.classId)) || contains(title, normalize(registration.courseCode)) ||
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
      .map(teacher => normalize(teacher.replace(/^[^:]*:\s*/, '')))
      .filter(Boolean);
    const scored = courseCandidates(course, uniqueRegistrations).flatMap(registration => {
      const exactClass = contains(title, normalize(registration.classId));
      const code = contains(title, normalize(registration.courseCode));
      const name = facultyName(registration.faculty);
      const officialTeacher = !!name && teacherNames.some(teacher => facultyMatches(teacher, name));
      if (requireTimetableFaculty && !officialTeacher) return [];
      const facultyMatch = textMentionsFaculty(title, name) || textMentionsFaculty(description, name);
      return [{registration, rank: exactClass ? 16 : (code ? 8 : 1) + (officialTeacher ? 4 : facultyMatch ? 2 : 0), officialTeacher}];
    }).sort((a,b) => b.rank - a.rank);
    const best = scored[0];
    if (!best) continue;
    const tied = scored.filter(match => match.rank === best.rank);
    if (tied.length === 1) {
      proposals.set(course.id, best);
    } else if (best.officialTeacher && tied.every(({registration, officialTeacher}) =>
      officialTeacher && registration.courseCode === best.registration.courseCode &&
      facultyMatches(facultyName(registration.faculty), facultyName(best.registration.faculty)))) {
      // A Moodle shell can serve multiple timetable sections taught by the same faculty.
      const sortedTied = [...tied].sort((a, b) =>
        a.registration.classId < b.registration.classId ? -1 : a.registration.classId > b.registration.classId ? 1 : 0
      );
      const canonical = sortedTied[0]!;
      const classId = sortedTied.map(match => match.registration.classId).join(' / ');
      proposals.set(course.id, {registration:{...canonical.registration,classId}, rank:canonical.rank});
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
