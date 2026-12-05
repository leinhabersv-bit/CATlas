import { RawQuizItem } from '../../adapters/normalizer.js';
import { VitolParserResult } from './vitolTypes.js';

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

function formatIstDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function parseValidDate(raw: string): Date | undefined {
  const text = raw.trim();
  if (!text || /^\d+$/.test(text) || !/\b(?:19|20)\d{2}\b/.test(text)) return undefined;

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

export class VitolParser {
  /**
   * Clean-room HTML parser for VITOL portal quiz and assessment tables.
   */
  public static parseQuizzesHtml(html: string): VitolParserResult {
    const quizzes: RawQuizItem[] = [];
    const warnings: string[] = [];

    if (!html || html.trim().length === 0) {
      return {
        success: false,
        quizzes: [],
        isPartial: false,
        warnings: ['Empty VITOL HTML content'],
      };
    }

    const visibleHtml = html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    if (/<input\b[^>]*\bname\s*=\s*["']?(?:password|username)["']?|\bnotloggedin\b|session\s*(?:has\s*)?expired/i.test(visibleHtml)) {
      return {
        success: false,
        quizzes: [],
        isPartial: false,
        warnings: ['VITOL HTML appears to be an unauthenticated or expired session page'],
      };
    }

    const hasTable = /<table\b[^>]*>[\s\S]*?<tr\b/i.test(visibleHtml);
    const hasEmptyMarker = /no\s+(?:upcoming\s+)?(?:quizzes?|assessments?|events?|records?|data)\b|nothing\s+to\s+(?:display|show)|data-region=["'](?:event-list|calendar|empty-message)/i.test(visibleHtml);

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

      if (cells.length >= 2) {
        const text = cells.join(' ');
        const courseMatch = text.match(COURSE_CODE_RE);
        if (courseMatch && /\b(?:quiz(?:zes)?|assessments?|tests?|mcqs?)\b/i.test(text)) {
          const courseCode = courseMatch[1]!.toUpperCase();
          const quizTitle = cells[1] || cells[0] || 'Online Quiz';

          let openDate: string | undefined = undefined;
          let dueDate: string | undefined = undefined;

          for (const cell of cells) {
            const parsedDate = parseValidDate(cell);
            if (parsedDate) {
              if (!openDate) openDate = formatIstDate(parsedDate);
              else dueDate = parsedDate.toISOString();
            }
          }

          quizzes.push({
            source: 'vitol',
            courseCode,
            quizTitle,
            openDate,
            dueDate,
            classId: 'ONLINE',
          });
        }
      }
    }

    const recognized = quizzes.length > 0 || hasTable || hasEmptyMarker;
    if (!recognized) {
      warnings.push('Unrecognized VITOL HTML structure: no quiz table or event list found');
    }

    return {
      success: recognized,
      quizzes,
      isPartial: warnings.length > 0,
      warnings,
    };
  }

  /**
   * JSON parser for Moodle-based calendar events returned from VITOL.
   */
  public static parseQuizzesJson(events: any[]): VitolParserResult {
    const quizzes: RawQuizItem[] = [];
    const warnings: string[] = [];

    if (!Array.isArray(events)) {
      return {
        success: false,
        quizzes: [],
        isPartial: false,
        warnings: ['VITOL response is not an array'],
      };
    }

    for (const ev of events) {
      try {
        const name = typeof ev?.name === 'string' ? ev.name : '';
        const courseMatch =
          String(ev?.course?.shortname || '').match(COURSE_CODE_RE) ||
          String(ev?.course?.fullname || '').match(COURSE_CODE_RE) ||
          name.match(COURSE_CODE_RE);
        const courseCode = courseMatch ? courseMatch[1]!.toUpperCase() : 'UNKNOWN';

        const validTs = typeof ev?.timestart === 'number' && Number.isFinite(ev.timestart) && ev.timestart > 0;
        const date = validTs ? new Date(ev.timestart * 1000) : undefined;
        const openDate = date ? formatIstDate(date) : undefined;
        const dueDate = date ? date.toISOString() : undefined;

        quizzes.push({
          source: 'vitol',
          ...(ev?.id != null ? { sourceEventId: `vitol:moodle:event:${ev.id}` } : {}),
          courseCode,
          quizTitle: name,
          openDate,
          dueDate,
          classId: ev?.courseid || ev?.course?.id ? `COURSE-${ev.courseid || ev.course.id}` : 'ONLINE',
        });
      } catch (err) {
        warnings.push(`Error parsing VITOL quiz event: ${err}`);
      }
    }

    return {
      success: true,
      quizzes,
      isPartial: warnings.length > 0,
      warnings,
    };
  }
}
