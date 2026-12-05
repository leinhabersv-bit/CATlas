import {
  CanonicalEvent,
  EventFieldChange,
  EventVersion,
  EventStatus,
} from '../domain/types.js';
import { AcademicEventRepository } from '../persistence/repository.js';
import { NotificationGenerator } from './notificationGenerator.js';

export interface DiffResult {
  hasChanged: boolean;
  isNew: boolean;
  previousVersion?: number;
  newVersion: number;
  fieldChanges: EventFieldChange[];
  event: CanonicalEvent;
  notificationsGenerated: number;
}

export interface SyncOutcome {
  source: string;
  itemsProcessed: number;
  itemsAdded: number;
  itemsUpdated: number;
  itemsUnaltered: number;
  notificationsGenerated: number;
  diffs: DiffResult[];
}

/**
 * Change Detection & Conservative Deletion Engine.
 * 
 * CORE RULES:
 * 1. Missing rows / partial DOM / failed fetches NEVER trigger cancellations.
 * 2. An event is ONLY marked cancelled on explicit verified upstream cancellation notices.
 * 3. Out-of-order snapshots with older verification timestamps are discarded.
 * 4. Material diffs generate versioned history and idempotent notifications.
 */
export class ChangeDetector {
  constructor(
    private repository: AcademicEventRepository,
    private notificationGenerator: NotificationGenerator
  ) {}

  /**
   * Evaluates an incoming normalized canonical event against stored state.
   */
  public processEvent(incoming: CanonicalEvent): DiffResult {
    const incomingTime = new Date(incoming.lastVerifiedAt).getTime();
    const existing = this.repository.getBySourceEventId(incoming.sourceEventId, incoming.ownerUserId);

    if (!Number.isFinite(incomingTime)) {
      return {
        hasChanged: false,
        isNew: false,
        previousVersion: existing?.currentVersion,
        newVersion: existing?.currentVersion ?? 0,
        fieldChanges: [],
        event: existing ?? incoming,
        notificationsGenerated: 0,
      };
    }

    // Case 1: Brand New Event
    if (!existing) {
      const created: CanonicalEvent = { ...incoming, currentVersion: 1 };
      this.repository.saveEvent(created);

      const versionRecord: EventVersion = {
        id: crypto.randomUUID(),
        eventId: created.id,
        versionNumber: 1,
        materialHash: created.materialHash,
        snapshot: { ...created },
        changeSummary: `Initial verified publication of ${created.title}`,
        recordedAt: created.lastVerifiedAt,
      };
      this.repository.saveVersion(versionRecord);

      // Trigger initial new_event notification
      const notificationsGenerated = this.notificationGenerator.notifyNewEvent(created);

      return {
        hasChanged: true,
        isNew: true,
        newVersion: 1,
        fieldChanges: [],
        event: created,
        notificationsGenerated,
      };
    }

    // Case 2: Out-of-Order Snapshot Check
    // If incoming verification time is strictly older than existing recorded verification, reject to prevent stale overwrites.
    const existingTime = new Date(existing.lastVerifiedAt).getTime();
    if (Number.isFinite(existingTime) && incomingTime < existingTime) {
      return {
        hasChanged: false,
        isNew: false,
        previousVersion: existing.currentVersion,
        newVersion: existing.currentVersion,
        fieldChanges: [],
        event: existing,
        notificationsGenerated: 0,
      };
    }

    // Case 3: Identity matches, check Material Hash & tracked fields
    const hasTrackedChange = this.hasTrackedFieldChanges(existing, incoming);
    if (existing.materialHash === incoming.materialHash && !hasTrackedChange) {
      const refreshed: CanonicalEvent = {
        ...existing,
        lastVerifiedAt: incoming.lastVerifiedAt,
        examSession: incoming.examSession,
        ...(incoming.origin === 'lms' || incoming.origin === 'vitol'
          ? {
              semesterId: incoming.semesterId,
              courseCode: incoming.courseCode,
              courseTitle: incoming.courseTitle,
              classId: incoming.classId,
              faculty: incoming.faculty,
              submissionUrl: incoming.submissionUrl,
            }
          : {}),
        status:
          existing.status === 'unconfirmed_missing' && incoming.status === 'scheduled'
            ? 'scheduled'
            : existing.status,
      };
      this.repository.saveEvent(refreshed);

      return {
        hasChanged: false,
        isNew: false,
        previousVersion: existing.currentVersion,
        newVersion: existing.currentVersion,
        fieldChanges: [],
        event: refreshed,
        notificationsGenerated: 0,
      };
    }

    // Case 4: Material Change Detected!
    const newVersionNumber = existing.currentVersion + 1;
    const versionId = crypto.randomUUID();
    const fieldChanges: EventFieldChange[] = [];
    const changeSummaries: string[] = [];

    // Diff individual material fields
    this.diffField(fieldChanges, versionId, existing.id, 'title', existing.title, incoming.title, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'startsOn', existing.startsOn, incoming.startsOn, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'startsAt', existing.startsAt, incoming.startsAt, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'endsAt', existing.endsAt, incoming.endsAt, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'reportingAt', existing.reportingAt, incoming.reportingAt, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'dueAt', existing.dueAt, incoming.dueAt, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'venue', existing.venue, incoming.venue, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'seatLocation', existing.seatLocation, incoming.seatLocation, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'seatNo', existing.seatNo, incoming.seatNo, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'slot', existing.slot, incoming.slot, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'faculty', existing.faculty, incoming.faculty, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'submissionUrl', existing.submissionUrl, incoming.submissionUrl, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'status', existing.status, incoming.status, changeSummaries);
    this.diffField(fieldChanges, versionId, existing.id, 'cancellationReason', existing.cancellationReason, incoming.cancellationReason, changeSummaries);

    // Merge incoming into updated event
    const updatedEvent: CanonicalEvent = {
      ...existing,
      ...incoming,
      id: existing.id, // Preserve immutable internal UUID
      currentVersion: newVersionNumber,
      createdAt: existing.createdAt, // Preserve creation timestamp
    };

    this.repository.saveEvent(updatedEvent);
    this.repository.saveFieldChanges(fieldChanges);

    const versionRecord: EventVersion = {
      id: versionId,
      eventId: updatedEvent.id,
      versionNumber: newVersionNumber,
      materialHash: updatedEvent.materialHash,
      snapshot: { ...updatedEvent },
      changeSummary: changeSummaries.join('; ') || 'Material details updated',
      recordedAt: updatedEvent.lastVerifiedAt,
    };
    this.repository.saveVersion(versionRecord);

    // Generate notifications for changed event
    const notificationsGenerated = this.notificationGenerator.notifyChangedEvent(updatedEvent, existing, fieldChanges);

    return {
      hasChanged: true,
      isNew: false,
      previousVersion: existing.currentVersion,
      newVersion: newVersionNumber,
      fieldChanges,
      event: updatedEvent,
      notificationsGenerated,
    };
  }

  /**
   * Process a complete batch of items from an upstream source.
   * Handles conservative deletion: missing items are NEVER cancelled!
   */
  public processBatch(
    source: string,
    incomingEvents: CanonicalEvent[],
    isPartial: boolean = false,
    fetchFailed: boolean = false,
    errorMessage?: string,
    scope?: { ownerUserId?: string; semesterId?: string }
  ): SyncOutcome {
    const origin = incomingEvents[0]?.origin || (source as any);

    // If fetch failed completely:
    if (fetchFailed) {
      this.repository.updateSourceHealth({
        source: origin,
        status: 'error',
        lastErrorMessage: errorMessage || 'Network or parser failure during sync attempt',
      });
      // CRITICAL: 0 events altered or cancelled!
      return {
        source,
        itemsProcessed: 0,
        itemsAdded: 0,
        itemsUpdated: 0,
        itemsUnaltered: 0,
        notificationsGenerated: 0,
        diffs: [],
      };
    }

    // If response was flagged partial:
    if (isPartial) {
      this.repository.updateSourceHealth({
        source: origin,
        status: 'partial',
        lastErrorMessage: 'Partial upstream response: conservative deletion lock active',
      });
    } else {
      this.repository.updateSourceHealth({
        source: origin,
        status: 'synced',
        lastSuccessfulSyncAt: new Date().toISOString(),
      });
    }

    let itemsAdded = 0;
    let itemsUpdated = 0;
    let itemsUnaltered = 0;
    let notificationsGenerated = 0;
    const diffs: DiffResult[] = [];
    const seenSourceIds = new Set<string>();

    for (const ev of incomingEvents) {
      seenSourceIds.add(`${ev.ownerUserId}:${ev.sourceEventId}`);
      const diff = this.processEvent(ev);
      diffs.push(diff);
      notificationsGenerated += diff.notificationsGenerated;
      if (diff.isNew) itemsAdded++;
      else if (diff.hasChanged) itemsUpdated++;
      else itemsUnaltered++;
    }

    // Conservative missing row handling:
    // If a full scan completed successfully, check if any previously scheduled event for this source was absent.
    // Under NO circumstances is it marked cancelled! We mark it 'unconfirmed_missing' to signal stale data to UI.
    if (!isPartial) {
      const targetStudentIds = new Set(incomingEvents.map((e) => e.ownerUserId));
      if (scope?.ownerUserId) targetStudentIds.add(scope.ownerUserId);
      if (targetStudentIds.size > 0) {
        const allEvents = this.repository.getAllEvents();
        for (const ev of allEvents) {
          if (ev.origin !== origin || ev.status !== 'scheduled') continue;
          if (seenSourceIds.has(`${ev.ownerUserId}:${ev.sourceEventId}`)) continue;
          if (!targetStudentIds.has(ev.ownerUserId)) continue;
          const semesterMatch = scope?.semesterId !== undefined
            ? ev.semesterId === scope.semesterId
            : incomingEvents.length === 0 ||
              incomingEvents.some(
                (incoming) => incoming.ownerUserId === ev.ownerUserId && incoming.semesterId === ev.semesterId
              );
          if (semesterMatch) {
            this.repository.saveEvent({ ...ev, status: 'unconfirmed_missing' });
          }
        }
      }
    }

    return {
      source,
      itemsProcessed: incomingEvents.length,
      itemsAdded,
      itemsUpdated,
      itemsUnaltered,
      notificationsGenerated,
      diffs,
    };
  }

  private hasTrackedFieldChanges(existing: CanonicalEvent, incoming: CanonicalEvent): boolean {
    const statusUnconfirmedRestore = existing.status === 'unconfirmed_missing' && incoming.status === 'scheduled';
    const fields: Array<[string | undefined, string | undefined]> = [
      [existing.title, incoming.title],
      [existing.startsOn, incoming.startsOn],
      [existing.startsAt, incoming.startsAt],
      [existing.endsAt, incoming.endsAt],
      [existing.reportingAt, incoming.reportingAt],
      [existing.dueAt, incoming.dueAt],
      [existing.venue, incoming.venue],
      [existing.seatLocation, incoming.seatLocation],
      [existing.seatNo, incoming.seatNo],
      [existing.slot, incoming.slot],
      [existing.faculty, incoming.faculty],
      [existing.submissionUrl, incoming.submissionUrl],
      [existing.cancellationReason, incoming.cancellationReason],
      statusUnconfirmedRestore ? ['scheduled', 'scheduled'] : [existing.status, incoming.status],
    ];
    return fields.some(([a, b]) => (a || null) !== (b || null));
  }

  private diffField(
    changes: EventFieldChange[],
    versionId: string,
    eventId: string,
    fieldName: string,
    oldVal: string | undefined | null,
    newVal: string | undefined | null,
    summaries: string[]
  ): void {
    const o = oldVal || null;
    const n = newVal || null;
    if (o !== n) {
      changes.push({
        id: crypto.randomUUID(),
        versionId,
        eventId,
        fieldName,
        oldValue: o,
        newValue: n,
        detectedAt: new Date().toISOString(),
      });
      summaries.push(`${fieldName}: '${o || 'none'}' -> '${n || 'none'}'`);
    }
  }
}
