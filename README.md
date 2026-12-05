# CATlas — Your academic deadlines, in one place

**A notification-first academic tracker for VIT Chennai.**

CATlas brings CAT/FAT exams, seating information, assignments, quizzes and academic changes into one mobile-first workspace. It is an independent student-built project, not an official university service.

## Product scope

| Capability | Scope |
| --- | --- |
| Academic calendar | Unified view of exams and coursework deadlines |
| Source synchronization | VTOP, LMS and VITOL connectors with source-specific status |
| Change detection | Preserve the last verified snapshot when an upstream request fails |
| Shared deadlines | Class-room workflows with permissions and personal notification controls |
| Persistence | Local development storage and optional PostgreSQL-backed shared deployment |

**Development status:** The repository includes an implemented React/Express application, superseding the original planning-only README. Live integration reliability, institutional permission and end-to-end deployment acceptance remain release gates. Do not interpret a successful login or an existing connector as proof of successful synchronization.

## Architecture

React · TypeScript · Vite · Express · PostgreSQL (optional) · Vitest · PWA

- `src/ui/` — application interface.
- `src/connectors/`, `src/adapters/` — source integrations and normalization.
- `src/domain/`, `src/engine/` — academic event model and processing.
- `src/persistence/` — storage.
- `src/server.ts` — Express server.
- `tests/` — regression tests.

## Run locally

```bash
npm ci
npm run dev
```

Validate the checkout:

```bash
npm run typecheck
npm test
npm run build
```

For optional shared storage and scheduled synchronization, follow [deployment and storage guidance](docs/29_SHARED_STORAGE_AND_SYNC.md). Never commit university credentials, session cookies or encryption keys.

## Engineering principles

- Keep official and class-created deadlines distinct.
- Do not erase verified records because a source times out or returns an incomplete response.
- Require student-authorized access; respect university policies and attended authentication.
- Treat unattended sync as conditional on institutional permission and session validity.

## Documentation

- [Product vision](docs/00_PRODUCT_VISION.md)
- [Stage 1 completion](docs/17_STAGE1_COMPLETION_REPORT.md)
- [Source verification and limitations](docs/28_SINGLE_LOGIN_SOURCE_VERIFICATION.md)
- [Shared storage and background sync](docs/29_SHARED_STORAGE_AND_SYNC.md)

Part of [Rithik SV's selected work](https://github.com/leinhabersv-bit).
