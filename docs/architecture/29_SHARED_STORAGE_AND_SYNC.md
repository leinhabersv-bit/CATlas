# Shared storage and background sync

CATalyst runs in its existing local mode without a database URL. Set the variables below to enable PostgreSQL mode. The deployed API and worker use the same database and encryption key. Vercel mode requires both and does not fall back to the local JSON file.

| Variable | Purpose |
| --- | --- |
| DATABASE_URL | Pooled Neon PostgreSQL connection string. Use a TLS-verified connection. |
| CATALYST_SESSION_KEY | Random 32-byte key, encoded as base64. Keep the same value on all instances in an environment, separate from the database. |
| CRON_SECRET | Random secret used by Vercel to authenticate the daily route. |
| CATALYST_ALLOW_DAILY_SYNC | Set to true only after confirming VIT permits scheduled reuse of already-authenticated sessions. Students also opt in under Sources. |
| CATALYST_LOCAL_WORKER | Set to true for local PostgreSQL testing. Vercel uses the managed queue instead. |

Generate the session encryption key in a trusted local terminal with Node.js:

    node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"

Put secrets directly in local environment variables or Vercel project settings. Use a separate database and key for previews.

## Validate and migrate

1. Run npm ci, npm run typecheck, npm test, and npm run build.
2. With a disposable Neon database, set DATABASE_URL, CATALYST_SESSION_KEY and CATALYST_LOCAL_WORKER=true, then start npm run dev. The server creates the schema on first use.
3. Test initial sign-in, manual sync, duplicate submissions, disconnect, and logout. Confirm the dashboard remains usable while the job is pending. Verify LMS and VITOL matching separately from connection status.
4. To inspect the existing local snapshot without sending it anywhere, run npm run db:import. To intentionally migrate it, set the environment variables for the intended database and run npm run db:import -- --apply. The import preserves student ownership and skips existing snapshots. It leaves the original JSON in place and never imports session secrets. Use an empty target for the initial cutover.
5. On Vercel, verify the built API, private queue consumer, and PostgreSQL writes in a preview before promoting a release. Run a staged load test with fictional accounts and mock university responses. Check dashboard latency, oldest pending job, and database connection use.

## Daily behavior

Vercel Cron is configured for 18:30 UTC, which is midnight in India. Plan timing can vary. It starts a batch scheduler that enqueues eligible users. The worker uses already-connected sessions on scheduled runs. An expired or challenged source needs attended sign-in. An empty or failed sync does not erase the previous verified snapshot.

The worker claims at most four sync jobs across instances, and only one job per student can be active. Every write checks the job lease and session revision. Queue messages carry a job ID or a scheduler date. They carry no passwords, university cookies, or CAPTCHA answers.

## Rollback

Turn off CATALYST_ALLOW_DAILY_SYNC and redeploy the last compatible build if scheduled activity needs to stop. Keep the original JSON unchanged as a migration backup. Before switching local development back to JSON after writes have been made to Postgres, retain a Postgres backup or export so newer records can be recovered.
