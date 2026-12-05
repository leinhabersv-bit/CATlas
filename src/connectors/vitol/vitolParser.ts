import { RawQuizItem } from '../../adapters/normalizer.js';
import { VitolParserResult } from './vitolTypes.js';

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

    // Match rows in quiz tables or calendar events
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    const cellRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;

    let rowMatch: RegExpExecArray | null;
    while ((rowMatch = rowRegex.exec(html)) !== null) {
      const rowContent = rowMatch[1] || '';
      const cells: string[] = [];
      let cellMatch: RegExpExecArray | null;
      cellRegex.lastIndex = 0;

      while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
        cells.push(cellMatch[1]!.replace(/<[^>]*>/g, '').trim());
      }

      if (cells.length >= 2) {
        const text = cells.join(' ');
        const courseMatch = text.match(/([A-Z]{3,4}\d{3,4}[A-Z]?)/i);
        if (courseMatch && /quiz|assessment|test|mcq/i.test(text)) {
          const courseCode = courseMatch[1]!.toUpperCase();
          const quizTitle = cells[1] || cells[0] || 'Online Quiz';
          
          let openDate: string | undefined = undefined;
          let dueDate: string | undefined = undefined;

          // Attempt to extract dates while rejecting bare numbers/course codes
          for (const cell of cells) {
            if (!/(?:\b[a-z]{3,9}\b.*\d{4}|\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i.test(cell)) continue;
            const timestamp = Date.parse(cell);
            if (Number.isFinite(timestamp)) {
              const iso = new Date(timestamp).toISOString();
              if (!openDate) openDate = iso.slice(0, 10);
              else dueDate = iso;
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

    return {
      success: quizzes.length > 0,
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
        const name = ev.name || '';
        const courseMatch = name.match(/([A-Z]{3,4}\d{3,4}[A-Z]?)/i);
        const courseCode = courseMatch ? courseMatch[1]!.toUpperCase() : 'UNKNOWN';
        
        const startSec = Number(ev.timestart);
        const durationSec = Number(ev.timeduration);
        const hasStart = Number.isFinite(startSec) && startSec > 0;
        const endSec = hasStart && Number.isFinite(durationSec) && durationSec > 0 ? startSec + durationSec : startSec;
        const openDate = hasStart ? new Date(startSec * 1000).toISOString().slice(0, 10) : undefined;
        const dueDate = hasStart ? new Date(endSec * 1000).toISOString() : undefined;

        quizzes.push({
          source: 'vitol',
          courseCode,
          quizTitle: name,
          openDate,
          dueDate,
          classId: 'ONLINE',
        });
      } catch (err) {
        warnings.push(`Error parsing VITOL quiz event: ${err}`);
      }
    }

    return {
      success: quizzes.length > 0,
      quizzes,
      isPartial: warnings.length > 0,
      warnings,
    };
  }
}
