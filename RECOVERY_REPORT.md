# CATalystCC — UniCC integration and recovery pass

## Scope

This is a modified source tree based on the two supplied archives. It remains CATalystCC, an exam and seating tracker with assignments, quizzes, calendar, classrooms, reminders and notifications. UniCC's relevant code is adapted rather than its entire application being transplanted. Original archives were not modified.

## Changes

| Area | Repair | Source/reference |
|---|---|---|
| VTOP sign-in | Start with `/vtop/prelogin/setup`, retain fallback and same-host redirects, merge cookies at each step, use final form CSRF, verify protected session; use `/vtop/open/page` compatibility fallback if `/vtop/content` is unsupported. | UniCC `routes/login/captcha.ts`, `routes/login/login.ts`; CATalyst `vtopAuth.ts` |
| CAPTCHA | Port UniCC's image classifier weights and algorithm to lazily-loaded browser Canvas. Field prefill is editable, requires the student's sign-in submission, and falls back to manual entry on unsupported images. No new native Canvas dependency. | UniCC `routes/login/solveCaptcha.ts`, `bitmaps.ts`; `src/ui/uniCaptcha/` |
| Moodle | Port monthly calendar AJAX compatibility method, using the original `monthblock` arguments and info parameter; retain authenticated JSON calendar as primary and ordinary HTML as secondary fallback. Accept additional calendar layout. Improve logintoken parsing. | UniCC `FetchLMSdata.ts`, `FetchVitoldata.ts`; CATalyst `moodleClient.ts`, `assessmentHtml.ts` |
| Course matching | Accept exact faculty-name token permutations while retaining rejection of mismatched names and ambiguous shells. | `matchCourses.ts` |
| Session separation | An expired university session no longer sends a signed-in user to landing; only explicit app authentication failure ends the workspace. Transient HTTP failures show a service warning instead of pretending the browser is offline. | `App.tsx`, `AppContext.tsx` |
| Reconnection | Preserve same-student previous verified timetable and Moodle snapshots when renewing VTOP. Rotate app cookie after shared session creation; avoid unnecessary view navigation and clearing student state. | `server.ts`, `vtopConnector.ts`, `AppContext.tsx` |
| Sync | Allow connected LMS/VITOL to be requested independently when VTOP expired; if VTOP credentials are needed, request all-source recovery rather than silently syncing VTOP only. Retain verified data on partial sync and distinguish partial HTTP outcomes from total failure. | `SyncButton.tsx`, `server.ts` |
| UI | In-place reconnect banner; initial session loading state; one-row mobile navigation with More menu; animations/tutorial removed from critical path (tutorial via Help); sign-in form stays mounted on failure; assignments/quizzes separated by status; pending counters and academic overview. | `App.tsx`, `workspace.css`, `VtopConnectModal.tsx`, `PortalWork.tsx`, `DashboardScreen.tsx`, `ExamTicketCard.tsx` |

## Security and compatibility decisions

- UniCC's MIT notice is included in `third_party/UniCC-LICENSE.txt`. Its raw upstream cookie return and `rejectUnauthorized: false` transport are deliberately not adopted. CATalystCC continues to keep university cookies and CSRF server-side, use strict TLS, restrict hosts and retain personal data ownership checks.
- CAPTCHA field prefill is for the ordinary image format during student-initiated sign-in. It does not attempt interactive challenges or OTP. Code reuse permission does not establish university approval; confirm applicable university access policy before enabling production use. Classifier accuracy on real current images is not verified.
- Exam ingestion still uses CATalystCC's existing verified exam schedule parser, since both codebases use the same schedule endpoint and CATalystCC carries richer exam metadata and change history. The entire UniCC backend is not copied.
- Verified timetable snapshots are preserved on transient failures and same-account reconnection, not on explicit source disconnect or account switch. A full durable verification store independent of an app session remains a future architecture improvement. Moodle calendar fallback remains bounded to three months and is treated as partial; it must not cause false event deletions.
- Queue database schema is unchanged; a partially successful queued job still uses the existing terminal status vocabulary with a partial-result message. Local non-shared mode still performs initial sync inline.

## Validation actually performed

- Compared both source archives and inspected auth/retrieval and workspace source files.
- Transpiled all 84 TypeScript/TSX files with the installed TypeScript compiler: zero syntax diagnostics. This is not a full semantic typecheck.
- Ran three standalone course matcher assertions: exact reordered name accepted, mismatched name rejected, ambiguous shells rejected. All passed.
- Added/updated Vitest regressions for prelogin, monthly calendar request, faculty permutation, dashboard persistence on VTOP expiry, mobile navigation, and sign-in form behavior.
- `npm ci --offline --ignore-scripts --no-audit --no-fund` failed with ENOTCACHED (zod dependency); `npm ping` failed with EAI_AGAIN. Consequently the full build, typecheck, Vitest suite, browser render, deployment, and authorized live VTOP/LMS/VITOL tests were not performed. Do not treat this as production-ready or proof that all bugs are fixed.

## Release gates

1. Install dependencies (`npm ci`), then `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:connectors`. Review any old tests whose expectations intentionally encode the previous flow.
2. Verify ordinary VTOP CAPTCHA and credential rejection using an authorized student account in an approved testing context. Test interactive challenge handling, password expiry, network timeout, session expiry and repeated reconnects. Never place real credentials in fixtures or logs.
3. Compare imported exam schedules/seating, assignments and quizzes to the corresponding official pages. Test LMS and each VITOL host independently, including semester boundaries and duplicate events.
4. In browser, verify mobile/desktop layouts, More menu, keyboard navigation, login state after refresh/back, sync concurrency, expired VTOP while app session is active, actual app logout, account switching, offline schedule and notification behavior.
5. Verify deployment environment variables, shared storage and queue behavior before rollout. Do not deploy until the tests and authorized portal comparison pass.
