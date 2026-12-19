import { Window } from 'happy-dom';
import { isVtopLoginMarkup } from './vtopAuth.js';
import {
  DEFAULT_CALENDAR_GROUPS,
  mergeCalendarGroups,
  type AcademicCalendarEntry,
  type AcademicCalendarEventType,
  type AcademicCalendarGroup,
} from '../../domain/types.js';

export { DEFAULT_CALENDAR_GROUPS, mergeCalendarGroups };
export type { AcademicCalendarEntry, AcademicCalendarEventType, AcademicCalendarGroup };

export const KNOWN_CALENDAR_GROUP_IDS = new Set([
  'ALL',
  'ALL02',
  'ALL03',
  'ALL05',
  'ALL06',
  'ALL08',
  'ALL11',
  'WEI',
  'RS',
]);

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

/** Parse VTOP Academic Calendar semester options (`<select name="semesterSubId">`). */
export function parseCalendarSemesters(html: string): Array<{ id: string; label: string; selected: boolean }> {
  if (!html || !html.trim() || isVtopLoginMarkup(html)) return [];
  const select = (html.match(/<select\b[^>]*>[\s\S]*?<\/select>/gi) || [])
    .find(tag => /(?:name|id)\s*=\s*["']semesterSubId["']/i.test(tag));
  if (!select) return [];
  const seen = new Set<string>();
  const semesters: Array<{ id: string; label: string; selected: boolean }> = [];
  for (const match of select.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) {
    const attrs = match[1]!;
    const id = attrs.match(/value\s*=\s*["']([^"']*)["']/i)?.[1]?.trim() || '';
    const label = match[2]!.replace(/<[^>]*>/g, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();
    if (!/^CH\d{8,}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    semesters.push({
      id,
      label: label || id,
      selected: /\bselected(?:\s|=|$)/i.test(attrs),
    });
  }
  return semesters;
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
  if (semesterId.trim().endsWith('07')) return 'ALL';
  const clean = (preferred || '').trim();
  if (clean && availableGroups?.some(group => group.id === clean)) return clean;
  const upper = clean.toUpperCase();
  if (upper && KNOWN_CALENDAR_GROUP_IDS.has(upper)) return upper;
  return availableGroups?.[0]?.id || 'ALL';
}

export function classifyCalendarEvent(title: string, detail?: string): AcademicCalendarEventType {
  const combined = `${title} ${detail || ''}`;
  if (/\bno\s+instructional\b/i.test(title)) return 'no_instructional';
  if (/\bholiday\b/i.test(title)) return 'holiday';
  if (/\b(?:cat\s*-?\s*(?:i|ii|1|2)?|fat|lab\s*fat|exam|examination|assessment)\b/i.test(combined)) return 'exam';
  if (/\b(?:instructional|day\s*order)\b/i.test(title)) return 'instructional';
  if (/\bholiday\b/i.test(combined)) return 'holiday';
  if (/\b(?:instructional|working\s*day|day\s*order)\b/i.test(combined)) return 'instructional';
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
    let monthInfo: { year: number; monthIndex: number } | undefined;
    for (const el of doc.querySelectorAll('h1,h2,h3,h4,h5')) {
      monthInfo = parseMonthYear(el.textContent?.trim() || '');
      if (monthInfo) break;
    }
    if (!monthInfo) {
      monthInfo = parseMonthYear('', fallbackCalDate);
    }
    if (!monthInfo) return [];

    const { year, monthIndex } = monthInfo;
    const entries: AcademicCalendarEntry[] = [];
    const seen = new Set<string>();

    for (const td of doc.querySelectorAll('table.calendar-table td')) {
      const spans = [...td.querySelectorAll('span')];
      if (spans.length < 2) continue;

      const dayNum = Number.parseInt(spans[0]!.textContent.trim(), 10);
      if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) continue;

      const utc = new Date(Date.UTC(year, monthIndex, dayNum));
      if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== monthIndex || utc.getUTCDate() !== dayNum) {
        continue;
      }
      const date = utc.toISOString().slice(0, 10);

      for (let i = 1; i < spans.length; i++) {
        const span = spans[i]!;
        const text = span.textContent.replace(/\s+/g, ' ').trim();
        if (!text) continue;

        const style = span.getAttribute('style') || '';
        const colorMatch = /color\s*:\s*([^;]+)/i.exec(style);
        const color = colorMatch ? colorMatch[1]!.trim() : undefined;

        let detail: string | undefined;
        let category = 'General';
        const nextSpan = spans[i + 1];
        const nextText = nextSpan ? nextSpan.textContent.replace(/\s+/g, ' ').trim() : '';

        if (nextSpan && /^\([\s\S]+\)$/.test(nextText)) {
          i++;
          detail = nextText;
          category = nextText.slice(1, -1).trim() || 'General';
        } else {
          const categoryMatch = /\(([^)]+)\)/.exec(text);
          category = categoryMatch ? categoryMatch[1]!.trim() || 'General' : 'General';
          if (categoryMatch && /^(?:Instructional Day|Holiday|No Instructional Day)\b/i.test(text)) {
            detail = `(${category})`;
          }
        }

        const type = classifyCalendarEvent(text, detail);
        const id = `vtop:acal:${semesterId}:${classGroupId}:${date}:${slugify(text + (detail ? '-' + detail : ''))}`;

        if (seen.has(id)) continue;
        seen.add(id);

        entries.push({
          id,
          date,
          title: text,
          ...(detail ? { detail } : {}),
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

export interface CalendarPreviewMetadata {
  groups: AcademicCalendarGroup[];
  semesters: Array<{ id: string; label: string; selected: boolean }>;
}

/**
 * Dedicated VTOP Academic Calendar connector.
 * Discovers VTOP calendar class groups (General Semester, General Flexible, Research, etc.)
 * and fetches the full semester calendar using the verified automatic semester ID.
 */
export class VtopAcademicCalendarConnector {
  public async discoverPreviewMetadata(
    post: VtopCalendarPostFn,
    options: Pick<AcademicCalendarSyncOptions, 'authorizedId' | 'csrfToken' | 'timeoutMs'>
  ): Promise<CalendarPreviewMetadata> {
    const body = new URLSearchParams({
      verifyMenu: 'true',
      authorizedID: options.authorizedId,
      _csrf: options.csrfToken,
      nocache: Date.now().toString(),
    }).toString();
    try {
      const html = await post('/vtop/academics/common/CalendarPreview', body, options.timeoutMs ?? 8000);
      const parsedGroups = parseCalendarClassGroups(html);
      const semesters = parseCalendarSemesters(html);
      return {
        groups: mergeCalendarGroups(parsedGroups),
        semesters,
      };
    } catch {
      return {
        groups: mergeCalendarGroups(),
        semesters: [],
      };
    }
  }

  public async discoverClassGroups(
    post: VtopCalendarPostFn,
    options: Pick<AcademicCalendarSyncOptions, 'authorizedId' | 'csrfToken' | 'timeoutMs'>
  ): Promise<AcademicCalendarGroup[]> {
    const meta = await this.discoverPreviewMetadata(post, options);
    return meta.groups;
  }

  public async fetchSemesterCalendar(
    post: VtopCalendarPostFn,
    options: AcademicCalendarSyncOptions
  ): Promise<AcademicCalendarEntry[]> {
    const months = semesterCalendarMonths(options.semesterId);
    const classGroupId = resolveCalendarClassGroup(options.semesterId, options.classGroupId, options.availableGroups);
    const all = new Map<string, AcademicCalendarEntry>();
    const perReqTimeout = options.timeoutMs ?? 8000;
    let succeededMonths = 0;
    let lastError: unknown;
    const batchSize = 3;
    let stopFetching = false;

    for (let i = 0; i < months.length; i += batchSize) {
      if (stopFetching) break;
      if (options.deadlineAt !== undefined && Date.now() >= options.deadlineAt - 1500) {
        break;
      }
      const batch = months.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(async (calDate) => {
          if (options.deadlineAt !== undefined && Date.now() >= options.deadlineAt - 1500) {
            return null;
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
            return { calDate, html, error: undefined };
          } catch (err) {
            return { calDate, html: undefined, error: err };
          }
        })
      );

      for (const res of results) {
        if (!res) continue;
        if (res.error !== undefined) {
          lastError = res.error;
          const code = (res.error as { code?: string } | null)?.code;
          if (code === 'AUTH_EXPIRED' || code === 'RATE_LIMITED' || code === 'ACCESS_DENIED') {
            stopFetching = true;
          }
          // One missing/unpublished month must not erase other verified months or fail exam sync.
          continue;
        }
        succeededMonths++;
        for (const entry of parseAcademicCalendarHtml(res.html!, options.semesterId, res.calDate, classGroupId)) {
          all.set(entry.id, entry);
        }
      }
    }

    if (succeededMonths === 0 && lastError) {
      throw lastError;
    }

    return [...all.values()].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }
}
