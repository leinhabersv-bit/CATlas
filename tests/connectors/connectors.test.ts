import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { AcademicEventRepository } from '../../src/persistence/repository.js';
import { NotificationGenerator } from '../../src/engine/notificationGenerator.js';
import { ChangeDetector } from '../../src/engine/changeDetector.js';
import { EventNormalizer } from '../../src/adapters/normalizer.js';
import { VtopParser } from '../../src/connectors/vtop/vtopParser.js';
import { VtopConnector } from '../../src/connectors/vtop/vtopConnector.js';
import { LmsParser } from '../../src/connectors/lms/lmsParser.js';
import { LmsConnector } from '../../src/connectors/lms/lmsConnector.js';
import { VitolParser } from '../../src/connectors/vitol/vitolParser.js';
import { VitolConnector } from '../../src/connectors/vitol/vitolConnector.js';
import { MoodleAssignResponse } from '../../src/connectors/lms/lmsTypes.js';

describe('Stage 2C: Source Connectors & Integration Test Suite', () => {
  let repository: AcademicEventRepository;
  let notificationGenerator: NotificationGenerator;
  let detector: ChangeDetector;

  beforeEach(() => {
    repository = new AcademicEventRepository(); // in-memory
    notificationGenerator = new NotificationGenerator(repository);
    detector = new ChangeDetector(repository, notificationGenerator);
  });

  // =========================================================================
  // 1. VTOP HTML Parsing & Attended Session Ingest
  // =========================================================================
  describe('VTOP Connector & Parser', () => {
    const sampleVtopHtml = `
      <div class="box-body">
        <h2>Continuous Assessment Test 2 Schedule</h2>
        <table class="table table-bordered table-striped">
          <thead>
            <tr>
              <th>Sl.No.</th>
              <th>Course Code</th>
              <th>Course Title</th>
              <th>Class Nbr</th>
              <th>Slot</th>
              <th>Exam Date</th>
              <th>Session</th>
              <th>Venue</th>
              <th>Seat Location</th>
              <th>Seat No</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>1</td>
              <td>BMAT101</td>
              <td>Calculus for Engineers</td>
              <td>CH2026</td>
              <td>B1</td>
              <td>27-Nov-2026</td>
              <td>FN</td>
              <td>DEMO-BUILDING-201</td>
              <td>Row 1</td>
              <td>EXAMPLE-09</td>
            </tr>
            <tr>
              <td>2</td>
              <td>BCSE202</td>
              <td>Data Structures & Algorithms</td>
              <td>CH2027</td>
              <td>C1</td>
              <td>28-Nov-2026</td>
              <td>AN</td>
              <td>DEMO-BUILDING-102</td>
              <td>Row 4</td>
              <td>EXAMPLE-15</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;

    it('parses valid VTOP CAT examination HTML into structured exam items', () => {
      const result = VtopParser.parseExamHtml(sampleVtopHtml);

      expect(result.success).toBe(true);
      expect(result.examinationType).toBe('cat');
      expect(result.exams).toHaveLength(2);

      const exam1 = result.exams[0]!;
      expect(exam1.courseCode).toBe('BMAT101');
      expect(exam1.courseTitle).toBe('Calculus for Engineers');
      expect(exam1.classId).toBe('CH2026');
      expect(exam1.slot).toBe('B1');
      expect(exam1.examDate).toBe('2026-11-27');
      expect(exam1.examTime).toBeUndefined(); // FN alone does not prove a clock time
      expect(exam1.reportingTime).toBeUndefined();
      expect(exam1.venue).toBe('DEMO-BUILDING-201');
      expect(exam1.seatLocation).toBe('Row 1');
      expect(exam1.seatNo).toBe('EXAMPLE-09');

      const exam2 = result.exams[1]!;
      expect(exam2.courseCode).toBe('BCSE202');
      expect(exam2.examTime).toBeUndefined(); // AN alone does not prove a clock time
      expect(exam2.reportingTime).toBeUndefined(); // No published reporting time
    });

    it('handles VTOP table with missing seating rows gracefully without crashing', () => {
      const unallocatedSeatingHtml = `
        <table>
          <tr>
            <th>Sl.No</th><th>Course Code</th><th>Course Title</th><th>Class Nbr</th><th>Slot</th>
            <th>Exam Date</th><th>Session</th><th>Venue</th><th>Seat Location</th><th>Seat No</th>
          </tr>
          <tr>
            <td>1</td><td>BPHY101</td><td>Engineering Physics</td><td>CH3001</td><td>D1</td>
            <td>30-Nov-2026</td><td>FN</td><td>NOT ALLOTTED</td><td>—</td><td>NOT ALLOTTED</td>
          </tr>
        </table>
      `;

      const result = VtopParser.parseExamHtml(unallocatedSeatingHtml);
      expect(result.success).toBe(true);
      expect(result.exams).toHaveLength(1);

      const exam = result.exams[0]!;
      expect(exam.courseCode).toBe('BPHY101');
      expect(exam.venue).toBeUndefined(); // gracefully cleaned
      expect(exam.seatNo).toBeUndefined(); // gracefully cleaned
      expect(exam.seatLocation).toBeUndefined();
    });

    it('does not reinterpret postponement as an explicit cancellation', () => {
      const cancellationHtml = `
        <table>
          <tr>
            <th>Course Code</th><th>Course Title</th><th>Exam Date</th><th>Session</th><th>Notice</th>
          </tr>
          <tr>
            <td>BMAT101</td><td>Calculus for Engineers</td><td>27-Nov-2026</td><td>FN</td>
            <td>Postponed by Academic Office due to severe cyclone warning.</td>
          </tr>
        </table>
      `;

      const result = VtopParser.parseExamHtml(cancellationHtml);
      expect(result.success).toBe(true);
      const exam = result.exams[0]!;
      expect(exam.cancellationNotice).toBeUndefined();

      // Normalize into CanonicalEvent
      const canonical = EventNormalizer.normalizeExam(exam, '24BCE1234');
      expect(canonical.status).toBe('scheduled');
      expect(canonical.cancellationReason).toBeUndefined();
    });

    it('parses real VTOP customTable layout with colspan=13 exam header and 13-column rows', () => {
      const uniccVtopHtml = `
        <table class="table customTable table-bordered">
          <tbody>
            <tr>
              <td colspan="13">Continuous Assessment Test - 1</td>
            </tr>
            <tr class="tableHeader">
              <td>Sl.No.</td>
              <td>Course Code</td>
              <td>Course Title</td>
              <td>Course Type</td>
              <td>Class ID</td>
              <td>Slot</td>
              <td>Exam Date</td>
              <td>Session</td>
              <td>Reporting Time</td>
              <td>Exam Time</td>
              <td>Venue</td>
              <td>Seat Location</td>
              <td>Seat No</td>
            </tr>
            <tr class="tableContent">
              <td>1</td>
              <td>BCSE301L</td>
              <td>Data Structures and Algorithms</td>
              <td>Embedded Theory</td>
              <td>CH2024250100123</td>
              <td>A1+TA1</td>
              <td>24-Nov-2024</td>
              <td>FN</td>
              <td>09:30 AM</td>
              <td>10:00 AM - 11:30 AM</td>
              <td>AB3-401</td>
              <td>Left Column Row 3</td>
              <td>34</td>
            </tr>
            <tr>
              <td colspan="13">Final Assessment Test</td>
            </tr>
            <tr class="tableContent">
              <td>1</td>
              <td>BCSE302L</td>
              <td>Database Systems</td>
              <td>Theory Only</td>
              <td>CH2024250100456</td>
              <td>B1+TB1</td>
              <td>15-Dec-2024</td>
              <td>AN</td>
              <td>01:30 PM</td>
              <td>02:00 PM - 05:00 PM</td>
              <td>DELTA-204</td>
              <td>Right Column Row 1</td>
              <td>12</td>
            </tr>
          </tbody>
        </table>
      `;

      const result = VtopParser.parseExamHtml(uniccVtopHtml);
      expect(result.success).toBe(true);
      expect(result.exams).toHaveLength(2);

      const exam1 = result.exams[0]!;
      expect(exam1.courseCode).toBe('BCSE301L');
      expect(exam1.courseTitle).toBe('Data Structures and Algorithms');
      expect(exam1.classId).toBe('CH2024250100123');
      expect(exam1.slot).toBe('A1+TA1');
      expect(exam1.examDate).toBe('2024-11-24');
      expect(exam1.examSession).toBe('FN');
      expect(exam1.reportingTime).toBe('09:30');
      expect(exam1.examTime).toBe('10:00');
      expect(exam1.venue).toBe('AB3-401');
      expect(exam1.seatLocation).toBe('Left Column Row 3');
      expect(exam1.seatNo).toBe('34');
      expect(exam1.kind).toBe('cat');

      const exam2 = result.exams[1]!;
      expect(exam2.courseCode).toBe('BCSE302L');
      expect(exam2.examDate).toBe('2024-12-15');
      expect(exam2.examSession).toBe('AN');
      expect(exam2.reportingTime).toBe('13:30');
      expect(exam2.examTime).toBe('14:00');
      expect(exam2.venue).toBe('DELTA-204');
      expect(exam2.seatNo).toBe('12');
      expect(exam2.kind).toBe('fat');
    });

    it('returns unconfigured status and 0 items when unconfigured', async () => {
      const connector = new VtopConnector();
      const res = await connector.sync({ studentId: '24BCE1234' });

      expect(res.success).toBe(false);
      expect(res.sourceStatus).toBe('unconfigured');
      expect(res.connectionMethod).toBe('unconfigured');
      expect(res.errorMessage).toBe('Source not connected');
      expect(res.items).toHaveLength(0);
      expect(res.normalizedEvents).toHaveLength(0);
    });
  });

  // =========================================================================
  // 2. LMS Moodle API & Web Parsing
  // =========================================================================
  describe('LMS Moodle Connector & Parser', () => {
    it('parses Moodle mod_assign_get_assignments JSON response correctly', () => {
      const mockMoodleResponse: MoodleAssignResponse = {
        courses: [
          {
            id: 101,
            fullname: 'Computer Programming & Systems',
            shortname: 'BCSE101',
            assignments: [
              {
                id: 501,
                course: 101,
                name: 'DA 1 - Recursion & Dynamic Programming',
                duedate: 1795890540, // 2026-11-28T18:29:00Z (23:59 IST)
              },
              {
                id: 502,
                course: 101,
                name: 'DA 2 - Binary Search Trees',
                duedate: 1796408940, // Dec 2026
              },
            ],
          },
        ],
      };

      const result = LmsParser.parseAssignmentsJson(mockMoodleResponse);
      expect(result.success).toBe(true);
      expect(result.assignments).toHaveLength(2);

      const a1 = result.assignments[0]!;
      expect(a1.courseCode).toBe('BCSE101');
      expect(a1.assignmentName).toBe('DA 1 - Recursion & Dynamic Programming');
      expect(a1.deadline).toBe('2026-11-28T18:29:00.000Z');
      expect(a1.isCompleted).toBe(false);

      const canonical = EventNormalizer.normalizeAssignment(a1, '24BCE1234');
      expect(canonical.kind).toBe('da');
      expect(canonical.origin).toBe('lms');
      expect(canonical.timezone).toBe('Asia/Kolkata');
    });

    it('parses Moodle calendar due events JSON correctly', () => {
      const calendarEvents = [
        {
          id: 991,
          name: 'BCSE101: DA 1 is due',
          eventtype: 'due',
          timestart: 1795890540,
          courseid: 101,
        },
      ];

      const result = LmsParser.parseCalendarEventsJson(calendarEvents);
      expect(result.success).toBe(true);
      expect(result.assignments[0]?.courseCode).toBe('BCSE101');
      expect(result.assignments[0]?.deadline).toBe('2026-11-28T18:29:00.000Z');
    });

    it('returns unconfigured status and 0 items when unconfigured', async () => {
      const connector = new LmsConnector();
      const res = await connector.sync({ studentId: '24BCE1234' });

      expect(res.success).toBe(false);
      expect(res.sourceStatus).toBe('unconfigured');
      expect(res.connectionMethod).toBe('unconfigured');
      expect(res.errorMessage).toBe('Source not connected');
      expect(res.items).toHaveLength(0);
    });
  });

  // =========================================================================
  // 3. VITOL Quiz Connector & Parser
  // =========================================================================
  describe('VITOL Quiz Connector & Parser', () => {
    it('parses VITOL HTML quiz tables correctly', () => {
      const sampleVitolHtml = `
        <table class="generaltable quizlist">
          <tr>
            <th>Course</th>
            <th>Quiz Name</th>
            <th>Open Date</th>
            <th>Close Date</th>
          </tr>
          <tr>
            <td>BSTS101 - Quantitative Aptitude</td>
            <td>Practice Quiz 1: Number Systems</td>
            <td>2026-11-24</td>
            <td>2026-11-25T18:29:00.000Z</td>
          </tr>
        </table>
      `;

      const result = VitolParser.parseQuizzesHtml(sampleVitolHtml);
      expect(result.success).toBe(true);
      expect(result.quizzes).toHaveLength(1);

      const q = result.quizzes[0]!;
      expect(q.courseCode).toBe('BSTS101');
      expect(q.quizTitle).toContain('Practice Quiz 1');

      const canonical = EventNormalizer.normalizeQuiz(q, '24BCE1234');
      expect(canonical.kind).toBe('quiz');
      expect(canonical.origin).toBe('vitol');
      expect(canonical.startsOn).toBe('2026-11-24');
    });

    it('rejects calendar rollover and parses TZ-less ISO & month-name dates in Asia/Kolkata', () => {
      const lmsHtml = `
        <table>
          <tr><th>Course</th><th>Title</th><th>Due</th></tr>
          <tr><td>BCSE101</td><td>DA 1 Rollover</td><td>31/02/2026</td></tr>
          <tr><td>BCSE102</td><td>DA 2 ISO Date</td><td>2026-11-24</td></tr>
          <tr><td>BCSE103</td><td>DA 3 ISO Local</td><td>2026-11-24 23:59:00</td></tr>
          <tr><td>BCSE104</td><td>DA 4 Month Name</td><td>24 November 2026, 11:59 PM</td></tr>
        </table>
      `;
      const lmsRes = LmsParser.parseMoodleHtml(lmsHtml);
      expect(lmsRes.success).toBe(true);
      expect(lmsRes.assignments).toHaveLength(4);
      expect(lmsRes.assignments[0]?.deadline).toBeUndefined();
      expect(lmsRes.assignments[1]?.deadline).toBe('2026-11-23T18:30:00.000Z');
      expect(lmsRes.assignments[2]?.deadline).toBe('2026-11-24T18:29:00.000Z');
      expect(lmsRes.assignments[3]?.deadline).toBe('2026-11-24T18:29:00.000Z');
    });

    it('sets dueDate with preserved time for single-date VITOL HTML rows and respects eventtype/modulename in JSON', () => {
      const singleDateHtml = `
        <table>
          <tr><th>Course</th><th>Quiz</th><th>Due</th></tr>
          <tr><td>BSTS101</td><td>Quiz 1</td><td>2026-11-28 23:59</td></tr>
          <tr><td>BSTS102</td><td>Quiz 2 Bad</td><td>31 Feb 2026</td></tr>
        </table>
      `;
      const htmlRes = VitolParser.parseQuizzesHtml(singleDateHtml);
      expect(htmlRes.quizzes).toHaveLength(2);
      expect(htmlRes.quizzes[0]?.openDate).toBeUndefined();
      expect(htmlRes.quizzes[0]?.dueDate).toBe('2026-11-28T18:29:00.000Z');
      expect(htmlRes.quizzes[1]?.openDate).toBeUndefined();
      expect(htmlRes.quizzes[1]?.dueDate).toBeUndefined();

      const ts = 1795890540; // 2026-11-28T18:29:00.000Z (2026-11-29T00:00? Actually 2026-11-28 23:59 IST)
      const jsonRes = VitolParser.parseQuizzesJson([
        { id: 1, name: 'BSTS101 Quiz Open', modulename: 'quiz', eventtype: 'open', timestart: ts, course: { id: 10, shortname: 'BSTS101' } },
        { id: 2, name: 'BSTS101 Quiz Close', modulename: 'quiz', eventtype: 'close', timestart: ts, course: { id: 10, shortname: 'BSTS101' } },
        { id: 3, name: 'BCSE101 Assignment Due', modulename: 'assign', eventtype: 'due', timestart: ts, course: { id: 11, shortname: 'BCSE101' } },
      ]);
      expect(jsonRes.quizzes).toHaveLength(2);
      expect(jsonRes.quizzes[0]).toMatchObject({ openDate: '2026-11-28', opensAt: '2026-11-28T18:29:00.000Z', dueDate: undefined });
      expect(jsonRes.quizzes[1]).toMatchObject({ openDate: undefined, dueDate: '2026-11-28T18:29:00.000Z' });
    });

    it('returns unconfigured status and 0 items when unconfigured', async () => {
      const connector = new VitolConnector();
      const res = await connector.sync({ studentId: '24BCE1234' });

      expect(res.success).toBe(false);
      expect(res.sourceStatus).toBe('unconfigured');
      expect(res.connectionMethod).toBe('unconfigured');
      expect(res.errorMessage).toBe('Source not connected');
      expect(res.items).toHaveLength(0);
    });
  });

  // =========================================================================
  // 4. Invariant: Conservative Deletion & Network Error Safety
  // =========================================================================
  describe('Core Invariant: Zero False Cancellations on Errors/Timeouts', () => {
    it('preserves existing scheduled events on 504 Gateway Timeout or network error', () => {
      // 1. Seed baseline scheduled event
      const examRaw = {
        source: 'vtop',
        courseCode: 'BMAT101',
        classId: 'CH2026',
        kind: 'cat',
        title: 'BMAT101 CAT 2',
        examDate: '2026-11-27',
        examTime: '14:00',
        venue: 'DEMO-BUILDING-201',
        seatNo: 'EXAMPLE-09',
      };
      const initialEvent = EventNormalizer.normalizeExam(examRaw, '24BCE1234');
      detector.processBatch('vtop', [initialEvent]);

      expect(repository.getAllEvents()).toHaveLength(1);
      expect(repository.getAllEvents()[0]?.status).toBe('scheduled');

      // 2. Simulate complete 504 network failure
      const outcome = detector.processBatch(
        'vtop',
        [],
        false, // not partial
        true,  // fetchFailed = true
        'Upstream 504 Gateway Timeout: VTOP connection dropped'
      );

      // Invariant checks:
      expect(outcome.itemsProcessed).toBe(0);
      expect(outcome.itemsUpdated).toBe(0);
      expect(outcome.itemsAdded).toBe(0);

      const allEventsAfter = repository.getAllEvents();
      expect(allEventsAfter).toHaveLength(1);
      // Under NO circumstances must the event be cancelled or deleted!
      expect(allEventsAfter[0]?.status).toBe('scheduled');
      expect(allEventsAfter[0]?.venue).toBe('DEMO-BUILDING-201');

      // Source health indicates error state
      const health = repository.getSourceHealth('vtop');
      expect(health.status).toBe('error');
      expect(health.lastErrorMessage).toContain('504');
    });

    it('engages conservative deletion lock on partial response without cancelling unmentioned events', () => {
      const ev1 = EventNormalizer.normalizeExam({
        courseCode: 'BMAT101',
        examDate: '2026-11-27',
      }, '24BCE1234');
      const ev2 = EventNormalizer.normalizeExam({
        courseCode: 'BCSE101',
        examDate: '2026-11-28',
      }, '24BCE1234');

      detector.processBatch('vtop', [ev1, ev2]);
      expect(repository.getAllEvents()).toHaveLength(2);

      // Simulate partial response containing only ev1
      detector.processBatch('vtop', [ev1], true, false);

      const storedEv2 = repository.getAllEvents().find((e) => e.courseCode === 'BCSE101');
      expect(storedEv2).toBeDefined();
      expect(storedEv2?.status).toBe('scheduled'); // NOT cancelled or unconfirmed_missing!
    });
  });

  // =========================================================================
  // 5. Duplicate Sync Idempotency (Zero Duplicate Notifications)
  // =========================================================================
  describe('Duplicate Sync Idempotency', () => {
    it('generates zero duplicate notifications on identical repeated syncs', () => {
      const examRaw = {
        source: 'vtop',
        courseCode: 'BMAT101',
        classId: 'CH2026',
        examDate: '2026-11-27',
      };
      const ev = EventNormalizer.normalizeExam(examRaw, '24BCE1234', '2026-11-20T10:00:00Z');

      // First sync
      const outcome1 = detector.processBatch('vtop', [ev]);
      expect(outcome1.itemsAdded).toBe(1);
      const notifs1 = repository.getAllNotifications('24BCE1234');
      expect(notifs1).toHaveLength(1);

      // Second sync 1 hour later with same material details
      const evRepeat = EventNormalizer.normalizeExam(examRaw, '24BCE1234', '2026-11-20T11:00:00Z');
      const outcome2 = detector.processBatch('vtop', [evRepeat]);

      expect(outcome2.itemsAdded).toBe(0);
      expect(outcome2.itemsUpdated).toBe(0);
      expect(outcome2.itemsUnaltered).toBe(1);
      expect(outcome2.notificationsGenerated).toBe(0);

      // Notification inbox must remain exactly 1 item
      const notifs2 = repository.getAllNotifications('24BCE1234');
      expect(notifs2).toHaveLength(1);
    });
  });

  // =========================================================================
  // 6. Student Data Isolation (Multi-Tenant Safety)
  // =========================================================================
  describe('Student Data Isolation', () => {
    it('strictly isolates notifications and event ownership between distinct students', () => {
      const evStudentA = EventNormalizer.normalizeExam({
        courseCode: 'BMAT101',
        examDate: '2026-11-27',
      }, '24BCE1001');

      const evStudentB = EventNormalizer.normalizeExam({
        courseCode: 'BMAT101',
        examDate: '2026-11-27',
      }, '24BCE2002');

      detector.processEvent(evStudentA);
      detector.processEvent(evStudentB);

      const notifsA = repository.getAllNotifications('24BCE1001');
      const notifsB = repository.getAllNotifications('24BCE2002');

      expect(notifsA).toHaveLength(1);
      expect(notifsB).toHaveLength(1);
      expect(notifsA[0]?.userId).toBe('24BCE1001');
      expect(notifsB[0]?.userId).toBe('24BCE2002');
    });
  });

  // =========================================================================
  // 7. Timezone Normalization (Strict Asia/Kolkata)
  // =========================================================================
  describe('Timezone Normalization', () => {
    it('strictly assigns Asia/Kolkata timezone to all normalized event kinds', () => {
      const exam = EventNormalizer.normalizeExam({ courseCode: 'BMAT101' }, '24BCE1234');
      const assign = EventNormalizer.normalizeAssignment({ courseCode: 'BCSE101' }, '24BCE1234');
      const quiz = EventNormalizer.normalizeQuiz({ courseCode: 'BSTS101' }, '24BCE1234');

      expect(exam.timezone).toBe('Asia/Kolkata');
      expect(assign.timezone).toBe('Asia/Kolkata');
      expect(quiz.timezone).toBe('Asia/Kolkata');
    });

    it('parses timezone-less deadlines/opensAt in Asia/Kolkata and guards invalid dates against NaN RangeError', () => {
      const assignLocal = EventNormalizer.normalizeAssignment({
        courseCode: 'BCSE101',
        assignmentName: 'DA 1',
        deadline: '2026-11-28 23:59:00',
      }, '24BCE1234');
      expect(assignLocal.dueAt).toBe('2026-11-28T18:29:00.000Z');

      const assignBad = EventNormalizer.normalizeAssignment({
        courseCode: 'BCSE101',
        assignmentName: 'DA 2',
        deadline: 'not-a-valid-date',
      }, '24BCE1234');
      expect(assignBad.dueAt).toBeUndefined();

      const quizLocal = EventNormalizer.normalizeQuiz({
        courseCode: 'BSTS101',
        quizTitle: 'Quiz 1',
        opensAt: '2026-11-28 00:15:00',
        dueDate: '2026-11-28 23:59:00',
      }, '24BCE1234');
      expect(quizLocal.startsOn).toBe('2026-11-28');
      expect(quizLocal.startsAt).toBe('00:15');
      expect(quizLocal.dueAt).toBe('2026-11-28T18:29:00.000Z');

      const quizBad = EventNormalizer.normalizeQuiz({
        courseCode: 'BSTS101',
        quizTitle: 'Quiz 2',
        opensAt: 'TBD',
        openDate: '2026-11-29',
        dueDate: '99-99-9999',
      }, '24BCE1234');
      expect(quizBad.startsOn).toBe('2026-11-29');
      expect(quizBad.startsAt).toBeUndefined();
      expect(quizBad.dueAt).toBeUndefined();
    });
  });

  // =========================================================================
  // 8. Repository Disk Persistence Across Server Restarts
  // =========================================================================
  describe('Repository Disk Persistence Across Restarts', () => {
    const testPersistencePath = path.resolve(process.cwd(), 'data', 'test_repo_restart_state.json');

    afterEach(() => {
      if (fs.existsSync(testPersistencePath)) {
        try {
          fs.unlinkSync(testPersistencePath);
        } catch {}
      }
    });

    it('persists events, version history, field changes, and notifications to disk and reloads on new instance', () => {
      // 1. First server lifecycle: create repository with persistence file
      const repo1 = new AcademicEventRepository(testPersistencePath);
      const notifGen1 = new NotificationGenerator(repo1);
      const det1 = new ChangeDetector(repo1, notifGen1);

      // Ingest v1
      const examV1 = EventNormalizer.normalizeExam({
        courseCode: 'BMAT101',
        examDate: '2026-11-26',
        venue: 'DEMO-BUILDING-101',
        seatNo: 'EXAMPLE-05',
      }, '24BCE1234', '2026-11-20T10:00:00Z');
      det1.processEvent(examV1);

      // Ingest v2 (rescheduled)
      const examV2 = EventNormalizer.normalizeExam({
        courseCode: 'BMAT101',
        examDate: '2026-11-27',
        venue: 'DEMO-BUILDING-201',
        seatNo: 'EXAMPLE-09',
      }, '24BCE1234', '2026-11-20T12:00:00Z');
      det1.processEvent(examV2);

      expect(repo1.getAllEvents()).toHaveLength(1);
      expect(repo1.getAllEvents()[0]?.currentVersion).toBe(2);
      expect(repo1.getAllFieldChanges()).toHaveLength(3); // date, venue, seat
      expect(repo1.getAllNotifications()).toHaveLength(3); // new_event + schedule_changed + seating_allotted

      // Verify file exists on disk
      expect(fs.existsSync(testPersistencePath)).toBe(true);

      // 2. Server restart: create a completely brand-new repository instance pointing to the same file
      const repoRestarted = new AcademicEventRepository(testPersistencePath);

      expect(repoRestarted.hasPersistedData()).toBe(true);
      const restoredEvents = repoRestarted.getAllEvents();
      expect(restoredEvents).toHaveLength(1);
      expect(restoredEvents[0]?.courseCode).toBe('BMAT101');
      expect(restoredEvents[0]?.currentVersion).toBe(2);
      expect(restoredEvents[0]?.startsOn).toBe('2026-11-27');
      expect(restoredEvents[0]?.venue).toBe('DEMO-BUILDING-201');

      // Restored field changes
      const restoredChanges = repoRestarted.getAllFieldChanges();
      expect(restoredChanges).toHaveLength(3);

      // Restored versions
      const restoredVersions = repoRestarted.getVersionsForEvent(restoredEvents[0]!.id);
      expect(restoredVersions).toHaveLength(2);

      // Restored notifications
      const restoredNotifs = repoRestarted.getAllNotifications();
      expect(restoredNotifs).toHaveLength(3);
      expect(restoredNotifs.some((n) => n.notificationType === 'schedule_changed')).toBe(true);
    });
  });
});
