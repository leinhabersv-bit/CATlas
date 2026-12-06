export const fetchVitolDataRoutes = [
  '/api/v1/sync',
  '/api/v1/quizzes',
  '/api/sources/vitol/published-accounts',
  '/api/sources/vitol/connect-published',
  '/api/sources/vitol/connect',
] as const;

export const fetchVitolDataDescriptor = {
  key: 'sources.vitol',
  source: 'vitol',
  endpoints: {
    sync: { method: 'POST', path: '/api/v1/sync', runtimePath: '/api/sources/sync' },
    quizzes: { method: 'GET', path: '/api/v1/quizzes' },
    publishedAccounts: { method: 'POST', path: '/api/sources/vitol/published-accounts' },
    connectPublished: { method: 'POST', path: '/api/sources/vitol/connect-published' },
    connect: { method: 'POST', path: '/api/sources/vitol/connect' },
  },
} as const;
