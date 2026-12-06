# CATlas Documentation Index

Documentation is organized into four folders:

## 1. [`architecture/`](architecture/)
System design, source audits, security threat model, storage/sync specs, API contract, and reliability notes.
- `00_PRODUCT_VISION.md` – `07_STAGE0_GATE_AND_ROADMAP.md`: Seed product vision, requirements, sync risks, event model, room RBAC, architecture decisions, and roadmap.
- `08_VERIFIED_SOURCE_AUDIT.md` – `16_OPEN_QUESTIONS_AND_GATE.md`: Verified source audit, auth feasibility, ERD, change detection, notifications, UI/UX plan, STRIDE threat model, Stage 1 plan, and gate checklist.
- `29_SHARED_STORAGE_AND_SYNC.md`: PostgreSQL (`DATABASE_URL`), encrypted session storage (`CATALYST_SESSION_KEY`), queue-backed sync, and daily cron behavior.
- `30_CONNECTOR_RECOVERY.md`: Connector recovery with mandatory VTOP timetable verification.
- `31_INDEPENDENT_API.md`: `/api/v1` endpoint contract, verification gate, and security boundaries.
- `32_PRODUCTION_RELIABILITY.md`: Production reliability review.
- `microsoft-teams.md`: Notes on the retired Microsoft Teams connector.

## 2. [`design/`](design/)
Visual direction, design system tokens, screen mockups, and frontend implementation plan.
- `18_DESIGN_SYSTEM_AND_DIRECTIONS.md`
- `19_ALL_12_SCREENS_HIGH_FIDELITY_MOCKUPS.md`
- `20_DESIGN_REVIEW_AND_FRONTEND_PLAN.md`

## 3. [`reports/`](reports/)
Stage completion reports, repair verification logs, and recovery/change summaries.
- `17_STAGE1_COMPLETION_REPORT.md`
- `21_STAGE2B_COMPLETION_REPORT.md`, `22_STAGE2B_ACCEPTANCE_REPORT.md`
- `23_STAGE2C_COMPLETION_REPORT.md`, `24_STAGE3_FEASIBILITY_REPORT.md`
- `25_VTOP_REPAIR_HANDOFF.md`, `27_VTOP_REPAIR_VERIFICATION.md`, `28_SINGLE_LOGIN_SOURCE_VERIFICATION.md`
- `CATLAS_CHANGE_REPORT.md`
- `RECOVERY_REPORT.md`

## 4. [`prompts/`](prompts/)
Historical agent execution and bootstrap prompts kept for reference.
- `26_CODEX_EXECUTION_PROMPT.md`
- `START_HERE_ANTIGRAVITY_PROMPT.md`
