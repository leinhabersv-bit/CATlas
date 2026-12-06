# 15 — Stage 1 Implementation Plan: Fixture-Driven Vertical Slice

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Implementation Blueprint (Stage 1 Authorization Gate)  
**Execution Condition:** Commences ONLY upon explicit user approval of the Stage 0 gate. Implementation freeze remains active until that sign-off.

---

## 1. Vertical Slice Objective

The primary objective of Stage 1 is to build and verify a complete, functioning, end-to-end vertical slice of Exam Tracker **using synthetic fixtures only** (`fixtures/exam_before.json` and `fixtures/exam_after.json`).

**Hard Boundary:** Zero live university calls, zero credential entry, zero web scraping during Stage 1. We prove the domain logic, database schemas, change detection engine, notification outbox, and UI calendar views in total isolation before exposing software to live university networks.

---

## 2. Milestone Breakdown & Work Packages

```mermaid
flowchart LR
    M1["M1: Data Models & DB Migrations"] --> M2["M2: Canonical Event Ingest Pipeline"]
    M2 --> M3["M3: Change Detection & Diff Engine"]
    M3 --> M4["M4: Notification Outbox & Idempotency"]
    M4 --> M5["M5: Calendar API & Responsive UI"]
    M5 --> M6["M6: Automated Verification Suite"]
```

### Milestone 1: Core Domain Models & Database Migrations
* **Scope:**
  * Initialize TypeScript project structure following layered architecture (`/data`, `/domain`, `/ui`).
  * Author PostgreSQL migrations using Kysely or Prisma for the ERD specified in `docs/10_ARCHITECTURE_AND_ERD.md`:
    * `users`, `source_accounts`, `canonical_events`, `event_versions`, `event_field_changes`, `user_event_preferences`, `rooms`, `room_members`, `room_invites`, `notification_outbox`, `push_subscriptions`.
  * Establish connection pooling, schema indices, and Row-Level Security (RLS) policies.
* **Success Criteria:** Database migrations apply cleanly against local PostgreSQL container with automated rollback verification.

---

### Milestone 2: Synthetic Fixture Ingestion & Canonical Normalizer
* **Scope:**
  * Implement the Canonical Event Normalizer service.
  * Create fixture loader taking `fixtures/exam_before.json`.
  * Compute deterministic `source_event_id`: `exam:BMAT101:class_demo:CAT2`.
  * Compute normalized `material_hash` over date, time, venue, and seat.
  * Persist initial record in `canonical_events` with `current_version = 1`, `status = 'scheduled'`.
  * Append baseline snapshot into `event_versions`.
* **Success Criteria:** Ingestion creates exactly one canonical event and one version entry with valid ISO-8601 timestamps and foreign key integrity.

---

### Milestone 3: Change Detection & Versioning Engine
* **Scope:**
  * Implement the material diffing algorithm.
  * Load updated fixture `fixtures/exam_after.json` targeting the same `source_event_id`.
  * Compare `new_material_hash` with stored `material_hash`.
  * Execute version transition:
    * Increment `current_version` to `2`.
    * Append record to `event_versions`.
    * Record exact field diffs in `event_field_changes`:
      * `examDate`: `2026-11-26` -> `2026-11-27`
      * `examTime`: `09:00` -> `14:00`
      * `reportingTime`: `08:30` -> `13:30`
      * `venue`: `DEMO-BUILDING-101` -> `DEMO-BUILDING-201`
      * `seatNo`: `EXAMPLE-05` -> `EXAMPLE-09`
* **Success Criteria:** Automated test confirms that all 5 field changes are captured with exact old/new values, and the event remains connected to the same immutable `event_id`.

---

### Milestone 4: Notification Outbox & Idempotency Pipeline
* **Scope:**
  * Implement transactionally coupled Outbox pattern.
  * Generate high-priority notification:
    * `title`: `"BMAT101 CAT 2 Rescheduled"`
    * `body`: `"Date moved to 27 Nov (14:00). Venue updated to DEMO-BUILDING-201 (Seat EXAMPLE-09)."`
    * `notification_type`: `"schedule_changed"`
    * `channel`: `"in_app"`
    * `idempotency_key`: `hash(user_id, event_id, 2, "in_app", "schedule_changed")`
  * Implement re-ingestion idempotency test: re-run `exam_after.json` ingestion 5 consecutive times.
* **Success Criteria:** Exactly 1 notification entry exists in `notification_outbox`. All 4 subsequent runs detect identical `material_hash` and generate 0 new notifications.

---

### Milestone 5: Calendar API & Responsive UI Views
* **Scope:**
  * Build authenticated REST API `GET /api/v1/events` returning canonical events, active version, provenance, and source health metadata.
  * Build mobile-first PWA dashboard in Next.js:
    * Agenda timeline displaying `BMAT101 CAT 2` with clear `[OFFICIAL: VTOP]` and `[RESCHEDULED]` badges.
    * Event Detail modal rendering the historical change audit comparing v1 and v2.
    * Notification Inbox showing the unread reschedule alert.
    * Source Health indicator showing `VTOP: Last Verified (Simulated)`.
* **Success Criteria:** UI renders cleanly on 390px mobile viewport, satisfies WCAG 2.1 AA contrast standards, and allows toggling personal mute/hide state.

---

### Milestone 6: Automated Acceptance Tests (The Gate Guard)
* **Scope:**
  * Suite of Vitest / Playwright unit and integration tests executing the 8 core acceptance criteria:
    1. First verified import creates baseline event (no false reschedule alert).
    2. Modified import creates exactly one new version, field-level deltas, and one outbox alert.
    3. Re-importing identical snapshot produces 0 new notifications (idempotency verified).
    4. Simulating upstream HTTP failure / parse error updates source health to `auth_required` / `error` but **does NOT delete or cancel the existing calendar event**.
    5. Personal "mark complete" updates only the student's preference, leaving canonical event unchanged.
    6. Personal "mute" prevents future outbox notifications from queueing.
    7. Shared room event displays explicit `[STUDENT-CREATED]` badge and cannot impersonate official sources.
    8. Room owner cancellation halts all future scheduled reminders.
* **Success Criteria:** 100% test pass rate in local CI test run.

---

## 3. Definition of Done (Stage 1 Exit Gate)

The Stage 1 vertical slice is complete only when:
- [ ] All 6 milestones are implemented and passing in automated tests.
- [ ] Zero live university requests or scrapers were executed.
- [ ] Codebase has zero TypeScript build errors, zero linter warnings, and 100% type coverage.
- [ ] Architecture strictly adheres to zero-password storage and verified TLS policies.
- [ ] A demonstration video or interactive test report is presented to the user for Stage 2 planning (which will evaluate live pilot discovery).
