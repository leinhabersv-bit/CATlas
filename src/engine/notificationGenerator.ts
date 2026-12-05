import {
  CanonicalEvent,
  EventFieldChange,
  NotificationRecord,
  NotificationType,
} from '../domain/types.js';
import { computeIdempotencyKey } from '../domain/crypto.js';
import { AcademicEventRepository } from '../persistence/repository.js';

/**
 * Idempotent Notification Generator.
 * Dispatches distinct, actionable alerts for new events, schedule shifts, seating allotments, and cancellations.
 */
export class NotificationGenerator {
  constructor(private repository: AcademicEventRepository) {}

  public notifyNewEvent(event: CanonicalEvent): number {
    const title = `New ${event.kind.toUpperCase()}: ${event.courseCode}`;
    let dateStr = event.startsOn || 'TBD';
    let timeStr = event.startsAt || '';
    if (!event.startsOn && event.dueAt) {
      const due = new Date(event.dueAt);
      if (Number.isFinite(due.getTime())) {
        dateStr = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(due);
        timeStr = due.toLocaleTimeString('en-GB', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      }
    }
    const body = `${event.title} scheduled for ${dateStr} ${timeStr}`.trim();

    return this.dispatch(event.ownerUserId, event.id, event.currentVersion, 'new_event', title, body, {
      courseCode: event.courseCode,
      startsOn: event.startsOn,
      venue: event.venue,
    });
  }

  public notifyChangedEvent(
    updated: CanonicalEvent,
    previous: CanonicalEvent,
    changes: EventFieldChange[]
  ): number {
    let count = 0;

    // 1. Explicit Cancellation
    if (updated.status === 'cancelled' && previous.status !== 'cancelled') {
      const title = `CANCELLED: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const body = `${updated.title} has been officially cancelled upstream. Reason: ${
        updated.cancellationReason || 'No reason specified'
      }`;
      count += this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'event_cancelled', title, body, {
        cancellationReason: updated.cancellationReason,
      });
      return count;
    }

    // 2. Seating Allotment / Changed Seat
    const seatChange = changes.find((c) => c.fieldName === 'seatNo');
    const seatLocationChange = changes.find((c) => c.fieldName === 'seatLocation');
    const venueChange = changes.find((c) => c.fieldName === 'venue');
    const dateChange = changes.find((c) => c.fieldName === 'startsOn');
    const timeChange = changes.find((c) => c.fieldName === 'startsAt');
    const dueChange = changes.find((c) => c.fieldName === 'dueAt');

    // Seating Published or Changed
    if ((seatChange && updated.seatNo) || (seatLocationChange && (updated.seatNo || updated.seatLocation))) {
      const initialAllotment = Boolean(seatChange && !previous.seatNo && updated.seatNo);
      const title = `${initialAllotment ? 'Seating Allotted' : 'Seating Updated'}: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const body = `Hall: ${updated.venue || 'TBD'}, Seat: ${updated.seatNo || 'TBD'} (${updated.seatLocation || 'Row TBD'})`;
      count += this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'seating_allotted', title, body, {
        venue: updated.venue,
        seatNo: updated.seatNo,
        seatLocation: updated.seatLocation,
      });
    }

    // Cancelled -> Scheduled Revert
    if (previous.status === 'cancelled' && updated.status === 'scheduled' && !dateChange && !timeChange && !venueChange) {
      const title = `REINSTATED: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const dueMs = updated.dueAt ? Date.parse(updated.dueAt) : NaN;
      const schedule = updated.startsOn
        ? `${updated.startsOn}${updated.startsAt ? ' ' + updated.startsAt : ''}`
        : Number.isFinite(dueMs)
          ? new Date(dueMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
          : 'TBD';
      const body = `${updated.title} is scheduled again for ${schedule}. Venue: ${updated.venue || 'TBD'}`;
      count += this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'schedule_changed', title, body, {
        previousStatus: previous.status,
        status: updated.status,
        startsOn: updated.startsOn,
        venue: updated.venue,
      });
    }

    // Schedule Shift (Date or Time)
    if (dateChange || timeChange) {
      const title = `RESCHEDULED: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const oldDate = previous.startsOn || 'unknown';
      const newDate = updated.startsOn || 'unknown';
      const oldTime = previous.startsAt || '';
      const newTime = updated.startsAt || '';
      const body = `Schedule moved: ${oldDate} ${oldTime} -> ${newDate} ${newTime}. Venue: ${
        updated.venue || 'TBD'
      }`;
      count += this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'schedule_changed', title, body, {
        oldDate,
        newDate,
        venue: updated.venue,
      });
    } else if (venueChange && !dateChange && !timeChange) {
      // Venue Shift Only
      const title = `Venue Changed: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const body = `Venue updated from ${previous.venue || 'TBD'} to ${updated.venue || 'TBA'}`;
      count += this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'schedule_changed', title, body, {
        oldVenue: previous.venue,
        newVenue: updated.venue,
      });
    }

    // Assignment Deadline Shift
    if (dueChange) {
      const title = `Deadline Moved: ${updated.courseCode}`;
      const dueMs = updated.dueAt ? Date.parse(updated.dueAt) : NaN;
      const dueText = Number.isFinite(dueMs)
        ? new Date(dueMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
        : 'unscheduled';
      const body = `Deadline shifted to ${dueText}`;
      count += this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'deadline_moved', title, body, {
        oldDueAt: previous.dueAt,
        newDueAt: updated.dueAt,
      });
    }

    return count;
  }

  private dispatch(
    userId: string,
    eventId: string,
    versionNumber: number,
    type: NotificationType,
    title: string,
    body: string,
    payload: Record<string, unknown>
  ): number {
    const channel = 'in_app';
    const idempotencyKey = computeIdempotencyKey(userId, eventId, versionNumber, type, channel);

    const record: NotificationRecord = {
      id: crypto.randomUUID(),
      userId,
      eventId,
      eventVersion: versionNumber,
      notificationType: type,
      channel,
      title,
      body,
      payload,
      idempotencyKey,
      isRead: false,
      createdAt: new Date().toISOString(),
    };

    return this.repository.saveNotification(record) ? 1 : 0;
  }
}
