import { RawAssignmentItem } from '../../adapters/normalizer.js';
import { MoodleAssignResponse, MoodleCalendarEvent, LmsParserResult } from './lmsTypes.js';

const COURSE_CODE_RE = /\b([A-Z]{3,5}\d{3,4}[A-Z]?)\b/i;

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeHtmlText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, entity: string) => {
      if (entity.startsWith('#')) {
        const n = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
      }
      return HTML_ENTITIES[entity.toLowerCase()] ?? '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function parseValidDate(raw: string): Date | undefined {
  const text = raw.trim();
  if (!text || /^\d+$/.test(text) || !/\b(?:19|20)\d{2}\b/.test(text)) return undefined;

  // Handle DD/MM/YYYY or DD-MM-YYYY with optional time explicitly in Asia/Kolkata (+05:30).
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-]((?:19|20)\d{2})(?:[\s,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(text);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    let hour = dmy[4] ? Number(dmy[4]) : 0;
    const minute = dmy[5] ? Number(dmy[5]) : 0;
    const second = dmy[6] ? Number(dmy[6]) : 0;
    const period = dmy[7]?.toUpperCase();
    if (period) {
      if (hour < 1 || hour > 12) return undefined;
      hour = (hour % 12) + (period === 'PM' ? 12 : 0);
    }
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return undefined;
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+05:30`;
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? d : undefined;
  }

  const hasIso = /^\d{4}-\d{2}-\d{2}(?:[T\s]|$)/.test(text);
  const hasMonthName = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.test(text);
  if (!hasIso && !hasMonthName) return undefined;

  const ts = Date.parse(text);
  if (!Number.isFinite(ts)) return undefined;
  const date = new Date(ts);
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) return undefined;
  return date;
}

export class LmsParser {
  /**
   * Parses Moodle Web Services `mod_assign_get_assignments` JSON response.
   */
  public static parseAssignmentsJson(response: MoodleAssignResponse): LmsParserResult {
    const assignments: RawAssignmentItem[] = [];
    const warnings: string[] = [];

    if (!response || !Array.isArray(response.courses)) {
      return {
        success: false,
        assignments: [],
        isPartial: false,
        warnings: ['Invalid Moodle assignments JSON format: missing courses array'],
      };
    }

    for (const course of response.courses) {
      const courseMatch =
        String(course.shortname || '').match(COURSE_CODE_RE) ||
        String(course.fullname || '').match(COURSE_CODE_RE);
      const courseCode = courseMatch
        ? courseMatch[1]!.toUpperCase()
        : (course.shortname?.trim() || course.fullname?.trim() || 'UNKNOWN').toUpperCase();
      const courseName = course.fullname || course.shortname;

      if (Array.isArray(course.assignments)) {
        for (const assign of course.assignments) {
          try {
            const deadline =
              typeof assign.duedate === 'number' && Number.isFinite(assign.duedate) && assign.duedate > 0
                ? new Date(assign.duedate * 1000).toISOString()
                : undefined;

            const sourceEventId =
              assign.id != null
                ? (assign.cmid != null ? `lms:assign:${assign.id}:${assign.cmid}` : `lms:assign:${assign.id}`)
                : (assign.cmid != null ? `lms:assign:cmid:${assign.cmid}` : undefined);

            assignments.push({
              source: 'lms',
              ...(sourceEventId ? { sourceEventId } : {}),
              courseCode,
              courseName,
              assignmentName: assign.name,
              deadline,
              isCompleted: false,
              classId: `COURSE-${course.id}`,
            });
          } catch (err) {
            warnings.push(`Error parsing assignment ${assign.name} for course ${courseCode}: ${err}`);
          }
        }
      }
    }

    return {
      success: true,
      assignments,
      isPartial: warnings.length > 0,
      warnings,
    };
  }

  /**
   * Parses Moodle Web Services `core_calendar_get_calendar_events` JSON response.
   */
  public static parseCalendarEventsJson(events: MoodleCalendarEvent[]): LmsParserResult {
    const assignments: RawAssignmentItem[] = [];
    const warnings: string[] = [];

    if (!Array.isArray(events)) {
      return {
        success: false,
        assignments: [],
        isPartial: false,
        warnings: ['Invalid Moodle calendar events format: not an array'],
      };
    }

    for (const ev of events) {
      try {
        // Look for assignment due events
        const isDue = ev.eventtype === 'due' || /\b(?:due|assignments?|submissions?)\b/i.test(ev.name);
        if (!isDue) continue;

        // Parse course code from event name e.g. "BCSE101: DA 1 is due"
        const courseMatch = ev.name.match(COURSE_CODE_RE);
        const courseCode = courseMatch ? courseMatch[1]!.toUpperCase() : 'UNKNOWN';

        let cleanName = ev.name
          .replace(/\bis\s+due\b/gi, '')
          .replace(/\bdue\b/gi, '');
        if (courseCode !== 'UNKNOWN') {
          const escaped = courseCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          cleanName = cleanName.replace(new RegExp(`\\b${escaped}[:\\s-]*`, 'i'), '');
        }
        cleanName = cleanName.replace(/^[:\s-]+|[:\s-]+$/g, '').trim();

        const deadline =
          typeof ev.timestart === 'number' && Number.isFinite(ev.timestart) && ev.timestart > 0
            ? new Date(ev.timestart * 1000).toISOString()
            : undefined;

        assignments.push({
          source: 'lms',
          ...(ev.id != null ? { sourceEventId: `lms:calendar:${ev.id}` } : {}),
          courseCode,
          assignmentName: cleanName || ev.name,
          deadline,
          isCompleted: false,
          classId: ev.courseid ? `COURSE-${ev.courseid}` : 'MAIN',
        });
      } catch (err) {
        warnings.push(`Error parsing calendar event ${ev.name}: ${err}`);
      }
    }

    return {
      success: true,
      assignments,
      isPartial: warnings.length > 0,
      warnings,
    };
  }

  /**
   * Fallback clean-room HTML parser for Moodle calendar / digital assignment list.
   */
  public static parseMoodleHtml(html: string): LmsParserResult {
    const assignments: RawAssignmentItem[] = [];
    const warnings: string[] = [];

    if (!html || html.trim().length === 0) {
      return {
        success: false,
        assignments: [],
        isPartial: false,
        warnings: ['Empty LMS HTML content'],
      };
    }

    const visibleHtml = html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    if (/<input\b[^>]*\bname\s*=\s*["']?(?:password|username)["']?|\bnotloggedin\b|session\s*(?:has\s*)?expired/i.test(visibleHtml)) {
      return {
        success: false,
        assignments: [],
        isPartial: false,
        warnings: ['LMS HTML appears to be an unauthenticated or expired session page'],
      };
    }

    const hasTable = /<table\b[^>]*>[\s\S]*?<tr\b/i.test(visibleHtml);
    const hasEmptyMarker = /no\s+(?:upcoming\s+)?(?:assignments?|activities|events?|records?|data)\b|nothing\s+to\s+(?:display|show)|data-region=["'](?:event-list|calendar|empty-message)/i.test(visibleHtml);

    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowRegex.exec(visibleHtml)) !== null) {
      const rowContent = rowMatch[1] || '';
      const cells: string[] = [];
      const cellRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let cellMatch: RegExpExecArray | null;

      while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
        cells.push(decodeHtmlText(cellMatch[1]!));
      }

      if (cells.length >= 3) {
        const text = cells.join(' ');
        const courseMatch = text.match(COURSE_CODE_RE);
        if (courseMatch && /\b(?:assignments?|da\d*|projects?|submissions?|due)\b/i.test(text)) {
          const courseCode = courseMatch[1]!.toUpperCase();
          const title = cells[1] || cells[0] || 'Digital Assignment';
          const deadlineText = cells[2] || '';

          const parsedDate = parseValidDate(deadlineText);
          const deadline = parsedDate ? parsedDate.toISOString() : undefined;

          const isCompleted = cells.some(cell =>
            /\b(?:submitted|completed|graded)\b/i.test(
              cell.replace(/\b(?:not(?:\s+yet)?|never)\s+(?:submitted|completed|graded)\b/gi, '')
            )
          );

          assignments.push({
            source: 'lms',
            courseCode,
            assignmentName: title,
            deadline,
            isCompleted,
            classId: 'MAIN',
          });
        }
      }
    }

    const recognized = assignments.length > 0 || hasTable || hasEmptyMarker;
    if (!recognized) {
      warnings.push('Unrecognized LMS HTML structure: no assignment table or event list found');
    }

    return {
      success: recognized,
      assignments,
      isPartial: warnings.length > 0,
      warnings,
    };
  }
}
