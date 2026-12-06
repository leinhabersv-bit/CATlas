export const notificationRoutes = [
  '/api/notifications',
  '/api/notifications/:id/read',
  '/api/notifications/read-all',
  '/api/notifications/planner-preference',
] as const;

export * from './notifications/config.js';
export * from './notifications/status.js';
export * from './notifications/subscribe.js';
export * from './notifications/unsubscribe.js';
export * from './notifications/test.js';
