# 08 — Verified Source Code Audit

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Complete Offline Static Audit (Stage 0)  
**Integrity Rule:** All claims verified against archived source code in `references/`. No assertion of live university platform availability or functionality.

---

## 1. Inventory of Supplied References

| Reference Item | Location | Physical Structure | Integrity & SHA-256 Analysis | License / Reuse Rights |
|---|---|---|---|---|
| **UniCC Archive** | `references/UniCC-main(1).zip` | Full repository: Next.js frontend (`src/components/custom`), Express backend (`backend/src/routes`), static data, assets, service worker. | Archive intact. Contains 453 files, 134 handwritten JS/TS files, 26,308 LOC. | **MIT License** (`UniCC-main/LICENSE` present, Copyright (c) 2025 UniCC). Permissive reuse with attribution. |
| **AmazeCC API Archive** | `references/amazecc-api-main(1).zip` | Expanded Next.js App Router API repository (`src/app/api/**/route.ts`), PostgreSQL migrations, shared libs, Swagger docs. | Archive intact. Contains 355 files, 323 handwritten TS files, 36,252 LOC. | **NO LICENSE** in archive. README states "no official licence". All rights reserved by default. Source is reference only; code reproduction prohibited. |
| **Eight Uploaded TypeScript Files** | `references/additional-typescript/*.ts` | 8 isolated TypeScript route/helper files (2,413 LOC total). | **100% Byte-Identical** to UniCC files in `UniCC-main/backend/src/routes/`. Zero divergence, zero patches, zero independent logic. | Same as UniCC (MIT). |
| **Prior Reviews** | `references/reviews/*.md` | 2 markdown review documents (`AmazeCC_UniCC_Technical_Review.md`, `UniCC_Eight_TypeScript_Files_Review.md`). | Checked as background orientation only; verified independently against code. | Project documentation. |

---

## 2. Byte-Level Audit of the Eight TypeScript Files

We performed cryptographic SHA-256 hash verification comparing the 8 isolated TypeScript files in `references/additional-typescript/` against `UniCC-main(1).zip` and `amazecc-api-main(1).zip`:

| Uploaded File | Size (Bytes) | Matched Path in `UniCC-main` | Hash Match | Functionality in UniCC | Presence in AmazeCC |
|---|---|---|---|---|---|
| `allGrades(1).ts` | 10,359 | `backend/src/routes/allGrades.ts` | **Identical** (`True`) | POST `/api/all-grades` — Iterates historical semesters to parse SGPA and subject marks. | Structural analog in `/api/all-grades/route.ts`, but not byte-identical. |
| `calendar(1).ts` | 8,943 | `backend/src/routes/calendar.ts` | **Identical** (`True`) | POST `/api/calendar` — Scrapes VTOP academic calendar months. | Structural analog in `/api/calendar/route.ts`. |
| `FetchLMSdata(1).ts` | 11,256 | `backend/src/routes/FetchLMSdata.ts` | **Identical** (`True`) | POST `/api/lms-data` — Moodle login and assignment deadline calendar scraping. | Structural analog in `/api/lms-data/route.ts`. |
| `FetchVitoldata(1).ts` | 11,292 | `backend/src/routes/FetchVitoldata.ts` | **Identical** (`True`) | POST `/api/vitol-data` — Moodle login and quiz calendar scraping via AJAX. | Structural analog in `/api/vitol-data/route.ts`. |
| `grades(1).ts` | 8,413 | `backend/src/routes/grades.ts` | **Identical** (`True`) | POST `/api/grades` — Parses VTOP grade history and feedback flags. | Structural analog in `/api/grades/route.ts`. |
| `marks(1).ts` | 9,401 | `backend/src/routes/marks.ts` | **Identical** (`True`) | Helper module (`getMarks()`) imported by `attendance.ts`; writes class aggregates. | Partial logic in `/api/marks/sync/route.ts`. |
| `stats(1).ts` | 14,683 | `backend/src/routes/stats.ts` | **Identical** (`True`) | GET `/stats` — Renders HTML dashboard querying SQLite/Sequelize route logs. | Distinct implementation in `/api/stats/route.ts`. |
| `status(1).ts` | 808 | `backend/src/routes/status.ts` | **Identical** (`True`) | GET `/api/status` — Health check returning `{"text": "API is working"}`. | Distinct implementation in `/api/status/route.ts`. |

**Verdict:** The eight files are identical snapshots extracted directly from the UniCC backend. They contain no updates, bugfixes, or new features.

---

## 3. End-to-End Feature Tracing & Technical Audits

### 3.1 VTOP Exam Schedule and Seating

* **Archived Source Paths:**
  * UniCC: `backend/src/routes/schedule.ts` (Lines 48–154)
  * AmazeCC: `src/app/api/schedule/route.ts` (Lines 48–144)
* **Upstream Target:** `POST https://vtopcc.vit.ac.in/vtop/examinations/doSearchExamScheduleForStudent`
* **Input Parameters:**
  * Request Body: `{ cookies: string | string[], authorizedID: string, csrf: string, semesterId: string }`
  * Form Payload Sent to VTOP: `authorizedID={id}&semesterSubId={semesterId}&_csrf={csrf}`
  * Headers: `Cookie: {cookieHeader}`, `Referer: https://vtopcc.vit.ac.in/vtop/open/page`, `Content-Type: application/x-www-form-urlencoded`
* **Parsing Mechanism:**
  * Cheerio selector: `table.customTable tr`
  * Header/Exam Type grouping: `if (tds.length === 1 && $(tds[0]).attr("colspan") === "13") currentExamType = $(tds[0]).text().trim();`
  * Content Rows: `if ($(row).hasClass("tableContent") && tds.length > 1)`
  * Cell mapping:
    * `tds[1]` -> `courseCode`
    * `tds[2]` -> `courseTitle`
    * `tds[4]` -> `classId` (Column index 3 skipped)
    * `tds[5]` -> `slot`
    * `tds[6]` -> `examDate`
    * `tds[7]` -> `examSession` (FN / AN)
    * `tds[8]` -> `reportingTime`
    * `tds[9]` -> `examTime`
    * `tds[10]` -> `venue`
    * `tds[11]` -> `seatLocation`
    * `tds[12]` -> `seatNo`
* **Output Structure:** Grouped JSON: `{ [currentExamType: string]: ExamItem[] }`
* **Missing Fields:**
  * No upstream unique exam ID or stable primary key.
  * No explicit publication date/timestamp from VTOP.
  * No explicit cancellation marker (if an exam is cancelled upstream, it either disappears from the table or is blanked out).
  * No timezone identifier (assumed implicitly Asia/Kolkata).
* **Parser Fragility:**
  * **Brittle Colspan Check:** Specifically checks `colspan === "13"`. If VTOP adds or removes a column (e.g. 12 or 14 columns), `currentExamType` remains `null`, and every row is silently discarded.
  * **Hardcoded Column Indices:** Rigidly assumes `tds[1]` through `tds[12]`. Any column reordering or addition causes complete field corruption (e.g., date swapping into venue).
  * **Session Sensitivity:** If `authorizedID` or `_csrf` is expired, VTOP returns an error page or redirect; Cheerio finds no `table.customTable`, returning an empty `{}` object without signaling session expiration.
* **Verification Status:** **Confirmed from archived code. UNVERIFIED against live VTOP.**

---

### 3.2 VTOP Academic Calendar

* **Archived Source Paths:**
  * UniCC: `backend/src/routes/calendar.ts` (Lines 40–180)
  * AmazeCC: `src/app/api/calendar/route.ts` (Lines 40–170)
* **Upstream Target:** `POST https://vtopcc.vit.ac.in/vtop/processViewCalendar`
* **Input Parameters:** `{ cookies, authorizedID, csrf, semesterId }`
* **Parsing Mechanism:**
  * Iterates sequentially over 5 months for `01` semesters (July–Nov), 5 months for `05` (Dec–Apr), or 3 months for summer.
  * Form payload: `semesterSubId={semesterId}&month={month}&_csrf={csrf}`
  * Cheerio parses table rows for day number, event description, and color styling.
* **Output Structure:** Array of months with list of dates having events: `{ month: string, events: [{ date: number, event: string, type: string }] }`
* **Critical Flaw:**
  * **Omission of Uneventful Dates:** UniCC's `parseCalendar()` drops all calendar dates that do not contain an event text. It does not provide a complete semester day-by-day calendar.
  * **No Personal Exam Mapping:** The academic calendar provides general institute schedules (e.g. "Instructional Day", "Holiday"), but does NOT include student-specific CAT/FAT dates or course slots.
* **Verification Status:** **Confirmed from archived code. UNVERIFIED against live VTOP.**

---

### 3.3 LMS (Moodle) Assignments & Digital Assignments (DA)

* **Archived Source Paths:**
  * UniCC: `backend/src/routes/FetchLMSdata.ts` (Lines 30–280)
  * AmazeCC: `src/app/api/lms-data/route.ts` (Lines 30–270)
* **Upstream Target:** `POST https://lmscc.vit.ac.in/login/index.php` followed by scraping calendar view.
* **Input Parameters:** `{ username: string, pass: string }`
* **Parsing Mechanism:**
  * Submits raw credentials to Moodle login form. Extracts session cookies from 302 redirect.
  * Scrapes calendar landing HTML: `td.day.hasevent [data-region="event-item"] a[data-action="view-event"]`.
  * For each discovered event URL, performs an HTTP GET request to scrape assignment title (`h1.h2`), course code/name, due date string, and completion flag.
* **Output Structure:** Array of assignments: `{ courseCode, courseName, assignmentName, deadline, isCompleted, link }`
* **Critical Gaps & Fragility:**
  * **Truncated Coverage:** In UniCC, the block intended to fetch the next month's events is **commented out** (Lines 62–68). Only the current calendar month is retrieved.
  * **Unbounded Fan-Out:** Fires concurrent, unthrottled `Promise.all` requests for every event link and course page found, risking Moodle rate-limiting or IP bans.
  * **Raw Credential Handling:** Requires the caller to supply the raw Moodle password on every sync.
  * **State Destruction:** On every refresh, UniCC sets `hidden: false`, actively overwriting any prior user-hidden preferences.
* **Verification Status:** **Confirmed from archived code. UNVERIFIED against live LMS.**

---

### 3.4 VITOL Quizzes and Tests

* **Archived Source Paths:**
  * UniCC: `backend/src/routes/FetchVitoldata.ts` (Lines 30–290)
  * AmazeCC: `src/app/api/vitol-data/route.ts` (Lines 30–280)
* **Upstream Target:** Selected VITOL site domain (e.g. `https://vitolcc.vit.ac.in/login/index.php`) and Moodle AJAX endpoint `service.php`.
* **Input Parameters:** `{ username: string, pass: string, vitolSite: string }`
* **Parsing Mechanism:**
  * Authenticates via Moodle login form, follows redirect, extracts `sesskey`.
  * Issues AJAX request to `service.php?sesskey={sesskey}&info=core_calendar_get_calendar_monthly_view` for current and next month.
  * Follows quiz URLs and evaluates completion: `isDone = $('table.quizattemptsummary:contains("Finished")').length > 0`.
* **Missing Fields & Fragility:**
  * **Missing Due/Closing Times:** VITOL quiz events frequently only list the opening time in the calendar view; exact closing deadlines often require deep parsing of quiz intro tables, which is omitted in the archived code.
  * **Site Disambiguation:** Requires manual selection of `vitolSite`. If a student has courses across multiple VITOL instances, a single request fails to capture all events.
  * **Fragile AJAX Contract:** Hardcoded to Moodle internal AJAX API schema; changes to Moodle version or theme will break parsing.
* **Verification Status:** **Confirmed from archived code. UNVERIFIED against live VITOL.**

---

### 3.5 Login and Captcha Handling

* **Archived Source Paths:**
  * UniCC: `backend/src/routes/login/login.ts`, `backend/src/routes/login/captcha.ts`, `backend/src/routes/login/solveCaptcha.ts`, `backend/src/routes/login/bitmaps.ts`
  * AmazeCC: `src/app/api/login/route.ts`, `src/app/api/login/solveCaptcha.ts`, `src/app/api/login/bitmaps.ts`
* **Operation Flow:**
  1. Requests VTOP login page, extracts `_csrf` token and base64 captcha image.
  2. Binarizes the 200x40 pixel captcha image.
  3. Slices the image into six 25-pixel character blocks.
  4. Compares blocks against hardcoded digit/letter bitmaps (`bitmaps.ts`) to compute the closest match string.
  5. POSTs credentials + solved string to `/vtop/login`.
  6. Captures session cookies (`JSESSIONID`), redirects to `/vtop/open/page`, and extracts `authorizedID` and new `_csrf`.
* **Critical Flaws & Compliance Violations:**
  * **Violation of Autonomous Tooling & Institutional Rules:** Automated OCR/bitmap captcha solving actively circumvents university access controls.
  * **Extreme Fragility:** Any font, distortion, noise, or sizing change to VTOP's captcha breaks the bitmap solver completely.
  * **Short Session Lifetime:** VTOP sessions invalidate after ~20–30 minutes of inactivity. Background unattended sync cannot reuse an expired session without re-executing login.
* **Verification Status:** **Confirmed from archived code. UNVERIFIED against live VTOP.**

---

### 3.6 Notifications & Reminders

* **Archived Source Paths:**
  * UniCC: `backend/src/routes/notifications/subscribe.ts`, `backend/src/routes/notifications/config.ts`, `src/app/sw.ts`
  * AmazeCC: `src/app/api/cron/reminders/route.ts`, `src/app/api/admin/push/route.ts`
* **Operation Flow:**
  * Web Push based on `web-push` library with VAPID keys.
  * AmazeCC runs a cron endpoint (`/api/cron/reminders`) that queries PostgreSQL for push subscriptions where `vitol_reminder_time` matches current IST time (+/- 6 minutes) and fires notifications.
* **Security & Design Anti-Patterns:**
  * **Unauthenticated Cron Endpoint:** In AmazeCC, `/api/cron/reminders` lacks any bearer secret or webhook signature check; anyone on the public internet can trigger bulk push notifications.
  * **No Deduplication Engine:** No idempotency key or delivery status tracking. Duplicate cron runs trigger duplicate notifications.
  * **Hardcoded Content:** Notifications lack field-level diffs (e.g. "Seat changed from X to Y").
* **Verification Status:** **Confirmed from archived code.**

---

## 4. Code Disposition & Licensing Strategy

| Component / File | Archived Origin | License Status | Recommendation | Engineering Justification |
|---|---|---|---|---|
| Captcha Solver (`solveCaptcha.ts`, `bitmaps.ts`) | Both | UniCC: MIT / Amaze: None | **REJECT / AVOID** | Bypassing CAPTCHA violates security rules and institutional terms. Fragile, high maintenance, and architecturally unacceptable. |
| VTOP Client (`VTOPClient.ts`) | Both | UniCC: MIT / Amaze: None | **REWRITE** | Existing clients hardcode `rejectUnauthorized: false` (disabling TLS). Must rewrite with strict TLS, proper timeouts, and connection pooling. |
| Exam Table Parser (`schedule.ts`) | UniCC | MIT | **ADAPT with DEFENSIVE WRAPPER** | Table column logic can serve as an initial parser heuristic, but must be rewritten with schema validation (Zod), flexible column finding, and error isolation. |
| Moodle Scrapers (`FetchLMSdata`, `FetchVitoldata`) | UniCC | MIT | **REWRITE** | Unbounded concurrency, raw password dependency, and commented-out months make existing code unfit for production. Prefer authorized Moodle WebService API where feasible. |
| Database Models & Migrations | AmazeCC | No License | **REJECT / AVOID** | Unlicensed code. Our schema must be independently authored based on canonical event modeling. |
| CabShare, File Locker, QBank | Both | Mixed | **OUT OF SCOPE** | Unrelated to core Exam Tracker MVP. Excluded to avoid bloat and critical vulnerabilities present in those modules. |

---

## 5. Security Anti-Patterns Discovered in Archived Repositories

1. **Disabled TLS Certificate Verification:**
   * Found in: AmazeCC `src/lib/eventHubAuth.ts`, `src/lib/clients/VTOPClient.ts`; UniCC `backend/src/lib/clients/VTOPClient.ts`, `LMSClient.ts`, `VitolClient.ts`.
   * Mechanism: Sets `process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'` and `new https.Agent({ rejectUnauthorized: false })`.
   * Impact: Completely removes protection against Man-in-the-Middle (MitM) attacks. Passwords and session cookies transit unverified networks in clear compromise risk.
2. **Plaintext University Credentials in Browser Storage:**
   * Found in: UniCC `src/components/custom/Main.tsx` (`localStorage.setItem("IDs", ...)`).
   * Impact: Any XSS or malicious browser extension can exfiltrate student university credentials.
3. **Missing Endpoint Authorization:**
   * Found in: AmazeCC `/api/admin/cabshare/trips`, `/api/admin/faculty-directories`, `/api/cron/reminders`; UniCC `/api/files/:userID`, `/stats`.
   * Impact: Unauthenticated users can read sensitive PII, delete trips, trigger notifications, or inspect server analytics.
4. **Caller-Supplied Identity Without Verification (IDOR):**
   * Found in: AmazeCC CabShare endpoints accepting registration numbers in query/body without cross-referencing auth token.
   * Impact: Horizontal privilege escalation allowing students to manipulate peers' bookings.
5. **SSRF via Server-Side Proxy:**
   * Found in: AmazeCC `/api/events/download/route.ts` accepting arbitrary `url` parameters and fetching them with server cookies.
   * Impact: Server-Side Request Forgery against internal cloud metadata or network services.
