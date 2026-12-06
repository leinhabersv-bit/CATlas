export const notificationsConfigRoutes = [
  '/api/v1/exam-push',
  '/api/v1/notifications/planner-preference',
  '/api/exam-push',
  '/api/notifications/planner-preference',
] as const;

export const notificationsConfigDescriptor = {
  key: 'notifications.config',
  endpoints: {
    examPushVapidKey: {
      method: 'GET',
      path: '/api/v1/exam-push',
      runtimePath: '/api/exam-push',
    },
    plannerPreference: {
      method: 'POST',
      path: '/api/v1/notifications/planner-preference',
      runtimePath: '/api/notifications/planner-preference',
    },
  },
} as const;
