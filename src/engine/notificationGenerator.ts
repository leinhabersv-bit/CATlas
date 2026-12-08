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

  public notifyNewEvent(event: CanonicalEvent): void {
    const title = `New ${event.kind.toUpperCase()}: ${event.courseCode}`;
    const due=event.dueAt?new Date(event.dueAt):undefined;
    const validDue=due&&Number.isFinite(due.getTime())?due:undefined;
    const dateStr = event.startsOn || (validDue ? new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(validDue) : 'TBD');
    const timeStr = event.startsAt || (!event.startsOn&&validDue ? new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(validDue) : '');
    const body = `${event.title} scheduled for ${dateStr} ${timeStr}`.trim();

    this.dispatch(event.ownerUserId, event.id, event.currentVersion, 'new_event', title, body, {
      courseCode: event.courseCode,
      startsOn: event.startsOn,
      venue: event.venue,
    });
  }

  public notifyChangedEvent(
    updated: CanonicalEvent,
    previous: CanonicalEvent,
    changes: EventFieldChange[]
  ): void {
    // 1. Explicit Cancellation
    if (updated.status === 'cancelled' && previous.status !== 'cancelled') {
      const title = `CANCELLED: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const body = `${updated.title} has been officially cancelled upstream. Reason: ${
        updated.cancellationReason || 'No reason specified'
      }`;
      this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'event_cancelled', title, body, {
        cancellationReason: updated.cancellationReason,
      });
      return;
    }

    // 2. Seating Allotment / Changed Seat
    const seatChange = changes.find((c) => c.fieldName === 'seatNo');
    const venueChange = changes.find((c) => c.fieldName === 'venue');
    const dateChange = changes.find((c) => c.fieldName === 'startsOn');
    const timeChange = changes.find((c) => c.fieldName === 'startsAt');
    const dueChange = changes.find((c) => c.fieldName === 'dueAt');

    // Seating Published / Reassigned
    if (seatChange && !previous.seatNo && updated.seatNo) {
      const title = `Seating Allotted: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const body = `Hall: ${updated.venue || 'TBD'}, Seat: ${updated.seatNo} (${updated.seatLocation || 'Row TBD'})`;
      this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'seating_allotted', title, body, {
        venue: updated.venue,
        seatNo: updated.seatNo,
      });
    } else if (seatChange && updated.seatNo) {
      const title = `Seat Changed: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const body = `Hall: ${updated.venue || 'TBD'}, Seat updated from ${previous.seatNo} to ${updated.seatNo} (${updated.seatLocation || 'Row TBD'})`;
      this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'seating_allotted', title, body, {
        venue: updated.venue,
        oldSeatNo: previous.seatNo,
        seatNo: updated.seatNo,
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
      this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'schedule_changed', title, body, {
        oldDate,
        newDate,
        venue: updated.venue,
      });
    } else if (venueChange && !dateChange && !timeChange) {
      // Venue Shift Only
      const title = `Venue Changed: ${updated.courseCode} ${updated.kind.toUpperCase()}`;
      const body = `Venue updated from ${previous.venue || 'TBD'} to ${updated.venue || 'TBD'}`;
      this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'schedule_changed', title, body, {
        oldVenue: previous.venue,
        newVenue: updated.venue,
      });
    }

    // Assignment Deadline Shift
    if (dueChange) {
      const title = `Deadline Moved: ${updated.courseCode}`;
      const deadline=updated.dueAt?new Date(updated.dueAt):undefined;
      const body = deadline&&Number.isFinite(deadline.getTime()) ? `Deadline shifted to ${deadline.toLocaleString('en-IN', {timeZone:'Asia/Kolkata'})}` : 'The previously published deadline is no longer available.';
      this.dispatch(updated.ownerUserId, updated.id, updated.currentVersion, 'deadline_moved', title, body, {
        oldDueAt: previous.dueAt,
        newDueAt: updated.dueAt,
      });
    }
  }

  private dispatch(
    userId: string,
    eventId: string,
    versionNumber: number,
    type: NotificationType,
    title: string,
    body: string,
    payload: Record<string, unknown>
  ): void {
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

    this.repository.saveNotification(record);
  }
}
