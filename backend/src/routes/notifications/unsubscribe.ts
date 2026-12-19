export const notificationsUnsubscribeRoutes = [
  '/api/v1/exam-push/device',
  '/api/exam-push/device',
] as const;

export const notificationsUnsubscribeDescriptor = {
  key: 'notifications.unsubscribe',
  method: 'POST',
  path: '/api/v1/exam-push/device',
  runtimePath: '/api/exam-push/device',
  action: 'disable',
} as const;
