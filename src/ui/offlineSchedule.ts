import type {AppUser, CanonicalEvent, SourceHealth, SourceStatusReport} from './types.js';

export const offlineScheduleKey = 'catalyst-offline-schedule-v1';

interface SavedSchedule {
  user: AppUser;
  events: CanonicalEvent[];
  health: Record<string, SourceHealth>;
  statusReports: Record<string, SourceStatusReport>;
  expiresAt: number;
}

export function readOfflineSchedule(): SavedSchedule | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(offlineScheduleKey) || 'null') as SavedSchedule | null;
    if (saved?.user?.studentId && Number.isFinite(saved.expiresAt) && saved.expiresAt > Date.now() &&
        Array.isArray(saved.events) && saved.health && saved.statusReports) return saved;
    clearOfflineSchedule();
  } catch { /* Storage can be unavailable. */ }
}

export function saveOfflineSchedule({user, events, health, statusReports, expiresAt}: SavedSchedule) {
  if (!user?.studentId || !Array.isArray(events) || !health || !statusReports) return;
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
  try {
    localStorage.setItem(offlineScheduleKey, JSON.stringify({user, events, health, statusReports, expiresAt}));
  } catch { /* The online schedule remains usable if the browser cannot save it. */ }
}

export function clearOfflineSchedule() {
  try { localStorage.removeItem(offlineScheduleKey); } catch { /* Storage can be unavailable. */ }
}
