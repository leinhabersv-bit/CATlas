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

          // Attempt to extract dates
          for (const cell of cells) {
            const timestamp = Date.parse(cell);
            if (!isNaN(timestamp)) {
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
        
        const openDate = ev.timestart ? new Date(ev.timestart * 1000).toISOString().slice(0, 10) : undefined;
        const dueDate = ev.timestart ? new Date(ev.timestart * 1000).toISOString() : undefined;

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
