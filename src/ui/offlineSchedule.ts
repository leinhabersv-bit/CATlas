import type {AcademicCalendarEntry, AcademicCalendarGroup, AppUser, CanonicalEvent, SourceHealth, SourceStatusReport} from './types.js';

export const offlineScheduleKey = 'catalyst-offline-schedule-v1';

interface SavedSchedule {
  user: AppUser;
  events: CanonicalEvent[];
  academicCalendar?: AcademicCalendarEntry[];
  academicCalendarGroups?: AcademicCalendarGroup[];
  academicCalendarGroupId?: string;
  academicCalendarByGroup?: Record<string, AcademicCalendarEntry[]>;
  health: Record<string, SourceHealth>;
  statusReports: Record<string, SourceStatusReport>;
  expiresAt: number;
}

export function readOfflineSchedule(): SavedSchedule | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(offlineScheduleKey) || 'null') as SavedSchedule | null;
    if (saved?.user?.studentId && saved.expiresAt > Date.now() &&
        Array.isArray(saved.events) && saved.health && saved.statusReports) return saved;
    clearOfflineSchedule();
  } catch { /* Storage can be unavailable. */ }
}

export function saveOfflineSchedule({user, events, academicCalendar, academicCalendarGroups, academicCalendarGroupId, academicCalendarByGroup, health, statusReports, expiresAt}: SavedSchedule) {
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
  try {
    localStorage.setItem(offlineScheduleKey, JSON.stringify({
      user,
      events,
      academicCalendar: Array.isArray(academicCalendar) ? academicCalendar : [],
      academicCalendarGroups: Array.isArray(academicCalendarGroups) ? academicCalendarGroups : [],
      academicCalendarGroupId: typeof academicCalendarGroupId === 'string' ? academicCalendarGroupId : 'ALL',
      academicCalendarByGroup: academicCalendarByGroup && typeof academicCalendarByGroup === 'object' ? academicCalendarByGroup : {},
      health,
      statusReports,
      expiresAt,
    }));
  } catch { /* The online schedule remains usable if the browser cannot save it. */ }
}

export function clearOfflineSchedule() {
  try { localStorage.removeItem(offlineScheduleKey); } catch { /* Storage can be unavailable. */ }
}
