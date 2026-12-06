# Independent CATalyst API — v1

## Implementation
The API is implemented in `src/server.ts` and the existing TypeScript connectors. The React application now calls the versioned login, workspace, logout and synchronization routes. Legacy routes remain aliases of the same handlers. There is no separate duplicate backend, no automatic CAPTCHA bypass and no hosted UniCC/AmazeCC fallback. The API uses the supplied reference implementations as design guidance; no unlicensed code was copied.

### Reference source examined
- UniCC `backend/src/routes/fetchTimeTable.ts`: authenticated timetable form and course/class/faculty columns.
- AmazeCC API `src/app/api/ffcs/route.ts`: separate exam menu and examination search.
- AmazeCC API `src/app/api/lms-data/route.ts` and `src/app/api/vitol-data/route.ts`: independent Moodle login, session tokens, calendar retrieval and individual assessment details.
- CATalyst recovery source: existing authenticated portal clients, normalized assessment storage, queue, change tracking, and strict faculty/semester matching.

### Endpoint contract
All paths below are prefixed by `/api/v1`. All private operations derive student identity from the HttpOnly app session cookie. The API is intended for same-origin clients, not public credential forwarding. JSON is the response format; responses are not cacheable. Never pass a registration number as an authorization substitute.

| Method | Path | Purpose |
|---|---|---|
| GET | /status | Public API liveness and connector configuration (not an upstream health probe) |
| GET | /login/challenge | Create attended VTOP login challenge; returns sessionId, captchaImage, expiresAt and sets challenge cookie |
| POST | /login | Submit username, password, captchaStr, sessionId, optional syncAll boolean; sets app session cookie on verified login |
| GET | /session | Session authentication state |
| POST | /logout | Revoke app session; clears cookies |
| GET | /workspace | Existing dashboard aggregate, including official events and notifications |
| GET | /semesters | Authenticated discovered semester choices and timetable verification flag |
| GET | /timetable | Verified personal course/class/faculty registrations; HTTP 409 if not verified |
| GET | /events | Visible saved official events |
| GET | /exams | VTOP events, source status, semester, freshness and last successful sync |
| GET | /assignments | LMS events with the same metadata |
| GET | /quizzes | VITOL events with the same metadata |
| GET | /sources | Source status and queue status |
| POST | /sync | Body `{ "source": "all" }` or vtop/lms/vitol; optional semesterId for all/vtop |
| GET | /sync/:id | Authenticated shared-mode job polling |
| GET | /changes | Visible event change history |

Local sync runs synchronously; shared mode returns 202 for queued work. A partial sync can return 502 along with successful outcomes and per-source failure classifications. `success` on a GET is the success of the saved-data read, not proof of fresh upstream data. Login success proves authentication, not completed synchronization. Existing VTOP CAPTCHA remains attended; extra university security checks require official portal interaction.

### Verification gate
VTOP semester discovery uses the authenticated personal semester list. A verified timetable must be present before LMS or VITOL imports; both calendar AJAX and HTML fallback paths enforce the same gate. The gate is invalidated at the beginning of a new VTOP refresh and set only after successful registration parsing. If the exam menu is unavailable but a personal semester can be selected and its timetable verified, LMS/VITOL may still sync. If the timetable itself fails, new imports are blocked. Previously verified records may remain visible with stale/degraded status. Legacy session snapshots without the new verification marker require a fresh VTOP sync.

Timetable rows are parsed with a non-script-executing DOM parser using recognized column headers; contradictory class records reject the timetable. Faculty/course matching stays conservative: ambiguous or unverified Moodle shells are excluded. No attendance data is collected for display; the timetable is used only to validate assessment ownership.

### Local commands
`npm ci`, `npm run typecheck`, `npm run test:connectors`, `npm test`, `npm run build`, `npm run dev`. API-only: `npm run api:build` and `npm run api:start` (loads optional `.env` using Node 22). For shared deployment use environment variables documented in `29_SHARED_STORAGE_AND_SYNC.md`, including `DATABASE_URL` and a securely generated `CATALYST_SESSION_KEY` (base64-encoded 32-byte key). Do not commit either value. Set `CATALYST_LOCAL_WORKER=true` only for local shared-mode worker testing.

### Verification performed in the audit environment
- TypeScript frontend/server checking and Vercel API type checking: passed.
- Server TypeScript compilation: passed.
- `scripts/connector-regression.mjs`: passed.
- `scripts/api-regression.mjs`: passed. Starts a real local HTTP server; uses synthetic HTTPS replies for VTOP login/timetable/exams and mocked Moodle transport for source data. Tests challenge binding, authenticated ownership, source filtering, stale timetable gate, versioned API endpoints, cross-origin rejection, and logout. No actual university request is made.
- Full Vite production build and Vitest suite: unavailable in the audit environment; original installed packages are Windows-specific, and the npm registry could not be reached for a clean install. The archive excludes node_modules.

### Release blockers / limitations
No live VTOP, LMS or VITOL authentication was performed. University authorization, actual response compatibility, faculty names, current semester selection, real assessment coverage, real completion indicators, server-side queue configuration and remote deployment remain unverified. The previous connector repair's bounded HTML calendar scan is partial. Existing databases may need legacy assessment-ID migration before deployment to avoid duplicates. The remaining VTOP exam and credential-page parsers use older regex-based extraction. The direct server design retains mandatory attended CAPTCHA and does not promise the automatic login experience of the other websites. The API's public status is liveness only; it does not verify database connectivity or VIT availability. No cloud deployment or infrastructure provision was performed.
