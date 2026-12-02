# CATalyst VTOP repair verification

Verification date: 21 November 2026, Asia/Kolkata.
Scope: VTOP authentication, personal semester/course ownership, official exam ingestion, existing calendar, and regression/security repairs. Stage 3 was not started. Nothing was deployed. Global agent settings were not modified.

## Status

Real VTOP authentication and protected-resource access were demonstrated through attended private login. The user confirmed wrong-password rejection and successful correct-password login. No password, CAPTCHA answer, or university cookie was requested in chat.

The personal timetable guard was also live-confirmed in Sources: the semester automatically resolved to regular Fall Semester 2026-27, and the registration verification message appeared. The general examination dropdown was not used as an authority for student enrollment.

An independent comparison against the official authenticated VTOP response found 14 source rows, 14 stored rows, 0 missing records, 0 field mismatches, and 0 unsupported rows. Thirteen source rows had dates; one was an undated placeholder. Before the final date-window request, all 14 rows were observed in Agenda. An identical repeat sync processed 14 rows with 0 additions, 0 updates, 14 unchanged records, and 0 additional notifications.

The user confirmed the filtered calendar matches the requested view. A browser check after the final UI correction confirmed four cards: one upcoming card with normal styling and three past cards with grayscale styling in a separate Recent past exams section. The user subsequently confirmed the final corrections work perfectly. This is user-confirmed final presentation; the earlier independent official-response comparison remains the aggregate field verification evidence.

The requested final visibility policy is implemented and regression-tested: upcoming exams plus the previous calendar month, in Asia/Kolkata. Older exams and undated placeholders are hidden from the active event API, calendar, updates, and notifications; stored history is retained. For the previously verified source snapshot on this verification date, the verified active count is 4: 1 upcoming and 3 recent past. Nine older dated rows and one undated placeholder are excluded.

## Root causes and resulting behavior

1. Build entry and development proxy: Vite lacked a root index.html, and the development proxy rewrote Host while the API checked Origin. Added the actual React entry and preserved the browser Host through the local proxy. The old public HTML mock is not a server fallback.
2. Login correctness: the UI still trimmed passwords and erased failure messages during CAPTCHA refresh. Passwords now reach VTOP exactly as entered, are cleared after submission, and rejection messages remain visible. Genuine student forms and their CSRF tokens are required. CAPTCHA remains user-assisted.
3. Session continuity and authorization: the initial repair still needed complete cookie/CSRF continuity for resource requests, browser-bound login attempts, cache prevention, and expiry cleanup. Upstream cookie rotation is carried through sequential requests. University tokens stay in server memory. App session cookies are fresh and HttpOnly; unauthenticated reads and cross-origin writes fail closed. Client-supplied student IDs cannot choose another owner's records.
4. Wrong default semester: the general exam dropdown's first entry was an Industry semester. VTOP returned only the selection form, not a published empty schedule. The connector now reads the authenticated personal timetable semester form, intersects it with exam-form availability, and verifies registered courses/classes for the selected semester. A unique eligible semester is automatic. If VTOP leaves several eligible terms without an authoritative selection, the app requires an explicit eligible choice instead of guessing.
5. Personal course ownership: every imported examination row must match BOTH course code and class ID in the student's authenticated timetable. Prefixes are not degree filters; a common foundation course is retained only when VTOP lists the corresponding registration. Any mismatch rejects the batch.
6. Actual VTOP table format: live section labels were FAT, CAT2, CAT1, and MT. Word-boundary matching failed on CAT1/CAT2, causing identity collisions. Current rows also had an extra empty presentation cell before the seat number. Both formats are handled. Each examination type retains its own stable identity.
7. Dates and times: an undated official placeholder was incorrectly treated as a malformed dated exam. It remains distinguishable from published examinations and is hidden from the active calendar under the final user-requested policy. AM/PM is normalized without making up FN/AN hours. Exam start, end, and reporting times remain separate. Impossible dates, malformed responses, unrelated empty pages, and incomplete batches do not establish a successful empty schedule.
8. React/calendar behavior: the supplied calendar hardcoded November 2026 and a handful of days. Existing month/week/agenda controls now use actual dates, with the requested recent-history boundary. Logout, unauthorized responses, and stale asynchronous refreshes cannot repopulate a signed-out view. Past records are not shown as the next upcoming exam.
9. Final presentation correction: past examinations are excluded from Upcoming, shown separately with Past exam or Completed labels, and greyed without changing future/active styling. Published start/end times determine same-day active/completed states in India time. Hardcoded FN/AN labels and fallback slots were removed; official session metadata is carried into persistence and the existing views. Missing labels remain unpublished rather than guessed.
10. Persistence: snapshot writes are atomic, and failures are reported instead of masquerading as success. A reproduced Windows EPERM file lock during rapid replacement was repaired with a bounded retry that leaves the previous snapshot intact. Corrupt repository reads do not silently overwrite existing data.
11. Dependency security: the initial install reported two critical and one moderate development dependency advisories. Vitest was updated to the patched 4.1.12 release. The final audit reports zero vulnerabilities.

## Checks

- npm ci: PASS on the final lockfile. A repeat attempt while the development server held a Windows native DLL initially failed with EPERM; stopping the owned development processes and repeating the clean install passed.
- npm run typecheck: PASS, no TypeScript errors.
- npm test: PASS, 110 tests, 0 failures.
- npm run build: PASS, Vite frontend and TypeScript server output.
- npm run dev: PASS; API on localhost:3000 and React UI on localhost:5173.
- npm audit --audit-level=moderate: PASS, zero vulnerabilities after the dependency repair.
- Live incorrect password: user-confirmed rejection with a genuine attended CAPTCHA.
- Live correct login/protected page: PASS, demonstrated before any schedule success was claimed.
- Live personal semester and course/class registration verification: PASS before the date-window-only update.
- Independent official-response comparison: PASS, 14 rows stored, zero field mismatches.
- Live duplicate synchronization: PASS before the date-window-only update, zero duplicate additions/updates/notifications.
- Final filtered active view: PASS, 4 displayed records; 1 upcoming, 3 recent past. Past cards have grayscale(1), opacity 0.72, and a separate section.

The regression suite covers public HTTP 200 login rejection, exact passwords, student CSRF/form handling, strict HTTPS destination checks, cookie rotation/deletion, session expiry, browser challenge binding, per-user HTTP reads, ownership, notification reads, logout, semester ambiguity, registration mismatch, live-layout parsing with fully fictional values, CAT1/CAT2 identity, date/time handling, malformed/partial responses, persistence, idempotency, calendar rendering, stale state after logout, and the one-calendar-month visibility boundary.

## Remaining limits

- Application and university sessions are process-local. A backend restart requires attended login again; credentials and cookies are not persisted to avoid that restriction.
- The local JSON repository is a development store, not a transactional/encrypted production database. This repair does not claim production readiness.
- Ambiguous upstream semester availability is deliberately not guessed.
- LMS/VITOL and scheduled/unattended authentication were not live-validated or extended. Historical completion documents and synthetic demo scripts are not live evidence for those sources.
- No deployment was performed and Stage 3 remains untouched.

## Deliverable privacy

The source ZIP excludes node_modules, generated builds, local academic data, environment files, logs, temporary files, university cookies, and credentials. The committed layout fixture contains fictional course IDs, titles, class IDs, dates, times, venue, and seating values. Preliminary imports generated during repair were retained in a local private recovery copy before a corrected clean import; that copy is not packaged.

## Exact changed files

- `.gitignore`
- `docs/27_VTOP_REPAIR_VERIFICATION.md`
- `index.html`
- `package-lock.json`
- `package.json`
- `scripts/test_vtop_handshake.ts`
- `scripts/test_vtop_live_auth.ts`
- `src/adapters/normalizer.ts`
- `src/connectors/types.ts`
- `src/connectors/vtop/vtopAuth.ts`
- `src/connectors/vtop/vtopConnector.ts`
- `src/connectors/vtop/vtopParser.ts`
- `src/domain/examVisibility.ts`
- `src/domain/types.ts`
- `src/engine/changeDetector.ts`
- `src/persistence/repository.ts`
- `src/server.ts`
- `src/ui/components/ExamTicketCard.tsx`
- `src/ui/components/VtopConnectModal.tsx`
- `src/ui/context/AppContext.tsx`
- `src/ui/screens/CalendarScreen.tsx`
- `src/ui/screens/DashboardScreen.tsx`
- `src/ui/screens/ExamDetailScreen.tsx`
- `src/ui/screens/LandingScreen.tsx`
- `src/ui/screens/SourcesScreen.tsx`
- `src/ui/tokens.css`
- `src/ui/types.ts`
- `tests/auth.test.ts`
- `tests/connectors/connectors.test.ts`
- `tests/exam-visibility.test.ts`
- `tests/fixtures/vtop-current-layout.html`
- `tests/http-security.test.ts`
- `tests/ui/live-data.test.tsx`
- `tests/vtop-protocol.test.ts`
- `vite.config.ts`
