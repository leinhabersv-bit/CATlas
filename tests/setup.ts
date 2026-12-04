// Test servers only use synthetic sessions and isolated storage, even when
// Vitest is launched during a Vercel build with deployment variables present.
for (const key of [
  'VERCEL',
  'DATABASE_URL',
  'CATALYST_SESSION_KEY',
  'CATALYST_ALLOW_DAILY_SYNC',
  'CATALYST_LOCAL_WORKER',
  'CATALYST_PUSH_PUBLIC_KEY',
  'CATALYST_PUSH_PRIVATE_KEY',
  'CRON_SECRET',
]) delete process.env[key];
