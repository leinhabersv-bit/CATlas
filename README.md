# CATlas

Academic exam, assignment, and quiz tracker for VIT Chennai. CATlas runs independent React PWA + Express/Vercel API that connects directly to VTOP, LMS, and VITOL using user-authorized sessions—without forwarding credentials or cookies to third-party servers.

## Features

- **VTOP Exams & Seating**: Syncs CAT/FAT exam schedules, slots, venues, seat locations, and seat numbers, with timetable verification enforced before official imports.
- **VTOP Academic Calendar**: Supports eight upstream semester tracks (`ALL`, `ALL02`, `ALL03`, `ALL05`, `ALL06`, `ALL08`, `ALL11`, `WEI`). The current interface defaults to General Semester and exposes General tracks, with Month, Week, and Agenda views.
- **LMS & VITOL Assessments**: Reads the signed-in student's personal Moodle calendar and verifies course/faculty against the VTOP timetable. Shared courses use module-level faculty evidence where published; explicit denials and known conflicting instructors are withheld. Authenticated personal-calendar quizzes and sufficiently evidenced assignments remain visible with an unverified faculty/semester label rather than disappearing when VTOP mapping is incomplete.
- **Collaborative Classrooms & Personal Planner**: Moderated class rooms for shared deadlines alongside personal reminders and events.
- **PWA Offline Shell & Push Notifications**: Vite-generated service worker (`sw.js`) caches app shell for offline schedule access and supports opt-in Web Push exam reminders approximately 24 hours before the exam. Schedule and seating changes are tracked in the in-app inbox.

*(Note: Microsoft Teams is retired and no longer active source.)*

## Directory Structure

```text
.
├── .env.example            # Environment variable template
├── api/                    # Vercel serverless entrypoint & queue workers (backend, sync-worker, exam-push-worker)
├── backend/
│   ├── src/
│   │   ├── lib/
│   │   │   ├── clients/    # VTOPClient, LMSClient, VitolClient, storage
│   │   │   ├── academicCalendar.ts
│   │   │   ├── changeDetector.ts
│   │   │   ├── examPush.ts
│   │   │   └── syncResult.ts
│   │   ├── routes/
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
│   ├── connectors/         # Direct VTOP, LMS, VITOL and shared Moodle connectors
│   ├── domain/             # Shared domain types, classroom RBAC, and exam visibility rules
│   ├── engine/             # Change detector, notification generator and exam reminder worker
│   ├── persistence/        # Local JSON & PostgreSQL repositories, session store, queue lease
│   ├── ui/                 # React 19 + Tailwind CSS v4 frontend
│   ├── pageRoute.ts        # Client/server route matching
│   └── server.ts           # Express API, sync orchestration and /api/v1 handlers
└── tests/                  # Vitest unit, connector, and UI test suites
```

## Data accuracy and operational limits

- The app session and university portal sessions have separate lifetimes. An expired upstream session may require attended CAPTCHA or reconnection. During an explicitly requested sign-in, a single automatic CAPTCHA retry uses a fresh challenge; denied credentials, rate limits and extra security checks still require user action.
- Source synchronization is on demand or opt-in background synchronization when enabled and supported by the deployment. It is not real-time publication monitoring. Assessments absent from the personal Moodle calendar can be missed.
- Temporary outages retain previously verified data. Explicit activity permission denials and shared-faculty conflicts suppress affected activities. An assessment missing from a time-bounded calendar is not proof of cancellation.
- Exact deadlines are taken from published timestamps. If fallback calendar HTML supplies only a date and the assessment page has no exact time, a successfully read assessment retains its published calendar day without an invented time. The sync is marked incomplete.
- Synthetic regressions do not prove live upstream behaviour. Validate with authorized student sessions, including shared LMS courses and restricted groups, before treating imports as authoritative.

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
| `npm run api:build` / `npm run api:start` | Compile and start API server standalone (loads `.env` if present) |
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
| `CATALYST_LOCAL_WORKER` | Set `true` to run queue worker locally against PostgreSQL |
| `CATALYST_PUSH_PUBLIC_KEY` / `CATALYST_PUSH_PRIVATE_KEY` | VAPID key pair for Web Push notifications |

## Deployment

- **Vercel** (`vercel.json`): Serves static assets from `public/dist` and routes `/api/*` to `api/backend.ts`, with queue consumers on `api/sync-worker.ts` (`catalyst-sync`) and `api/exam-push-worker.ts` (`catalyst-exam-push`), plus daily cron at `0 0 * * *` (`Asia/Kolkata`).
- **Cloudflare Pages** (`infra/cloudflare-pages/_worker.js`): Reverse proxy that enforces HTTPS, blocks cross-origin `/api/*` requests, strips forwarded headers, and proxies traffic to Vercel deployment.

### Academic push notifications

Existing exam-only subscriptions retain their original scope. Opt in to all academic notifications in Settings on each device. Reminders use previously verified, persistently saved records and do not require an active university session. New and changed assessments and reconnect notices are queued after successful sync commits; a daily sweep retries recent alerts and schedules upcoming reminders. Expired or revoked assessments are suppressed using the latest saved visibility snapshot. The lock screen receives generic text rather than student or course details. Background discovery remains once daily if enabled and a valid portal session exists; there is no guarantee of real-time retrieval. Exam alerts: 24h and 1h; assignment: 24h and 2h; quiz closing: 1h and 30min, for known published times. Enable early enough for scheduled reminders. Explicit logout/disable removes the device subscription; university expiry does not.

Per-device preferences control exams, LMS, VITOL, changed work and reconnect alerts. Optional IST quiet hours defer non-reminder alerts for up to their 24-hour freshness window; deadline reminders remain time-sensitive. Late-discovered short quizzes can receive one immediate catch-up reminder rather than two overdue messages. The daily push sweep fans out by owner. No hosting plan or paid service is changed.

Automatic sync, when enabled, now includes opt-in foreground freshness checks on opening/resuming the app, with a server-enforced per-owner 30-minute cooldown across tabs and devices. Existing closed-app daily scheduling is unchanged. Previously connected Moodle sources may renew their supported published account session via an active VTOP session; explicit disconnects, cooldowns, ambiguous/different VITOL accounts and expired VTOP authentication are not silently bypassed. Automatic jobs do not trigger CAPTCHA popups.

Closed-app freshness dispatch uses Vercel Schedules on a 30-minute cadence, selecting only users with academic notifications and automatic sync enabled. It processes at most 8 accounts per run by default (oldest check first), with a shared cooldown, four existing concurrent worker leases, and upstream rate-limit handling. It skips recent VTOP full retrieval for 4 hours in frequent jobs; the daily full sync remains. Actual per-user latency can exceed 30 minutes at scale or during provider jitter/outages. Configure CATALYST_FRESHNESS_BATCH_SIZE (1–40) only after reviewing hosting usage and portal load; CATALYST_DISABLE_FREQUENT_SYNC=true disables the scheduled dispatch without disabling reminders. The schedule never bypasses university sign-in. Prior documentation about daily-only closed-app scheduling describes the older implementation.
