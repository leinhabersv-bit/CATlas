import { CanonicalEvent, EventKind, EventOrigin, EventStatus } from '../domain/types.js';
import { deriveSourceEventId, computeMaterialHash } from '../domain/crypto.js';

export interface RawExamItem {
  source?: string;
  sourceEventId?: string;
  kind?: string;
  title?: string;
  courseCode?: string;
  courseTitle?: string;
  classId?: string;
  slot?: string;
  faculty?: string;
  examDate?: string;
  examTime?: string;
  examEndTime?: string;
  semesterId?: string;
  examSession?: string;
  reportingTime?: string;
  venue?: string;
  seatLocation?: string;
  seatNo?: string;
  cancellationNotice?: string;
  timezone?: string;
}

export interface RawAssignmentItem {
  submissionUrl?: string;
  sourceEventId?: string;
  source?: string;
  courseCode?: string;
  courseName?: string;
  assignmentName?: string;
  deadline?: string; // e.g. "2026-11-28 23:59:00"
  calendarDate?: string;
  isCompleted?: boolean;
  classId?: string;
}

export interface RawQuizItem {
  isCompleted?: boolean;
  courseName?: string;
  submissionUrl?: string;
  sourceEventId?: string;
  opensAt?: string;
  source?: string;
  courseCode?: string;
  quizTitle?: string;
  openDate?: string;
  dueDate?: string;
  calendarDate?: string;
  classId?: string;
}

function parseDateSafe(raw?: string): Date | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const isoInput = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(trimmed)
    ? trimmed.replace(' ', 'T') + '+05:30'
    : trimmed;
  const date = new Date(isoInput);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function toIsoSafe(raw?: string): string | undefined {
  return parseDateSafe(raw)?.toISOString();
}

/**
 * Source-Independent Normalization Layer.
 * Converts heterogeneous university payload formats into typed CanonicalEvents.
 */
export class EventNormalizer {
  /**
   * Normalizes VTOP examination schedule item.
   */
  public static normalizeExam(
    raw: RawExamItem,
    ownerUserId: string,
    verifiedAt: string = new Date().toISOString()
  ): CanonicalEvent {
    const origin: EventOrigin = (raw.source as EventOrigin) || 'vtop';
    const courseCode = (raw.courseCode || 'UNKNOWN').toUpperCase().trim();
    const classId = (raw.classId || 'DEFAULT').toUpperCase().trim();
    const kind: EventKind = (raw.kind as EventKind) || 'cat';
    const sourceEventId =
      raw.sourceEventId || deriveSourceEventId(origin, courseCode, classId, kind);

    // Format Date: Ensure YYYY-MM-DD
    const startsOn = raw.examDate ? raw.examDate.trim() : undefined;
    const startsAt = raw.examTime ? raw.examTime.trim() : undefined;
    const endsAt = raw.examEndTime?.trim();
    const reportingAt = raw.reportingTime ? raw.reportingTime.trim() : undefined;
    const venue = raw.venue ? raw.venue.trim().toUpperCase() : undefined;
    const seatLocation = raw.seatLocation ? raw.seatLocation.trim().toUpperCase() : undefined;
    const seatNo = raw.seatNo ? raw.seatNo.trim().toUpperCase() : undefined;

    // Check for explicit cancellation
    let status: EventStatus = 'scheduled';
    let cancellationReason: string | undefined = undefined;
    if (raw.cancellationNotice && raw.cancellationNotice.trim().length > 0) {
      status = 'cancelled';
      cancellationReason = raw.cancellationNotice.trim();
    }

    const materialHash = computeMaterialHash({
      startsOn,
      startsAt,
      endsAt,
      reportingAt,
      venue,
      seatLocation,
      seatNo,
      status,
    });

    return {
      id: crypto.randomUUID(),
      origin,
      sourceEventId,
      ownerUserId,
      kind,
      title: raw.title || `${courseCode} ${kind.toUpperCase()}`,
      courseCode,
      courseTitle: raw.courseTitle,
      classId,
      slot: raw.slot,
      faculty: raw.faculty,
      semesterId: raw.semesterId,
      examSession: raw.examSession,
      startsOn,
      startsAt,
      endsAt,
      reportingAt,
      venue,
      seatLocation,
      seatNo,
      status,
      cancellationReason,
      provenance: 'official',
      currentVersion: 1,
      materialHash,
      timezone: raw.timezone || 'Asia/Kolkata',
      lastVerifiedAt: verifiedAt,
      createdAt: verifiedAt,
    };
  }

  /**
   * Normalizes LMS Digital Assignment (DA) item.
   */
  public static normalizeAssignment(
    raw: RawAssignmentItem,
    ownerUserId: string,
    verifiedAt: string = new Date().toISOString()
  ): CanonicalEvent {
    const origin: EventOrigin = 'lms';
    const courseCode = (raw.courseCode || 'UNKNOWN').toUpperCase().trim();
    const classId = (raw.classId || 'MAIN').toUpperCase().trim();
    const kind: EventKind = 'da';
    const sourceEventId = raw.sourceEventId || deriveSourceEventId(
      origin,
      courseCode,
      classId,
      `${kind}:${raw.assignmentName || 'default'}`
    );

    const dueAt = toIsoSafe(raw.deadline);
    const status: EventStatus = raw.isCompleted ? 'completed' : 'scheduled';

    const calendarDate = dueAt ? undefined : raw.calendarDate;
    const materialHash = computeMaterialHash({
      dueAt, calendarDate,
      status,
    });

    return {
      id: crypto.randomUUID(),
      origin,
      sourceEventId,
      ownerUserId,
      kind,
      title: raw.assignmentName || `${courseCode} Assignment`,
      courseCode,
      courseTitle: raw.courseName,
      submissionUrl: raw.submissionUrl,
      classId,
      dueAt, calendarDate,
      status,
      completionVerified: typeof raw.isCompleted === 'boolean',
      provenance: 'official',
      currentVersion: 1,
      materialHash,
      timezone: 'Asia/Kolkata',
      lastVerifiedAt: verifiedAt,
      createdAt: verifiedAt,
    };
  }

  /**
   * Normalizes VITOL Quiz item.
   */
  public static normalizeQuiz(
    raw: RawQuizItem,
    ownerUserId: string,
    verifiedAt: string = new Date().toISOString()
  ): CanonicalEvent {
    const origin: EventOrigin = 'vitol';
    const courseCode = (raw.courseCode || 'UNKNOWN').toUpperCase().trim();
    const classId = (raw.classId || 'ONLINE').toUpperCase().trim();
    const kind: EventKind = 'quiz';
    const sourceEventId = raw.sourceEventId || deriveSourceEventId(
      origin,
      courseCode,
      classId,
      `${kind}:${raw.quizTitle || 'default'}`
    );

    const opening = parseDateSafe(raw.opensAt);
    const startsOn = opening ? new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(opening) : raw.openDate?.slice(0,10);
    const startsAt = opening ? opening.toLocaleTimeString('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hour12:false}) : undefined;
    const dueAt = toIsoSafe(raw.dueDate);
    const status: EventStatus = raw.isCompleted ? 'completed' : 'scheduled';

    const calendarDate = dueAt || startsOn ? undefined : raw.calendarDate;
    const materialHash = computeMaterialHash({
      startsOn,
      startsAt,
      dueAt, calendarDate,
      status,
    });

    return {
      id: crypto.randomUUID(),
      origin,
      sourceEventId,
      ownerUserId,
      kind,
      title: raw.quizTitle || `${courseCode} Quiz`,
      submissionUrl: raw.submissionUrl,
      courseCode,
      courseTitle: raw.courseName,
      classId,
      startsOn,
      startsAt,
      dueAt, calendarDate,
      status,
      completionVerified: typeof raw.isCompleted === 'boolean',
      provenance: 'official',
      currentVersion: 1,
      materialHash,
      timezone: 'Asia/Kolkata',
      lastVerifiedAt: verifiedAt,
      createdAt: verifiedAt,
    };
  }
}
