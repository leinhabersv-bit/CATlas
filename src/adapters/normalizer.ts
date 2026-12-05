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
  isCompleted?: boolean;
  classId?: string;
}

export interface RawQuizItem {
  submissionUrl?: string;
  sourceEventId?: string;
  opensAt?: string;
  source?: string;
  courseCode?: string;
  quizTitle?: string;
  openDate?: string;
  dueDate?: string;
  classId?: string;
}

const IST_MONTHS: Record<string, number> = {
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

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

function parseIstDate(raw?: string): Date | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  let trimmed = raw.trim();
  if (!trimmed) return undefined;

  // Explicit timezone offset or UTC/GMT designator: parse directly, guard NaN
  if (/(?:Z|[+-]\d{2}:?\d{2}|\b(?:GMT|UTC)(?:[+-]\d{1,4})?)$/i.test(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
  }

  // Trailing IST marker: strip it and interpret in +05:30 below
  trimmed = trimmed.replace(/\s*\bIST$/i, '').trim();
  if (!trimmed) return undefined;

  // Date-only ISO YYYY-MM-DD in Asia/Kolkata (+05:30)
  const dateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const y = Number(dateOnly[1]), m = Number(dateOnly[2]), d = Number(dateOnly[3]);
    if (!isValidCalendarDate(y, m, d)) return undefined;
    const parsed = new Date(`${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T00:00:00+05:30`);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
  }

  // Timezone-less ISO-like date-time YYYY-MM-DD[T ]HH:mm(:ss(.sss)?)? in Asia/Kolkata (+05:30)
  const isoLocal = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/);
  if (isoLocal) {
    const y = Number(isoLocal[1]), m = Number(isoLocal[2]), d = Number(isoLocal[3]);
    const hh = Number(isoLocal[4]), mm = Number(isoLocal[5]), ss = Number(isoLocal[6] ?? '0');
    if (!isValidCalendarDate(y, m, d) || hh > 23 || mm > 59 || ss > 59) return undefined;
    const frac = isoLocal[7] ? `.${isoLocal[7].padEnd(3, '0')}` : '';
    const iso = `${isoLocal[1]}-${isoLocal[2]}-${isoLocal[3]}T${String(hh).padStart(2, '0')}:${isoLocal[5]}:${String(ss).padStart(2, '0')}${frac}+05:30`;
    const parsed = new Date(iso);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
  }

  // DD[-/ ](MMM|MM)[-/ ]YYYY with optional time
  const dmy = trimmed.match(
    /^(\d{1,2})[-/ ](\d{1,2}|[a-z]{3,9})[-/ ](\d{4})(?:[\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i
  );
  if (dmy) {
    const d = Number(dmy[1]), y = Number(dmy[3]);
    const m = /^\d+$/.test(dmy[2]!) ? Number(dmy[2]) : (IST_MONTHS[dmy[2]!.toLowerCase()] ?? 0);
    if (!isValidCalendarDate(y, m, d)) return undefined;
    let hh = dmy[4] !== undefined ? Number(dmy[4]) : 0;
    const mm = dmy[5] !== undefined ? Number(dmy[5]) : 0;
    const ss = dmy[6] !== undefined ? Number(dmy[6]) : 0;
    const period = dmy[7]?.toUpperCase();
    if (mm > 59 || ss > 59 || hh > (period ? 12 : 23) || (period && hh < 1)) return undefined;
    if (period) hh = (hh % 12) + (period === 'PM' ? 12 : 0);
    const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`;
    const parsed = new Date(iso);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
  }

  // Other timezone-less strings: only attempt GMT+0530 if the raw string itself parses as a valid date
  if (!Number.isFinite(Date.parse(trimmed))) return undefined;
  const fallbackMs = Date.parse(`${trimmed} GMT+0530`);
  if (!Number.isFinite(fallbackMs)) return undefined;
  return new Date(fallbackMs);
}

function formatIstDate(date: Date): string | undefined {
  if (!Number.isFinite(date.getTime())) return undefined;
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return undefined;
  }
}

function formatIstTime(date: Date): string | undefined {
  if (!Number.isFinite(date.getTime())) return undefined;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date);
  } catch {
    return undefined;
  }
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

    const title = raw.title || `${courseCode} ${kind.toUpperCase()}`;
    const materialHash = computeMaterialHash({
      title,
      startsOn,
      startsAt,
      endsAt,
      reportingAt,
      venue,
      seatLocation,
      seatNo,
      slot: raw.slot,
      cancellationReason,
      status,
    });

    return {
      id: crypto.randomUUID(),
      origin,
      sourceEventId,
      ownerUserId,
      kind,
      title,
      courseCode,
      courseTitle: raw.courseTitle,
      classId,
      slot: raw.slot,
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

    const dueDate = parseIstDate(raw.deadline);
    const dueAt = dueDate ? dueDate.toISOString() : undefined;
    const status: EventStatus = raw.isCompleted ? 'completed' : 'scheduled';

    const title = raw.assignmentName || `${courseCode} Assignment`;
    const materialHash = computeMaterialHash({
      title,
      dueAt,
      submissionUrl: raw.submissionUrl,
      status,
    });

    return {
      id: crypto.randomUUID(),
      origin,
      sourceEventId,
      ownerUserId,
      kind,
      title,
      courseCode,
      courseTitle: raw.courseName,
      submissionUrl: raw.submissionUrl,
      classId,
      dueAt,
      status,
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

    const opening = parseIstDate(raw.opensAt);
    const startsOn = (opening ? formatIstDate(opening) : undefined) ?? raw.openDate?.slice(0, 10);
    const startsAt = opening ? formatIstTime(opening) : undefined;
    const dueDate = parseIstDate(raw.dueDate);
    const dueAt = dueDate ? dueDate.toISOString() : undefined;
    const status: EventStatus = 'scheduled';

    const title = raw.quizTitle || `${courseCode} Quiz`;
    const materialHash = computeMaterialHash({
      title,
      startsOn,
      startsAt,
      dueAt,
      submissionUrl: raw.submissionUrl,
      status,
    });

    return {
      id: crypto.randomUUID(),
      origin,
      sourceEventId,
      ownerUserId,
      kind,
      title,
      submissionUrl: raw.submissionUrl,
      courseCode,
      classId,
      startsOn,
      startsAt,
      dueAt,
      status,
      provenance: 'official',
      currentVersion: 1,
      materialHash,
      timezone: 'Asia/Kolkata',
      lastVerifiedAt: verifiedAt,
      createdAt: verifiedAt,
    };
  }
}
