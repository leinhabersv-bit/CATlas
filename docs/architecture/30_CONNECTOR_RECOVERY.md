# Connector recovery — timetable-required edition

## Scope
CATalyst remains an exam, assignment and quiz tracker. No attendance or grades feature was added. The explicit user instruction requires VTOP timetable matching for every imported academic assessment. Existing security boundaries and official read-only behavior are retained.

## Changes
- VTOP exam retrieval accepts only personally registered class/code pairs; partially unmatched exam batches do not erase existing records.
- LMS/VITOL require an authenticated source and verified timetable before fetching assessments; course and faculty matching precede retrieval. No course matches is an error, not an empty success. Both AJAX and HTML calendar strategies enforce course membership.
- Moodle calendar compatibility strategy scans previous/current/next month if action-event JSON is incompatible. It parses official links and examines individual activity pages for dates and completion. HTML scans are labeled partial, not exhaustive.
- Opening/closing quiz events with the same official activity ID merge; stable host/activity identities replace calendar event IDs where available. Legacy event IDs may need a migration/deduplication pass on existing databases before production rollout.
- Previously verified same-semester records remain visible after partial or failed retrieval, subject to registration/identity checks. Unknown/unmatched new items are not persisted. Expired records are no longer automatically excluded solely by deadline.
- Reuse authenticated sessions; reconnect through the VTOP-published portal account when necessary. Credentials are not forwarded to third-party APIs. No CAPTCHA bypass or TLS relaxation.
- HTML parsing uses happy-dom with script and subresource loading disabled. Dependency declared at runtime and in lockfile.

## References studied
UniCC and AmazeCC API LMS/VITOL routes and portal clients; AmazeCC API FFCS/exam extraction; AmazeCC frontend adapter architecture. Methods were adapted independently, not copied verbatim; no hosted-provider calls were introduced. This avoids relying on undocumented third-party credential handling and preserves the required timetable gate.

## Verification
On Node 22.16.0 in the audit environment, TypeScript server build and Vercel typecheck passed. `node scripts/connector-regression.mjs` passed against compiled code using fictional fixtures: missing timetable, semester mismatch, wrong faculty, unknown course, zero matches, retained verification, quiz merge, HTML host allowlist, activity dates and completion, HTML fallback gate. No live university requests were made.

The full Vite build and Vitest suite could not launch because the supplied node_modules contained Windows-native Rollup/esbuild rather than Linux-native dependencies. Existing test expectations were adjusted for stricter timetable gating and canonical activity IDs, but the entire suite remains unverified. No deployment was performed. The three-month fallback and per-source time budget are bounded heuristics, not evidence of complete semester coverage; live portal markup, course matching, completion accuracy and deployment queue behavior still require authorized validation. The strict faculty matching can still reject differently formatted teacher names, deliberately preferring a warning over an incorrect import.

## Clean installation
Use Node 22 (or newer compatible version), then `npm ci`, `npm run typecheck`, `npm run build:server`, `node scripts/connector-regression.mjs`, `npm test`, `npm run build` and `npm run dev`. For shared deployments configure DATABASE_URL and CATALYST_SESSION_KEY through the hosting environment; optional features have separate configuration in docs/29_SHARED_STORAGE_AND_SYNC.md. The local Express server reads process environment, so export values in the shell rather than assuming Vite's environment loading configures Express. Do not commit secrets. This archive deliberately excludes node_modules, environment files, Git/deployment state, real data and generated builds. Review and rotate credentials exposed in the original archive as appropriate.
