/**
 * CATlas Backend Entrypoint
 * Re-exports the Express API application, background workers, and route manifest.
 */
export { app, runQueuedSync, runSyncMessage } from '../../src/server.js';
export { backendRoutes } from './routes/index.js';
