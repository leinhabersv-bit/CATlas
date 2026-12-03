# CATlas — Independent Exam API

CATlas is an exam, assignment and quiz tracker for VIT Chennai. Its own Express API communicates directly with VTOP, LMS and VITOL using user-authorized sessions. It does not send credentials or sessions to AmazeCC or UniCC. Mandatory personal VTOP timetable matching is enforced for new official imports. No attendance, grades or unrelated features are exposed by the new API.

## Run locally

Node.js 22 or later, then:

```bash
npm ci
npm run typecheck
npm run test:connectors
npm test
npm run build
npm run dev
```

Run only the API (with optional `.env` loaded):

```bash
npm run api:build
npm run api:start
```

Default address: `http://localhost:3000/api/v1/status`. The Vite dev frontend normally uses port 5173 and proxies `/api` to the local API. Existing clients can still use the legacy route paths.

Local default uses a local academic repository and in-memory sessions. For shared deployment configure `DATABASE_URL` and `CATALYST_SESSION_KEY` securely; see `docs/29_SHARED_STORAGE_AND_SYNC.md`. Do not use real credentials in development fixtures. No third-party connector server is needed. Queue-backed sync requires its configured worker.

See `docs/31_INDEPENDENT_API.md` for the endpoint contract, security model, tests, known limitations, and live acceptance gate. See `docs/30_CONNECTOR_RECOVERY.md` for the preceding connector repair.

---

## Historical planning README

The text below is historical; its Stage 0 freeze has been superseded by the owner's explicit implementation authorization.

# Exam Tracker — Antigravity Stage 0 Workspace

**Status:** Stage 0 / research and architecture only. **No application implementation is authorized yet.**

This is an import-ready workspace for an original VIT Chennai exam/deadline tracker. It contains the user's reference archives and the initial, grounded planning constraints. It intentionally contains no application code, dependencies, API keys or production credentials.

## Begin in Antigravity

1. Extract this ZIP outside a public Git repository, then open its `ExamTracker_Antigravity_Stage0` directory in Antigravity.
2. Select Planning mode (if offered by your installed version).
3. Open `docs/START_HERE_ANTIGRAVITY_PROMPT.md` and paste the prompt into the Antigravity agent.
4. Have the agent **read** `AGENTS.md`, all seed docs, and both reference ZIPs (or safely extract them under a temporary folder, outside app source). Inspect the eight .ts files too.
5. Review the generated architecture, feasibility and Stage 0 acceptance checklist. **Do not authorize implementation until the Stage 0 gate is satisfied.**

The `/references/` directory is ignored by Git. Don't publish or deploy those archives; they are third-party code whose reuse permissions and security posture must be assessed. The smaller TypeScript uploads duplicate files in UniCC; they are not newer implementations.

## Product in one sentence

An installable, notification-first calendar that checks VTOP, VITOL and LMS for exams, seating, CAT/FAT changes, quizzes and DA/project deadlines, and lets students share optional class-created deadlines through moderated rooms.

## Rules of truth and trust

- A source parser existing is **not** proof that live VTOP, LMS or VITOL works today. No real sign-in or external provider access has been tested here.
- Background sync is a **design goal**, conditional on permission and reliable unattended source authentication. Respect university access policies. The UniCC-derived optional image field prefill runs only during a student-initiated sign-in; interactive challenges and OTP remain official-portal-only. Verify that university policy permits prefill before production rollout.
- Distinguish last verified data from new data, and never turn an upstream fetch failure into a false cancellation.
- No real student credentials, session cookies, personal seat details or PII in prompts, code, fixtures, logs, screenshots or public repositories.
- Existing repositories contain patterns that require redesign; do not transplant their auth/security approach.

## Contents

- `AGENTS.md` — project-scoped instructions (does not change Antigravity's global skills/rules).
- `docs/00...07...` — seed product, source, event, permissions and planning documents.
- `docs/START_HERE_ANTIGRAVITY_PROMPT.md` — first task for the agent.
- `references/` — the supplied full ZIP archives, eight original .ts uploads and prior technical reviews. Treat as untrusted input.

## Stage 0 deliverable

A reviewable plan, complete reference audit, per-source authentication feasibility matrix, secure architecture, normalized event/database schemas, room permissions, notification/sync design, UI flows, roadmap, test strategy and explicit unresolved blockers. Stage 1 begins only after explicit approval.


## Recovery branch
See `RECOVERY_REPORT.md` for UniCC integration, UI/session fixes, validation limits and remaining release gates.

## Optional Microsoft Teams connector

This integration is disabled until a university-approved Microsoft Entra application is configured. See [Microsoft setup](docs/microsoft-teams.md). It never submits a student's Microsoft password. It uses delegated consent, a read-only activity view, and encrypted per-session token storage. It does not alter VTOP, LMS, VITOL, or Classrooms.
