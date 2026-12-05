import { Window } from 'happy-dom';
import { isVtopLoginMarkup } from './vtopAuth.js';
import type { AcademicCalendarEntry, AcademicCalendarEventType, AcademicCalendarGroup } from '../../domain/types.js';

export type { AcademicCalendarEntry, AcademicCalendarEventType, AcademicCalendarGroup };

const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;

export const DEFAULT_CALENDAR_GROUPS: AcademicCalendarGroup[] = [
  { id: 'ALL', label: 'General Semester' },
  { id: 'ALL02', label: 'General Flexible' },
  { id: 'ALL05', label: 'General Open Elective' },
  { id: 'ALL03', label: 'General Research' },
  { id: 'ALL06', label: 'Law / Specialized' },
];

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

/** Parse VTOP Academic Calendar class group options (General Semester, General Flexible, Research, etc.). */
export function parseCalendarClassGroups(html: string): AcademicCalendarGroup[] {
  if (!html || !html.trim() || isVtopLoginMarkup(html)) return [];
  const select = (html.match(/<select\b[^>]*>[\s\S]*?<\/select>/gi) || [])
    .find(tag => /(?:name|id)\s*=\s*["']classGroupId["']/i.test(tag));
  if (!select) return [];
  const seen = new Set<string>();
  const groups: AcademicCalendarGroup[] = [];
  for (const match of select.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) {
    const id = match[1]!.match(/value\s*=\s*["']([^"']*)["']/i)?.[1]?.trim() || '';
    const label = match[2]!.replace(/<[^>]*>/g, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();
    if (!id || !/^[A-Z0-9_-]{1,24}$/i.test(id) || /^--/.test(label) || /^choose/i.test(label)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    groups.push({ id, label: label || id });
  }
  return groups;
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

export function resolveCalendarClassGroup(
  semesterId: string,
  preferred?: string,
  availableGroups?: AcademicCalendarGroup[]
): string {
  const clean = (preferred || '').trim();
  if (clean && availableGroups?.some(group => group.id === clean)) return clean;
  const upper = clean.toUpperCase();
  if (upper && /^[A-Z0-9_-]{1,24}$/.test(upper)) {
    if (semesterId.endsWith('05')) {
      return upper === 'ALL' || upper === 'ALL02' || upper === 'ALL05' || upper === 'ALL03' || upper === 'ALL06' ? upper : 'ALL';
    }
    if (semesterId.endsWith('07')) return 'ALL';
    return upper;
  }
  return availableGroups?.[0]?.id || 'ALL';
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
  fallbackCalDate?: string,
  classGroupId = 'ALL'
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
        const id = `vtop:acal:${semesterId}:${classGroupId}:${date}:${slugify(text)}`;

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
          classGroupId,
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
  availableGroups?: AcademicCalendarGroup[];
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
 * Discovers VTOP calendar class groups (General Semester, General Flexible, Research, etc.)
 * and fetches the full semester calendar using the verified automatic semester ID.
 */
export class VtopAcademicCalendarConnector {
  public async discoverClassGroups(
    post: VtopCalendarPostFn,
    options: Pick<AcademicCalendarSyncOptions, 'authorizedId' | 'csrfToken' | 'timeoutMs'>
  ): Promise<AcademicCalendarGroup[]> {
    const body = new URLSearchParams({
      verifyMenu: 'true',
      authorizedID: options.authorizedId,
      _csrf: options.csrfToken,
      nocache: Date.now().toString(),
    }).toString();
    try {
      const html = await post('/vtop/academics/common/CalendarPreview', body, options.timeoutMs ?? 8000);
      const parsed = parseCalendarClassGroups(html);
      return parsed.length > 0 ? parsed : DEFAULT_CALENDAR_GROUPS;
    } catch {
      return DEFAULT_CALENDAR_GROUPS;
    }
  }

  public async fetchSemesterCalendar(
    post: VtopCalendarPostFn,
    options: AcademicCalendarSyncOptions
  ): Promise<AcademicCalendarEntry[]> {
    const months = semesterCalendarMonths(options.semesterId);
    const classGroupId = resolveCalendarClassGroup(options.semesterId, options.classGroupId, options.availableGroups);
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
        for (const entry of parseAcademicCalendarHtml(html, options.semesterId, calDate, classGroupId)) {
          all.set(entry.id, entry);
        }
      } catch {
        // One missing/unpublished month must not erase other verified months or fail exam sync.
      }
    }

    return [...all.values()].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }
}
