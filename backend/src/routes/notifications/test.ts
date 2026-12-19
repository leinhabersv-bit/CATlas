export const notificationsTestRoutes = [
  '/api/v1/exam-push/device',
  '/api/exam-push/device',
] as const;

export const notificationsTestDescriptor = {
  key: 'notifications.test',
  method: 'POST',
  path: '/api/v1/exam-push/device',
  runtimePath: '/api/exam-push/device',
  action: 'test',
} as const;
