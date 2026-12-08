import { describe, it, expect, beforeEach } from 'vitest';
import { AcademicEventRepository } from '../src/persistence/repository.js';
import { NotificationGenerator } from '../src/engine/notificationGenerator.js';
import { ChangeDetector } from '../src/engine/changeDetector.js';
import { EventNormalizer, RawExamItem, RawAssignmentItem } from '../src/adapters/normalizer.js';

describe('CATalyst Change Detection & Normalization Engine', () => {
  let repository: AcademicEventRepository;
  let notificationGenerator: NotificationGenerator;
  let detector: ChangeDetector;

  const examBeforeRaw: RawExamItem = {
    source: 'vtop',
    sourceEventId: 'exam:BMAT101:class_demo:CAT2',
    kind: 'cat',
    title: 'CAT 2 - Sample Mathematics',
    courseCode: 'BMAT101',
    classId: 'DEMO-CLASS',
    examDate: '2026-11-26',
    examTime: '09:00',
    reportingTime: '08:30',
    venue: 'DEMO-BUILDING-101',
    seatLocation: 'Row 2',
    seatNo: 'EXAMPLE-05',
    timezone: 'Asia/Kolkata',
  };

  const examAfterRaw: RawExamItem = {
    source: 'vtop',
    sourceEventId: 'exam:BMAT101:class_demo:CAT2',
    kind: 'cat',
    title: 'CAT 2 - Sample Mathematics',
    courseCode: 'BMAT101',
    classId: 'DEMO-CLASS',
    examDate: '2026-11-27',
    examTime: '14:00',
    reportingTime: '13:30',
    venue: 'DEMO-BUILDING-201',
    seatLocation: 'Row 1',
    seatNo: 'EXAMPLE-09',
    timezone: 'Asia/Kolkata',
  };

  beforeEach(() => {
    repository = new AcademicEventRepository();
    notificationGenerator = new NotificationGenerator(repository);
    detector = new ChangeDetector(repository, notificationGenerator);
  });

  // 1. New Event
  it('Scenario 1: Creates new canonical event on initial import', () => {
    const event = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234');
    const result = detector.processEvent(event);

    expect(result.isNew).toBe(true);
    expect(result.newVersion).toBe(1);
    expect(result.event.status).toBe('scheduled');
    expect(result.event.startsOn).toBe('2026-11-26');
    expect(result.event.venue).toBe('DEMO-BUILDING-101');
    expect(result.event.seatNo).toBe('EXAMPLE-05');

    const versions = repository.getVersionsForEvent(result.event.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]?.versionNumber).toBe(1);

    const notifs = repository.getAllNotifications('24BCE1234');
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.notificationType).toBe('new_event');
    expect(notifs[0]?.title).toContain('New CAT: BMAT101');
  });

  // 2. No Change
  it('Scenario 2: No-change case updates verification timestamp with zero new versions or alerts', () => {
    const event1 = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234', '2026-11-20T10:00:00Z');
    detector.processEvent(event1);

    const initialNotifs = repository.getAllNotifications();
    expect(initialNotifs).toHaveLength(1);

    // Re-import identical event 2 hours later
    const event2 = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234', '2026-11-20T12:00:00Z');
    const result = detector.processEvent(event2);

    expect(result.hasChanged).toBe(false);
    expect(result.newVersion).toBe(1);
    expect(result.fieldChanges).toHaveLength(0);

    const stored = repository.getBySourceEventId(event1.sourceEventId);
    expect(stored?.lastVerifiedAt).toBe('2026-11-20T12:00:00Z');
    expect(repository.getAllNotifications()).toHaveLength(1); // Still exactly 1
  });

  // 3. Date Change
  it('Scenario 3: Detects date change only and increments version with diff', () => {
    const base = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234', '2026-11-20T10:00:00Z');
    detector.processEvent(base);

    const changedRaw: RawExamItem = {
      ...examBeforeRaw,
      examDate: '2026-11-30',
    };
    const changed = EventNormalizer.normalizeExam(changedRaw, '24BCE1234', '2026-11-20T12:00:00Z');
    const result = detector.processEvent(changed);

    expect(result.hasChanged).toBe(true);
    expect(result.newVersion).toBe(2);
    expect(result.fieldChanges).toHaveLength(1);
    expect(result.fieldChanges[0]?.fieldName).toBe('startsOn');
    expect(result.fieldChanges[0]?.oldValue).toBe('2026-11-26');
    expect(result.fieldChanges[0]?.newValue).toBe('2026-11-30');

    const notifs = repository.getAllNotifications('24BCE1234');
    expect(notifs).toHaveLength(2);
    const rescheduleNotif = notifs.find((n) => n.notificationType === 'schedule_changed');
    expect(rescheduleNotif).toBeDefined();
    expect(rescheduleNotif?.body).toContain('2026-11-26 09:00 -> 2026-11-30 09:00');
  });

  // 4. Venue Change
  it('Scenario 4: Detects venue change only and dispatches venue alert', () => {
    const base = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234');
    detector.processEvent(base);

    const changedRaw: RawExamItem = {
      ...examBeforeRaw,
      venue: 'DEMO-HALL-999',
    };
    const changed = EventNormalizer.normalizeExam(changedRaw, '24BCE1234');
    const result = detector.processEvent(changed);

    expect(result.hasChanged).toBe(true);
    expect(result.fieldChanges).toHaveLength(1);
    expect(result.fieldChanges[0]?.fieldName).toBe('venue');
    expect(result.fieldChanges[0]?.oldValue).toBe('DEMO-BUILDING-101');
    expect(result.fieldChanges[0]?.newValue).toBe('DEMO-HALL-999');

    const notifs = repository.getAllNotifications();
    const venueNotif = notifs.find((n) => n.title.includes('Venue Changed'));
    expect(venueNotif).toBeDefined();
    expect(venueNotif?.body).toContain('DEMO-HALL-999');
  });

  // 5. Seat Change / Seating Allotted
  it('Scenario 5: Detects newly allotted seating and emits seating notification', () => {
    const rawNoSeat: RawExamItem = {
      ...examBeforeRaw,
      seatNo: undefined,
      seatLocation: undefined,
    };
    const base = EventNormalizer.normalizeExam(rawNoSeat, '24BCE1234');
    detector.processEvent(base);

    const rawWithSeat: RawExamItem = {
      ...examBeforeRaw,
      seatNo: 'SEAT-ROW4-12',
      seatLocation: 'ROW 4',
    };
    const updated = EventNormalizer.normalizeExam(rawWithSeat, '24BCE1234');
    const result = detector.processEvent(updated);

    expect(result.hasChanged).toBe(true);
    const seatChange = result.fieldChanges.find((c) => c.fieldName === 'seatNo');
    expect(seatChange?.newValue).toBe('SEAT-ROW4-12');

    const notifs = repository.getAllNotifications();
    const seatingNotif = notifs.find((n) => n.notificationType === 'seating_allotted');
    expect(seatingNotif).toBeDefined();
    expect(seatingNotif?.body).toContain('SEAT-ROW4-12');
  });

  // 6. Multiple Simultaneous Changes (Before -> After Fixture)
  it('Scenario 6: Multiple simultaneous changes accurately records all field deltas', () => {
    const before = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234', '2026-11-20T10:00:00Z');
    detector.processEvent(before);

    const after = EventNormalizer.normalizeExam(examAfterRaw, '24BCE1234', '2026-11-20T14:00:00Z');
    const result = detector.processEvent(after);

    expect(result.hasChanged).toBe(true);
    expect(result.newVersion).toBe(2);

    // Verify individual field changes: date, time, reporting, venue, seat location, seat number
    const fields = result.fieldChanges.map((c) => c.fieldName);
    expect(fields).toContain('startsOn');
    expect(fields).toContain('startsAt');
    expect(fields).toContain('reportingAt');
    expect(fields).toContain('venue');
    expect(fields).toContain('seatLocation');
    expect(fields).toContain('seatNo');

    expect(result.event.startsOn).toBe('2026-11-27');
    expect(result.event.startsAt).toBe('14:00');
    expect(result.event.venue).toBe('DEMO-BUILDING-201');
    expect(result.event.seatNo).toBe('EXAMPLE-09');
  });

  // 7. Duplicate Sync (Idempotency)
  it('Scenario 7: Duplicate sync runs produce ZERO duplicate notifications', () => {
    const before = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234');
    detector.processEvent(before);

    const after = EventNormalizer.normalizeExam(examAfterRaw, '24BCE1234');
    detector.processEvent(after);

    const countAfterChange = repository.getAllNotifications().length;

    // Run same sync 5 consecutive times
    for (let i = 0; i < 5; i++) {
      const dup = EventNormalizer.normalizeExam(examAfterRaw, '24BCE1234');
      const res = detector.processEvent(dup);
      expect(res.hasChanged).toBe(false);
      expect(res.newVersion).toBe(2);
    }

    expect(repository.getAllNotifications()).toHaveLength(countAfterChange);
  });

  // 8. Failed Upstream Fetch
  it('Scenario 8: Failed upstream fetch marks source error with ZERO cancellations or deletions', () => {
    const before = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234');
    detector.processEvent(before);

    const outcome = detector.processBatch('vtop', [], false, true, 'Upstream 504 Gateway Timeout');

    expect(outcome.itemsProcessed).toBe(0);
    const health = repository.getSourceHealth('vtop');
    expect(health.status).toBe('error');
    expect(health.lastErrorMessage).toContain('504');

    // Existing event is 100% untouched
    const event = repository.getBySourceEventId(before.sourceEventId);
    expect(event?.status).toBe('scheduled');
    expect(event?.currentVersion).toBe(1);
    expect(repository.getAllEvents()).toHaveLength(1);
  });

  // 9. Partial Upstream Response
  it('Scenario 9: Partial upstream response locks conservative deletion, preserving all events', () => {
    const eventA = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234');
    const rawExamB: RawExamItem = {
      ...examBeforeRaw,
      sourceEventId: 'exam:BCSE202:DEMO:CAT2',
      courseCode: 'BCSE202',
      title: 'Data Structures CAT 2',
    };
    const eventB = EventNormalizer.normalizeExam(rawExamB, '24BCE1234');

    detector.processBatch('vtop', [eventA, eventB]);
    expect(repository.getAllEvents()).toHaveLength(2);

    // Simulate partial scrape returning only event A due to socket cut
    const partialOutcome = detector.processBatch('vtop', [eventA], true, false);

    expect(partialOutcome.itemsProcessed).toBe(1);
    const health = repository.getSourceHealth('vtop');
    expect(health.status).toBe('partial');

    // Event B must NOT be deleted or cancelled
    const eventBStored = repository.getBySourceEventId(eventB.sourceEventId);
    expect(eventBStored).toBeDefined();
    expect(eventBStored?.status).toBe('scheduled');
  });

  // 10. Unconfirmed Missing Event (User Correction: Never Cancel)
  it('Scenario 10: Missing event from full scan transitions to unconfirmed_missing, NEVER cancelled', () => {
    const eventA = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234');
    const rawExamB: RawExamItem = {
      ...examBeforeRaw,
      sourceEventId: 'exam:BCSE202:DEMO:CAT2',
      courseCode: 'BCSE202',
    };
    const eventB = EventNormalizer.normalizeExam(rawExamB, '24BCE1234');

    detector.processBatch('vtop', [eventA, eventB]);

    // An older snapshot cannot mark a newer registration missing.
    const older = {...eventA,lastVerifiedAt:new Date(Date.parse(eventB.lastVerifiedAt)-1000).toISOString()};
    detector.processBatch('vtop',[older],false,false);
    expect(repository.getBySourceEventId(eventB.sourceEventId)?.status).toBe('scheduled');
    // A later full scan covers this registration and returns only event A.
    const later = {...eventA,lastVerifiedAt:new Date(Date.parse(eventB.lastVerifiedAt)+1000).toISOString()};
    detector.processBatch('vtop',[later],false,false);

    const eventBStored = repository.getBySourceEventId(eventB.sourceEventId);
    expect(eventBStored?.status).toBe('unconfirmed_missing');
    expect(eventBStored?.status).not.toBe('cancelled');
    expect(eventBStored?.startsOn).toBe('2026-11-26'); // Retains schedule!
  });

  // 11. Explicit Verified Cancellation
  it('Scenario 11: Explicit verified cancellation notice marks event cancelled and sends alert', () => {
    const base = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234');
    detector.processEvent(base);

    const cancelledRaw: RawExamItem = {
      ...examBeforeRaw,
      cancellationNotice: 'University declared holiday; CAT 2 cancelled by Academic Dean',
    };
    const cancelled = EventNormalizer.normalizeExam(cancelledRaw, '24BCE1234');
    const result = detector.processEvent(cancelled);

    expect(result.hasChanged).toBe(true);
    expect(result.event.status).toBe('cancelled');
    expect(result.event.cancellationReason).toContain('holiday');

    const notifs = repository.getAllNotifications();
    const cancelNotif = notifs.find((n) => n.notificationType === 'event_cancelled');
    expect(cancelNotif).toBeDefined();
    expect(cancelNotif?.title).toContain('CANCELLED: BMAT101');
    expect(cancelNotif?.body).toContain('holiday');
  });

  // 12. Out-of-Order Snapshots
  it('Scenario 12: Out-of-order stale snapshot does not overwrite newer verified data', () => {
    const newer = EventNormalizer.normalizeExam(examAfterRaw, '24BCE1234', '2026-11-20T16:00:00Z');
    detector.processEvent(newer);

    // Older snapshot arrives later due to network latency
    const older = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234', '2026-11-20T10:00:00Z');
    const result = detector.processEvent(older);

    expect(result.hasChanged).toBe(false);
    const stored = repository.getBySourceEventId(newer.sourceEventId);
    expect(stored?.startsOn).toBe('2026-11-27'); // Retains newer date!
    expect(stored?.lastVerifiedAt).toBe('2026-11-20T16:00:00Z');
  });

  // 13. Timezone Handling (Asia/Kolkata)
  it('Scenario 13: Timezone handling correctly normalizes and formats Asia/Kolkata dates', () => {
    const rawAssignment: RawAssignmentItem = {
      courseCode: 'BCSE101',
      courseName: 'Computer Programming',
      assignmentName: 'Lab Exercise 5',
      deadline: '2026-11-28T18:29:00.000Z', // 23:59 IST
      isCompleted: false,
    };

    const assignment = EventNormalizer.normalizeAssignment(rawAssignment, '24BCE1234');
    expect(assignment.timezone).toBe('Asia/Kolkata');
    expect(assignment.dueAt).toBe('2026-11-28T18:29:00.000Z');

    // Shift deadline by 24 hours
    const detectorRes = detector.processEvent(assignment);
    expect(detectorRes.isNew).toBe(true);

    const updatedRaw: RawAssignmentItem = {
      ...rawAssignment,
      deadline: '2026-11-29T18:29:00.000Z',
    };
    const updated = EventNormalizer.normalizeAssignment(updatedRaw, '24BCE1234');
    const updateRes = detector.processEvent(updated);

    expect(updateRes.hasChanged).toBe(true);
    const notifs = repository.getAllNotifications();
    const deadlineNotif = notifs.find((n) => n.notificationType === 'deadline_moved');
    expect(deadlineNotif).toBeDefined();
    expect(deadlineNotif?.body).toContain('2026');
  });

  // 14. Seat Reassignment & Venue TBD Fallback
  it('Scenario 14: Emits seat reassignment notification and uses TBD when venue is cleared', () => {
    const base = EventNormalizer.normalizeExam({
      ...examBeforeRaw,
      seatNo: 'A12',
      venue: 'SJT-101',
    }, '24BCE1234', '2026-11-20T10:00:00Z');
    detector.processEvent(base);

    const reassigned = EventNormalizer.normalizeExam({
      ...examBeforeRaw,
      seatNo: 'B04',
      venue: undefined,
    }, '24BCE1234', '2026-11-20T12:00:00Z');
    const result = detector.processEvent(reassigned);
    expect(result.hasChanged).toBe(true);

    const notifs = repository.getAllNotifications('24BCE1234');
    const seatNotif = notifs.find((n) => n.title.startsWith('Seat Changed:'));
    expect(seatNotif).toBeDefined();
    expect(seatNotif?.body).toContain('A12 to B04');
    const venueNotif = notifs.find((n) => n.title.startsWith('Venue Changed:'));
    expect(venueNotif?.body).toContain('to TBD');
    expect(venueNotif?.body).not.toContain('undefined');
  });

  // 15. Restore from unconfirmed_missing without false alerts
  it('Scenario 15: Restoring unconfirmed_missing event to scheduled emits zero false alerts', () => {
    const eventA = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234', '2026-11-20T10:00:00Z');
    const eventB = EventNormalizer.normalizeExam({
      ...examBeforeRaw,
      sourceEventId: 'exam:BCSE202:DEMO:CAT2',
      courseCode: 'BCSE202',
    }, '24BCE1234', '2026-11-20T10:00:00Z');
    detector.processBatch('vtop', [eventA, eventB]);
    const notifCountBefore = repository.getAllNotifications('24BCE1234').length;

    const scanMissing = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234', '2026-11-20T11:00:00Z');
    detector.processBatch('vtop', [scanMissing], false, false);
    const missingB = repository.getBySourceEventId(eventB.sourceEventId, '24BCE1234');
    expect(missingB?.status).toBe('unconfirmed_missing');
    expect(missingB?.materialHash).not.toBe(eventB.materialHash);

    const restoredA = EventNormalizer.normalizeExam(examBeforeRaw, '24BCE1234', '2026-11-20T12:00:00Z');
    const restoredB = EventNormalizer.normalizeExam({
      ...examBeforeRaw,
      sourceEventId: 'exam:BCSE202:DEMO:CAT2',
      courseCode: 'BCSE202',
    }, '24BCE1234', '2026-11-20T12:00:00Z');
    const outcome = detector.processBatch('vtop', [restoredA, restoredB], false, false);
    expect(outcome.itemsUpdated).toBe(0);
    expect(repository.getBySourceEventId(eventB.sourceEventId, '24BCE1234')?.status).toBe('scheduled');
    expect(repository.getBySourceEventId(eventB.sourceEventId, '24BCE1234')?.materialHash).toBe(eventB.materialHash);
    expect(repository.getAllNotifications('24BCE1234')).toHaveLength(notifCountBefore);
  });

  // 16. Normalizer invalid and TZ-less dates
  it('Scenario 16: Normalizer ignores invalid dates and treats TZ-less timestamps as IST', () => {
    const invalidAssignment = EventNormalizer.normalizeAssignment({
      courseCode: 'BCSE101',
      assignmentName: 'Invalid date DA',
      deadline: 'not-a-valid-date',
    }, '24BCE1234');
    expect(invalidAssignment.dueAt).toBeUndefined();

    const tzLessAssignment = EventNormalizer.normalizeAssignment({
      courseCode: 'BCSE101',
      assignmentName: 'IST space format DA',
      deadline: '2026-11-28 23:59:00',
    }, '24BCE1234');
    expect(tzLessAssignment.dueAt).toBe('2026-11-28T18:29:00.000Z');

    const tzLessQuiz = EventNormalizer.normalizeQuiz({
      courseCode: 'BCSE101',
      quizTitle: 'IST T-format Quiz',
      opensAt: '2026-11-28T09:00:00',
      dueDate: 'invalid-due-date',
    }, '24BCE1234');
    expect(tzLessQuiz.startsOn).toBe('2026-11-28');
    expect(tzLessQuiz.startsAt).toBe('09:00');
    expect(tzLessQuiz.dueAt).toBeUndefined();

    const invalidQuiz = EventNormalizer.normalizeQuiz({
      courseCode: 'BCSE101',
      quizTitle: 'Invalid open Quiz',
      opensAt: 'totally-invalid',
    }, '24BCE1234');
    expect(invalidQuiz.startsOn).toBeUndefined();
    expect(invalidQuiz.startsAt).toBeUndefined();
  });
});
