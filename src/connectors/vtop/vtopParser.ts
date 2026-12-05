import { VtopParsedExamRow, VtopParserResult } from './vtopTypes.js';
import type { TimetableRegistration } from '../types.js';

interface ParsedCell {
  text: string;
  header: boolean;
  colspan: number;
  rowspan: number;
}

interface ParsedRow {
  attrs: string;
  cells: ParsedCell[];
  rawCells: ParsedCell[];
  isSingleRawCell: boolean;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const SECTION_HEADING_RE = /\bCAT(?=\d|\b)|\bFAT\b|\bMT\b|mid.?term|continuous\s+assessment|final\s+assessment|\blab(?:oratory)?\b|lab\s*(?:exam|fat|cat|assessment)|practical\s*exam/i;

function stripHiddenMarkup(html: string): string {
  return html.replace(
    /<!--[\s\S]*?-->|<(script|style|template)\b(?:"[^"]*"|'[^']*'|[^>"'])*>[\s\S]*?<\/\1\s*>/gi,
    ''
  );
}

function parseSpanAttr(attrs: string, name: 'colspan' | 'rowspan'): number {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"(\\d+)"|'(\\d+)'|(\\d+))`, 'i'));
  const value = match ? Number(match[1] || match[2] || match[3]) : 1;
  return Number.isFinite(value) && value >= 1 ? Math.min(50, value) : 1;
}

export function extractBalancedTables(html: string): Array<{ start: number; end: number; html: string; directHtml: string }> {
  const tokenRe = /<table\b(?:"[^"]*"|'[^']*'|[^>"'])*>|<\/table\s*>/gi;
  const stack: Array<{ start: number; openEnd: number }> = [];
  const spans: Array<{ start: number; openEnd: number; closeStart: number; end: number }> = [];

  for (const match of html.matchAll(tokenRe)) {
    const token = match[0];
    const index = match.index ?? 0;
    if (token[1] === '/') {
      const open = stack.pop();
      if (open) {
        spans.push({ ...open, closeStart: index, end: index + token.length });
      }
    } else if (!token.endsWith('/>')) {
      stack.push({ start: index, openEnd: index + token.length });
    }
  }

  spans.sort((a, b) => a.start - b.start);

  return spans.map((span, idx) => {
    // Collect direct child tables nested inside this table so outer <tr>/<td> parsing ignores inner table structure.
    const directChildren: Array<{ start: number; end: number }> = [];
    for (let j = idx + 1; j < spans.length; j++) {
      const candidate = spans[j]!;
      if (candidate.start >= span.closeStart) break;
      const insidePrevChild = directChildren.some((c) => candidate.start >= c.start && candidate.end <= c.end);
      if (!insidePrevChild) {
        directChildren.push({ start: candidate.start, end: candidate.end });
      }
    }

    let directHtml = '';
    let cursor = span.start;
    for (const child of directChildren) {
      directHtml += html.slice(cursor, child.start);
      const neutralized = html
        .slice(child.start, child.end)
        .replace(/<\/?(?:table|thead|tbody|tfoot|tr|td|th)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi, ' ');
      directHtml += neutralized;
      cursor = child.end;
    }
    directHtml += html.slice(cursor, span.end);

    return {
      start: span.start,
      end: span.end,
      html: html.slice(span.start, span.end),
      directHtml,
    };
  });
}

function canonicalExamSeries(examType: string, kind: string): string {
  const normalized = examType.replace(/\s+/g, ' ').trim();
  if (/\blab(?:oratory)?\b|\bpractical\b/i.test(normalized)) {
    if (/\bFAT\b|final\s+assessment/i.test(normalized)) return 'lab_fat';
    return 'lab';
  }
  if (/(?:continuous\s+assessment\s+test|\bCAT)\s*[-:]?\s*(?:II|2)(?!I)\b|\bCAT2\b/i.test(normalized)) {
    return 'cat_2';
  }
  if (/(?:continuous\s+assessment\s+test|\bCAT)\s*[-:]?\s*(?:I|1)(?!I)\b|\bCAT1\b/i.test(normalized)) {
    return 'cat_1';
  }
  if (/final\s+assessment|\bFAT\b/i.test(normalized)) {
    return 'fat';
  }
  if (/\bmid\s*[- ]?term\b|\bMT\b/i.test(normalized)) {
    return 'mt';
  }
  return (normalized || kind).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

export class VtopParser {
  private static parseTableRows(directHtml: string): ParsedRow[] {
    const activeRowspans: Array<{ remaining: number; cell: ParsedCell } | undefined> = [];
    const parsedRows: ParsedRow[] = [];

    for (const rowMatch of directHtml.matchAll(/<tr\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/tr\s*>/gi)) {
      const attrs = rowMatch[1] || '';
      const rawCells: ParsedCell[] = [
        ...rowMatch[2]!.matchAll(/<t([dh])\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/t\1\s*>/gi),
      ].map((cell) => ({
        text: this.text(cell[3]!),
        header: cell[1]!.toLowerCase() === 'h',
        colspan: parseSpanAttr(cell[2] || '', 'colspan'),
        rowspan: parseSpanAttr(cell[2] || '', 'rowspan'),
      }));

      const hasActiveRowspans = activeRowspans.some((s) => s && s.remaining > 0);
      if (rawCells.length === 1 && (rawCells[0]!.colspan > 1 || !hasActiveRowspans)) {
        if (hasActiveRowspans) {
          for (let i = 0; i < activeRowspans.length; i++) {
            const span = activeRowspans[i];
            if (span && span.remaining > 0) {
              span.remaining--;
              if (span.remaining <= 0) activeRowspans[i] = undefined;
            }
          }
        }
        parsedRows.push({
          attrs,
          cells: [rawCells[0]!],
          rawCells,
          isSingleRawCell: true,
        });
        continue;
      }

      const cells: ParsedCell[] = [];
      let col = 0;
      const fillOccupied = () => {
        while (activeRowspans[col] && activeRowspans[col]!.remaining > 0) {
          const span = activeRowspans[col]!;
          cells.push({ ...span.cell });
          span.remaining--;
          if (span.remaining <= 0) activeRowspans[col] = undefined;
          col++;
        }
      };

      for (const rc of rawCells) {
        fillOccupied();
        for (let i = 0; i < rc.colspan; i++) {
          fillOccupied();
          cells.push({ ...rc });
          if (rc.rowspan > 1) {
            activeRowspans[col] = { remaining: rc.rowspan - 1, cell: rc };
          }
          col++;
        }
      }
      fillOccupied();

      parsedRows.push({
        attrs,
        cells,
        rawCells,
        isSingleRawCell: false,
      });
    }

    return parsedRows;
  }

  /** Read only course/class registrations from the authenticated student's timetable. */
  public static parseRegistrations(html: string): TimetableRegistration[] {
    const cleanHtml = stripHiddenMarkup(html);
    const registrations: TimetableRegistration[] = [];
    const seen = new Set<string>();
    for (const table of extractBalancedTables(cleanHtml)) {
      const parsedRows = this.parseTableRows(table.directHtml);
      const headerIdx = parsedRows.findIndex(
        (r) =>
          !r.isSingleRawCell &&
          r.cells.some((c) => /^class\s*(?:id|nbr|number)\.?$/i.test(c.text)) &&
          r.cells.some((c) => /^course(?:\s*code)?$/i.test(c.text))
      );
      if (headerIdx < 0) continue;
      const header = parsedRows[headerIdx]!.cells.map((c) => c.text);
      const classIndex = header.findIndex((c) => /^class\s*(?:id|nbr|number)\.?$/i.test(c));
      const courseIndex = header.findIndex((c) => /^course(?:\s*code)?$/i.test(c));
      const facultyIndex = header.findIndex((c) => /^(?:faculty|faculty details|faculty name|instructor)$/i.test(c));
      const titleIndex = header.findIndex((c) => /^course\s*(?:title|name)$/i.test(c));

      for (const row of parsedRows.slice(headerIdx + 1)) {
        if (row.isSingleRawCell || row.cells.some((c) => c.header)) continue;
        const classId = (row.cells[classIndex]?.text || '').trim();
        const courseCell = (row.cells[courseIndex]?.text || '').trim();
        const courseCode =
          courseCell.match(/\b([A-Z](?=[A-Z0-9-]*\d)[A-Z0-9-]{3,})\b/)?.[1] ||
          (/^[A-Z][A-Z0-9-]{3,}$/.test(courseCell) ? courseCell : undefined);
        if (
          !courseCode ||
          !classId ||
          !/^[A-Za-z0-9_-]{2,}$/.test(classId) ||
          /^[-—]+$/.test(classId) ||
          /^(?:n\/a|not\s*allotted|unassigned)$/i.test(classId)
        ) {
          continue;
        }
        const dedupeKey = `${courseCode}:${classId}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const faculty = facultyIndex >= 0 ? row.cells[facultyIndex]?.text : undefined;
        const courseTitle =
          (titleIndex >= 0 ? row.cells[titleIndex]?.text : undefined) ||
          courseCell.split(courseCode)[1]?.replace(/^\s*[-:–]+\s*/, '').trim();
        registrations.push({
          courseCode,
          classId,
          ...(faculty ? { faculty } : {}),
          ...(courseTitle ? { courseTitle } : {}),
        });
      }
    }
    return registrations;
  }

  /** Structural diagnostics contain no student, course, date, time, or token values. */
  public static inspectStructure(html: string) {
    const cleanHtml = stripHiddenMarkup(html);
    const knownWords = /^(?:sl|s|no|course|code|title|name|type|class|id|nbr|number|slot|exam|examination|date|day|session|fn|an|reporting|time|venue|hall|room|seat|seating|location|status|remarks|notice|duration|start|end)$/i;
    const tables = extractBalancedTables(cleanHtml);
    return {
      bytes: Buffer.byteLength(html),
      messages: {
        invalid: /invalid/i.test(cleanHtml),
        accessDenied: /access\s*(?:is\s*)?denied|not\s*authorized/i.test(cleanHtml),
        csrf: /csrf/i.test(cleanHtml),
        expired: /expired/i.test(cleanHtml),
        error: /error|exception/i.test(cleanHtml),
      },
      paths: [...new Set(cleanHtml.match(/\/vtop\/[a-zA-Z/_-]+/g) || [])].slice(0, 20),
      text: this.text(cleanHtml)
        .split(/\s+/)
        .slice(0, 100)
        .map((w) =>
          /^(?:no|not|found|available|published|examination|exam|schedule|data|record|records|please|select|semester|session|has|expired|invalid|access|denied|you|are|authorized|to|this|page|menu|error|request|try|again|later|something|went|wrong|internal|server|an|occurred|login|log|in|the|is|for|your|timed|out|enter|valid|details|information)[.!,:;]?$/i.test(w)
            ? w
            : '[text]'
        )
        .join(' '),
      tables: tables.length,
      formInputs: [...cleanHtml.matchAll(/<input\b(?:"[^"]*"|'[^']*'|[^>"'])*\b(?:name|id)\s*=\s*["']([^"']*)["']/gi)].map((m) =>
        ['_csrf', 'authorizedID', 'authorizedIDX', 'username', 'password', 'captchaStr', 'semesterSubId'].includes(m[1]!)
          ? m[1]
          : '[other]'
      ),
      layouts: tables.slice(0, 6).map((table) => ({
        rows: this.parseTableRows(table.directHtml)
          .slice(0, 12)
          .map((row) => {
            const cells = row.cells.map((c) => c.text);
            return {
              columns: cells.length,
              labels: cells.map((c) =>
                c.split(/[\s.()/:&-]+/).filter(Boolean).every((w) => knownWords.test(w)) ? c : '[data]'
              ),
              validDateCells: cells.filter((c) => this.normalizeDate(c)).length,
            };
          }),
      })),
      emptyNotice: /no\s+(?:exam|examination|data|record|schedule)/i.test(this.text(cleanHtml)),
    };
  }

  private static text(html: string): string {
    return html
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&(amp|lt|gt|quot|apos|#x[0-9a-f]+|#\d+);/gi, (full, entity: string) => {
        if (entity.startsWith('#')) {
          const value = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
          return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
        }
        return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[entity.toLowerCase()] ?? full;
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  public static normalizeDate(raw: string): string | undefined {
    const text = this.text(raw);
    let year: number, month: number, day: number;
    const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?=$|[\s,(/-])/);
    const local = text.match(/^(\d{1,2})(?:st|nd|rd|th)?[-/ ](\d{1,2}|[a-z]{3,9})[-/, ]+(\d{4})(?=$|[\s,(/-])/i);
    if (iso) {
      year = Number(iso[1]);
      month = Number(iso[2]);
      day = Number(iso[3]);
    } else if (local) {
      day = Number(local[1]);
      year = Number(local[3]);
      month = /^\d+$/.test(local[2]!) ? Number(local[2]) : (MONTHS[local[2]!.toLowerCase()] ?? 0);
    } else {
      return undefined;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year < 2000 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
      return undefined;
    }
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  /** Clock times must be published. FN/AN never supplies an invented hour. */
  public static times(raw: string): string[] {
    const matches = [
      ...raw
        .toUpperCase()
        .matchAll(/\b(\d{1,2})[:.](\d{2})(?::\d{2})?(?!\d|\.\d)\s*(A\.?M\.?|P\.?M\.?)?(?=$|[^A-Za-z0-9])/g),
    ].map((match) => ({
      hour: Number(match[1]),
      minute: Number(match[2]),
      period: match[3] ? (match[3].replace(/\./g, '') as 'AM' | 'PM') : undefined,
      index: match.index ?? 0,
      endIndex: (match.index ?? 0) + match[0].length,
    }));

    // Propagate trailing AM/PM to the preceding start time in ranges like "2:00 - 4:00 PM"
    for (let i = 0; i < matches.length - 1; i++) {
      const curr = matches[i]!;
      const next = matches[i + 1]!;
      if (!curr.period && next.period && curr.hour >= 1 && curr.hour <= 12 && next.hour >= 1 && next.hour <= 12 && next.minute <= 59) {
        const between = raw.slice(curr.endIndex, next.index);
        if (/^\s*(?:-|–|—|to)\s*$/i.test(between)) {
          const endHour24 = (next.hour % 12) + (next.period === 'PM' ? 12 : 0);
          const endMins = endHour24 * 60 + next.minute;
          const candHour24 = (curr.hour % 12) + (next.period === 'PM' ? 12 : 0);
          const candMins = candHour24 * 60 + curr.minute;
          if (candMins <= endMins) {
            curr.period = next.period;
          } else if (next.period === 'PM' && (curr.hour % 12) * 60 + curr.minute <= endMins) {
            curr.period = 'AM';
          } else {
            curr.period = next.period;
          }
        }
      }
    }

    return matches
      .map((m) => {
        if (m.minute > 59 || m.hour > (m.period ? 12 : 23) || (m.period && m.hour < 1)) return '';
        let hour = m.hour;
        if (m.period) hour = (hour % 12) + (m.period === 'PM' ? 12 : 0);
        return `${String(hour).padStart(2, '0')}:${String(m.minute).padStart(2, '0')}`;
      })
      .filter(Boolean);
  }

  public static parseExamHtml(input: string): VtopParserResult {
    const exams: VtopParsedExamRow[] = [];
    const warnings: string[] = [];
    const html = stripHiddenMarkup(input);
    const fail = (message: string): VtopParserResult => ({ success: false, exams: [], isPartial: false, warnings: [message] });
    if (
      !html.trim() ||
      /session\s*(?:has\s*)?expired|access\s*denied|unauthorized|<title[^>]*>[^<]*(?:error|login)|<input\b(?:"[^"]*"|'[^']*'|[^>"'])*\b(?:name|id)\s*=\s*["'](?:username|password|captchaStr)["']/i.test(
        html
      )
    ) {
      return fail('Empty, authentication, or error response; schedule was not verified.');
    }

    let recognized = false;
    let invalidRows = 0;
    let prevTableEnd = 0;
    let currentHeadingSection = '';

    for (const table of extractBalancedTables(html)) {
      const rows = this.parseTableRows(table.directHtml);
      const headerIdx = rows.findIndex(
        (row) =>
          !row.isSingleRawCell &&
          row.cells.some((c) => /^course\s*code$/i.test(c.text)) &&
          row.cells.some((c) => /^(?:exam(?:ination)?\s*)?date$/i.test(c.text))
      );
      const header = headerIdx >= 0 ? rows[headerIdx] : undefined;
      // Support the exact historical VTOP layout even when its header is omitted.
      const custom =
        /class=["'][^"']*\bcustomTable\b/i.test(table.html) &&
        rows.some((r) => /\btableContent\b/i.test(r.attrs) && r.cells.length === 13);
      if (!header && !custom) continue;
      recognized = true;

      const betweenHtml = html.slice(prevTableEnd, table.start);
      const headings = [
        ...betweenHtml.matchAll(/<(h[1-6]|div|p|strong|b|th|caption|legend)\b(?:"[^"]*"|'[^']*'|[^>"'])*>([\s\S]*?)<\/\1\s*>/gi),
      ]
        .map((h) => this.text(h[2]!))
        .filter(Boolean);
      const betweenText = this.text(betweenHtml);
      if (headings.length > 0) {
        const matchingHeading = [...headings].reverse().find((h) => SECTION_HEADING_RE.test(h));
        currentHeadingSection = matchingHeading || '';
      } else if (betweenText) {
        currentHeadingSection = SECTION_HEADING_RE.test(betweenText) ? betweenText : '';
      } else if (prevTableEnd > 0) {
        currentHeadingSection = '';
      }
      prevTableEnd = table.end;

      const columns =
        header?.cells.map((c) => c.text.toLowerCase()) || [
          'sl.no',
          'course code',
          'course title',
          'course type',
          'class id',
          'slot',
          'exam date',
          'session',
          'reporting time',
          'exam time',
          'venue',
          'seat location',
          'seat no',
        ];
      const index = (test: RegExp) => columns.findIndex((c) => test.test(c));
      let section = currentHeadingSection;
      if (headerIdx > 0) {
        for (const preRow of rows.slice(0, headerIdx)) {
          if (preRow.isSingleRawCell) {
            const cellText = preRow.cells[0]!.text;
            if (SECTION_HEADING_RE.test(cellText)) section = cellText;
          }
        }
      }

      const dataRows = headerIdx >= 0 ? rows.slice(headerIdx + 1) : rows;
      for (const row of dataRows) {
        if (row.isSingleRawCell) {
          const cellText = row.cells[0]!.text;
          if (SECTION_HEADING_RE.test(cellText)) {
            section = cellText;
          } else if (
            cellText &&
            !/no\s+(?:(?:exam(?:ination)?\s+)?(?:schedule|records?|data)|examinations?)\s+(?:found|available|published)/i.test(cellText) &&
            row.rawCells[0]!.colspan === 1 &&
            /\b[A-Z]{2,6}\d{3,4}[A-Z]?\b/.test(cellText)
          ) {
            invalidRows++;
          }
          continue;
        }
        if (row === header || row.cells.some((c) => c.header) || /\btableHeader\b/i.test(row.attrs)) continue;
        if (!row.cells.length) continue;
        // Current VTOP adds an empty presentation cell before the last seat number cell.
        if (columns.length === 13 && row.cells.length === 14 && row.cells[12]?.text === '') {
          row.cells.splice(12, 1);
        }
        const get = (test: RegExp) => {
          const idx = index(test);
          return idx >= 0 ? row.cells[idx]?.text || '' : '';
        };
        const clean = (value: string) => {
          const trimmed = value.trim();
          return !trimmed || /^(?:[-—]+|n\/a|not\s*allotted|unassigned|tbd|tba)$/i.test(trimmed) ? undefined : trimmed;
        };

        const courseCode = get(/^course\s*code$/i).toUpperCase();
        const dateText = get(/^(?:exam(?:ination)?\s*)?date$/i);
        const examDate = this.normalizeDate(dateText);
        const sessionRaw = get(/^(?:exam\s*)?session$|^fn\/an$/i);
        const examTimeRaw = get(/^exam(?:ination)?\s*time$|^time$/i);
        const reportingTimeRaw = get(/^reporting\s*time$/i);
        const sessionClean = clean(sessionRaw);
        const examTimeClean = clean(examTimeRaw);
        const reportingTimeClean = clean(reportingTimeRaw);
        const unpublishedDate = !clean(dateText) && !sessionClean && !examTimeClean && !reportingTimeClean;

        if (!/^[A-Z][A-Z0-9-]{3,}$/.test(courseCode) || (!examDate && !unpublishedDate) || row.cells.length !== columns.length) {
          invalidRows++;
          continue;
        }

        const examType = get(/^exam(?:ination)?\s*type$/i) || section;
        const kind: 'cat' | 'fat' | 'lab' | 'exam' =
          /\blab(?:oratory)?\b|lab\s*(?:exam|fat|cat|assessment)|practical\s*exam/i.test(examType)
            ? 'lab'
            : /final\s+assessment|\bFAT\b/i.test(examType)
              ? 'fat'
              : /continuous\s+assessment|\bCAT(?:\s*[-:]?\s*(?:1|2|I|II))?\b|\bCAT[12]\b/i.test(examType)
                ? 'cat'
                : 'exam';

        const time = this.times(examTimeClean || sessionClean || '');
        const reportingTime = reportingTimeClean ? this.times(reportingTimeClean)[0] : undefined;
        const classId = get(/^class\s*(?:id|nbr|number)$/i) || 'UNSPECIFIED';
        const notice = get(/notice|remarks|status/i);
        const seriesKey = canonicalExamSeries(examType, kind);

        exams.push({
          source: 'vtop',
          courseCode,
          courseTitle: get(/^course\s*(?:title|name)$/i),
          classId,
          sourceEventId: `vtop:${courseCode}:${classId}:${seriesKey}`,
          kind,
          title: `${courseCode} ${examType || 'Examination'}`,
          slot: clean(get(/^slot$/i)),
          examDate,
          examTime: time[0],
          examEndTime: time[1],
          reportingTime,
          examSession: sessionClean,
          venue: clean(get(/^venue$|hall|room/i))?.toUpperCase(),
          seatNo: clean(get(/^seat\s*(?:no\.?|number)$/i))?.toUpperCase(),
          seatLocation: clean(get(/^seat\s*loc/i)),
          timezone: 'Asia/Kolkata',
          cancellationNotice: /\bcancell?ed\b/i.test(notice) ? notice : undefined,
        });
      }
    }

    const explicitlyEmpty = /no\s+(?:(?:exam(?:ination)?\s+)?(?:schedule|records?|data)|examinations?)\s+(?:found|available|published)/i.test(
      this.text(html)
    );
    const emptyScheduleContext = /exam(?:ination)?\s*schedule|no\s+examinations?\b/i.test(this.text(html));
    if (!recognized && !(explicitlyEmpty && emptyScheduleContext)) return fail('Unrecognized examination schedule structure.');
    if (invalidRows) warnings.push(`${invalidRows} schedule rows could not be verified.`);
    const firstKind = exams[0]?.kind;
    const examinationType =
      firstKind === 'cat' || firstKind === 'fat' || firstKind === 'lab' ? firstKind : undefined;
    return {
      success: invalidRows === 0 || exams.length > 0,
      exams,
      isPartial: invalidRows > 0,
      warnings,
      examinationType,
    };
  }
}
