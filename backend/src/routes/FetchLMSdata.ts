export const fetchLmsDataRoutes = [
  '/api/v1/sync',
  '/api/v1/assignments',
  '/api/v1/sources',
  '/api/sources/sync',
] as const;

export const fetchLmsDataDescriptor = {
  key: 'sources.lms',
  source: 'lms',
  endpoints: {
    sync: { method: 'POST', path: '/api/v1/sync', runtimePath: '/api/sources/sync' },
    assignments: { method: 'GET', path: '/api/v1/assignments' },
    status: { method: 'GET', path: '/api/v1/sources', runtimePath: '/api/sources/status' },
  },
} as const;
