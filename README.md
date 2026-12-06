# CATlas

Academic exam, assignment, and quiz tracker for VIT Chennai. CATlas runs an independent React PWA + Express/Vercel API that connects directly to VTOP, LMS, and VITOL using user-authorized sessions—without forwarding credentials or cookies to third-party servers.

## Features

- **VTOP Exams & Seating**: Syncs CAT/FAT exam schedules, slots, venues, seat locations, and seat numbers, with timetable verification enforced before official imports.
- **8-Track VTOP Academic Calendar**: Syncs VTOP academic calendar events across all 8 semester tracks (`ALL`, `ALL02`, `ALL03`, `ALL05`, `ALL06`, `ALL08`, `ALL11`, `WEI`) with Month, Week, and Agenda views.
- **LMS & VITOL Assessments**: Imports Moodle assignments and VITOL quizzes using conservative course/faculty matching against the student's verified VTOP timetable.
- **Collaborative Classrooms & Personal Planner**: Moderated class rooms for shared deadlines alongside personal reminders and events.
- **PWA Offline Shell & Push Notifications**: Vite-generated service worker (`sw.js`) caches the app shell for offline schedule access and supports Web Push alerts for schedule/seating changes.

*(Note: Microsoft Teams is retired and no longer an active source.)*

## Directory Structure

```text
.
├── .env.example            # Environment variable template
├── api/                    # Vercel serverless entrypoint & queue workers (backend, sync-worker, exam-push-worker)
├── backend/
│   ├── src/
│   │   ├── lib/
│   │   │   ├── clients/    # VTOPClient, LMSClient, VitolClient, MicrosoftClient, storage
│   │   │   ├── academicCalendar.ts
│   │   │   ├── changeDetector.ts
│   │   │   ├── examPush.ts
│   │   │   └── syncResult.ts
│   │   ├── routes/
│   │   │   ├── login/      # Attended-CAPTCHA VTOP auth route exports (login.ts)
│   │   │   ├── notifications/ # Push & notification route descriptors (config, status, subscribe, unsubscribe, test)
│   │   │   └── *.ts        # Modular route descriptors (status, auth, workspace, calendar, sync, FetchLMSdata, FetchVitoldata, sources, classrooms, examPush, notifications, index)
│   │   ├── types/
│   │   │   ├── data/       # Domain & connector type exports (calendar, classrooms, exams, lms, login, notifications, sync, vitol)
│   │   │   └── *.ts        # Aggregated domain & connector TypeScript contracts
│   │   └── server.ts       # Backend Express entrypoint & route manifest re-export
│   └── tsconfig.json       # Backend TypeScript configuration
├── infra/
│   └── cloudflare-pages/   # Cloudflare Pages reverse proxy worker (_worker.js)
├── pwa/                    # Static PWA assets (manifest.webmanifest, icons/, catlas-intro.html)
├── public/                 # Built frontend output (public/dist) and fallback index.html
├── scripts/
│   ├── api-regression.mjs          # HTTP API regression suite
│   ├── connector-regression.mjs    # VTOP/Moodle connector regression suite
│   ├── import-repository.ts        # Local JSON-to-PostgreSQL migration helper
│   └── offline-worker.js           # Service worker template compiled by Vite
├── src/
│   ├── adapters/           # Upstream-to-canonical event normalizers
│   ├── connectors/         # Direct VTOP, LMS, VITOL, Moodle, and legacy Microsoft connectors
│   ├── domain/             # Shared domain types, classroom RBAC, and exam visibility rules
│   ├── engine/             # Sync orchestrator, change detector, and notification generator
│   ├── persistence/        # Local JSON & PostgreSQL repositories, session store, queue lease
│   ├── ui/                 # React 19 + Tailwind CSS v4 frontend
│   ├── pageRoute.ts        # Client/server route matching
│   └── server.ts           # Express API server & /api/v1 handlers
└── tests/                  # Vitest unit, connector, and UI test suites
```

## Getting Started

Requires **Node.js 22+**.

```bash
npm ci
npm run dev
```

- Frontend dev server: `http://127.0.0.1:5173` (proxies `/api` to `http://localhost:3000`)
- API status endpoint: `http://localhost:3000/api/v1/status`

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Run Express API (`tsx watch`) and Vite dev server concurrently |
| `npm run dev:server` / `npm run dev:ui` | Run API or Vite frontend individually |
| `npm run typecheck` | Run TypeScript checks for `tsconfig.json` and `tsconfig.vercel.json` |
| `npm test` | Run Vitest unit and UI tests |
| `npm run test:connectors` | Build server and run `connector-regression.mjs` + `api-regression.mjs` |
| `npm run build` | Build frontend (`public/dist/`) and compile server (`dist/`) |
| `npm run api:build` / `npm run api:start` | Compile and start the API server standalone (loads `.env` if present) |
| `npm run db:import` | Inspect or migrate local repository JSON into PostgreSQL |

## Environment Variables

Copy `.env.example` to `.env` when configuring PostgreSQL or Web Push. Local development defaults to file-backed/in-memory storage without external services. For shared PostgreSQL deployment and push notifications:

| Variable | Purpose |
| --- | --- |
| `PORT` | Local API server port (default `3000`) |
| `DATABASE_URL` | Pooled PostgreSQL connection string (required in Vercel/shared mode) |
| `CATALYST_SESSION_KEY` | Base64-encoded 32-byte key for encrypting persisted sessions |
| `CRON_SECRET` | Secret authenticating Vercel's `/api/internal/daily-sync` cron route |
| `CATALYST_ALLOW_DAILY_SYNC` | Set `true` to enable scheduled daily background sync |
| `CATALYST_LOCAL_WORKER` | Set `true` to run the queue worker locally against PostgreSQL |
| `CATALYST_PUSH_PUBLIC_KEY` / `CATALYST_PUSH_PRIVATE_KEY` | VAPID key pair for Web Push notifications |

## Deployment

- **Vercel** (`vercel.json`): Serves static assets from `public/dist` and routes `/api/*` to `api/backend.ts`, with queue consumers on `api/sync-worker.ts` (`catalyst-sync`) and `api/exam-push-worker.ts` (`catalyst-exam-push`), plus a daily cron at `0 0 * * *` (`Asia/Kolkata`).
- **Cloudflare Pages** (`infra/cloudflare-pages/_worker.js`): Reverse proxy that enforces HTTPS, blocks cross-origin `/api/*` requests, strips forwarded headers, and proxies traffic to the Vercel deployment.
