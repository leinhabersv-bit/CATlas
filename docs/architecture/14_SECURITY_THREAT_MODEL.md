# 14 — Security Threat Model and STRIDE Analysis

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Security Architecture Specification (Stage 0)  
**Methodology:** STRIDE Threat Classification + Countermeasure Audit against Reference Repositories.

---

## 1. STRIDE Threat Matrix & Countermeasure Architecture

| STRIDE Category | Threat Description | Attack Vector / Scenario | Impact | Exam Tracker Architectural Countermeasure |
|---|---|---|---|---|
| **S — Spoofing** | Student impersonation; forged academic sync requests. | An attacker submits API requests claiming another student's `registration_number` or `user_id`. | High: unauthorized access to private exam seating, schedule, and personal calendar. | **Enforced Server-Side Auth (`auth.uid()`):** Client-supplied student IDs are never trusted as authority. Every API route verifies the cryptographic JWT issued by Supabase Auth / App Auth. |
| **S — Spoofing** | Upstream VTOP/Moodle spoofing via MitM. | Attacker intercepts network traffic between scraping workers and university servers on untrusted networks. | Critical: credential interception, fake exam schedule injection. | **Strict TLS Certificate Verification:** Outlaw `rejectUnauthorized: false`. Enforce strict X.509 certificate validation, pinned CA bundles, and exact hostname allowlists. |
| **T — Tampering** | Malicious alteration of shared room deadlines. | An unauthorized member or external user edits or cancels a shared class project deadline. | Medium-High: academic confusion, missed student deadlines. | **Server-Side Room RBAC:** Event mutations require an explicit check against `room_members.role`. Only Owners and appointed Moderators can cancel or modify shared deadlines. |
| **T — Tampering** | Tampering with canonical event versions. | Scraper injection or race condition alters historical change records. | Medium: false rescheduling alerts sent to students. | **Immutable Event Versioning:** `event_versions` and `event_field_changes` tables are append-only. Versions are cryptographically hashed (`material_hash`) to guarantee data integrity. |
| **R — Repudiation** | Moderator maliciously deletes deadline and denies action. | A disgruntled student moderator cancels an exam/deadline right before submission. | Medium: lack of accountability and dispute resolution. | **Comprehensive Audit Logging:** Every room action records `created_by`, `updated_by`, exact timestamps, and previous state snapshots. |
| **I — Information Disclosure** | University password leakage via browser storage. | Malicious browser extension, XSS vulnerability, or shared lab PC reads credentials. | **Catastrophic:** Full student account takeover across VTOP, Wi-Fi, LMS, and grade records. | **Zero Plaintext Password Storage:** Completely eliminate UniCC's pattern of storing credentials in `localStorage`. Passwords are never collected or stored centrally. |
| **I — Information Disclosure** | Seating and roll number leakage on mobile lock screens. | Lock screen push notification displays student registration number and assigned seat. | Low-Medium: student privacy violation in public classrooms. | **Lock-Screen Privacy Masking:** Default push payload omits raw seat/row numbers, showing generic text. Details revealed only after authenticated app unlock. |
| **D — Denial of Service** | Scraper hammering causes university campus IP ban. | Concurrency bursts (hundreds of scraping requests at midnight) trip VTOP's WAF. | High: campus-wide IP blacklist affecting student portal access. | **Rate-Limiter & Jittered Scheduling:** Queue limits concurrency to 2 simultaneous connections per upstream host with minimum 2.5s delays and staggered 30-minute jitter. |
| **E — Elevation of Privilege** | Horizontal IDOR on student events or room files. | Changing URL parameter `event_id` or `room_id` to view or modify other students' private data. | High: unauthorized inspection or deletion of peer academic records. | **Row-Level Security (RLS) & Tenant Isolation:** Database queries enforce ownership constraints: `WHERE owner_user_id = auth.uid() OR room_id IN (SELECT room_id FROM room_members WHERE user_id = auth.uid())`. |

---

## 2. In-Depth Audit of Anti-Patterns in Archived References

### 2.1 The UniCC `localStorage` Disaster
* **Archived Anti-Pattern:** In `UniCC-main/src/components/custom/Main.tsx`, student VTOP usernames and passwords are saved directly into the browser's unencrypted `localStorage` under the key `"IDs"`.
* **Vulnerability Analysis:** `localStorage` is accessible to any JavaScript running in the document origin. A single compromised NPM dependency, cross-site scripting (XSS) flaw, or malicious browser extension can read the master university password and exfiltrate it in clear text.
* **Exam Tracker Countermeasure:** Exam Tracker has a zero-tolerance policy for client-side password storage. App authentication uses standard WebAuthn/Passkeys or secure HTTP-only session cookies.

### 2.2 Disabled TLS Verification (`rejectUnauthorized: false`)
* **Archived Anti-Pattern:**
  * UniCC: `backend/src/lib/clients/VTOPClient.ts`, `LMSClient.ts`, `VitolClient.ts`
  * AmazeCC: `src/lib/eventHubAuth.ts`
  * Both repositories explicitly set `process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'` or configure Axios/HTTPS agents with `rejectUnauthorized: false`.
* **Vulnerability Analysis:** This disables SSL/TLS certificate chain validation. Any network intermediary (e.g. airport Wi-Fi, hostel proxy, malicious DNS) can present a self-signed certificate and execute a Man-in-the-Middle attack, capturing login credentials and session cookies without error.
* **Exam Tracker Countermeasure:** Explicitly prohibited. All outbound requests use standard Node.js TLS agents with trusted system root CAs and certificate verification strictly enforced.

### 2.3 Unauthenticated Administrative Endpoints (AmazeCC)
* **Archived Anti-Pattern:** In AmazeCC, routes under `/api/admin/` (such as `faculty-directories`, `cabshare/trips`, `cabshare/hubs`) and `/api/cron/reminders` do not verify caller session tokens or bearer secrets.
* **Vulnerability Analysis:** Naming a folder `/admin/` provides zero security. Anyone sending a POST request to `/api/cron/reminders` can spam push notifications to all registered students.
* **Exam Tracker Countermeasure:** Every route is protected by mandatory authorization middleware. Background crons are triggered either internally via worker loops or authenticated via HMAC-SHA256 webhooks signed with a rotated secret.

### 2.4 Server-Side Request Forgery (SSRF)
* **Archived Anti-Pattern:** AmazeCC `/api/events/download/route.ts` accepts an unvalidated `url` string in the request body and executes a server-side fetch with authenticated cookies.
* **Vulnerability Analysis:** An attacker could supply internal cloud metadata URLs (e.g. `http://169.254.169.254/latest/meta-data/`) to extract cloud infrastructure keys or pivot into the internal network.
* **Exam Tracker Countermeasure:** SSRF protection layer: outbound HTTP clients enforce strict destination domain allowlists (`vtopcc.vit.ac.in`, `lmscc.vit.ac.in`, `vitolcc.vit.ac.in`). All other IP addresses and hostnames are rejected at the network socket layer.

---

## 3. Data Privacy, Retention, and Student Deletion Policy

1. **Minimization of Retained Data:**
   * Exam Tracker stores only the data strictly necessary for calendar tracking: course codes, exam titles, dates, times, venues, and seat allotments.
   * CGPA, marks histories, grade predictor spreadsheets, attendance logs, and personal hostel leaves are **completely excluded** from the application database.
2. **Session Ephemerality:**
   * Upstream session cookies (`JSESSIONID`) are held in worker memory only for the duration of the ingestion pipeline (~5 to 15 seconds) and immediately zeroized.
3. **Student Right to Erasure (Account Deletion):**
   * Students can trigger "Delete Account" at any time from Settings.
   * **Action:** Cascading deletion wipes:
     * User profile in `users`.
     * Upstream connection metadata in `source_accounts`.
     * Private calendar events and versions in `canonical_events`.
     * Personal preference records in `user_event_preferences`.
     * Room memberships in `room_members`.
     * Web push subscriptions in `push_subscriptions`.
   * Stored records are purged immediately; database backups expire within 14 days.
