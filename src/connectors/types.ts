import { EventOrigin, CanonicalEvent, SourceHealth } from '../domain/types.js';

export type ConnectorErrorCode =
  | 'AUTH_EXPIRED'
  | 'SESSION_UNVERIFIED'
  | 'ACCESS_DENIED'
  | 'ENDPOINT_UNAVAILABLE'
  | 'TLS_FAILURE'
  | 'SEMESTER_UNVERIFIED'
  | 'CAPTCHA_REQUIRED'
  | 'RATE_LIMITED'
  | 'NETWORK_TIMEOUT'
  | 'PARSER_ERROR'
  | 'UPSTREAM_5XX'
  | 'INVALID_CONFIG'
  | 'NONE';

export type SourceConnectionMethod =
  | 'attended_session'
  | 'moodle_api'
  | 'unconfigured';

export type ConnectorDataSourceStatus =
  | 'connected'
  | 'live_synced'
  | 'unconfigured'
  | 'auth_required'
  | 'degraded';

export interface SourceAuthSession {
  source: EventOrigin;
  cookies?: string; // e.g. sAuthSession or MoodleSession
  token?: string; // e.g. Moodle web services token
  authorizedId?: string;
  csrfToken?: string;
  expiresAt?: string;
  createdAt: string;
}

export interface SyncOptions {
  studentId: string;
  forceFixture?: boolean;
  timeoutMs?: number;
  deadlineAt?: number;
  semesterId?: string;
  /** Server-selected, known semester candidate for the direct UniCC retrieval protocol. */
  directSemesterId?: string;
  timetable?: VerifiedTimetable;
}

export interface TimetableRegistration {
  courseCode: string;
  classId: string;
  courseTitle?: string;
  faculty?: string;
  slot?: string;
}

export interface VerifiedTimetable {
  semesterId: string;
  semesterLabel?: string;
  registrations: TimetableRegistration[];
}

export interface MatchedPortalCourse extends TimetableRegistration {
  url: string;
}

export interface SourceConnectorResult<T> {
  source: EventOrigin;
  success: boolean;
  items: T[];
  normalizedEvents: CanonicalEvent[];
  isPartial: boolean;
  errorClassification?: ConnectorErrorCode;
  errorMessage?: string;
  sourceStatus: ConnectorDataSourceStatus;
  connectionMethod: SourceConnectionMethod;
  fetchedAt: string;
  metadata?: Record<string, unknown>;
}

export interface PortalCourseMapping {
  title: string;
  instructors: string[];
  candidateCodes: string[];
  state: 'matched' | 'course_only' | 'no_registration' | 'instructor_missing' | 'instructor_mismatch_or_ambiguous';
}
export interface SourceStatusReport {
  /** Evidence from this student's authenticated course list, tied to courseCheckSemester. */
  courseMapping?: PortalCourseMapping[];
  calendarVerifiedAt?: string;
  calendarAssessmentCount?: number;
  courseAvailability?: 'empty' | 'unmatched' | 'matched';
  enrolledCourseCount?: number;
  courseCheckSemester?: string;
  matchedCourses?: MatchedPortalCourse[];
  credentialsVerified?:boolean;
  registeredClassCount?: number;
  registrationVerified?: boolean;
  semesterId?: string;
  semesters?: Array<{id: string; label: string}>;
  seatingCount?: number;
  source: EventOrigin;
  displayName: string;
  host: string;
  connectionMethod: SourceConnectionMethod;
  status: ConnectorDataSourceStatus;
  isConfigured: boolean;
  lastAttemptAt?: string;
  lastSuccessfulSyncAt?: string;
  lastErrorMessage?: string;
  lastErrorCode?: ConnectorErrorCode;
  retryAfterAt?: number;
  itemsDetected: number;
}

export interface ISourceConnector<TRaw> {
  readonly id: EventOrigin;
  readonly displayName: string;
  readonly host: string;
  setSession(session: SourceAuthSession): void;
  clearSession(): void;
  getSession(): SourceAuthSession | undefined;
  getStatusReport(): SourceStatusReport;
  sync(options: SyncOptions): Promise<SourceConnectorResult<TRaw>>;
}
