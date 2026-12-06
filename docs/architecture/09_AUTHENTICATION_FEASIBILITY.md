# 09 — Authentication Feasibility and Session Recovery

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Architectural Feasibility & Threat Assessment (Stage 0)  
**Core Thesis:** Automated, unattended background synchronization at midnight IST is fundamentally constrained by upstream authentication architectures (CAPTCHA, short session TTLs, anti-bot mechanisms). This document formalizes what is source-confirmed, what is feasible, and what is currently blocked.

---

## 1. Upstream Authentication Topology Matrix

| Parameter | VTOP (Student Portal) | LMS (Moodle Academic) | VITOL (Moodle Online Courses) |
|---|---|---|---|
| **Underlying Tech** | Java / Apache Tomcat (`JSESSIONID`) | Moodle PHP Session (`MoodleSession`) | Moodle PHP Session (`MoodleSession`) |
| **Authentication Form** | Username, Password, Custom CAPTCHA string, `_csrf` | Username, Password, `logintoken` (optional depending on theme) | Username, Password, `logintoken`, multi-site selector |
| **CAPTCHA / Challenge** | **Mandatory text captcha** (40x200px 6-character bitmap image) | None by default; rate-limit delays or Cloudflare may trigger | None by default; rate-limit delays or Cloudflare may trigger |
| **Observed Session TTL** | ~20 to 30 minutes of idle inactivity | ~2 to 4 hours (configurable by admin) | ~2 to 4 hours (configurable by admin) |
| **Session Refresh Mechanism** | **None.** No refresh tokens, OAuth2, or remember-me cookies exist in web UI. | No web refresh token. (Moodle Mobile WebService token exists in core Moodle, but availability at VIT is unverified). | No web refresh token. |
| **Credential Replay Risk** | Extreme: requires storing plaintext student password + running OCR solver. | Extreme: requires storing plaintext student password on backend. | Extreme: requires storing plaintext student password on backend. |
| **Source-Backed Path** | UniCC `login.ts`, AmazeCC `/api/login/route.ts` | UniCC `FetchLMSdata.ts`, AmazeCC `/api/lms-data/route.ts` | UniCC `FetchVitoldata.ts`, AmazeCC `/api/vitol-data/route.ts` |
| **Live Feasibility Status** | **BLOCKED for unattended headless login** | **High Risk / Unverified Token Support** | **High Risk / Unverified Token Support** |

---

## 2. Deep Dive: Feasibility of Midnight IST Unattended Sync

### 2.1 The VTOP Blockade

In the archived reference projects (UniCC and AmazeCC), "syncing" VTOP data works solely because:
1. The student submits their raw VTOP registration number and password to the API endpoint.
2. The server requests the captcha image, runs a custom pixel-binarization and bitmap-distance algorithm (`solveCaptcha.ts`), and submits credentials + guessed string to VTOP.
3. If the captcha matches (which fails intermittently when noise is present), VTOP issues a session cookie (`JSESSIONID`).
4. The server uses this cookie to immediately scrape attendance, schedule, or grades, and then returns the data.

**Why this fails for Unattended Midnight Sync in Exam Tracker:**
1. **Security & Regulatory Violation:** Exam Tracker strictly adheres to Google Antigravity behavioral guidelines and basic information security standards:
   * *Rule:* Never bypass or defeat access controls, CAPTCHAs, or proof-of-work gates.
   * *Rule:* Never collect or store plaintext university passwords in an unvetted central database.
2. **Session Lifespan Incompatibility:** A student logging into Exam Tracker at 2:00 PM will have their VTOP `JSESSIONID` expire by 2:30 PM. At 00:00 IST (midnight), that session cookie is 100% dead.
3. **Impossibility of Silent Re-login:** To re-authenticate at midnight without user interaction, the backend would have to retain the student's raw password in reversible storage and programmatically solve VTOP's captcha. Both actions are hard-blocked by policy.
4. **Institutional IP Banning:** Sending automated concurrent login bursts for hundreds of students from a single cloud server or proxy pool will trigger campus WAF / IP blocks, jeopardizing student access.

**Conclusion for VTOP:** **Unattended, headless server-side re-authentication is BLOCKED.** VTOP sync must be designed around **Attended / Client-Assisted Session Sync** or official API integration.

---

### 2.2 LMS and VITOL Feasibility

LMS and VITOL use Moodle. Unlike VTOP, standard Moodle does not mandate a visual CAPTCHA on every form login.

* **Archived Approach:** Both UniCC and AmazeCC accept raw `{ username, pass }` in the POST body and perform headless HTTP form submission on every single sync cycle.
* **Why this is an Anti-Pattern:** Storing hundreds or thousands of students' university passwords on an Exam Tracker server (even AES-256 encrypted at rest) creates a catastrophic honey-pot vulnerability. A single server breach leaks campus-wide network credentials.
* **Alternative 1 — Moodle Mobile WebService Tokens (`tool_mobile`):**
  * Core Moodle provides a native token generation endpoint: `/login/token.php?username=...&password=...&service=moodle_mobile_app`.
  * If enabled on VIT's LMS/VITOL instances, the client could exchange credentials for an opaque token *once* during interactive setup, discard the password immediately, and store only the revocable token.
  * *Status:* **Requires live institutional verification in Stage 1.**
* **Alternative 2 — Client-Side Cookie Delegation:**
  * When the student uses the PWA or browser extension while logged into LMS/VITOL in another tab, the client-side agent extracts the current session token or triggers a local export to Exam Tracker without the backend ever seeing the password.
  * *Status:* **Engineering proposal for Stage 1 exploration.**

---

## 3. Safe Session Recovery & Reconnection Architecture

To ensure 100% compliance with security policies and avoid storing student passwords, Exam Tracker implements a **Decoupled Three-Tier Authentication Model**:

```
+-----------------------------------------------------------------------+
|                         EXAM TRACKER PWA                              |
|                                                                       |
|  [App Account Auth: Passkey / Supabase Auth (JWT)]                    |
|                                                                       |
|  +--------------------+  +--------------------+  +-----------------+  |
|  | VTOP Connector     |  | LMS Connector      |  | VITOL Connector |  |
|  | Status: Stale/Exp  |  | Status: Synced     |  | Status: Synced  |  |
|  +--------------------+  +--------------------+  +-----------------+  |
+-----------------------------------------------------------------------+
                                   |
         User Initiated / Interactive Session Refresh (Attended)
                                   v
+-----------------------------------------------------------------------+
|                   EXAM TRACKER BACKEND API GATEWAY                    |
|                                                                       |
|  - Validates App User JWT                                             |
|  - Accepts ephemeral, consented upstream session cookies or tokens    |
|  - Discards session immediately after ingestion                       |
|  - NEVER stores raw university passwords                              |
+-----------------------------------------------------------------------+
                                   |
        Scrapes snapshot during active session window (~20 min)
                                   v
+-----------------------------------------------------------------------+
|                 CANONICAL EVENT & VERSIONING ENGINE                   |
|                                                                       |
|  - Compares new snapshot with last verified database state            |
|  - Preserves stale verified data if session expired                   |
|  - Triggers alerts only on confirmed material changes                 |
+-----------------------------------------------------------------------+
```

### 3.1 Connector Health State Machine

Every external source connection for a student transitions through an explicit state machine:

```
        [UNLINKED]
            |
            | Student connects via interactive login
            v
        [CONNECTED / ACTIVE] <-----------------------+
            |                                        |
            | Periodic check / scrape fails with     | Interactive
            | HTTP 302 redirect to login / 401       | Reconnection
            v                                        | (Attended)
        [SESSION_EXPIRED] ---------------------------+
            |
            | No reconnect after 7 days
            v
        [STALE_DISCONNECTED]
```

1. **`CONNECTED / ACTIVE`**: Session or token is verified. Last sync succeeded.
2. **`SESSION_EXPIRED`**: Upstream returned login redirect or authentication error.
   * *System Behavior:* The last verified calendar events remain visible in the student's calendar, flagged with a visual badge: `"VTOP: Last verified 18 Nov, 14:30 (Reconnection Needed)"`.
   * *NO FALSE ALARMS:* The sync engine records `sync_status = 'auth_required'`. **It NEVER deletes, cancels, or modifies existing events.**
   * *User Action:* An actionable notification is queued: *"VTOP session expired. Tap to refresh exam seating."*
3. **`RATE_LIMITED / BACKOFF`**: Upstream returned HTTP 429 or connection throttled. Worker enters exponential backoff with jitter; no alerts sent to user.
4. **`PARSER_ERROR`**: Upstream HTML structure changed. Alert logged to system administrator; student's calendar remains untouched.

### 3.2 Reconnection Protocol (Zero-Password Design)

When a source requires reconnection:
1. The student clicks **"Reconnect VTOP"** in the Exam Tracker PWA.
2. An interactive WebView or browser modal opens directly to VTOP's official login portal.
3. The student solves the CAPTCHA and enters their credentials directly into the university page.
4. Upon successful login, the temporary session cookie is captured by the client (via secure PWA web-credential helper or browser extension) and forwarded over verified TLS to the Exam Tracker ingest worker.
5. The worker immediately executes the scheduled ingestion, stores the updated canonical events and snapshot hash, and **discards the session cookie**.
6. At no point is the student's master password received, logged, or stored by Exam Tracker servers.

---

## 4. Verification Boundary Summary

| Statement / Claim | Classification | Evidence / Source |
|---|---|---|
| VTOP requires a 6-character bitmap captcha solved via static pixel masks. | **Confirmed from Source** | UniCC `solveCaptcha.ts`, `bitmaps.ts`; AmazeCC `solveCaptcha.ts`. |
| VTOP session expires after ~20–30 minutes of idle time. | **Confirmed from Architecture & Protocol** | Standard Tomcat `JSESSIONID` container behavior observed in routes. |
| UniCC stores raw student credentials in browser `localStorage`. | **Confirmed from Source** | UniCC `src/components/custom/Main.tsx` (`IDs` key). |
| Disabling TLS (`rejectUnauthorized: false`) is present in reference scrapers. | **Confirmed from Source** | UniCC `VTOPClient.ts`; AmazeCC `eventHubAuth.ts`. |
| Unattended midnight sync can run headless without captcha solving. | **DISPROVEN / BLOCKED** | VTOP requires captcha on every login initiation. |
| Moodle Mobile WebService tokens are supported on live VIT LMS. | **Requires Live Validation** | Stage 1 discovery gate item. |
| Live VTOP DOM structure matches the 2025 archived Cheerio selectors. | **Requires Live Validation** | Unverified against live systems during Stage 0 freeze. |
