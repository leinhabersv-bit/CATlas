export const notificationsSubscribeRoutes = [
  '/api/v1/exam-push',
  '/api/exam-push',
] as const;

export const notificationsSubscribeDescriptor = {
  key: 'notifications.subscribe',
  method: 'POST',
  path: '/api/v1/exam-push',
  runtimePath: '/api/exam-push',
} as const;
