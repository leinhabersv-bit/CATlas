# 12 — Notifications Pipeline and Collaborative Class Rooms

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Feature Specification (Stage 0)  
**Design Axiom:** Actionable, non-spammy notifications paired with strict, decentralized student-controlled class deadlines.

---

## 1. Notification Pipeline Architecture

```mermaid
flowchart LR
    EventTrigger["Change Detected / Scheduled Reminder"] --> OutboxInsert["Insert into NOTIFICATION_OUTBOX (Pending)"]
    OutboxInsert --> DedupCheck{"Unique Idempotency Key Check"}
    DedupCheck -- Duplicate --> Discard["Discard / Log No-Op"]
    DedupCheck -- Unique --> PrefFilter{"Check User Notification Preferences"}
    PrefFilter -- Muted / Disabled --> Cancel["Mark Cancelled"]
    PrefFilter -- Enabled --> QuietHour{"Is Quiet Hours Active (22:00-07:00 IST)?"}
    QuietHour -- Yes & Imminent (<24h) --> Deliver["Deliver Immediately (Urgent Bypass)"]
    QuietHour -- Yes & Normal --> Hold["Delay Delivery until 07:00 IST"]
    QuietHour -- No --> Deliver
    Deliver --> InApp["In-App Notification Inbox"]
    Deliver --> WebPush["Web Push (VAPID / Service Worker)"]
    Deliver --> EmailOpt["Transactional Email (Opt-in)"]
```

---

## 2. Notification Triggers & Privacy Rules

### 2.1 Actionable Triggers
1. **CAT / FAT Timetable Published:** First verified detection of official exam schedule.
2. **Exam Rescheduled (Date / Time / Session):** Highest priority alert.
3. **Seating Allotted / Venue Changed:** Venue or seat number published/updated.
4. **Assignment / DA / Quiz Deadline Moved:** LMS/VITOL deadline updated upstream.
5. **Approaching Deadline Reminder:** Configurable per user (default: 24 hours and 2 hours before deadline).
6. **Room Deadline Added / Cancelled:** Class-created shared event notification.
7. **Connector Health Alert:** Prompt to reconnect an expired VTOP/LMS session (max 1 notification per 48 hours).

### 2.2 Deduplication & Idempotency Key
Every notification is assigned a deterministic, cryptographically unique key before insert:
```
idempotency_key = sha256(
    user_id + ":" +
    event_id + ":" +
    canonical_version + ":" +
    notification_type + ":" +
    channel
)
```
* Even if the sync worker runs repeatedly or retries on transient network failures, the unique database constraint on `idempotency_key` guarantees that **the student receives the alert exactly once**.

### 2.3 Lock-Screen Privacy Safeguards
* By default, mobile lock screens can be viewed by anyone looking at a student's phone.
* **Privacy Rule:** Sensitive seating information (exact seat number and row) is **redacted on external push payloads**:
  * *Lock Screen Push Text:* `"Exam venue and seating published for BMAT101 CAT 2. Tap to view details."`
  * *Authenticated In-App View:* `"BMAT101 CAT 2: Hall DEMO-BUILDING-201, Row 1, Seat EXAMPLE-09."`
* Students can explicitly toggle "Show detailed seating on lock screen" in their privacy settings if desired.

### 2.4 Quiet Hours Policy
* Default Quiet Window: **22:00 to 07:00 Asia/Kolkata**.
* During quiet hours, routine reminders and non-urgent announcements are held in the outbox and released at 07:00 IST.
* **Emergency Exception:** Exam date/time changes occurring within 24 hours of the exam bypass quiet hours to protect the student from missing a morning test.

---

## 3. Collaborative Class Rooms

Class Rooms provide a moderated space for classmates (e.g. a specific class group or lab batch) to share non-official or informal deadlines (project submissions, surprise quizzes, lab records).

### 3.1 Provenance Boundary: Official vs Student-Created
* **Core Trust Rule:** An event created in a room is **NEVER** labeled as official.
* Every room event carries `provenance = 'student_created'`, displayed with an amber/purple badge in the UI:
  `[Class-Created: CSE-A 2026] Project Submission`.
* Official VTOP/LMS events carry a blue/green badge:
  `[Official: VTOP] Final Assessment Test`.
* Room events cannot overwrite, merge with, or alter official VTOP/LMS records.

### 3.2 Role-Based Access Control (RBAC) Matrix

| Action | Room Owner | Room Moderator | Room Member | Unauthenticated / Non-Member |
|---|:---:|:---:|:---:|:---:|
| Rename Room / Change Settings | **YES** | NO | NO | NO |
| Delete Room | **YES** | NO | NO | NO |
| Set Posting Mode (Admins / Approval / Open) | **YES** | NO | NO | NO |
| Generate / Revoke Invite Links | **YES** | **YES** | NO | NO |
| Appoint / Demote Moderators | **YES** | NO | NO | NO |
| Direct Publish Room Event | **YES** | **YES** | If Posting Mode = Open | NO |
| Submit Event Suggestion | **YES** | **YES** | **YES** | NO |
| Approve / Reject Event Suggestion | **YES** | **YES** | NO | NO |
| Pin / Unpin Event in Room Calendar | **YES** | **YES** | NO | NO |
| Cancel Shared Event (For All Members) | **YES** | **YES** | NO | NO |
| Mark Done / Mute / Hide Event (**Own View**) | **YES** | **YES** | **YES** | NO |
| View Room Calendar & Details | **YES** | **YES** | **YES** | NO |

### 3.3 Room Posting Modes
1. **Admins Only (`admins_only`):** Only the Owner and appointed Moderators can publish shared deadlines. Ideal for official Class Representative (CR) channels.
2. **Approval Required (`approval_required`):** Any member can suggest a deadline. It enters a `pending_approval` queue visible to moderators. Once approved, it broadcasts to all member calendars.
3. **Open Publishing (`open`):** Any member can post immediately. Community moderation applies; moderators can edit or cancel inappropriate submissions.

### 3.4 Invite Link & QR Code Lifecycle
* **Cryptographic Token:** Invites use a high-entropy 128-bit random token: `inv_` + 24 characters base64url.
* **Storage:** The raw token is hashed (`sha256(token)`) before database storage.
* **Invite URL Format:** `https://examtracker.app/join?token=inv_9f8e7d6c5b4a`
* **QR Code:** The PWA generates an offline SVG QR code encoding the HTTPS URL.
* **Revocation & Expiry:**
  * Owners can set an expiration date (e.g. 7 days) and a maximum use count (e.g. 70 students).
  * An owner can click "Revoke Invite", instantly invalidating the token. Existing members remain joined, but no new members can enter with that link.

---

## 4. Personal Controls vs Shared Cancellations

A frequent source of user confusion in collaborative tools is conflating personal preferences with group state. Exam Tracker enforces a strict mathematical separation:

```
+-------------------------------------------------------------------------+
|                  CANONICAL ROOM EVENT (Shared Truth)                    |
|                                                                         |
|  - Title: "Web Dev Project Phase 1"                                     |
|  - Due: 28 Nov 2026, 23:59 IST                                          |
|  - Status: "published"  (or "cancelled" by Moderator)                   |
+-------------------------------------------------------------------------+
                                     |
         1-to-Many Relationship to Personal Preference Records
                                     |
        +----------------------------+----------------------------+
        |                                                         |
        v                                                         v
+-------------------------------+         +-------------------------------+
|  Student Alice's Preference   |         |   Student Bob's Preference    |
|                               |         |                               |
|  - is_completed: true         |         |  - is_completed: false        |
|  - is_muted: true             |         |  - is_muted: false            |
|  - is_hidden: false           |         |  - is_hidden: false           |
+-------------------------------+         +-------------------------------+
```

### 4.1 Personal Actions (Affects ONLY the Actor)
* **Mark Completed (`is_completed = true`):** Alice finishes her assignment early. The event appears struck-through on Alice's calendar, and her reminders cease. Bob's calendar remains active and uncompleted.
* **Mute (`is_muted = true`):** Alice silences reminders for this event. No one else is affected.
* **Hide (`is_hidden = true`):** Alice hides an optional event she is not attending. It disappears from her agenda view only.

### 4.2 Shared Cancellation (Affects ALL Room Members)
* If the professor cancels or extends the deadline, the Room Moderator clicks **Cancel Event** on the shared room card.
* The system updates `canonical_events.status = 'cancelled'`.
* A single cancellation notice is sent to all members: `"Web Dev Project Phase 1 has been cancelled by Moderator John."`
* All future scheduled push reminders for all members are automatically cancelled in `notification_outbox`.
