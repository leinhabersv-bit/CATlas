import {
  DEFAULT_CALENDAR_GROUPS,
  mergeCalendarGroups,
  type AcademicCalendarEntry,
  type AcademicCalendarEventType,
  type AcademicCalendarGroup,
  type CanonicalEvent,
  type EventFieldChange,
  type NotificationRecord,
  type SourceHealth,
} from '../domain/types.js';

export interface AppUser {
  id: string;
  studentId: string;
  name: string;
  vtopConnected: boolean;
}

export type ScreenId = 
  | 'landing'
  | 'not-found'
  | 'onboarding'
  | 'dashboard'
  | 'exams'
  | 'assignments'
  | 'quizzes'
  | 'calendar'
  | 'exam-detail'
  | 'updates'
  | 'sources'
  | 'rooms'
  | 'room-detail'
  | 'new-deadline'
  | 'invite'
  | 'help'
  | 'settings';

export type { ClassRoom, RoomDeadline } from '../domain/classrooms.js';

/** Legacy UI preference contract retained for consumers of the compatibility types. */
export interface UserPreferences {
  theme: 'dark' | 'light' | 'system';
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  urgentShiftBypass: boolean;
  lockScreenMasking: boolean;
  inboxAlerts: boolean;
  webPushAlerts: boolean;
  emailDigest: boolean;
}

export interface SourceStatusReport {
  courseMapping?: import('../connectors/types.js').PortalCourseMapping[];
  calendarVerifiedAt?: string;
  calendarAssessmentCount?: number;
  courseAvailability?: 'empty' | 'unmatched' | 'matched';
  enrolledCourseCount?: number;
  courseCheckSemester?: string;
  matchedCourses?: import('../connectors/types.js').MatchedPortalCourse[];
  credentialsVerified?:boolean;
  visibleExamCount?: number;
  visibleSeatingCount?: number;
  registeredClassCount?: number;
  registrationVerified?: boolean;
  semesterId?: string;
  semesters?: Array<{id:string;label:string}>;
  seatingCount?: number;
  source: 'vtop' | 'lms' | 'vitol';
  displayName: string;
  host: string;
  connectionMethod: 'attended_session' | 'moodle_api' | 'unconfigured';
  status: 'live_synced' | 'connected' | 'unconfigured' | 'auth_required' | 'degraded';
  isConfigured: boolean;
  lastAttemptAt?: string;
  lastSuccessfulSyncAt?: string;
  lastErrorMessage?: string;
  lastErrorCode?: import('../connectors/types.js').ConnectorErrorCode;
  retryAfterAt?: number;
  itemsDetected: number;
}

export { DEFAULT_CALENDAR_GROUPS, mergeCalendarGroups };
export type {
  AcademicCalendarEntry,
  AcademicCalendarEventType,
  AcademicCalendarGroup,
  CanonicalEvent,
  EventFieldChange,
  NotificationRecord,
  SourceHealth,
};
