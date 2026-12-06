export const notificationsStatusRoutes = [
  '/api/v1/notifications',
  '/api/v1/notifications/:id/read',
  '/api/v1/notifications/read-all',
  '/api/v1/exam-push/device',
  '/api/notifications',
  '/api/notifications/:id/read',
  '/api/notifications/read-all',
  '/api/exam-push/device',
] as const;

export const notificationsStatusDescriptor = {
  key: 'notifications.status',
  endpoints: {
    list: {
      method: 'GET',
      path: '/api/v1/notifications',
      runtimePath: '/api/notifications',
    },
    markRead: {
      method: 'POST',
      path: '/api/v1/notifications/:id/read',
      runtimePath: '/api/notifications/:id/read',
    },
    markAllRead: {
      method: 'POST',
      path: '/api/v1/notifications/read-all',
      runtimePath: '/api/notifications/read-all',
    },
    deviceStatus: {
      method: 'POST',
      path: '/api/v1/exam-push/device',
      runtimePath: '/api/exam-push/device',
      action: 'status',
    },
  },
} as const;
