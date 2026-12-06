/**
 * CATlas Backend Entrypoint
 * Re-exports the Express API application and background workers from src/server.ts.
 */
export { app, runQueuedSync, runSyncMessage } from '../src/server.js';
