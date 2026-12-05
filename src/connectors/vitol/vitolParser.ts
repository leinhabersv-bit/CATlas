import { RawQuizItem } from '../../adapters/normalizer.js';
import { formatIstDate, parseValidDate } from '../moodle/dateParser.js';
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

          const parsedDates: Date[] = [];
          for (const cell of cells) {
            const parsedDate = parseValidDate(cell);
            if (parsedDate) parsedDates.push(parsedDate);
          }

          let openDate: string | undefined = undefined;
          let dueDate: string | undefined = undefined;

          if (parsedDates.length === 1) {
            dueDate = parsedDates[0]!.toISOString();
          } else if (parsedDates.length >= 2) {
            openDate = formatIstDate(parsedDates[0]!);
            dueDate = parsedDates[1]!.toISOString();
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
        const mod = ev?.component || (ev?.modulename ? `mod_${ev.modulename}` : undefined);
        if (mod && mod !== 'mod_quiz') continue;

        const eventType = typeof ev?.eventtype === 'string' ? ev.eventtype.toLowerCase() : undefined;
        if (eventType && !['open', 'close', 'due'].includes(eventType)) continue;

        const name = typeof ev?.name === 'string' ? ev.name : '';
        const courseMatch =
          String(ev?.course?.shortname || '').match(COURSE_CODE_RE) ||
          String(ev?.course?.fullname || '').match(COURSE_CODE_RE) ||
          name.match(COURSE_CODE_RE);
        const courseCode = courseMatch ? courseMatch[1]!.toUpperCase() : 'UNKNOWN';

        const validTs = typeof ev?.timestart === 'number' && Number.isFinite(ev.timestart) && ev.timestart > 0;
        const date = validTs ? new Date(ev.timestart * 1000) : undefined;
        const isOpen = eventType === 'open';
        const openDate = isOpen && date ? formatIstDate(date) : undefined;
        const opensAt = isOpen && date ? date.toISOString() : undefined;
        const dueDate = !isOpen && date ? date.toISOString() : undefined;

        quizzes.push({
          source: 'vitol',
          ...(ev?.id != null ? { sourceEventId: `vitol:moodle:event:${ev.id}` } : {}),
          courseCode,
          quizTitle: name,
          openDate,
          ...(opensAt ? { opensAt } : {}),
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
