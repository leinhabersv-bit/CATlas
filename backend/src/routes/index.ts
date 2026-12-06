export * from './status.js';
export * from './auth.js';
export * from './login/login.js';
export * from './workspace.js';
export * from './calendar.js';
export * from './sync.js';
export * from './FetchLMSdata.js';
export * from './FetchVitoldata.js';
export * from './sources.js';
export * from './notifications.js';
export * from './classrooms.js';
export * from './examPush.js';

import { statusRoutes } from './status.js';
import { authRoutes } from './auth.js';
import { loginRoutes } from './login/login.js';
import { workspaceRoutes } from './workspace.js';
import { calendarRoutes } from './calendar.js';
import { syncRoutes } from './sync.js';
import { fetchLmsDataRoutes } from './FetchLMSdata.js';
import { fetchVitolDataRoutes } from './FetchVitoldata.js';
import { sourceRoutes } from './sources.js';
import { notificationRoutes } from './notifications.js';
import { classroomRoutes } from './classrooms.js';
import { examPushRoutes } from './examPush.js';

export const backendRoutes = {
  status: statusRoutes,
  auth: authRoutes,
  login: loginRoutes,
  workspace: workspaceRoutes,
  calendar: calendarRoutes,
  sync: syncRoutes,
  fetchLmsData: fetchLmsDataRoutes,
  fetchVitolData: fetchVitolDataRoutes,
  sources: sourceRoutes,
  notifications: notificationRoutes,
  classrooms: classroomRoutes,
  examPush: examPushRoutes,
} as const;
