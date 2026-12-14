/**
 * CATlas Academic Event Tracker - Core Domain Types
 * Strict typed definitions for Canonical Academic Events, Versions, Diffing, and Notifications.
 */

export type EventOrigin = 'vtop' | 'lms' | 'vitol' | 'room';

export type AcademicCalendarEventType = 'instructional' | 'holiday' | 'no_instructional' | 'exam' | 'other';

export interface AcademicCalendarGroup {
  id: string;
  label: string;
}

export const DEFAULT_CALENDAR_GROUPS: AcademicCalendarGroup[] = [
  { id: 'ALL', label: 'General Semester' },
  { id: 'ALL02', label: 'General Flexible' },
  { id: 'ALL03', label: 'General Freshers' },
  { id: 'ALL05', label: 'General LAW' },
  { id: 'ALL06', label: 'Flexible Freshers' },
  { id: 'ALL08', label: 'Cohort LAW' },
  { id: 'ALL11', label: 'Flexible Research' },
  { id: 'WEI', label: 'Weekend Intra Semester' },
];

/**
 * Merge VTOP-discovered or cached calendar groups with DEFAULT_CALENDAR_GROUPS.
 * Ensures all 8 VTOP tracks are always available even when VTOP initially renders
 * only a single placeholder `<option value="ALL">All Groups</option>` before a
 * semester is selected, while preserving custom VTOP labels and extra groups.
 */
export function mergeCalendarGroups(groups?: AcademicCalendarGroup[]): AcademicCalendarGroup[] {
  const validGroups: AcademicCalendarGroup[] = [];
  const seen = new Set<string>();

  if (Array.isArray(groups)) {
    for (const group of groups) {
      if (!group || typeof group.id !== 'string') continue;
      const id = group.id.trim();
      if (!id) continue;
      const key = id.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const rawLabel = typeof group.label === 'string' ? group.label.trim() : '';
      validGroups.push({ id, label: rawLabel || id });
    }
  }

  if (validGroups.length === 0) {
    return DEFAULT_CALENDAR_GROUPS.map(g => ({ ...g }));
  }

  if (validGroups.length === 1) {
    const only = validGroups[0]!;
    const onlyKey = only.id.toUpperCase();
    const isGenericAll = onlyKey === 'ALL' && /^(?:all\s*groups?|all)$/i.test(only.label);
    if (isGenericAll) {
      return DEFAULT_CALENDAR_GROUPS.map(g => ({ ...g }));
    }
    const merged = DEFAULT_CALENDAR_GROUPS.map(def =>
      def.id.toUpperCase() === onlyKey
        ? { id: def.id, label: only.label || def.label }
        : { ...def }
    );
    if (!DEFAULT_CALENDAR_GROUPS.some(def => def.id.toUpperCase() === onlyKey)) {
      merged.push(only);
    }
    return merged;
  }

  const merged = [...validGroups];
  for (const def of DEFAULT_CALENDAR_GROUPS) {
    if (!seen.has(def.id.toUpperCase())) {
      seen.add(def.id.toUpperCase());
      merged.push({ ...def });
    }
  }
  return merged;
}

export interface AcademicCalendarEntry {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  detail?: string;
  type: AcademicCalendarEventType;
  category: string;
  color?: string;
  semesterId: string;
  classGroupId?: string;
}

export type EventKind =
  | 'cat'
  | 'fat'
  | 'exam'
  | 'seating'
  | 'assignment'
  | 'da'
  | 'quiz'
  | 'project'
  | 'other';

export type EventStatus =
  | 'scheduled'
  | 'moved'
  | 'cancelled'
  | 'completed'
  | 'unconfirmed_missing';

export type EventProvenance = 'official' | 'student_created';

export interface CanonicalEvent {
  id: string; // Internal immutable UUID
  origin: EventOrigin;
  sourceEventId: string; // Deterministic upstream identity key
  ownerUserId: string; // Student ID or tenant owner
  roomId?: string; // Present for room-created events
  kind: EventKind;
  title: string;
  courseCode: string;
  courseTitle?: string;
  faculty?: string;
  submissionUrl?: string;
  classId: string;
  slot?: string;
  semesterVerification?: 'verified' | 'unverified';
  /** Positive evidence from the student's authenticated portal, separate from VTOP mapping. */
  personalCalendarVerified?: boolean;
  /** Day published in a personal calendar when no opening/closing time was confirmed. */
  calendarDate?: string;
  semesterId?: string;
  examSession?: string;
  startsOn?: string; // YYYY-MM-DD
  startsAt?: string; // HH:mm
  endsAt?: string; // HH:mm
  reportingAt?: string; // HH:mm
  dueAt?: string; // ISO-8601 UTC timestamp
  venue?: string;
  seatLocation?: string;
  seatNo?: string;
  status: EventStatus;
  /** False when the upstream assessment did not confirm its completion status. */
  completionVerified?: boolean;
  cancellationReason?: string;
  provenance: EventProvenance;
  currentVersion: number;
  materialHash: string;
  timezone: string; // Defaults to Asia/Kolkata
  lastVerifiedAt: string; // ISO-8601 timestamp
  createdAt: string;
}

export interface EventVersion {
  id: string;
  eventId: string;
  versionNumber: number;
  materialHash: string;
  snapshot: CanonicalEvent;
  changeSummary: string;
  recordedAt: string;
}

export interface EventFieldChange {
  id: string;
  versionId: string;
  eventId: string;
  fieldName: string;
  oldValue: string | null;
  newValue: string | null;
  detectedAt: string;
}

export type NotificationType =
  | 'new_event'
  | 'schedule_changed'
  | 'seating_allotted'
  | 'deadline_moved'
  | 'quiz_published'
  | 'event_cancelled'
  | 'planner_due'
  | 'planner_rescheduled'
  | 'source_health_alert';

export type NotificationChannel = 'in_app' | 'web_push' | 'email';

export interface NotificationRecord {
  id: string;
  userId: string;
  eventId?: string;
  eventVersion?: number;
  notificationType: NotificationType;
  channel: NotificationChannel;
  title: string;
  body: string;
  payload?: Record<string, unknown>;
  idempotencyKey: string;
  isRead: boolean;
  createdAt: string;
}

export type SourceSyncStatus = 'synced' | 'connected' | 'partial' | 'auth_required' | 'rate_limited' | 'error';

export interface SourceHealth {
  source: EventOrigin;
  status: SourceSyncStatus;
  lastSuccessfulSyncAt?: string;
  lastAttemptAt: string;
  lastErrorMessage?: string;
  itemsDetected: number;
  itemsChanged: number;
  itemsUnaltered: number;
}

export interface RawUpstreamPayload {
  source: EventOrigin;
  items: Array<Record<string, unknown>>;
  isPartial?: boolean;
  error?: string;
  fetchedAt?: string;
}
