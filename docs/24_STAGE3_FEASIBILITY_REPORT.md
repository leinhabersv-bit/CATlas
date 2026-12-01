# 24 — Stage 3 Automation & Background Sync Feasibility Report

**Project:** CATalyst — Academic Exam & Deadline Tracker (VIT Chennai)  
**Document:** Deliverable 10 — Stage 3 Feasibility & Automation Architecture  
**Date:** 2026-11-20  
**Status:** **PROPOSED ARCHITECTURE / STAGE 0 & 2C RESEARCH SYNTHESIS**

---

## 1. Executive Summary & Feasibility Assessment

The objective of Stage 3 is to enable automated, dependable synchronization of academic events (VTOP exams/seating, LMS assignments, VITOL quizzes) and deliver timely, actionable notifications (including midnight IST priority updates and Web Push / VAPID).

| Source | Target Automations | Feasibility Rating | Blocking Factors / Key Constraints | Approved Architecture / Workaround |
|---|---|:---:|---|---|
| **VTOP** | Midnight IST sync for exam dates, seating, halls | **Attended Only** (Unattended: ❌ Infeasible) | Mandatory 6-char bitmap CAPTCHA on login; idle session termination (~20 min); zero password storage policy | **User-Assisted Attended Extension / PWA Session Ingest**: User signs in via official frame; ephemeral session cookie ingested; sync triggered on session renewal. |
| **Moodle LMS** | Daily midnight sync for assignments & project deadlines | **Fully Feasible** (✅ Official API) | Requires user to generate approved `wstoken` via LMS web UI; token expiration policies | **Official Moodle REST Web Services API** (`mod_assign_get_assignments`, `core_calendar_get_calendar_events`); long-lived token stored encrypted client-side or backend with user consent. |
| **VITOL** | Daily sync for quizzes, tests, due dates | **Semi-Feasible** (⚠️ Session-dependent) | Moodle-based backend; session cookie timeout; API availability varies across campus network | **Dual-Mode**: User Moodle API token if enabled; otherwise attended session sync with automatic re-auth prompt. |
| **Web Push** | Real-time push alerts for seat allocations, schedule changes | **Fully Feasible** (✅ Standardized) | Browser push permission UX; service worker lifecycle; iOS Safari PWA requirement | **VAPID Web Push protocol** with strict user notification preferences, quiet hours (22:00–07:00 IST), and category filters. |

---

## 2. Unattended vs. Attended Synchronization Deep-Dive

### 2.1 The VTOP CAPTCHA & Unattended Barrier
1. **Upstream Mechanism:** VTOP (`vtopcc.vit.ac.in`) requires:
   - Registration Number (plaintext)
   - Password (salted / hashed via client-side SHA-256 before transmission)
   - 6-character alphanumeric CAPTCHA rendered dynamically as a server-side bitmap image.
2. **Policy Invariant:** CATalyst strictly prohibits:
   - Optical Character Recognition (OCR) CAPTCHA solvers.
   - Third-party CAPTCHA bypass APIs (2Captcha, Anti-Captcha).
   - Soliciting or storing student university passwords in database or memory.
3. **Session Invalidation:**
   - Active VTOP sessions expire after 20 minutes of inactivity.
   - Re-authentication requires a fresh CAPTCHA response.
4. **Architectural Determination:**
   - **Unattended midnight VTOP scraping is impossible without violating institutional access policies or security invariants.**
   - **Stage 3 Recommendation:** Implement *User-Initiated Prompted Sync* and *Attended Session Ingest*. A companion browser extension or Web Share Target allows the student to log into VTOP via official WebView, which passes the ephemeral `sAuthSession` cookie to CATalyst for an instant sync.

### 2.2 Moodle LMS & VITOL Automated Pipeline
- Moodle LMS supports standard token authentication:
  - Students generate a private security token at: `Profile -> Security Keys -> Moodle mobile web service`.
  - With `wstoken`, CATalyst server can execute unattended midnight IST sync queries without student intervention.
  - Endpoints utilized:
    - `/webservice/rest/server.php?wsfunction=mod_assign_get_assignments`
    - `/webservice/rest/server.php?wsfunction=core_calendar_get_calendar_events`

---

## 3. Midnight IST Scheduled Sync Architecture

### 3.1 Timing & Jitter Configuration
- **Scheduled Window:** 00:00 IST (18:30 UTC).
- **Randomized Jitter:** Gaussian distribution $\pm 15$ minutes (23:45 to 00:15 IST) across student cohorts to avoid synchronized traffic spikes against university servers.
- **Request Budget:**
  - Maximum 3 retries with exponential backoff (1s, 4s, 16s).
  - Upstream rate ceiling: Max 1 req/sec per target host.
  - Timeout: 8 seconds per HTTP call.

### 3.2 State Machine & Execution Flow

```
[00:00 IST Cron Trigger]
         │
         ▼
[Check Source Connectivity]
         ├─────────────────────────────────────────┐
         ▼                                         ▼
   (Moodle LMS / API)                      (VTOP / Attended)
         │                                         │
  [Execute REST WS]                        [Check Session Age]
         │                                         ├──────────────┐
         ▼                                         ▼              ▼
  [Normalize Events]                         (< 20m valid)   (Expired / Absent)
         │                                         │              │
         │                                  [Fetch Timetable] [Mark Source Health:
         │                                         │          'auth_required']
         ▼                                         ▼              │
[Batch Input to ChangeDetector] <──────────────────┘          [Queue In-App Notification:
         │                                                    "Session expired - Reconnect"]
         ▼
[Compare Canonical Snapshots (v_N vs v_N+1)]
         │
         ├─────────────────────────────────────────┐
         ▼                                         ▼
   (Diff Detected)                          (Zero Changes)
         │                                         │
  [Increment Version]                       [Retain Version]
  [Persist Snapshot to Disk]                [Update Last Verified Timestamp]
  [Generate Material Notifications]
         │
         ▼
[Filter via User Notification Preferences]
         │
         ▼
[Dispatch Web Push (VAPID) / In-App Inbox]
```

---

## 4. Web Push & VAPID Delivery Specifications

### 4.1 Technical Architecture
- **Standards:** RFC 8291 (Message Encryption for Web Push), RFC 8292 (VAPID).
- **Service Worker:** `public/sw.js` listens to `push` events, decrypts payloads, and triggers `self.registration.showNotification()`.
- **Payload Schema:**
  ```json
  {
    "notificationId": "notif-vtop-exam-c1742-01",
    "title": "Exam Schedule Updated",
    "body": "CAT-1 Venue announced: Tech Tower 312, Desk 44",
    "data": {
      "eventId": "vtop-exam-c1742",
      "eventType": "exam",
      "severity": "CRITICAL",
      "actionUrl": "/exams?id=vtop-exam-c1742"
    },
    "actions": [
      { "action": "view", "title": "View Seating" },
      { "action": "dismiss", "title": "Dismiss" }
    ]
  }
  ```

### 4.2 Preference Enforcement & Quiet Hours
1. **Quiet Hours:** 22:00 to 07:00 IST by default.
2. **Urgent Override:** Notifications tagged `CRITICAL` (e.g. Exam Venue changed $< 24$ hours prior) bypass quiet hours if user has checked `allowUrgentDuringQuietHours`.
3. **Idempotency:** Web Push payloads include deterministic `notificationId`. Client service worker suppresses duplicate tags.

---

## 5. Conservative Deletion & Resilient Failure Invariants

In automated background executions, false-positive deletions cause extreme student distress. Stage 3 enforces the following non-negotiable guarantees:

1. **5xx Server Errors (502, 503, 504):**
   - Treated as temporary university portal outage.
   - No events altered; source health marked `degraded`.
2. **Missing Exam Rows:**
   - If an exam was present in $v_1$ but absent in $v_2$, it is **NEVER** marked as cancelled.
   - Status transitions to `unverified_missing` or `needs_manual_review` after 3 consecutive daily absences, but the calendar item remains visible to the student.
3. **Explicit Cancellation Affirmation:**
   - Cancellation requires affirmative upstream text: `Cancelled`, `Postponed`, or `Rescheduled` in official status column.
4. **Session Expiration:**
   - An expired session immediately halts sync processing, marks source status as `auth_required`, and notifies the student to perform a 1-tap re-authentication.

---

## 6. Implementation Readiness & Transition Gate

Stage 2C has established the complete prerequisite foundation:
- Clean-room parsers for all 3 portals (`VtopParser`, `LmsParser`, `VitolParser`).
- Deterministic event modeling and snapshot diffing (`ChangeDetector`).
- Disk-backed atomic persistence (`AcademicEventRepository`).
- Attended login modal and session configuration UI (`SourcesScreen`).
- 44/44 unit and integration tests passing.

**Stage 3 Gate Recommendation:**
Proceed to Stage 3 planning and controlled implementation upon formal user sign-off.
