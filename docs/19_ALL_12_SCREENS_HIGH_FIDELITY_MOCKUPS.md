# 19 — High-Fidelity Responsive Mockups for All 12 Screens

**Project:** CATalyst — Academic Exam & Deadline Tracker (VIT Chennai)  
**Phase:** Stage 2A — Screen Mockup Specification  
**Design System:** CATalyst Precision Craft (Dark/Light Responsive)  
**Coverage:** 12 Core Screens across Desktop (1280px+), Tablet (768px), and Mobile (390px PWA), with complete Active, Empty, Loading, and Error States.

---

## Screen 1: Landing / Welcome Screen (`/`)

### 1.1 Desktop Layout (1280px+)
```
+--------------------------------------------------------------------------------------------------+
|  CATalyst                                                  [Docs]  [Features]  [Sign In] [Get App] |
+--------------------------------------------------------------------------------------------------+
|                                                                                                  |
|       [PILL: VIT CHENNAI STUDENT ACADEMIC TRACKER]                                               |
|                                                                                                  |
|       Never miss an exam reschedule, seating allotment, or class deadline.                       |
|       All your academic dates in one quiet, dependable calendar.                                  |
|                                                                                                  |
|       [ Connect Student Account (Passkey) ]      [ Explore Interactive Demo ]                     |
|                                                                                                  |
|       * Zero university password storage. Sessions processed ephemeral. Verified TLS.            |
|                                                                                                  |
|  +--------------------------------------------------------------------------------------------+  |
|  | LIVE APP PREVIEW (DESKTOP INTERACTIVE FRAME)                                               |  |
|  | +-----------------------------+---------------------------------------------------------+  |  |
|  | | TODAY (27 NOV 2026)         | BMAT101 CAT 2 • DIFFERENTIAL EQUATIONS                  |  |  |
|  | | 2 Exams • 1 Assignment Due  | [OFFICIAL: VTOP]  [RESCHEDULED]                         |  |  |
|  | |                             | Time: 14:00 - 15:30 (Session: AN) • Report: 13:30      |  |  |
|  | | VTOP: Synced 2h ago         | Hall: DEMO-BUILDING-201 • Row: 1 • Seat: EXAMPLE-09     |  |  |
|  | | LMS: Synced 1h ago          | Delta: Date moved from 26 Nov → 27 Nov (AN)             |  |  |
|  | +-----------------------------+---------------------------------------------------------+  |  |
|  +--------------------------------------------------------------------------------------------+  |
|                                                                                                  |
|  THREE ARCHITECTURAL GUARANTEES                                                                  |
|  +---------------------------+---------------------------+------------------------------------+  |
|  | 1. Zero False Alarms      | 2. Tabular Seating Matrix | 3. Class Collaborative Rooms       |  |
|  | University portal outages | Instant hall, row, and    | Moderated rooms for CRs and lab    |  |
|  | never trigger false drops | seat numbers with lock-   | batches. Share real project dates  |  |
|  | or false cancellations.   | screen privacy shielding. | without spam or unverified claims. |  |
|  +---------------------------+---------------------------+------------------------------------+  |
+--------------------------------------------------------------------------------------------------+
```

### 1.2 Mobile PWA Layout (390px)
```
+---------------------------------------+
|  CATalyst                  [Sign In]  |
+---------------------------------------+
|  [VIT CHENNAI ACADEMIC TRACKER]       |
|                                       |
|  Never miss an exam                   |
|  reschedule or seating                |
|  change again.                        |
|                                       |
|  Unified VTOP, LMS, and class dates   |
|  in one verified student calendar.    |
|                                       |
|  [ Get Started with Passkey / App ]   |
|  [ View Live Demo ]                   |
|                                       |
|  +---------------------------------+  |
|  | TODAY'S ALERT                   |  |
|  | BMAT101 CAT 2 Rescheduled       |  |
|  | 27 Nov • 14:00 • Hall 201       |  |
|  | Seat: EX-09 [Was: 26 Nov, 09:00] |  |
|  +---------------------------------+  |
|                                       |
|  * 100% Zero Password Storage         |
|  * Verified TLS & Outbox Deduplication|
+---------------------------------------+
```

---

## Screen 2: Login & Onboarding (`/onboarding`)

### 2.1 Desktop & Mobile Responsive Layout
* **States Handled:** Step 1 (App Auth), Step 2 (Connect Sources), Error (Session invalid), Success.

```
+----------------------------------------------------+
|  CATalyst                           Step 2 of 3    |
|                                                    |
|  Connect Academic Portals                          |
|  Choose which sources to sync with your calendar.  |
|                                                    |
|  [ SECURITY GUARANTEE: We never store university   |
|    passwords. Temporary login cookies are ingested |
|    ephemerally during attended sync only. ]        |
|                                                    |
|  +----------------------------------------------+  |
|  | 🏛️ VTOP (Exams, Seating, CAT/FAT)           |  |
|  | Status: Not Connected                        |  |
|  | Info: Tracks exam timetable, halls & seats   |  |
|  | [ Connect VTOP (Attended Login Modal) ]      |  |
|  +----------------------------------------------+  |
|                                                    |
|  +----------------------------------------------+  |
|  | 📚 LMS (Digital Assignments & Deadlines)     |  |
|  | Status: Ready to Link                        |  |
|  | [ Enter Moodle Token / Link Account ]        |  |
|  +----------------------------------------------+  |
|                                                    |
|  +----------------------------------------------+  |
|  | 💻 VITOL (Online Quizzes & Assessments)      |  |
|  | Status: Not Connected                        |  |
|  | [ Select VITOL Site & Connect ]              |  |
|  +----------------------------------------------+  |
|                                                    |
|  [ Continue to Dashboard → ]                       |
|  [ Skip for now (Manual & Room events only) ]      |
+----------------------------------------------------+
```

---

## Screen 3: Student Dashboard (`/dashboard`)

### 3.1 Desktop Layout (1280px)
```
+--------------------------------------------------------------------------------------------------+
|  CATalyst   [Search courses, rooms, exams... ⌘K]                 🔔(2)  [Alex (24BCE1234) v]     |
+--------------------------------------------------------------------------------------------------+
|  +-- SIDEBAR ---------+  TODAY'S OVERVIEW — Friday, 20 November 2026                             |
|  | 📅 Dashboard (Active)|                                                                         |
|  | 🗓️ Calendar        |  +------------------------+  +-------------------+  +------------------+  |
|  | 🔔 Updates (2 unread)| | URGENT EXAMS NEXT 7D   |  | PENDING DAs / LMS |  | SOURCE HEALTH    |  |
|  | 👥 Class Rooms (3) |  | 2 Exams (1 Rescheduled)|  | 1 Assignment Due  |  | VTOP: Active     |  |
|  | ⚙️ Settings        |  | CAT 2 starts in 7 days |  | 23:59 IST Tomorrow|  | LMS: Active      |  |
|  |                    |  +------------------------+  +-------------------+  +------------------+  |
|  | SOURCE STATUS:     |                                                                           |
|  | • VTOP: Synced 2h  |  UPCOMING CHRONOLOGICAL AGENDA                                            |
|  | • LMS: Synced 1h   |  +---------------------------------------------------------------------+  |
|  | • VITOL: Active    |  | FRIDAY, 27 NOV 2026                                                 |  |
|  |                    |  | +-----------------------------------------------------------------+ |  |
|  | [ + Add Room Event]|  | | 🏛️ OFFICIAL: VTOP   [CAT 2]               [STATUS: RESCHEDULED]   | |  |
|  +--------------------+  | | BMAT101 — Differential Equations and Transforms                 | |  |
|                          | | Time: 14:00 - 15:30 (Session: AN) • Reporting Time: 13:30       | |  |
|                          | | Venue: DEMO-BUILDING-201 • Row: 1 • Seat: EXAMPLE-09            | |  |
|                          | | Notice: Date moved from 26 Nov, 09:00 → 27 Nov, 14:00           | |  |
|                          | | [ View Change History ]  [ Mute Reminder ]  [ Add to Room Note ]| |  |
|                          | +-----------------------------------------------------------------+ |  |
|                          |                                                                     |  |
|                          | SATURDAY, 28 NOV 2026                                               |  |
|                          | +-----------------------------------------------------------------+ |  |
|                          | | 📚 OFFICIAL: LMS    [ASSIGNMENT]          [DUE IN 8 DAYS]       | |  |
|                          | | BCSE101 — Digital Assignment 1 (Recursion & DP)                 | |  |
|                          | | Due: 28 Nov 2026, 23:59 IST • Submission Status: Incomplete      | |  |
|                          | | [ Mark Completed ]  [ Open LMS Link ↗ ]                         | |  |
|                          | +-----------------------------------------------------------------+ |  |
|                          +---------------------------------------------------------------------+  |
+--------------------------------------------------------------------------------------------------+
```

### 3.2 Mobile PWA Layout (390px)
```
+---------------------------------------+
|  CATalyst         [Fall 2026]    🔔(2)|
+---------------------------------------+
|  Hello, Alex                          |
|  2 exams & 1 DA due in next 7 days    |
|                                       |
|  [ VTOP: Synced 2h ] [ LMS: Active ]  |
|                                       |
|  NEXT UPCOMING                        |
|  +---------------------------------+  |
|  | [OFFICIAL: VTOP]       CAT 2    |  |
|  | BMAT101 • Differential Eqns     |  |
|  | 📅 Fri, 27 Nov • 14:00 (AN)     |  |
|  | 🏛️ Hall: 201 • Seat: EX-09      |  |
|  | [RESCHEDULED: Was 26 Nov 09:00] |  |
|  +---------------------------------+  |
|                                       |
|  +---------------------------------+  |
|  | [CLASS ROOM: CSE-A]    PROJECT  |  |
|  | BCSE101 • Phase 1 Deliverable   |  |
|  | 📅 Sat, 28 Nov • 23:59 IST      |  |
|  | [ Mark Done ]      [ Details ]  |  |
|  +---------------------------------+  |
|---------------------------------------|
| [📅 Agenda] [🗓️ Cal] [🔔 Inbox] [⚙️]  |
+---------------------------------------+
```

---

## Screen 4: Unified Academic Calendar (`/calendar`)

### 4.1 Views Supported: Month Grid, Week Column, Sequential Agenda
* **Desktop Month Grid (1280px):** 7 columns (Mon–Sun) with date cells containing color-coded chips (`[CAT 2: BMAT101]`, `[DA 1: BCSE101]`, `[Quiz: BSTS101]`). Click on cell opens slide-over day inspector.
* **Filter Toolbar:**
  * Source Filter: `[All Sources v]` (`VTOP`, `LMS`, `VITOL`, `Class Rooms`).
  * Type Filter: `[All Types v]` (`Exams`, `Deadlines`, `Quizzes`, `Classes`).
  * Provenance Toggle: `[Official Only]` / `[Show Class Deadlines]`.

```
+--------------------------------------------------------------------------------------------------+
|  November 2026         [ < ] [ Today ] [ > ]     [ Month ] [ Week ] [ Agenda ]    [ Filter v ]   |
+--------------------------------------------------------------------------------------------------+
|  MON          TUE          WED          THU          FRI          SAT          SUN               |
+------------+------------+------------+------------+------------+------------+------------+       |
|  23        | 24         | 25         | 26         | 27         | 28         | 29         |       |
|            | • BSTS101  |            |            | • BMAT101  | • BCSE101  |            |       |
|            |   Quiz Open|            |            |   CAT 2    |   DA 1 Due |            |       |
|            |            |            |            |   14:00 AN |   23:59    |            |       |
|            |            |            |            |   Hall 201 |            |            |       |
+------------+------------+------------+------------+------------+------------+------------+       |
```

---

## Screen 5: Exam Details & Seating Inspection (`/events/:id`)

### 5.1 High-Fidelity Detail View
* **Seating Callout:** Prominent monospace tabular display showing building, floor, room number, row, and exact seat number.
* **Audit History:** Full field-level timeline detailing exactly what changed, when it was detected, and prior values.

```
+-----------------------------------------------------------------------+
|  < Back to Calendar                                                   |
|                                                                       |
|  BMAT101 — Differential Equations and Transforms                      |
|  Continuous Assessment Test - II (CAT 2)                              |
|  Provenance: 🏛️ Official University Record (VTOP)                     |
|                                                                       |
|  +-----------------------------------------------------------------+  |
|  | VERIFIED EXAMINATION TIMETABLE                                  |  |
|  | Date: Friday, 27 November 2026 (Was: Thursday, 26 November)    |  |
|  | Exam Slot: B1+TB1           Session: Afternoon (AN)             |  |
|  | Reporting Time: 13:30 IST   Exam Time: 14:00 - 15:30 IST        |  |
|  |                                                                 |  |
|  | ALLOTTED SEATING MATRIX (TABULAR)                               |  |
|  | +-------------------------------------------------------------+ |  |
|  | | BUILDING: DEMO-BUILDING-201   ROOM / HALL: 201               | |  |
|  | | ROW NUMBER: ROW 1             SEAT NUMBER: EXAMPLE-09        | |  |
|  | +-------------------------------------------------------------+ |  |
|  +-----------------------------------------------------------------+  |
|                                                                       |
|  CHANGE AUDIT TRAIL (MATERIAL DELTAS)                                 |
|  • Version 2 (Detected 20 Nov 2026 at 17:28 IST):                     |
|    - examDate:      '2026-11-26' → '2026-11-27'                       |
|    - examTime:      '09:00'      → '14:00'                            |
|    - reportingTime: '08:30'      → '13:30'                            |
|    - venue:         'BLDG-101'   → 'BLDG-201'                         |
|    - seatNo:        'EXAMPLE-05' → 'EXAMPLE-09'                       |
|                                                                       |
|  • Version 1 (Detected 15 Nov 2026 at 10:00 IST):                     |
|    - Initial schedule published by Academic Office.                   |
|                                                                       |
|  PERSONAL PREFERENCES (Private to Alex)                               |
|  [X] Send me reminders 24h & 2h before exam                           |
|  [ ] Hide from personal agenda view                                   |
+-----------------------------------------------------------------------+
```

---

## Screen 6: Updates and Notifications Inbox (`/inbox`)

### 6.1 Interactive Audit Stream
* Shows unread badges, filter by trigger (`Rescheduled`, `Seating`, `Deadlines`, `System`), mark all read button.

```
+-----------------------------------------------------------------------+
|  Updates & Notifications Inbox               [Filter: All v] [Mark Read]
+-----------------------------------------------------------------------+
|  UNREAD (1)                                                           |
|  +-----------------------------------------------------------------+  |
|  | ⚠️ EXAM RESCHEDULED • BMAT101 CAT 2                  12 mins ago |  |
|  | Date moved from 26 Nov (09:00) → 27 Nov (14:00).                |  |
|  | Venue updated to DEMO-BUILDING-201 (Seat: EXAMPLE-09).          |  |
|  | [ View Event Details → ]                                        |  |
|  +-----------------------------------------------------------------+  |
|                                                                       |
|  EARLIER THIS WEEK                                                    |
|  +-----------------------------------------------------------------+  |
|  | 🪑 SEATING ALLOTTED • BMAT101 CAT 2                   2 days ago |  |
|  | Seat allocated: Row 2, Seat EXAMPLE-05 in DEMO-BUILDING-101.     |  |
|  +-----------------------------------------------------------------+  |
|  | 👥 NEW ROOM DEADLINE • CSE-A 2026                     3 days ago |  |
|  | Moderator Rahul added: Web Programming Project Phase 1 (28 Nov).  |  |
|  +-----------------------------------------------------------------+  |
+-----------------------------------------------------------------------+
```

---

## Screen 7: Connected University Sources (`/settings/sources`)

### 7.1 Source Health & Attended Reconnection Screen
* **Critical Design:** Never attempts silent CAPTCHA breaking. If session expires, provides one-click "Reconnect via Official Login".

```
+-----------------------------------------------------------------------+
|  Connected Academic Portals                                           |
|                                                                       |
|  +-----------------------------------------------------------------+  |
|  | 🏛️ VTOP (Student Portal)                       STATUS: ACTIVE   |  |
|  | Last Verified: Today, 17:28 IST (2 exams, 2 seats verified)      |  |
|  | Auth Method: Attended Session Ingest                            |  |
|  | [ Check Now ]        [ Reconnect VTOP ]        [ Disconnect ]   |  |
|  +-----------------------------------------------------------------+  |
|                                                                       |
|  +-----------------------------------------------------------------+  |
|  | 📚 LMS (Moodle Academic)               STATUS: SESSION EXPIRED  |  |
|  | Last Verified: 18 Nov, 10:15 IST (Action required to refresh)   |  |
|  | Error: Upstream 302 Redirect to login page                       |  |
|  | [ Reconnect LMS (Opens Login) ]                [ Disconnect ]   |  |
|  +-----------------------------------------------------------------+  |
|                                                                       |
|  +-----------------------------------------------------------------+  |
|  | 💻 VITOL (Online Learning)                     STATUS: ACTIVE   |  |
|  | Site Variant: vitolcc.vit.ac.in                                 |  |
|  | Last Verified: Today, 17:28 IST (1 quiz tracked)                |  |
|  | [ Check Now ]                                  [ Disconnect ]   |  |
|  +-----------------------------------------------------------------+  |
+-----------------------------------------------------------------------+
```

---

## Screen 8: Class Rooms Overview (`/rooms`)

### 8.1 Grid & List View of Collaborative Spaces
```
+-----------------------------------------------------------------------+
|  Class Rooms                               [ + Create Room ] [ Scan QR ]
+-----------------------------------------------------------------------+
|  MY ENROLLED ROOMS (2)                                                |
|                                                                       |
|  +----------------------------------+  +----------------------------+ |
|  | CSE-A 2026 (Core Batch)          |  | DSA Lab Batch 2            | |
|  | Course: BCSE101 • 68 Members     |  | Course: BCSE202 • 34 Mbrs  | |
|  | Posting Mode: Approval Required  |  | Posting Mode: Open         | |
|  | Next: Web Dev Project (28 Nov)   |  | Next: Ex 8 Record (24 Nov) | |
|  | Your Role: Member                |  | Your Role: Moderator       | |
|  | [ Open Room → ]                  |  | [ Open Room → ]            | |
|  +----------------------------------+  +----------------------------+ |
|                                                                       |
|  JOIN A CLASS ROOM                                                    |
|  Have an invite code or link? Enter it below:                         |
|  [ inv_9f8e7d6c5b4a                       ] [ Join Room ]             |
+-----------------------------------------------------------------------+
```

---

## Screen 9: Individual Class Room View (`/rooms/:id`)

### 9.1 Moderated Room Timeline
```
+-----------------------------------------------------------------------+
|  < Back to Rooms                                                      |
|                                                                       |
|  CSE-A 2026 (Core Batch)                [Invite Code: inv_9f8... 📋]  |
|  68 Students Enrolled • Class Representative: David (24BCE1022)       |
|  Posting Mode: Approval Required (Moderated)                          |
|                                                                       |
|  [ Suggest a Deadline ]                  [ Manage Room (CR Only) ]    |
|                                                                       |
|  PINNED CLASS DEADLINES                                               |
|  +-----------------------------------------------------------------+  |
|  | 📌 Web Programming Project Phase 1 Deliverable                  |  |
|  | Due: Saturday, 28 Nov 2026 at 23:59 IST                         |  |
|  | Submission Link: GitHub Classroom / Moodle Assignment 1         |  |
|  | Posted by: CR David (Verified) • 12 classmates finished         |  |
|  | [ Mark as Completed ]      [ Mute Reminder ]                    |  |
|  +-----------------------------------------------------------------+  |
|                                                                       |
|  MODERATION QUEUE (Visible to CR & Moderators)                        |
|  +-----------------------------------------------------------------+  |
|  | Suggested by Rahul (24BCE1055):                                 |  |
|  | "Practice Quiz on Trees — Due 25 Nov, 17:00"                    |  |
|  | [ Approve & Broadcast ]            [ Reject Suggestion ]        |  |
|  +-----------------------------------------------------------------+  |
+-----------------------------------------------------------------------+
```

---

## Screen 10: Create / Edit Shared Deadline (`/rooms/:id/deadlines/new`)

### 10.1 Accessible Form View
```
+----------------------------------------------------+
|  Suggest a Class Deadline (CSE-A 2026)             |
|                                                    |
|  Title of Deadline:                                |
|  [ e.g. Lab Exercise 6 Submission               ]  |
|                                                    |
|  Course:                                           |
|  [ BCSE202 — Data Structures and Algorithms    v]  |
|                                                    |
|  Date & Time:                                      |
|  [ 2026-11-25 ] at [ 17:00 ] (Asia/Kolkata IST)    |
|                                                    |
|  Instructions / Submission Details:                |
|  [ Submit PDF report via LMS portal before 5 PM. ] |
|                                                    |
|  Posting Mode Notice:                              |
|  ℹ️ This room requires Moderator approval. Your    |
|     deadline will appear on classmates' calendars  |
|     once approved by a class representative.       |
|                                                    |
|  [ Submit for Approval ]          [ Cancel ]       |
+----------------------------------------------------+
```

---

## Screen 11: QR Code & Invitation Modal (`/rooms/:id/invite`)

### 11.1 High-Resolution SVG QR & Link Lifecycle Modal
```
+----------------------------------------------------+
|  Invite Classmates to CSE-A 2026                   |
|                                                    |
|  Share this QR code or link with your class group. |
|                                                    |
|           +-----------------------+                |
|           |  ###################  |                |
|           |  ##   #########   ##  |                |
|           |  ## # ######### # ##  |                |
|           |  ###################  |                |
|           |  ###### # # # ######  |                |
|           |  ###################  |                |
|           +-----------------------+                |
|             SCAN WITH PHONE CAMERA                 |
|                                                    |
|  Direct Join Link:                                 |
|  [ https://catalyst.app/join?t=inv_9f8e7d...  [📋] ]|
|                                                    |
|  SECURITY SETTINGS:                                |
|  • Expires: In 7 days (27 Nov 2026)                |
|  • Max Uses: 70 students (68 joined)               |
|                                                    |
|  [ Revoke Link Immediately ]          [ Close ]    |
+----------------------------------------------------+
```

---

## Screen 12: Settings & Notification Preferences (`/settings`)

### 12.1 Personal Privacy & Notification Control Center
```
+-----------------------------------------------------------------------+
|  Settings & Privacy Preferences                                       |
|                                                                       |
|  NOTIFICATION CHANNELS                                                |
|  [X] In-App Inbox Alerts (Auditable change log)                       |
|  [X] Browser Web Push Notifications (Instant delivery)                |
|  [ ] Email Digest for Weekly Academic Schedule                        |
|                                                                       |
|  LOCK-SCREEN PRIVACY SAFEGUARD                                        |
|  [ ] Show exact seat number on mobile lock screen                     |
|  ℹ️ When unchecked, lock-screen alerts display "Exam Seating Assigned"|
|     without broadcasting your room or seat in public classrooms.      |
|                                                                       |
|  QUIET HOURS SCHEDULE                                                 |
|  Enable Quiet Hours: [ ON ]                                           |
|  Window: 22:00 IST to 07:00 IST                                       |
|  [X] Allow urgent exam reschedules (<24h) to bypass quiet hours       |
|                                                                       |
|  ACADEMIC DATA RETENTION & ERASURE                                    |
|  [ Export My Academic Calendar (iCal / JSON) ]                        |
|  [ Wipe Stored Synced Data & Disconnect Portals ]                     |
|  [ Delete Account & Purge Records (Permanent) ]                       |
+-----------------------------------------------------------------------+
```

---

## 13. State Matrix: Empty, Loading, and Error States

| Screen | Empty State | Loading State | Error State |
|---|---|---|---|
| **Calendar** | Icon + *"No exams scheduled in this window. Enjoy your study break!"* | Shimmer skeleton cards matching 7-day grid height. | *"Failed to load calendar. Stored local cache preserved."* + [Retry] |
| **Updates** | Shield Icon + *"Zero schedule changes detected. Your timetable is stable."* | 3 pulsing table rows with subtle shimmer. | *"Error retrieving change log."* |
| **Rooms** | Illustration + *"You haven't joined any class rooms yet. Enter an invite code above."* | 2 skeleton card placeholders. | *"Unable to resolve room invite token."* |
| **Sources** | Alert Banner + *"No academic portals connected. Connect VTOP to track exams."* | Pulse dot with *"Querying source status..."* | Amber badge + *"Session expired. Tap Reconnect to refresh."* |
