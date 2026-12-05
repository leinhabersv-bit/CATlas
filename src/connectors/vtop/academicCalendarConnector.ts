import { Window } from 'happy-dom';
import { isVtopLoginMarkup } from './vtopAuth.js';
import type { AcademicCalendarEntry, AcademicCalendarEventType } from '../../domain/types.js';

export type { AcademicCalendarEntry, AcademicCalendarEventType };

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;

function parseMonthYear(heading: string, fallbackCalDate?: string): { year: number; monthIndex: number } | undefined {
  const fromHeading = /\b([A-Za-z]{3,9})\s+(20\d{2})\b/.exec(heading);
  if (fromHeading) {
    const idx = MONTH_NAMES.indexOf(fromHeading[1]!.slice(0, 3).toUpperCase() as typeof MONTH_NAMES[number]);
    const year = Number(fromHeading[2]);
    if (idx >= 0 && Number.isInteger(year)) return { year, monthIndex: idx };
  }
  if (fallbackCalDate) {
    const fromCal = /^\d{2}-([A-Za-z]{3})-(20\d{2})$/i.exec(fallbackCalDate.trim());
    if (fromCal) {
      const idx = MONTH_NAMES.indexOf(fromCal[1]!.toUpperCase() as typeof MONTH_NAMES[number]);
      const year = Number(fromCal[2]);
      if (idx >= 0 && Number.isInteger(year)) return { year, monthIndex: idx };
    }
  }
  return undefined;
}

/** Derive VTOP calendar months (`01-MON-YYYY`) from a verified semester ID (UniCC convention). */
export function semesterCalendarMonths(semesterId: string): string[] {
  const match = /^CH(20\d{2})\d*(\d{2})$/i.exec(semesterId.trim());
  const startYear = match ? Number(match[1]) : new Date().getUTCFullYear();
  const semCode = match ? match[2] : semesterId.slice(-2);
  const nextYear = startYear + 1;

  if (semCode === '01') {
    return [
      `01-JUL-${startYear}`,
      `01-AUG-${startYear}`,
      `01-SEP-${startYear}`,
      `01-OCT-${startYear}`,
      `01-NOV-${startYear}`,
      `01-DEC-${startYear}`,
    ];
  }
  if (semCode === '05') {
    return [
      `01-DEC-${startYear}`,
      `01-JAN-${nextYear}`,
      `01-FEB-${nextYear}`,
      `01-MAR-${nextYear}`,
      `01-APR-${nextYear}`,
      `01-MAY-${nextYear}`,
    ];
  }
  return [
    `01-MAY-${nextYear}`,
    `01-JUN-${nextYear}`,
    `01-JUL-${nextYear}`,
  ];
}

export function resolveCalendarClassGroup(semesterId: string, preferred?: string): string {
  const clean = (preferred || '').trim().toUpperCase();
  if (semesterId.endsWith('05')) {
    return clean === 'ALL02' || clean === 'ALL05' ? clean : 'ALL';
  }
  if (semesterId.endsWith('07')) return 'ALL';
  return clean || 'ALL';
}

function classifyCalendarEvent(text: string): AcademicCalendarEventType {
  if (/holiday|no instructional/i.test(text)) return 'holiday';
  if (/\b(?:cat|fat|exam|examination|assessment|lab\s*fat)\b/i.test(text)) return 'exam';
  if (/instructional|day\s*order/i.test(text)) return 'instructional';
  return 'other';
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'event';
}

/** Parse one month of VTOP `/vtop/processViewCalendar` HTML into canonical AcademicCalendarEntry items. */
export function parseAcademicCalendarHtml(
  html: string,
  semesterId: string,
  fallbackCalDate?: string
): AcademicCalendarEntry[] {
  if (!html || !html.trim() || isVtopLoginMarkup(html)) return [];

  const window = new Window({
    settings: {
      disableJavaScriptEvaluation: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
      disableComputedStyleRendering: true,
    },
  });

  try {
    const doc = new window.DOMParser().parseFromString(html, 'text/html');
    const heading = doc.querySelector('h4')?.textContent?.trim() || '';
    const monthInfo = parseMonthYear(heading, fallbackCalDate);
    if (!monthInfo) return [];

    const { year, monthIndex } = monthInfo;
    const entries: AcademicCalendarEntry[] = [];
    const seen = new Set<string>();

    for (const td of doc.querySelectorAll('table.calendar-table tbody tr td')) {
      const spans = [...td.querySelectorAll('span')];
      if (spans.length < 2) continue;

      const dayNum = Number.parseInt(spans[0]!.textContent.trim(), 10);
      if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) continue;

      const utc = new Date(Date.UTC(year, monthIndex, dayNum));
      if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== monthIndex || utc.getUTCDate() !== dayNum) {
        continue;
      }
      const date = utc.toISOString().slice(0, 10);

      for (const span of spans.slice(1)) {
        const text = span.textContent.replace(/\s+/g, ' ').trim();
        if (!text) continue;

        const style = span.getAttribute('style') || '';
        const colorMatch = /color\s*:\s*([^;]+)/i.exec(style);
        const color = colorMatch ? colorMatch[1]!.trim() : undefined;

        const categoryMatch = /\(([^)]+)\)/.exec(text);
        const category = categoryMatch ? categoryMatch[1]!.trim() || 'General' : 'General';
        const type = classifyCalendarEvent(text);
        const id = `vtop:acal:${semesterId}:${date}:${slugify(text)}`;

        if (seen.has(id)) continue;
        seen.add(id);

        entries.push({
          id,
          date,
          title: text,
          type,
          category,
          color,
          semesterId,
        });
      }
    }

    return entries.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  } finally {
    void window.happyDOM.close();
  }
}

export interface AcademicCalendarSyncOptions {
  semesterId: string;
  authorizedId: string;
  csrfToken: string;
  classGroupId?: string;
  timeoutMs?: number;
  deadlineAt?: number;
}

export type VtopCalendarPostFn = (
  path: '/vtop/processViewCalendar' | '/vtop/academics/common/CalendarPreview',
  body: string,
  timeoutMs: number
) => Promise<string>;

/**
 * Dedicated VTOP Academic Calendar connector.
 * Fetches the full semester calendar under Academics -> Academic Calendar using the
 * verified automatic semester ID and parses each month cleanly.
 */
export class VtopAcademicCalendarConnector {
  public async fetchSemesterCalendar(
    post: VtopCalendarPostFn,
    options: AcademicCalendarSyncOptions
  ): Promise<AcademicCalendarEntry[]> {
    const months = semesterCalendarMonths(options.semesterId);
    const classGroupId = resolveCalendarClassGroup(options.semesterId, options.classGroupId);
    const all = new Map<string, AcademicCalendarEntry>();
    const perReqTimeout = options.timeoutMs ?? 8000;

    for (const calDate of months) {
      if (options.deadlineAt !== undefined && Date.now() >= options.deadlineAt - 1500) {
        break;
      }
      const remaining = options.deadlineAt !== undefined
        ? Math.max(1000, Math.min(perReqTimeout, options.deadlineAt - Date.now() - 500))
        : perReqTimeout;
      const body = new URLSearchParams({
        authorizedID: options.authorizedId,
        semSubId: options.semesterId,
        calDate,
        classGroupId,
        _csrf: options.csrfToken,
        x: Date.now().toString(),
      }).toString();

      try {
        const html = await post('/vtop/processViewCalendar', body, remaining);
        for (const entry of parseAcademicCalendarHtml(html, options.semesterId, calDate)) {
          all.set(entry.id, entry);
        }
      } catch {
        // One missing/unpublished month must not erase other verified months or fail exam sync.
      }
    }

    return [...all.values()].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }
}
