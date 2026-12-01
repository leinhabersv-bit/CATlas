# 13 — UI/UX Specification and Wireframe Architecture

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Mobile-First PWA Design Specification (Stage 0)  
**Target:** Responsive Web / Installable PWA (390px mobile viewport primary, desktop responsive secondary).

---

## 1. Information Architecture & Navigation Model

Exam Tracker utilizes an ergonomic bottom-navigation bar on mobile viewports and a collapsible side rail on desktop screens:

```
[ Top App Bar: Brand Logo | Active Semester Pill | Notification Bell (Unread Badge) ]
-------------------------------------------------------------------------------------
[ MAIN CONTENT VIEWPORT: Dynamic Screen Container ]
-------------------------------------------------------------------------------------
[ Bottom Nav:  [Calendar / Agenda]  |  [Rooms]  |  [Inbox]  |  [Source Health] ]
```

---

## 2. Core Screen Wireframes & Component Layouts

### 2.1 Screen 1: Onboarding & Source Connection (`/onboarding`)
* **Purpose:** Educate student on data privacy, obtain explicit consent, and guide source connection.

```
+----------------------------------------------------+
|  Exam Tracker                       Step 1 of 2   |
|                                                    |
|  Welcome, Alex (24BCE1234)                        |
|  Connect your academic portals to track deadlines  |
|                                                    |
|  [ Privacy Guarantee: Zero password storage. ]     |
|  [ Official sessions are processed ephemeral. ]   |
|                                                    |
|  +----------------------------------------------+  |
|  | [Icon] VTOP (Exams & Seating)                |  |
|  | Status: Not Connected                        |  |
|  | [ Connect VTOP (Opens Secure Login) ]        |  |
|  +----------------------------------------------+  |
|                                                    |
|  +----------------------------------------------+  |
|  | [Icon] LMS (Assignments & DAs)               |  |
|  | Status: Not Connected                        |  |
|  | [ Connect LMS ]                              |  |
|  +----------------------------------------------+  |
|                                                    |
|  +----------------------------------------------+  |
|  | [Icon] VITOL (Quizzes & Online Tests)        |  |
|  | Status: Not Connected                        |  |
|  | [ Connect VITOL ]                            |  |
|  +----------------------------------------------+  |
|                                                    |
|  [ Skip for now / Continue to Dashboard ]          |
+----------------------------------------------------+
```

---

### 2.2 Screen 2: Unified Agenda & Calendar View (`/calendar`)
* **Purpose:** Single source of truth displaying upcoming exams and class deadlines.

```
+----------------------------------------------------+
|  Exam Tracker                 [Fall 2026]  [(3)]   |
|                                                    |
|  [ Filter: All Sources v ]   [ Today: 20 Nov 2026 ]|
|  [ Tabs: Agenda (List)  |  Week  |  Month ]        |
|                                                    |
|  FRIDAY, 27 NOV 2026                               |
|  +----------------------------------------------+  |
|  | [OFFICIAL: VTOP]                    CAT 2    |  |
|  | BMAT101 — Differential Equations             |  |
|  | Time: 14:00 - 15:30  (Report: 13:30)         |  |
|  | Venue: DEMO-BUILDING-201 | Seat: EXAMPLE-09  |  |
|  | [RESCHEDULED] Was: 26 Nov, 09:00             |  |
|  +----------------------------------------------+  |
|                                                    |
|  SATURDAY, 28 NOV 2026                             |
|  +----------------------------------------------+  |
|  | [CLASS-CREATED: CSE-A 2026]       DEADLINE   |  |
|  | BCSE101 — Web Programming Project Phase 1    |  |
|  | Due: 23:59 IST | 34 students enrolled        |  |
|  | [ Mark as Completed ]       [ ... Details ]  |  |
|  +----------------------------------------------+  |
|                                                    |
|  Source Sync Health Status Bar:                    |
|  VTOP: Synced 2h ago | LMS: Auth Expired [Fix]     |
|----------------------------------------------------|
|  [Calendar]     [Rooms]     [Inbox]     [Health]   |
+----------------------------------------------------+
```

---

### 2.3 Screen 3: Event Detail & Change Audit Modal (`/events/:id`)
* **Purpose:** Complete provenance and historical diff inspection for an event.

```
+----------------------------------------------------+
|  < Back to Agenda                                  |
|                                                    |
|  BMAT101 — Differential Equations                  |
|  Continuous Assessment Test - II (CAT 2)           |
|  Provenance: Official University (VTOP)            |
|                                                    |
|  STATUS: SCHEDULED (Version 2)                     |
|  Last Verified from VTOP: 20 Nov 2026, 17:28 IST   |
|                                                    |
|  +----------------------------------------------+  |
|  | Current Verified Schedule                    |  |
|  | Date: Friday, 27 November 2026               |  |
|  | Exam Time: 14:00 - 15:30 (Session: AN)       |  |
|  | Reporting Time: 13:30                        |  |
|  | Hall / Venue: DEMO-BUILDING-201              |  |
|  | Seat Location: Row 1, Seat EXAMPLE-09        |  |
|  +----------------------------------------------+  |
|                                                    |
|  +----------------------------------------------+  |
|  | Historical Change Audit (Deltas Detected)    |  |
|  |                                              |  |
|  | * Version 2 (Detected 20 Nov 2026):          |  |
|  |   - Date: 2026-11-26 -> 2026-11-27           |  |
|  |   - Time: 09:00 -> 14:00 (FN -> AN)          |  |
|  |   - Venue: BUILDING-101 -> BUILDING-201      |  |
|  |   - Seat: EXAMPLE-05 -> EXAMPLE-09           |  |
|  |                                              |  |
|  | * Version 1 (Detected 15 Nov 2026):          |  |
|  |   - Initial schedule published by VTOP       |  |
|  +----------------------------------------------+  |
|                                                    |
|  Personal Controls (Private to Alex):              |
|  [X] Mute notifications for this exam              |
|  [ ] Hide from personal agenda                     |
+----------------------------------------------------+
```

---

### 2.4 Screen 4: Notification Inbox (`/inbox`)
* **Purpose:** Audit stream of confirmed changes and alerts.

```
+----------------------------------------------------+
|  Notification Inbox                 [Mark All Read]|
|                                                    |
|  NEW / UNREAD (1)                                  |
|  +----------------------------------------------+  |
|  | [!] EXAM RESCHEDULED              10 mins ago|  |
|  | BMAT101 CAT 2 moved from 26 Nov to 27 Nov.   |  |
|  | Venue updated to DEMO-BUILDING-201.          |  |
|  | [ View Event ]                               |  |
|  +----------------------------------------------+  |
|                                                    |
|  EARLIER THIS WEEK                                 |
|  +----------------------------------------------+  |
|  | [i] SEATING ALLOTTED               2 days ago|  |
|  | Seat assigned for BMAT101 CAT 2: Row 2, EX-05|  |
|  +----------------------------------------------+  |
|  | [i] NEW ROOM DEADLINE              3 days ago|  |
|  | CSE-A 2026: Web Programming Project Phase 1  |  |
|  | added by Moderator David.                    |  |
|  +----------------------------------------------+  |
|  | [!] ACTION REQUIRED                4 days ago|  |
|  | LMS connection expired. Tap to reconnect.    |  |
|  +----------------------------------------------+  |
|----------------------------------------------------|
|  [Calendar]     [Rooms]     [Inbox]     [Health]   |
+----------------------------------------------------+
```

---

### 2.5 Screen 5: Class Rooms Hub (`/rooms`)
* **Purpose:** Discover, join, manage, and share class deadlines.

```
+----------------------------------------------------+
|  Class Rooms                   [+ Create]  [Scan QR]|
|                                                    |
|  MY ENROLLED ROOMS (2)                             |
|  +----------------------------------------------+  |
|  | CSE-A 2026 (Core Batch)             [CR Room]|  |
|  | 68 Members | Mode: Approval Required         |  |
|  | Next Deadline: Web Dev Project (28 Nov)      |  |
|  | Your Role: Member                           |  |
|  +----------------------------------------------+  |
|  | DSA Lab Batch 2                   [Open Mode]|  |
|  | 32 Members | Mode: Open                      |  |
|  | Next Deadline: Lab Record Ex 8 (24 Nov)      |  |
|  | Your Role: Moderator [2 Approvals Pending]   |  |
|  +----------------------------------------------+  |
|                                                    |
|  [ Join a Room with Invite Code / URL ]            |
|                                                    |
|  MODERATION QUEUE (DSA Lab Batch 2)                |
|  +----------------------------------------------+  |
|  | Suggestion by Rahul (24BCE1055):             |  |
|  | "Trees Practice Quiz Due 25 Nov, 17:00"      |  |
|  | [ Approve & Publish ]       [ Reject ]       |  |
|  +----------------------------------------------+  |
|----------------------------------------------------|
|  [Calendar]     [Rooms]     [Inbox]     [Health]   |
+----------------------------------------------------+
```

---

### 2.6 Screen 6: Source Health & Security Settings (`/settings/health`)
* **Purpose:** Monitor connector states, configure quiet hours, and control account data.

```
+----------------------------------------------------+
|  Source Health & Settings                          |
|                                                    |
|  CONNECTIONS STATUS                                |
|  +----------------------------------------------+  |
|  | VTOP: Active (Synced Today, 17:28 IST)       |  |
|  | Last Verified: 2 exams, 2 seats confirmed     |  |
|  | [ Refresh Now ]               [ Disconnect ] |  |
|  +----------------------------------------------+  |
|  | LMS: Action Needed                           |  |
|  | Status: Session Expired (18 Nov, 10:15)      |  |
|  | [ Reconnect LMS ]             [ Disconnect ] |  |
|  +----------------------------------------------+  |
|  | VITOL: Active (Synced Today, 17:28 IST)      |  |
|  | [ Refresh Now ]               [ Disconnect ] |  |
|  +----------------------------------------------+  |
|                                                    |
|  NOTIFICATION PREFERENCES                          |
|  [X] In-App Inbox Alerts                           |
|  [X] Browser Web Push Notifications                |
|  [ ] Show Seat Numbers on Lock Screen (Privacy)    |
|                                                    |
|  QUIET HOURS                                       |
|  Enable Quiet Hours: [ ON ]                        |
|  Window: 22:00 IST to 07:00 IST                    |
|  [X] Allow urgent exam changes (<24h) to bypass    |
|                                                    |
|  DATA & PRIVACY                                    |
|  [ Export My Academic Data (JSON) ]                |
|  [ Delete Account & Wipe Stored Records ]          |
|----------------------------------------------------|
|  [Calendar]     [Rooms]     [Inbox]     [Health]   |
+----------------------------------------------------+
```

---

## 3. Accessibility (WCAG 2.1 AA) Compliance Checklist

1. **Color Contrast:**
   * All body text meets minimum contrast ratio of 4.5:1 against light and dark backgrounds.
   * Large headings and UI badges meet minimum ratio of 3.0:1.
   * Status indicators (Official vs Student-Created) use both color and text icons (e.g., `[Official]` pill + distinct icon) so color is never the sole conveyor of information.
2. **Touch Targets:**
   * All interactive buttons, navigation items, and action cards have a minimum touch target size of **48x48 CSS pixels** with adequate padding.
3. **Screen Reader Compatibility:**
   * Full ARIA landmark structure (`<main>`, `<nav role="navigation">`, `<header>`).
   * Calendar cards carry explicit `aria-label` tags (e.g. `aria-label="BMAT101 CAT 2 exam on Friday 27 November 2026 at 2 PM, Room 201"`).
   * Modals use `aria-modal="true"` and properly manage focus trapping.
4. **Keyboard Navigation:**
   * Fully navigable using `Tab`, `Shift+Tab`, `Enter`, and `Escape`.
   * High-visibility focus indicators (2px solid outline with offset) on all focusable elements.
