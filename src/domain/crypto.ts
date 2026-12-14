import crypto from 'node:crypto';

/**
 * Deterministic SHA-256 digest utility.
 */
export function sha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * Deterministic Source Event ID formula:
 * sha256(origin + ":" + courseCode + ":" + classId + ":" + kind)
 */
export function deriveSourceEventId(
  origin: string,
  courseCode: string,
  classId: string,
  kind: string
): string {
  const norm = [
    origin.toLowerCase().trim(),
    courseCode.toUpperCase().trim(),
    classId.toUpperCase().trim(),
    kind.toLowerCase().trim(),
  ].join(':');
  return `evt:${sha256(norm).slice(0, 16)}`;
}

/**
 * Computes material hash over invariant academic fields.
 * Strips whitespace, normalizes cases, and excludes scan time / metadata.
 */
export function computeMaterialHash(fields: {
  startsOn?: string;
  startsAt?: string;
  endsAt?: string;
  reportingAt?: string;
  dueAt?: string;
  calendarDate?: string;
  venue?: string;
  seatLocation?: string;
  seatNo?: string;
  status: string;
}): string {
  const norm = [
    (fields.startsOn || '').trim(),
    (fields.startsAt || '').trim(),
    (fields.endsAt || '').trim(),
    (fields.reportingAt || '').trim(),
    (fields.dueAt || '').trim(),
    (fields.venue || '').trim().toUpperCase(),
    (fields.seatLocation || '').trim().toUpperCase(),
    (fields.seatNo || '').trim().toUpperCase(),
    (fields.status || '').trim().toLowerCase(),
  ].join('|');
  return sha256(fields.calendarDate ? norm+'|calendar-date:'+fields.calendarDate : norm);
}

/**
 * Computes unique notification idempotency key:
 * sha256(userId + ":" + eventId + ":" + version + ":" + type + ":" + channel)
 */
export function computeIdempotencyKey(
  userId: string,
  eventId: string,
  versionNumber: number,
  type: string,
  channel: string
): string {
  return sha256(`${userId}:${eventId}:${versionNumber}:${type}:${channel}`);
}
