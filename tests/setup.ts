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

// Vitest exposes the same global object as window. On Node 26 its native
// Web Storage properties can shadow Happy DOM's storage. Use Happy DOM's
// in-memory Storage for each DOM test worker.
if (typeof document !== 'undefined') {
  const {Storage} = await import('happy-dom');
  Object.defineProperties(globalThis, {
    localStorage: {configurable:true,writable:true,value:new Storage()},
    sessionStorage: {configurable:true,writable:true,value:new Storage()},
  });
}
