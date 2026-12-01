import { RawAssignmentItem } from '../../adapters/normalizer.js';
import { MoodleAssignResponse, MoodleCalendarEvent, LmsParserResult } from './lmsTypes.js';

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
      // Course shortname is usually the Course Code e.g. "BCSE101"
      // or "BCSE101 - Computer Programming"
      const courseMatch = (course.shortname || course.fullname || '').match(/([A-Z]{3,4}\d{3,4}[A-Z]?)/i);
      const courseCode = courseMatch ? courseMatch[1]!.toUpperCase() : (course.shortname || 'UNKNOWN').toUpperCase();
      const courseName = course.fullname || course.shortname;

      if (Array.isArray(course.assignments)) {
        for (const assign of course.assignments) {
          try {
            // duedate is in Unix seconds
            const deadline = assign.duedate && assign.duedate > 0
              ? new Date(assign.duedate * 1000).toISOString()
              : undefined;

            assignments.push({
              source: 'lms',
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
      success: assignments.length > 0,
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
        const isDue = ev.eventtype === 'due' || /due|assignment|submission/i.test(ev.name);
        if (!isDue) continue;

        // Parse course code from event name e.g. "BCSE101: DA 1 is due"
        const courseMatch = ev.name.match(/([A-Z]{3,4}\d{3,4}[A-Z]?)/i);
        const courseCode = courseMatch ? courseMatch[1]!.toUpperCase() : 'UNKNOWN';
        
        const cleanName = ev.name
          .replace(/is due/i, '')
          .replace(/due/i, '')
          .replace(new RegExp(courseCode + '[:\\s-]*', 'i'), '')
          .trim();

        const deadline = ev.timestart && ev.timestart > 0
          ? new Date(ev.timestart * 1000).toISOString()
          : undefined;

        assignments.push({
          source: 'lms',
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
      success: assignments.length > 0,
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

    // Match calendar event blocks or assignment table rows
    // Standard Moodle event card: <div data-region="event-item" ...> or <tr class="...">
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

      if (cells.length >= 3) {
        const text = cells.join(' ');
        const courseMatch = text.match(/([A-Z]{3,4}\d{3,4}[A-Z]?)/i);
        if (courseMatch && /assignment|da|project|submission|due/i.test(text)) {
          const courseCode = courseMatch[1]!.toUpperCase();
          const title = cells[1] || cells[0] || 'Digital Assignment';
          const deadlineText = cells[2] || '';
          
          let deadline: string | undefined = undefined;
          const parsedTime = Date.parse(deadlineText);
          if (!isNaN(parsedTime)) {
            deadline = new Date(parsedTime).toISOString();
          }

          assignments.push({
            source: 'lms',
            courseCode,
            assignmentName: title,
            deadline,
            isCompleted: /submitted|completed|graded/i.test(text),
            classId: 'MAIN',
          });
        }
      }
    }

    return {
      success: assignments.length > 0,
      assignments,
      isPartial: warnings.length > 0,
      warnings,
    };
  }
}
