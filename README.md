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
- Background sync is a **design goal**, conditional on permission and reliable unattended source authentication. Never bypass CAPTCHA, OTP, university access policies, or technical protections.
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
