# CATalyst: single VTOP login, LMS and VITOL sync

Verification date: 21 November 2026, Asia/Kolkata.

## Scope and status

The user confirmed the final VTOP view works, then requested LMS/VITOL connection, a password eye icon, and a home Sync chooser. VTOP remains the only sign-in form. No deployment, background scheduling, notification expansion, or UI redesign is included.

Choosing LMS or VITOL sync reads its separate account details from the authenticated VTOP credentials page at `/vtop/proctor/viewStudentCredentials`. Named table columns identify username, default credentials and portal URL. LMS uses its published LMS entry. When several VITOL entries exist, the entry matching the verified academic semester is selected; unrelated special-account entries are not merged. The hostname comes from VTOP and must match the exact university allowlist. A missing, ambiguous or unsupported account fails closed.

Passwords are used for the source login only. They are not assigned to application sessions, saved, logged, or returned to the browser. Only per-user university cookies/session keys remain in process memory. An expired Moodle session receives one bounded renewal from VTOP. If VTOP has also expired, attended VTOP reconnection is required.

The home Sync button asks which source to sync: VTOP, VITOL, LMS, or All. Each source reports its own result. Failed sources preserve saved records; successful sources still apply their verified batches. Password fields have an accessible Show password / Hide password eye button and are masked by default.

## Live evidence

- VTOP authentication, wrong-password rejection, personal semester/course matching and examination data were previously demonstrated; the user confirmed the final view works perfectly. See `docs/27_VTOP_REPAIR_VERIFICATION.md` for sanitized aggregate evidence.
- VTOP's real credentials table was read privately. The current-semester VITOL portal was discovered from its published URL without asking the user for a portal link.
- A direct live protocol check authenticated LMS and retrieved **3 personal assignment records**. The current-semester VITOL account authenticated and returned **0 matching quiz action events** in a recognized personal calendar response. No username, password, session key, or academic record values were emitted.
- That direct check exercised the verified older-Moodle identity fallback while validating it. The permanent implementation and home Sync-to-calendar flow still require the final attended retry after the server update. Direct protocol results are not presented as final browser acceptance.

## Root causes repaired

1. The supplied LMS hostname `lmscc.vit.ac.in` returned DNS ENOTFOUND. The published Chennai LMS hostname is `lms.vit.ac.in`.
2. VITOL reconnect previously sent a fabricated cookie. Both sources now authenticate through real university forms, cookie continuity and protected-page verification.
3. VTOP, LMS and VITOL do not share the same account password. The initial reuse attempt was removed. Separate source credentials and URLs now come from VTOP's authenticated credentials page.
4. These Moodle versions omit `M.cfg.userId`. The fallback requires one same-host personal profile ID, a current session key, and an authenticated logout link carrying that key. Ambiguous IDs or missing proof fail.
5. The public VTOP entry page is insufficient authentication proof. The independent check now uses `/vtop/content` and requires that page's own authorizedID and CSRF values.
6. Old connectors could accept unsuccessful parser results. The live path now requires recognized personal calendar JSON, including a verified empty array when applicable. Unknown HTML, partial responses and pagination failures do not become successful empty calendars.
7. Invented VITOL dates and fallback course codes were removed. Published clocks stay distinct; missing values remain unpublished or UNKNOWN.
8. Source IDs derive from official Moodle event IDs; VITOL IDs also include the portal hostname. The existing calendar uses the India date for deadlines crossing UTC midnight.
9. The development server listened only on IPv6 localhost. It now binds to `127.0.0.1:5173` with strictPort. The page and proxied session API were checked for HTTP 200.

## Checks

- `npm run typecheck`: PASS.
- `npm test`: PASS, **134 tests, 0 failures** on the latest protocol, HTTP security, persistence and UI suite.
- `npm run build`: PASS, Vite client and TypeScript server output.
- `npm audit --audit-level=moderate`: PASS, **0 vulnerabilities**.
- `npm run dev`: running locally; no deployment.
- Final home Sync acceptance and saved/rendered counts: pending attended retry.

Synthetic tests cover exact passwords, cookie rotation, protected-resource verification, public HTTP 200 rejection, CAPTCHA fail-closed behavior, exact hosts/TLS, identity changes, expiry, malformed responses, verified empty calendars, pagination/repeats, isolation, disconnect during pending login, private VTOP account selection, host validation, ownership, duplicate sync, the home chooser, password visibility, and India-date rendering. Fixtures contain fictional values only.

## Limits

- Live retrieval covers personal calendar action events: LMS assignment due events and current-semester VITOL quiz open/close/due events. It does not claim a complete assignment archive, grading/submission state, or unpublished assessment details.
- Other special-purpose VITOL credential entries are not merged into the current-semester account.
- The request budget is ten pages of fifty calendar events per sync. An unrecognized, incomplete or over-budget response fails without applying a batch.
- University sessions expire; restart or expiry can require attended VTOP sign-in again. No CAPTCHA/OTP bypass or unattended authentication was added.
- The JSON repository remains a local development store. The source archive excludes academic data, credentials, cookies, environment files, logs, generated builds and dependencies.

## Primary references

- [Chennai credentials endpoint source](https://github.com/SugeethJSA/amazecc-api/blob/bcaafe1404ff5c60a7bc578b8e5114e5cc57f335/src/app/api/credentials/route.ts): used to locate the read-only route, then independently verified against authenticated VTOP.
- [Official Chennai credentials guide](https://chennai.vit.ac.in/files/Fresher%20Login-Step%20by%20Step%20info.pdf): identifies My Info / Your Credentials. Only workflow and table structure were used.
- [Moodle calendar API source](https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/calendar/externallib.php): authenticated personal calendar action events and pagination.
- [Moodle login source](https://github.com/moodle/moodle/blob/MOODLE_405_STABLE/login/index.php): form tokens, session-cookie verification and failure handling.

Public source code and synthetic tests do not establish live account access; live observations above are identified separately.

## Exact changed files

- `.gitignore`
- `docs/27_VTOP_REPAIR_VERIFICATION.md`
- `docs/28_SINGLE_LOGIN_SOURCE_VERIFICATION.md`
- `index.html`
- `package-lock.json`
- `package.json`
- `scripts/test_vtop_handshake.ts`
- `scripts/test_vtop_live_auth.ts`
- `src/adapters/normalizer.ts`
- `src/connectors/lms/lmsConnector.ts`
- `src/connectors/lms/lmsParser.ts`
- `src/connectors/moodle/moodleClient.ts`
- `src/connectors/moodle/moodleConnector.ts`
- `src/connectors/types.ts`
- `src/connectors/vitol/vitolConnector.ts`
- `src/connectors/vitol/vitolParser.ts`
- `src/connectors/vtop/vtopAuth.ts`
- `src/connectors/vtop/vtopConnector.ts`
- `src/connectors/vtop/vtopParser.ts`
- `src/connectors/vtop/vtopPortalCredentials.ts`
- `src/domain/examVisibility.ts`
- `src/domain/types.ts`
- `src/engine/changeDetector.ts`
- `src/persistence/repository.ts`
- `src/server.ts`
- `src/ui/App.tsx`
- `src/ui/components/ExamTicketCard.tsx`
- `src/ui/components/PasswordInput.tsx`
- `src/ui/components/SyncButton.tsx`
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
- `tests/moodle-protocol.test.ts`
- `tests/ui/live-data.test.tsx`
- `tests/vtop-portal-credentials.test.ts`
- `tests/vtop-protocol.test.ts`
- `vite.config.ts`
