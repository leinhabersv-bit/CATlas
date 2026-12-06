# CATalyst VTOP authentication & data isolation repair — Code handoff

**Status: STATIC REPAIR PASS ONLY. NOT LIVE VERIFIED.**

The user reported: incorrect VTOP credentials were accepted; after a stricter check CATalyst displayed `upstream authentication failed`; the calendar showed fixture content or no real exam schedule. This handoff does **not** assert that the current upstream university login protocol works.

## Implemented in the repaired source tree

1. `src/connectors/vtop/vtopAuth.ts`: better hidden-field detection for `authorizedID`/`authorizedIDX` and CSRF regardless of attribute order; preserve exact passwords (no `.trim()`); limit redirects to the genuine HTTPS VTOP hostname; inspect successful upstream login independently via a protected page; distinguish redacted timeout/TLS/redirect failures; never mark login successful on redirect alone. The actual VTOP form/request flow still needs a private live test.
2. `src/connectors/vtop/vtopConnector.ts`: do not substitute the browser's student ID for a missing upstream authorized ID; require upstream CSRF and semester selection; fail closed when semester discovery fails; report unknown HTML as a parser error, not a published empty timetable; do not treat 3xx as success; avoid misclassifying every unknown error as a network timeout; source status is not `live_synced` until actual parse success.
3. `src/connectors/vtop/vtopParser.ts`: only accept an empty schedule if the response is recognizable; reject login/error pages; avoid inventing 09:00/14:00 from `FN`/`AN` alone; avoid conflating CAT 1 and CAT 2 when source exam type is available.
4. `src/server.ts`: require an authenticated application session to read events, changes, notifications and source health; use per-application-session connector instances rather than the global university session; ignore client-supplied student IDs; reject legacy direct VTOP cookie registration; use a fresh HttpOnly session cookie; add same-origin checks; keep university authentication success separate from exam schedule sync success; persist notification read state only for the owner. No global state should be assumed user-specific.
5. `src/persistence/repository.ts`: owner-filtered read methods no longer return unowned events or another owner's record by fallback.
6. `src/ui/context/AppContext.tsx`: clear logged-out state on an unauthenticated server response; report partial login/sync results truthfully; persist read notifications via API; update misleading full-purge wording.
7. `src/ui/components/VtopConnectModal.tsx`: remove progress timers that faked backend progress; stop forcing uppercase VTOP nicknames; clear the password after submission; distinguish 'authentication succeeded but schedule fetch failed' from a completed sync.
8. `tests/repair_guards.test.ts`: add regression guards for hidden field parsing, parser fail-closed behavior, no invented exam times, and owner separation. Prior parser tests' FN/AN time expectations were updated.

## Verification completed here

- Parsed/transpiled 51 TypeScript/TSX files using the available global TypeScript compiler: **0 syntactic diagnostics**.
- Ran **7 isolated runtime assertions** against transpiled parsing and hidden-field extraction: **passed**.
- **Full `npm ci`, `npm run typecheck`, `npm test`, `npm run build`: NOT COMPLETED.** Dependency installation did not complete in this environment. Existing tests that depend on previously insecure session behavior must be updated and rerun by Codex.
- **No live VTOP authenticated test was run.** No university credentials were requested, stored or transmitted during this repair.

## Known remaining blockers / release gates

- Current VIT Chennai login, initial CSRF, student-login redirect and CAPTCHA protocol must be verified against *permitted* real upstream behavior. Do not infer that successful mocked requests prove interoperability.
- Exam schedule route and semester form require private live verification. The verified current VTOP may use different fields than the historical UniCC reference. A login success with an exam parse error must not be reported as a complete sync.
- `authorizedID` is a server-issued form value; the student's registration number is a distinct identity. Never interchange them.
- Application sessions and source connectors are still in **process memory**. Restart logs out users. The JSON academic event repository is not a secure multi-user production database; it lacks transactional concurrency and encrypted at-rest storage. This is a dev-stage implementation.
- The existing test suite has some assertions for insecure old behavior (e.g., unauthenticated `/api/events` returning HTTP 200 or expecting the shared global connector to hold a logged-in student's VTOP session). They should be corrected to validate the new security boundaries, not patched to blindly pass.
- No true standalone CATalyst identity provider is implemented; the app currently uses VTOP-assisted login for its own session.
- LMS/VITOL access is still unverified with actual student credentials/tokens. Do not claim Stage 2C complete until source-specific live tests succeed.
- Real upstream pages may have changed; the regex-based exam parser should eventually be hardened with safe, anonymized fixtures derived from observed permitted page structures.

## Reproduction & local handoff

1. Back up your current CATalyst folder or create a git branch.
2. Apply the changed files from the repair patch only after reviewing the diff; preserve any newer local work and your `data/` state.
3. Run `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, and `npm run dev` on the **local** machine where dependencies are available.
4. Inspect, fix and re-run all failing tests. Never weaken security checks just to satisfy old assertions.
5. Launch CATalyst and connect using your own VTOP login through the local UI. Do not paste a password, CAPTCHA result, or session cookie into an AI chat or a test fixture.
6. Verify that wrong credentials fail, that a genuine authenticated session accesses a protected university resource, and that an actual schedule is parsed/displayed only if published. Compare with the official VTOP page directly.
7. Report sanitized step-by-step diagnostics: challenge loaded, request attempted, upstream status class, redirect class, protected-resource confirmation, semester discovered, rows received, rows parsed, rows saved, rows rendered. Never log secret or private values.

**Stage 2C remains open until these gates pass.**
