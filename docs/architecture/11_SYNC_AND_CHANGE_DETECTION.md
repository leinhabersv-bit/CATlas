# 11 — Synchronization Engine and Change Detection

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Core Engine Specification (Stage 0)  
**Guiding Principle:** Zero false alarms. An upstream failure, network timeout, or expired session is an infrastructure event, NEVER an academic event cancellation.

---

## 1. Midnight IST Scheduler Architecture

### 1.1 Trigger & Timezone Alignment
* **Cron Expression:** `30 18 * * *` (18:30 UTC daily = exactly **00:00:00 Asia/Kolkata**).
* **Batch Dispatching Strategy:**
  * The master scheduler does not execute scraping jobs synchronously. At 00:00 IST, it queries all active source accounts and inserts sync jobs into a priority queue (`sync_jobs` table / BullMQ).
  * **Staggering & Jitter:** Jobs are injected with a randomized delay window between 0 and 1,800 seconds (0 to 30 minutes). This flattens the concurrency spike, presenting a human-like, distributed traffic profile to university servers.

```mermaid
sequenceDiagram
    autonumber
    participant S as Scheduler (00:00 IST)
    participant Q as Distributed Job Queue
    participant W as Ingestion Worker Pool
    participant V as VTOP Gateway / Proxy
    participant E as Change Detection Engine
    participant DB as PostgreSQL Database
    participant N as Notification Outbox

    S->>Q: Enqueue 00:00 IST sync batch (Staggered Jitter 0-30m)
    Q->>W: Pop next job (Source: VTOP, User: 24BCE1234)
    W->>V: Scrape exam schedule (Verified TLS, Rate-budgeted)
    alt Scrape Succeeded (HTTP 200, Valid HTML)
        V-->>W: Raw HTML Table
        W->>E: Process parsed canonical events
        E->>DB: Compare material hash against canonical_events
        alt Material Change Detected (e.g. Venue/Time moved)
            E->>DB: Append event_versions & event_field_changes
            E->>N: Queue notification_outbox item
        else No Material Change
            E->>DB: Touch last_verified_at only
        end
    else Scrape Failed (Timeout / HTTP 500 / 302 Expired)
        V-->>W: Error / Redirect
        W->>DB: Record sync_logs (status: 'auth_required' or 'error')
        W->>DB: Update source_accounts (status: 'auth_required')
        Note over DB: ZERO CHANGES to canonical_events! Old events stay intact!
    end
```

### 1.2 Bounded Worker Pool & Rate Budget
* **Worker Pool Size:** 5 concurrent worker threads at pilot scale (configurable).
* **Concurrency Cap per Target:**
  * `vtopcc.vit.ac.in`: Max 2 concurrent requests. Minimum 2.5 seconds inter-request delay per worker.
  * `lmscc.vit.ac.in`: Max 3 concurrent requests.
  * `vitolcc.vit.ac.in`: Max 3 concurrent requests.
* **Circuit Breakers:**
  * If an upstream host returns 5 consecutive HTTP 502/503/504 errors, the circuit trips for that source.
  * All remaining queued jobs for that source are paused for 15 minutes to allow university infrastructure to recover.
  * Other sources (e.g. LMS when VTOP is down) continue uninterrupted.

### 1.3 Partial Failure & Source Isolation
* Sources are strictly independent. If a student's VTOP session is expired, their LMS and VITOL sync jobs proceed normally.
* An error in one source marks only that specific `source_accounts` row with `status = 'auth_required'`. It does not fail the student's entire account sync.

---

## 2. Canonical Identity & Change Detection Engine

### 2.1 Deterministic Canonical Event ID Derivation
To track exams across rescheduled dates without losing continuity, Exam Tracker rejects mutable fields (such as date or room) from event identity keys.

**Canonical Source Identity Formula:**
```
source_event_id = sha256(
    "vtop" + ":" +
    normalized(course_code) + ":" +
    normalized(class_id) + ":" +
    normalized(exam_kind) // e.g. "cat1", "cat2", "fat"
)
```
* **Example:** `exam:BMAT101:DEMO-CLASS:CAT2`
* Even if the date moves from Nov 26 to Nov 27, the `source_event_id` remains identical. The system recognizes this as an **update to an existing event**, not a deletion followed by a creation.

### 2.2 Material Fingerprint vs Cosmetic Noise
To prevent false-alarm notifications, the engine distinguishes material academic fields from scraping artifacts:

| Field | Classified As | Triggers New Version & Alert? | Normalization Applied |
|---|---|---|---|
| `starts_on` (Exam Date) | **Material** | **YES** | Converted to ISO-8601 `YYYY-MM-DD` |
| `starts_at` (Exam Time) | **Material** | **YES** | Converted to 24-hr `HH:MM` |
| `reporting_at` | **Material** | **YES** | Converted to 24-hr `HH:MM` |
| `venue` (Hall / Room) | **Material** | **YES** | Trimmed, uppercase, collapsed spaces |
| `seat_no` (Seat Allotment) | **Material** | **YES** (Seating Alert) | Trimmed, uppercase |
| `seat_location` (Row) | **Material** | **YES** | Trimmed |
| Upstream HTML Whitespace | **Cosmetic** | **NO** | Stripped before hashing |
| Table Row Order | **Cosmetic** | **NO** | Sorted deterministically by course code |
| Scrape Timestamp | **Cosmetic** | **NO** | Excluded from material hash |

**Material Hash Formula:**
```
material_hash = sha256(
    starts_on + "|" +
    starts_at + "|" +
    reporting_at + "|" +
    venue + "|" +
    seat_location + "|" +
    seat_no
)
```

### 2.3 Version Increment & Field Diff Ledger
When `new_material_hash != current_material_hash`:
1. Increment `canonical_events.current_version` by 1.
2. Insert a new record in `event_versions`:
   * `version_number`: `new_version`
   * `material_hash`: `new_material_hash`
   * `full_snapshot`: JSON representation of new event.
3. Compare each material field against the previous version and record individual deltas in `event_field_changes`:
   * Example: `{ field_name: "starts_on", old_value: "2026-11-26", new_value: "2026-11-27" }`
   * Example: `{ field_name: "venue", old_value: "DEMO-BUILDING-101", new_value: "DEMO-BUILDING-201" }`
4. Formulate the human-readable diff:
   * `"BMAT101 CAT 2 rescheduled: Date moved from 26 Nov to 27 Nov; Venue moved to DEMO-BUILDING-201."`

---

## 3. Conservative Deletion Policy (False Cancellation Safeguard)

One of the most dangerous defects in prior tools is interpreting a missing table row, parsing error, or network drop as an event cancellation.

### Strict Safeguard Rules:
1. **Rule 1 — Zero Cancellation on Parse/Network Failure:**
   * If an upstream request fails, times out, returns HTTP 302 to login, returns a partial table, or encounters an unrecognized HTML structure:
   * **Action:** The existing event remains in status `scheduled`. Its status is NEVER changed. The UI simply displays `Last verified: X hours ago (Stale)`.
2. **Rule 2 — Disappearance Handling (The 3-Strike Rule):**
   * If an upstream scrape succeeds completely (HTTP 200, valid `table.customTable` present with other exams), but an individual course row is missing:
   * **Action:** The event is marked `unconfirmed_missing_upstream`, but NOT cancelled.
   * Only after **3 consecutive complete, successful scans across at least 48 hours** where the exam remains absent is the event flagged as `withdrawn_upstream`.
3. **Rule 3 — Explicit Upstream Cancellation Text:**
   * An event is only marked `status = 'cancelled'` if the upstream page explicitly contains affirmative cancellation text (e.g. `"CANCELLED"`, `"POSTPONED"`, or `"STRUCK OFF"` in the remarks or session column).

---

## 4. Test Fixture Walkthrough: `exam_before` to `exam_after`

The repository includes two anonymized synthetic fixtures in `fixtures/`:

### 4.1 Step 1: Initial Ingestion (`fixtures/exam_before.json`)
```json
{
  "sourceEventId": "exam:BMAT101:class_demo:CAT2",
  "kind": "cat",
  "title": "CAT 2 - Sample Mathematics",
  "courseCode": "BMAT101",
  "examDate": "2026-11-26",
  "examTime": "09:00",
  "reportingTime": "08:30",
  "venue": "DEMO-BUILDING-101",
  "seatLocation": "Row 2",
  "seatNo": "EXAMPLE-05"
}
```
* **Engine Action:**
  1. Resolves `source_event_id = "exam:BMAT101:class_demo:CAT2"`.
  2. Finds no existing record in `canonical_events`.
  3. Inserts event with `current_version = 1`, `status = 'scheduled'`.
  4. Records `event_versions` (v1).
  5. Notification outbox queues initial creation summary (if user preferences enable new event alerts).
  6. **Assertion:** No "rescheduled" alert is generated.

### 4.2 Step 2: Rescheduled Ingestion (`fixtures/exam_after.json`)
```json
{
  "sourceEventId": "exam:BMAT101:class_demo:CAT2",
  "kind": "cat",
  "title": "CAT 2 - Sample Mathematics",
  "courseCode": "BMAT101",
  "examDate": "2026-11-27",
  "examTime": "14:00",
  "reportingTime": "13:30",
  "venue": "DEMO-BUILDING-201",
  "seatLocation": "Row 1",
  "seatNo": "EXAMPLE-09"
}
```
* **Engine Action:**
  1. Matches existing event via `source_event_id`.
  2. Calculates `new_material_hash`. Detects difference from v1.
  3. Updates `canonical_events.current_version = 2`.
  4. Appends to `event_versions` (v2).
  5. Inserts 5 deltas into `event_field_changes`:
     * `examDate`: `2026-11-26` -> `2026-11-27`
     * `examTime`: `09:00` -> `14:00`
     * `reportingTime`: `08:30` -> `13:30`
     * `venue`: `DEMO-BUILDING-101` -> `DEMO-BUILDING-201`
     * `seatNo`: `EXAMPLE-05` -> `EXAMPLE-09`
  6. Generates high-priority notification:
     * *Title:* `"BMAT101 CAT 2 Rescheduled"`
     * *Body:* `"Date moved to 27 Nov (14:00). Venue updated to DEMO-BUILDING-201 (Seat EXAMPLE-09)."`
     * *Idempotency Key:* `hash(user_id, event_id, 2, "in_app", "schedule_changed")`.

### 4.3 Step 3: Repeated Ingestion of `exam_after.json` (Idempotency Test)
* Re-importing `fixtures/exam_after.json` yields:
  * `new_material_hash == current_material_hash`
  * Version remains 2.
  * Touches `last_verified_at = now()`.
  * **Assertion:** **EXACTLY ZERO new notifications or versions created.**
