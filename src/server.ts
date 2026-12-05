import express, { Request, Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AcademicEventRepository } from './persistence/repository.js';
import { NotificationGenerator } from './engine/notificationGenerator.js';
import { ChangeDetector, SyncOutcome } from './engine/changeDetector.js';
import { VtopConnector } from './connectors/vtop/vtopConnector.js';
import { LmsConnector } from './connectors/lms/lmsConnector.js';
import { VitolConnector } from './connectors/vitol/vitolConnector.js';
import {MoodleError} from './connectors/moodle/moodleClient.js';
import {PortalCredentialError} from './connectors/vtop/vtopPortalCredentials.js';
import { initVtopSession, authenticateVtop, sessionMap } from './connectors/vtop/vtopAuth.js';
import { isVisibleOfficialExam } from './domain/examVisibility.js';
import { plannerAlerts } from './domain/plannerAlerts.js';
import type { ClassroomSnapshot } from './domain/classrooms.js';
import { sharedStorage, sessionKey } from './persistence/sharedStorage.js';
import { ClassroomError, ClassroomStorage } from './persistence/classroomStorage.js';
import type { SharedStorage, SyncJob, SyncSource } from './persistence/sharedStorage.js';
import type { VtopSessionState } from './connectors/vtop/vtopAuth.js';
import type { CanonicalEvent } from './domain/types.js';
import { send } from '@vercel/queue';
import { pushKeys, queueExamPushSweep, queueExamPushTest, runExamPush, scheduleExamPush, validExamSubscription, validPushEndpoint } from './engine/examPush.js';
import {readPageRoute} from './pageRoute.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

export const repository = new AcademicEventRepository(
  process.env.NODE_ENV === 'test' || process.env.DATABASE_URL || process.env.VERCEL === '1'
    ? null : path.join(rootDir, 'data', 'repository_state.json')
);
export const notificationGenerator = new NotificationGenerator(repository);
export const detector = new ChangeDetector(repository, notificationGenerator);
const localClassrooms = new ClassroomStorage(undefined,
  process.env.NODE_ENV === 'test' || process.env.DATABASE_URL || process.env.VERCEL === '1'
    ? undefined : path.join(rootDir, 'data', 'classrooms.json'));

export const vtopConnector = new VtopConnector();
export const lmsConnector = new LmsConnector();
export const vitolConnector = new VitolConnector();

function isPayloadTooLarge(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { status?: number; statusCode?: number; type?: string; name?: string };
  return record.status === 413 || record.statusCode === 413 ||
    record.type === 'entity.too.large' || record.name === 'PayloadTooLargeError';
}

const secureCookie = () => (process.env.NODE_ENV === 'production' || process.env.VERCEL === '1') ? '; Secure' : '';

const app = express();
if (process.env.VERCEL === '1' || process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.use(express.json());
app.use((err: unknown, req: Request, res: Response, next: express.NextFunction) => {
  if (isPayloadTooLarge(err)) {
    return res.status(413).json({ success: false, error: 'PAYLOAD_TOO_LARGE', message: 'Request payload is too large.' });
  }
  if (err instanceof SyntaxError && 'status' in err && (err as { status: number }).status === 400) {
    return res.status(400).json({ success: false, error: 'Malformed JSON payload' });
  }
  next(err as Error);
});
app.use(express.static(path.join(rootDir, 'public', 'dist')));

// --- Application Session Management ---
export interface AppUser {
  id: string;
  studentId: string;
  name: string;
  vtopConnected: boolean;
}

export interface AppSession {
  token: string;
  user: AppUser;
  createdAt: number;
  revision?: number;
  vitolSessionSemester?: string;
  connectors?: {
    vtop: VtopConnector;
    lms: LmsConnector;
    vitol: VitolConnector;
  };
}

export const appSessions = new Map<string, AppSession>();

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
setInterval(() => {
  for (const [token, session] of appSessions) {
    if (Date.now() - session.createdAt >= SESSION_TTL_MS) {
      Object.values(getConnectors(session)).forEach(c => c.clearSession());
      appSessions.delete(token);
    }
  }
}, 60_000).unref();

function parseCookie(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const entry of (cookieHeader || '').split(';')) {
    const equalsAt = entry.indexOf('=');
    if (equalsAt <= 0) continue;
    const key = entry.slice(0, equalsAt).trim();
    try { cookies[key] = decodeURIComponent(entry.slice(equalsAt + 1).trim()); }
    catch { /* Treat invalid cookie encoding as unauthenticated. */ }
  }
  return cookies;
}

export function getSession(req: Request): AppSession | undefined {
  // Only an HttpOnly application cookie can authenticate browser API requests.
  // Do not accept a caller-supplied bearer/x-session header as an alternative.
  const token = parseCookie(req.headers.cookie).catalyst_session;
  if (!token) return undefined;
  const session = appSessions.get(token);
  if (!session) return undefined;
  if (Date.now() - session.createdAt >= SESSION_TTL_MS) {
    Object.values(getConnectors(session)).forEach(c => c.clearSession());
    appSessions.delete(token);
    return undefined;
  }
  return session;
}

async function loadSession(req: Request) {
  const store = sharedStorage();
  if (!store) return getSession(req);
  const token = parseCookie(req.headers.cookie).catalyst_session;
  if (!token) return undefined;
  const saved = await store.readSession<SessionSnapshot>(sessionKey(token));
  return saved ? restoreSession(token, saved.state, saved.revision) : undefined;
}

async function requireSession(req: Request, res: Response): Promise<AppSession | null> {
  const session = await loadSession(req);
  if (!session) {
    res.status(401).json({ success: false, error: 'AUTH_REQUIRED', message: 'Sign in to CATalystCC first.' });
    return null;
  }
  return session;
}

function getConnectors(session: AppSession) {
  if (!session.connectors) {
    session.connectors = {
      vtop: new VtopConnector(),
      lms: new LmsConnector(),
      vitol: new VitolConnector(),
    };
  }
  return session.connectors;
}

function saveSession(session: AppSession) {
  const c = getConnectors(session);
  return {user:session.user, createdAt:session.createdAt, vitolSessionSemester:session.vitolSessionSemester,
    vtop:c.vtop.exportState(), lms:c.lms.exportState(), vitol:c.vitol.exportState()};
}

type SessionSnapshot = ReturnType<typeof saveSession>;
function restoreSession(token:string, snapshot:SessionSnapshot, revision:number): AppSession {
  const session: AppSession = {token, user:snapshot.user, createdAt:snapshot.createdAt,
    vitolSessionSemester:snapshot.vitolSessionSemester, revision};
  const connectors = getConnectors(session);
  connectors.vtop.restoreState(snapshot.vtop);
  connectors.lms.restoreState(snapshot.lms);
  connectors.vitol.restoreState(snapshot.vitol);
  return session;
}

function studentRepository(session: AppSession) {
  return sharedStorage()?.getRepository(session.user.studentId) ?? repository;
}

function classroomSnapshot(session: AppSession) {
  return (sharedStorage()?.classrooms ?? localClassrooms).snapshot(session.user.studentId);
}

function plannerInbox(session: AppSession, data: AcademicEventRepository, snapshot?: ClassroomSnapshot) {
  const owner = session.user.studentId;
  return snapshot && data.plannerAlertsEnabled(owner) ? plannerAlerts(snapshot,owner,data.plannerReadIds(owner)) : [];
}

async function visibleNotifications(session: AppSession, data: AcademicEventRepository, visibleIds: Set<string>) {
  const stored = data.getAllNotifications(session.user.studentId).filter(item=>!item.eventId || visibleIds.has(item.eventId));
  if (!data.plannerAlertsEnabled(session.user.studentId)) return stored;
  const generated = plannerInbox(session,data,await classroomSnapshot(session));
  return [...stored,...generated].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}

function personalSourceStatus(session: AppSession, data = repository, events = visibleEvents(session,data)) {
  const c = getConnectors(session);
  const vtop = c.vtop.getStatusReport();
  const inView = events.filter(e=>e.origin==='vtop');
  return {
    vtop: {...vtop, visibleExamCount:inView.length, visibleSeatingCount:inView.filter(e=>e.seatNo).length},
    lms: moodleStatus(c.lms.getStatusReport(), vtop.semesterId),
    vitol: moodleStatus(c.vitol.getStatusReport(), vtop.semesterId),
  };
}

function moodleStatus(report: ReturnType<LmsConnector['getStatusReport']>, semesterId?: string) {
  if (!report.semesterId || report.semesterId === semesterId) return report;
  return {...report, status: report.isConfigured ? 'connected' : 'unconfigured', matchedCourses: undefined, itemsDetected: 0};
}

function visibleEvents(session: AppSession, data = repository) {
  const connectors = getConnectors(session);
  const semester = connectors.vtop.getStatusReport().semesterId;
  const vitol = connectors.vitol.getStatusReport();
  const now = Date.now();
  return data.getAllEvents(session.user.studentId).filter(event => {
    if (!isVisibleOfficialExam(event)) return false;
    if (event.origin === 'vtop') return !semester || event.semesterId === semester;
    if (event.origin !== 'lms' && event.origin !== 'vitol') return true;
    if (!semester || event.semesterId !== semester) return false;
    if (event.origin === 'lms') {
      return Date.parse(event.dueAt ?? '') >= now && connectors.lms.hasVerifiedAssignment(event.sourceEventId, semester);
    }
    return vitol.semesterId !== semester || !vitol.matchedCourses ||
      vitol.matchedCourses.some(course => course.classId === event.classId);
  });
}

function personalHealth(session: AppSession, data = repository, reports = personalSourceStatus(session,data)) {
  const health: Record<string, object> = {};
  for (const [source, report] of Object.entries(reports)) {
    health[source] = {
      source,
      status: report.status === 'live_synced' ? 'synced' :
        report.status === 'connected' ? 'connected' :
        report.status === 'auth_required' ? 'auth_required' : 'error',
      lastAttemptAt: report.lastAttemptAt || '',
      lastSuccessfulSyncAt: report.lastSuccessfulSyncAt,
      lastErrorMessage: report.lastErrorMessage,
      itemsDetected: report.itemsDetected,
      itemsChanged: 0,
      itemsUnaltered: 0,
    };
  }
  return health;
}

// Same-origin defense in depth for cookie-authenticated modifying endpoints.
app.use('/api', (req: Request, res: Response, next: express.NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({success:false,error:'CROSS_ORIGIN_DENIED'});
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) return next();
  const origin = req.get('origin');
  const host = req.get('host');
  if (origin && host) {
    try {
      const originUrl = new URL(origin);
      const requestHostname = host.split(':')[0];
      const isLocalDev = process.env.VERCEL !== '1' && process.env.NODE_ENV !== 'production' &&
        (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1') &&
        (requestHostname === 'localhost' || requestHostname === '127.0.0.1');
      const forwardedProto = process.env.TRUST_PROXY !== '0'
        ? req.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
        : undefined;
      const effectiveProtocol =
        req.protocol === 'https' || (forwardedProto === 'https' && originUrl.protocol === 'https:')
          ? 'https:'
          : `${req.protocol}:`;
      if ((originUrl.host !== host && !isLocalDev) || originUrl.protocol !== effectiveProtocol) {
        return res.status(403).json({ success: false, error: 'CROSS_ORIGIN_DENIED' });
      }
    } catch {
      return res.status(403).json({ success: false, error: 'INVALID_ORIGIN' });
    }
  }
  next();
});

function handleAsync(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: express.NextFunction) => {
    const pending = handler(req,res);
    pending.catch(next);
    return pending;
  };
}

// --- REST Endpoints ---

// 0. Deprecated Direct Password Login (Enforce VTOP-First Authentication)
app.post('/api/auth/login', (_req: Request, res: Response) => {
  return res.status(400).json({
    success: false,
    error: 'DEPRECATED_LOGIN',
    message: 'Direct password login is disabled. Use VTOP authentication at /api/sources/vtop/login.',
  });
});

app.get('/api/auth/session', handleAsync(async (req: Request, res: Response) => {
  const session = await loadSession(req);
  if (!session) return res.json({ authenticated: false, user: null });
  session.user.vtopConnected = !!getConnectors(session).vtop.getSession();
  return res.json({ authenticated: true, user: session.user });
}));

const logout = handleAsync(async (req: Request, res: Response) => {
  const {catalyst_session: token, catalyst_login: challenge} = parseCookie(req.headers.cookie);
  const store = sharedStorage();
  if (token) {
    if (store) {
      if (validPushEndpoint(req.body?.pushEndpoint)) {
        const session=await loadSession(req);
        if (session) await store.deleteExamPush(session.user.studentId,sessionKey(req.body.pushEndpoint));
      }
      await store.deleteSession(sessionKey(token));
    }
    else {
      const session = appSessions.get(token);
      if (session) {
        Object.values(getConnectors(session)).forEach(connector => connector.clearSession());
        appSessions.delete(token);
      }
    }
  }
  if (challenge) {
    if (store) await store.removeCaptcha(challenge);
    else sessionMap.delete(challenge);
  }
  const secure = secureCookie();
  res.setHeader('Set-Cookie', [
    `catalyst_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    `catalyst_login=; Path=/api/sources/vtop; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
  ]);
  res.json({ success: true, message: 'Logged out successfully' });
});
// The VTOP path receives the challenge cookie. Keep the original route for older clients.
app.post('/api/sources/vtop/logout', logout);
app.post('/api/auth/logout', logout);

app.get('/api/workspace', handleAsync(async (req: Request, res: Response) => {
  if (process.env.VERCEL === '1') {
    const started = performance.now();
    res.once('finish', () => {
      if (res.statusCode>=500 || (res.statusCode===200 && Math.random()<0.1)) {
        console.info(JSON.stringify({event:'workspace_response',status:res.statusCode,durationMs:Math.round(performance.now()-started)}));
      }
    });
  }
  const store = sharedStorage();
  const token = parseCookie(req.headers.cookie).catalyst_session;
  const saved = store && token ? await store.readWorkspace<SessionSnapshot>(sessionKey(token)) : undefined;
  const session = store
    ? saved && restoreSession(token,saved.state,saved.revision)
    : getSession(req);
  if (!session) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});

  const data = saved?.repository ?? repository;
  const events = visibleEvents(session,data);
  const visibleIds = new Set(events.map(event=>event.id));
  const statusReports = personalSourceStatus(session,data,events);
  res.json({
    user:{...session.user,vtopConnected:statusReports.vtop.isConfigured},
    expiresAt:saved?.expiresAt ?? session.createdAt + SESSION_TTL_MS,
    events, statusReports, health:personalHealth(session,data,statusReports),
    changes:data.getAllFieldChanges().filter(change=>visibleIds.has(change.eventId)),
    notifications:await visibleNotifications(session,data,visibleIds),
    plannerAlertsEnabled:data.plannerAlertsEnabled(session.user.studentId),
    syncJob:saved?.job,
    dailySync:{available:!!store && dailyAllowed(),enabled:saved?.dailyEnabled ?? false},
  });
}));

app.get('/api/events', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const data = await studentRepository(session);
  const events = visibleEvents(session, data);
  res.json({ success: true, count: events.length, events, health: personalHealth(session, data) });
}));

app.get('/api/updates', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const data = await studentRepository(session);
  const visibleIds = new Set(visibleEvents(session,data).map(event=>event.id));
  const changes = data.getAllFieldChanges().filter(change=>visibleIds.has(change.eventId));
  res.json({ success: true, count: changes.length, changes });
}));

app.get('/api/notifications', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const data = await studentRepository(session);
  const visibleIds = new Set(visibleEvents(session,data).map(event=>event.id));
  const notifications = await visibleNotifications(session,data,visibleIds);
  res.json({ success: true, count: notifications.length, notifications });
}));

app.post('/api/notifications/:id/read', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const id = req.params.id;
  if (typeof id !== 'string') return res.status(404).json({success:false,error:'NOT_FOUND'});
  const snapshot = id.startsWith('planner-') ? await classroomSnapshot(session) : undefined;
  const mark = (data:AcademicEventRepository) => {
    if (snapshot) {
      const alert = plannerInbox(session,data,snapshot).find(item=>item.id===id);
      if (!alert) return false;
      data.markPlannerAlertsRead(session.user.studentId,[alert.id]);
      return true;
    }
    const notification = data.getAllNotifications(session.user.studentId).find(item => item.id === id);
    return !!notification && data.markNotificationRead(notification.id);
  };
  const store = sharedStorage();
  const marked = store ? await store.mutateRepository(session.user.studentId,mark) : mark(repository);
  if (!marked) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
  return res.json({ success: true });
}));

app.post('/api/notifications/read-all', handleAsync(async (req, res) => {
  const session = await requireSession(req,res);
  if (!session) return;
  const store = sharedStorage();
  const prefs = await studentRepository(session);
  const snapshot = prefs.plannerAlertsEnabled(session.user.studentId) ? await classroomSnapshot(session) : undefined;
  const mark = (data: AcademicEventRepository) => {
    const plannerIds = plannerInbox(session,data,snapshot).map(item=>item.id);
    data.markPlannerAlertsRead(session.user.studentId,plannerIds);
    const ids = data.markAllNotificationsRead(session.user.studentId);
    return [...ids,...plannerIds];
  };
  const ids = store ? await store.mutateRepository(session.user.studentId,mark) : mark(repository);
  res.json({success:true,ids});
}));

app.post('/api/notifications/planner-preference', handleAsync(async (req,res) => {
  const session = await requireSession(req,res);
  if (!session) return;
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') return res.status(400).json({success:false,error:'INVALID_PREFERENCE'});
  const store = sharedStorage();
  const save = (data: AcademicEventRepository) => data.setPlannerAlerts(session.user.studentId,enabled);
  if (store) await store.mutateRepository(session.user.studentId,save);
  else save(repository);
  res.json({enabled});
}));

app.get('/api/health', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  res.json({ success: true, health: personalHealth(session,await studentRepository(session)) });
}));

// 5. Source Connectors Endpoints

// 5.1 Real VTOP Captcha Flow
app.get('/api/sources/vtop/captcha', handleAsync(async (req: Request, res: Response) => {
  try {
    const previous = parseCookie(req.headers.cookie).catalyst_login;
    const store = sharedStorage();
    if (previous) {
      if (store) await store.removeCaptcha(previous);
      else sessionMap.delete(previous);
    }
    const initData = await initVtopSession(store?.putCaptcha.bind(store));
    res.setHeader('Set-Cookie', `catalyst_login=${initData.sessionId}; Path=/api/sources/vtop; HttpOnly; SameSite=Strict; Max-Age=600${secureCookie()}`);
    res.json({
      success: true,
      sessionId: initData.sessionId,
      captchaImage: initData.captchaImage,
      expiresAt: initData.expiresAt,
    });
  } catch (err: unknown) {
    const code = err instanceof Error ? /VTOP_[A-Z_]+/.exec(err.message)?.[0] : undefined;
    const interactive = code === 'VTOP_INTERACTIVE_CHALLENGE_UNSUPPORTED';
    if (process.env.VERCEL === '1') console.info(JSON.stringify({event:'vtop_sign_in_failed',
      stage:'captcha',reason:interactive?'VTOP_INTERACTIVE_CHALLENGE':'CAPTCHA_UNAVAILABLE'}));
    res.status(502).json({
      success: false,
      error: interactive ? 'VTOP_INTERACTIVE_CHALLENGE' : 'VTOP_UNREACHABLE',
      message: interactive
        ? 'VTOP requires a security check on the official VTOP portal. CATalystCC could not start a sign-in session.'
        : 'Could not load the VTOP CAPTCHA. Try refreshing it.',
    });
  }
}));

// 5.2 Real VTOP Login & Ingest
app.post('/api/sources/vtop/login', handleAsync(async (req: Request, res: Response) => {
  const { sessionId, username, password, captchaStr, syncAll = false } = req.body || {};
  if (![sessionId, username, password, captchaStr].every((v) => typeof v === 'string' && v.length > 0)) {
    return res.status(400).json({ success: false, error: 'MISSING_FIELDS' });
  }
  if ([sessionId, username, password, captchaStr].some((v) => v.length > 512)) {
    return res.status(400).json({ success: false, error: 'INPUT_TOO_LONG' });
  }
  if (typeof syncAll !== 'boolean') return res.status(400).json({success:false,error:'INVALID_SOURCE'});
  if (parseCookie(req.headers.cookie).catalyst_login !== sessionId) {
    return res.status(403).json({success:false,error:'LOGIN_CHALLENGE_MISMATCH',message:'Load a fresh CAPTCHA in this browser.'});
  }

  const store = sharedStorage();
  delete req.body.password;
  const authRes = await authenticateVtop(sessionId, username, password, captchaStr,
    store ? id => store.takeCaptcha<VtopSessionState>(id) : undefined);
  if (!authRes.success || !authRes.cookies || !authRes.authorizedID || !authRes.studentId || !authRes.csrf) {
    const error=authRes.error || 'AUTH_RESPONSE_UNRECOGNIZED';
    if (process.env.VERCEL === '1') console.info(JSON.stringify({event:'vtop_sign_in_failed',stage:'verification',reason:error}));
    const status=error==='VTOP_INTERACTIVE_CHALLENGE' ? 409 : error==='UPSTREAM_TIMEOUT' ? 504 :
      ['UPSTREAM_ERROR','UPSTREAM_REDIRECT_REJECTED','TLS_VERIFICATION_ERROR','PROTECTED_RESOURCE_REJECTED','AUTH_RESPONSE_UNRECOGNIZED'].includes(error) ? 502 : 401;
    return res.status(status).json({
      success: false,
      error,
      message: authRes.message || 'VTOP did not verify your student login.',
    });
  }

  // A fresh authenticated application session replaces any prior browser session.
  const previous = store ? undefined : getSession(req);
  if (previous) {
    Object.values(getConnectors(previous)).forEach((c) => c.clearSession());
    appSessions.delete(previous.token);
  }
  const studentId = authRes.studentId;
  const token = crypto.randomBytes(32).toString('hex');
  const user: AppUser = {
    id: `user_${studentId.toLowerCase()}`,
    studentId,
    name: authRes.studentName || 'VTOP Student',
    vtopConnected: true,
  };
  const session: AppSession = { token, user, createdAt: Date.now() };
  if (!store) appSessions.set(token, session);
  const connector = getConnectors(session).vtop;
  connector.setSession({
    source: 'vtop',
    cookies: authRes.cookies,
    authorizedId: authRes.authorizedID, // Server-issued upstream form field, NOT student ID
    csrfToken: authRes.csrf,
    createdAt: new Date().toISOString(),
  });
  const secure = secureCookie();
  res.setHeader('Set-Cookie', [
    `catalyst_session=${token}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${SESSION_TTL_MS / 1000}`,
    `catalyst_login=; Path=/api/sources/vtop; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
  ]);

  if (store) {
    const oldToken = parseCookie(req.headers.cookie).catalyst_session;
    const key = sessionKey(token);
    await store.createSession(key, studentId, saveSession(session), session.createdAt + SESSION_TTL_MS,
      oldToken ? sessionKey(oldToken) : undefined);
    const job = await store.reserveJob(studentId,key,syncAll ? 'all' : 'vtop').catch(()=>{
      console.warn('Could not reserve exam sync after verified VTOP sign-in.');
      return undefined;
    });
    const queued = job && await enqueue(job);
    return res.json({success:true, protectedResourceVerified:true, user, studentName:authRes.studentName,
      report:connector.getStatusReport(),
      syncJob:queued ? publicJob(job) : undefined,
      message:queued ? (syncAll ? 'Signed in to VTOP. Syncing all sources next.' : 'VTOP sign-in verified. Exam sync is queued.')
        : 'VTOP sign-in verified. Use Sync to try again.'});
  }

  if (syncAll) {
    const result = await performSync(session,'all',undefined,()=>appSessions.get(token)===session,
      (source,events,partial,failed,errorMessage,scope)=>{detector.processBatch(source,events,partial,!!failed,errorMessage,scope);});
    if (!result || appSessions.get(token)!==session) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
    const events = visibleEvents(session);
    const statusReports = personalSourceStatus(session,repository,events);
    const syncSuccess = Object.keys(result.failures).length===0;
    return res.json({success:true,protectedResourceVerified:true,user,studentName:authRes.studentName,
      syncSuccess, events, report:statusReports.vtop, statusReports, health:personalHealth(session,repository,statusReports),
      message:syncSuccess ? 'All sources synced.' : syncFailureMessage(session,result)});
  }

  // Exam-fetch failure is not login failure, and login success is not sync success.
  const syncResult=await connector.sync({studentId});
  if (appSessions.get(token) !== session) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
  if (syncResult.success) {
    detector.processBatch('vtop', syncResult.normalizedEvents, syncResult.isPartial, false, undefined, {
      ownerUserId: studentId,
      semesterId: connector.getStatusReport().semesterId,
    });
  } else {
    detector.processBatch('vtop', [], false, true, syncResult.errorMessage);
  }
  const events = visibleEvents(session);
  return res.json({
    success: true,
    syncSuccess: syncResult.success && !syncResult.isPartial,
    protectedResourceVerified: true,
    retrievedCount: syncResult.items.length,
    message: syncResult.success && !syncResult.isPartial
      ? 'VTOP authentication verified; exam schedule synchronized.'
      : `VTOP authentication verified, but exam schedule retrieval failed: ${syncResult.errorMessage || 'Unknown upstream response'}`,
    user,
    studentName: authRes.studentName,
    events,
    report: personalSourceStatus(session).vtop,
    health: personalHealth(session).vtop,
    statusReports:personalSourceStatus(session),
    syncError: syncResult.success ? undefined : syncResult.errorClassification,
  });
}));

const queueTopic = 'catalyst-sync';
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const dailyAllowed = () => process.env.CATALYST_ALLOW_DAILY_SYNC === 'true';
const publicJob = (job: SyncJob) => ({id:job.id, source:job.source, status:job.status, message:job.message});
const connectToSync = 'Sign in to VTOP to sync your sources. Saved exams are still available.';

export class SyncWorkerBusyError extends Error {
  constructor() {
    super('Sync worker is busy.');
    this.name = 'SyncWorkerBusyError';
  }
}

function syncFailureMessage(session:AppSession, result:{successes:number; failures:Record<string,string>}) {
  const entries = Object.entries(result.failures);
  const needsVtop = !getConnectors(session).vtop.getSession() && entries.every(([source, code]) =>
    source === 'vtop' ? (code === 'AUTH_EXPIRED' || code === 'CAPTCHA_REQUIRED')
      : (code === 'AUTH_EXPIRED' || code === 'INVALID_CONFIG'));
  if (needsVtop) return connectToSync;
  const prefix = result.successes ? 'Some sources synced. ' : '';
  if (entries.length > 1) return prefix + 'Check Sources for sync details.';
  const [source,code] = entries[0]!;
  const report = getConnectors(session)[source as Exclude<SyncSource,'all'>].getStatusReport();
  return prefix + (report.lastErrorMessage || `${source.toUpperCase()} sync failed (${code}).`);
}

async function enqueue(job: SyncJob) {
  if (job.status !== 'queued' || job.dispatched_at) return true;
  let dispatched = false;
  try {
    if (process.env.VERCEL === '1') await send(queueTopic, {id:job.id}, {idempotencyKey:job.id});
    else if (process.env.CATALYST_LOCAL_WORKER !== 'true') {
      await sharedStorage()?.releaseQueuedJob(job.id).catch(()=>{});
      return false;
    }
    else scheduleLocalJob(job.id);
    dispatched = true;
    await sharedStorage()?.markDispatched(job.id);
    return true;
  } catch {
    if (!dispatched) await sharedStorage()?.releaseQueuedJob(job.id).catch(()=>{});
    return false;
  }
}

// Local-only worker for testing the shared mode without the Vercel delivery service.
const localPending = new Set<string>();
function scheduleLocalJob(id: string) {
  if (localPending.has(id)) return;
  localPending.add(id);
  const run = async () => {
    try { await runQueuedSync({id}); localPending.delete(id); }
    catch { setTimeout(run, 1500).unref(); }
  };
  setImmediate(() => void run());
}

type SyncAccept = (
  source: Exclude<SyncSource, 'all'>,
  events: CanonicalEvent[],
  partial: boolean,
  failed?: boolean,
  errorMessage?: string,
  scope?: { ownerUserId?: string; semesterId?: string }
) => void;

async function performSync(session:AppSession, source:SyncSource, semesterId:string|undefined,
  stillAuthorized:()=>boolean|Promise<boolean>, accept:SyncAccept,
  existingSessionsOnly = false) {
  const connectors = getConnectors(session);
  const targetSources = source === 'all' ? (['vtop', 'lms', 'vitol'] as const) : ([source] as Array<'vtop' | 'lms' | 'vitol'>);
  const failures: Record<string, string> = {};
  let successes = 0;
  for (const key of targetSources) {
    if (!await stillAuthorized()) return;
    let result;
    let timetableSemester: string | undefined;
    try {
      const timetable = key === 'vtop' ? undefined : connectors.vtop.getVerifiedTimetable();
      timetableSemester = timetable?.semesterId;
      if (existingSessionsOnly && !connectors[key].getSession()) {
        failures[key] = 'AUTH_EXPIRED';
        const message = 'Sign in again to sync this source.';
        if (key !== 'vtop') connectors[key].recordFailure('AUTH_EXPIRED', message);
        accept(key, [], false, true, message);
        continue;
      }
      if (key !== 'vtop' && !timetable) {
        if (source === 'all' && !connectors.vtop.getSession()) break;
        throw new PortalCredentialError('INVALID_CONFIG', 'Verify your VTOP timetable first. Choose your semester in Sources if VTOP lists more than one.');
      }
      if (key === 'vitol' && session.vitolSessionSemester !== timetable?.semesterId) connectors.vitol.clearSession();
      const prepared=key==='vtop' || !!connectors[key].getSession();
      const connectFromVtop=async(source:'lms'|'vitol')=>{
        const account=await connectors.vtop.fetchPortalAccount(source);
        if(!await stillAuthorized())throw new PortalCredentialError('AUTH_EXPIRED','Application session expired.');
        await connectors[source].authenticatePublished(account);
        if (source === 'vitol') session.vitolSessionSemester = timetable?.semesterId;
      };
      if(key!=='vtop' && !prepared) {
        if (existingSessionsOnly) {
          failures[key] = 'AUTH_EXPIRED';
          const message = 'Reconnect this portal to sync it again.';
          connectors[key].recordFailure('AUTH_EXPIRED', message);
          accept(key, [], false, true, message);
          continue;
        }
        await connectFromVtop(key);
      }
      result=await connectors[key].sync({studentId:session.user.studentId,semesterId,timetable});
      // Renew an expired Moodle session once from VTOP; never retain its password.
      if(!existingSessionsOnly && key!=='vtop' && prepared && !result.success && result.errorClassification==='AUTH_EXPIRED'){
        await connectFromVtop(key);
        result=await connectors[key].sync({studentId:session.user.studentId,timetable});
      }
      if (timetable && connectors.vtop.getVerifiedTimetable()?.semesterId !== timetable.semesterId) {
        throw new PortalCredentialError('INVALID_CONFIG', 'The VTOP semester changed during sync. Run this source again.');
      }
    }catch(error){
      if(!await stillAuthorized())return;
      const known=error instanceof MoodleError || error instanceof PortalCredentialError;
      const code=known?error.code:'PARSER_ERROR';
      const message=known?error.message:'University connection could not be verified.';
      if(key!=='vtop')connectors[key].recordFailure(code as import('./connectors/types.js').ConnectorErrorCode,message);
      accept(key, [], false, true, message);
      failures[key]=code;continue;
    }
    if (!await stillAuthorized()) return;
    if (!result.success) {
      failures[key] = result.errorClassification || 'SYNC_FAILED';
      accept(key, [], false, true, result.errorMessage);
      continue;
    }
    accept(key, result.normalizedEvents, result.isPartial, false, undefined, {
      ownerUserId: session.user.studentId,
      semesterId: connectors[key].getStatusReport().semesterId ?? timetableSemester,
    });
    if (result.isPartial) failures[key] = 'PARTIAL';
    else successes++;
  }
  return {successes,failures};
}

export async function runQueuedSync(payload: unknown) {
  const id = (payload as {id?:unknown} | null)?.id;
  if (typeof id !== 'string' || !idPattern.test(id)) return;
  const store = sharedStorage();
  if (!store) return;
  const job = await store.claimJob(id);
  if (job === 'busy') throw new SyncWorkerBusyError();
  if (!job) return;
  let requeue;
  try {
    requeue = await syncClaimedJob(store,job);
  } catch (error) {
    const retry = job.attempts < 3;
    // Release only this worker's lease. If storage is still down, the lease expires on its own.
    await store.finishJob(job,retry ? 'queued' : 'failed',
      retry ? 'CATalystCC was temporarily unavailable. Retrying.' : 'CATalystCC could not finish sync. Try again.'
    ).catch(()=>{});
    throw error;
  }
  if (requeue) throw new Error('University portal temporarily unavailable.');
}

async function syncClaimedJob(store: SharedStorage, job: SyncJob) {
  const saved = await store.readSession<SessionSnapshot>(job.session_id);
  if (!saved || saved.state.user.studentId !== job.owner) {
    await store.finishJob(job,'auth_required','Sign in again to sync.');
    return;
  }
  if (job.daily_day && (!dailyAllowed() || !await store.dailyEnabled(job.owner))) {
    await store.finishJob(job,'failed','Daily sync is turned off.');
    return;
  }
  const session = restoreSession('',saved.state,saved.revision);
  const accepted: Array<{
    source:Exclude<SyncSource,'all'>; events:CanonicalEvent[]; partial:boolean;
    failed?:boolean; errorMessage?:string; scope?:{ownerUserId?:string; semesterId?:string};
  }> = [];
  const syncStarted = performance.now();
  const result = await performSync(session,job.source,job.semester ?? undefined,
    ()=>store.isSessionCurrent(job.session_id,saved.revision),
    (source,events,partial,failed,errorMessage,scope)=>accepted.push({source,events,partial,failed,errorMessage,scope}),!!job.daily_day);
  if (process.env.VERCEL === '1') {
    console.info(JSON.stringify({
      event:'sync_attempt', source:job.source, queueWaitMs:job.queueWaitMs,
      durationMs:Math.round(performance.now()-syncStarted),
      failures:result?.failures ?? {}, sessionChanged:!result,
    }));
  }
  if (!result) {
    await store.finishJob(job,'auth_required','The session changed during sync. Sign in or sync again.');
    return;
  }
  const codes = Object.values(result.failures);
  const authRequired = codes.length > 0 && codes.every(code=>code === 'AUTH_EXPIRED' || code === 'CAPTCHA_REQUIRED');
  const retry = !result.successes && codes.length > 0 && job.attempts < 3 &&
    codes.every(code=>['RATE_LIMITED','NETWORK_TIMEOUT','UPSTREAM_5XX'].includes(code));
  const status = retry ? 'queued' : authRequired ? 'auth_required' : codes.length ? 'failed' : 'succeeded';
  const message = retry ? 'University portal temporarily unavailable. Retrying.' :
    codes.length ? syncFailureMessage(session,result) :
    'Verified source sync completed for ' + job.source.toUpperCase() + '.';
  const finished = await store.finishJob(job,status,message,{
    revision:saved.revision,session:saveSession(session),
    edit:data=>{
      const changeDetector = new ChangeDetector(data,new NotificationGenerator(data));
      for (const item of accepted) changeDetector.processBatch(item.source,item.events,item.partial,!!item.failed,item.errorMessage,item.scope);
    },
  });
  if (accepted.some(item=>item.source==='vtop' && !item.failed)) {
    await scheduleExamPush(store,job.owner).catch(()=>console.warn('Exam reminders will retry scheduling in the daily sweep.'));
  }
  return finished;
}

// 5.3 Trigger on-demand sync for a source or all sources.
app.post('/api/sources/sync', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const source = req.body?.source || 'all';
  if (!['all', 'vtop', 'lms', 'vitol'].includes(source)) {
    return res.status(400).json({ success: false, error: 'INVALID_SOURCE' });
  }
  const semesterId = req.body?.semesterId;
  if (semesterId !== undefined && (source !== 'vtop' || typeof semesterId !== 'string' || !/^CH\d{8,}$/.test(semesterId))) {
    return res.status(400).json({success:false,error:'INVALID_SEMESTER'});
  }
  if (source === 'all' && !getConnectors(session).vtop.getSession()) {
    return res.status(409).json({success:false,error:'VTOP_CONNECTION_REQUIRED',message:connectToSync,
      statusReports:personalSourceStatus(session)});
  }
  const store = sharedStorage();
  if (store) {
    const job = await store.reserveJob(session.user.studentId,sessionKey(session.token),source,semesterId);
    if (!job || !await enqueue(job)) return res.status(503).json({success:false,message:'Could not queue the sync. Try again.'});
    return res.status(202).json({success:true, job:publicJob(job)});
  }
  const outcomes: Record<string, SyncOutcome> = {};
  const result = await performSync(session,source,semesterId,()=>appSessions.get(session.token)===session,
    (key,events,partial,failed,errorMessage,scope)=>{outcomes[key] = detector.processBatch(key,events,partial,!!failed,errorMessage,scope);});
  if (!result) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
  const {failures} = result;
  return res.status(Object.keys(failures).length ? 502 : 200).json({
    success: Object.keys(failures).length === 0,
    outcomes,
    failures,
    message: Object.keys(failures).length ? syncFailureMessage(session,result) : undefined,
    statusReports: personalSourceStatus(session),
    health: personalHealth(session),
  });
}));

app.get('/api/sources/sync/:id', handleAsync(async (req,res) => {
  const id = String(req.params.id);
  const store = sharedStorage();
  const token = parseCookie(req.headers.cookie).catalyst_session;
  const status = store && token ? await store.readSyncStatus(sessionKey(token), idPattern.test(id) ? id : null) : undefined;
  if (store ? !status : !getSession(req)) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
  if (!status?.job) return res.status(404).json({success:false,error:'NOT_FOUND'});
  return res.json({success:true,job:status.job});
}));

app.get('/api/sources/daily-sync', handleAsync(async (req,res) => {
  const session = await requireSession(req,res);
  if (!session) return;
  const store = sharedStorage();
  res.json({available:!!store && dailyAllowed(),enabled:store ? await store.dailyEnabled(session.user.studentId) : false});
}));

app.post('/api/sources/daily-sync', handleAsync(async (req,res) => {
  const session = await requireSession(req,res);
  if (!session) return;
  const store = sharedStorage();
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') return res.status(400).json({success:false,error:'INVALID_PREFERENCE'});
  if (!store || (enabled && !dailyAllowed())) return res.status(409).json({success:false,error:'DAILY_SYNC_UNAVAILABLE'});
  await store.setDaily(session.user.studentId,enabled);
  res.json({available:dailyAllowed(),enabled});
}));

app.get('/api/internal/daily-sync', handleAsync(async (req,res) => {
  const secret = process.env.CRON_SECRET;
  const header = req.get('authorization') || '';
  if (!secret || !crypto.timingSafeEqual(Buffer.from(sessionKey(header)),Buffer.from(sessionKey('Bearer ' + secret)))) {
    return res.status(401).end();
  }
  const store = sharedStorage();
  if (!store) return res.status(503).end();
  await store.sweepExpired();
  const day = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  await queueExamPushSweep('',day);
  if (!dailyAllowed()) return res.json({queued:0,enabled:false});
  if (process.env.VERCEL === '1') {
    await send(queueTopic,{daily:day},{idempotencyKey:'daily-' + day});
    return res.status(202).json({scheduled:true});
  }
  const counts = await scheduleDailyBatches(day);
  return res.status(counts.failed ? 503 : 200).json(counts);
}));

async function scheduleDailyBatches(day:string) {
  const store = sharedStorage()!;
  let queued = 0;
  let failed = 0;
  const pending = await store.pendingDailyDispatch(day);
  for (let start = 0; start < pending.length; start += 10) {
    const results = await Promise.all(pending.slice(start,start+10).map(enqueue));
    queued += results.filter(Boolean).length;
    failed += results.filter(result=>!result).length;
  }
  if (failed) return {queued,failed};
  for (let batch = 0; batch < 10; batch++) {
    const targets = await store.dailyBatch(day);
    if (!targets.length) break;
    for (let start = 0; start < targets.length; start += 10) {
      const results = await Promise.all(targets.slice(start,start+10).map(async ({owner,id})=>{
        const job = await store.reserveJob(owner,id,'all',undefined,day);
        if (!job || job.status !== 'queued') return 'skipped';
        return await enqueue(job) ? 'queued' : 'failed';
      }));
      queued += results.filter(result=>result==='queued').length;
      failed += results.filter(result=>result==='failed').length;
    }
    if (failed || targets.length < 100) break;
    if (batch === 9 && process.env.VERCEL === '1') await send(queueTopic,{daily:day},{delaySeconds:1});
  }
  return {queued,failed};
}

export async function runSyncMessage(payload:unknown) {
  const value = (payload as {daily?:unknown} | null)?.daily;
  if (value === undefined) return runQueuedSync(payload);
  if (dailyAllowed() && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const result = await scheduleDailyBatches(value);
    if (result.failed) throw new Error('Some daily sync jobs could not be queued.');
  }
}

app.get('/api/exam-push',handleAsync(async(req,res)=>{
  if (!await requireSession(req,res)) return;
  res.json({publicKey:sharedStorage() ? pushKeys()?.publicKey ?? null : null});
}));

app.post('/api/exam-push',handleAsync(async(req,res)=>{
  const session=await requireSession(req,res);
  if (!session) return;
  const store=sharedStorage();
  if (!store || !pushKeys()) return res.status(503).json({error:'PUSH_UNAVAILABLE'});
  if (!validExamSubscription(req.body)) return res.status(400).json({error:'INVALID_SUBSCRIPTION'});
  const owner=session.user.studentId;
  const saved = await store.saveExamPush(owner,{endpoint:req.body.endpoint,keys:{p256dh:req.body.keys.p256dh,auth:req.body.keys.auth}});
  if (!saved) return res.status(409).json({error:'PUSH_CONFLICT'});
  await scheduleExamPush(store,owner).catch(()=>console.warn('Exam reminders will retry scheduling in the daily sweep.'));
  res.status(201).json({enabled:true});
}));

app.post('/api/exam-push/device',handleAsync(async(req,res)=>{
  const session=await requireSession(req,res);
  if (!session) return;
  const store=sharedStorage();
  if (!store || !pushKeys()) return res.status(503).json({error:'PUSH_UNAVAILABLE'});
  if (!validPushEndpoint(req.body?.endpoint) || !['status','disable','test'].includes(req.body?.action)) {
    return res.status(400).json({error:'INVALID_DEVICE'});
  }
  const owner=session.user.studentId;
  const id=sessionKey(req.body.endpoint);
  if (req.body.action==='disable') {
    await store.deleteExamPush(owner,id);
    return res.json({enabled:false});
  }
  if (req.body.action==='status') return res.json({enabled:await store.hasExamPush(owner,id)});
  if (!await store.hasExamPush(owner,id)) return res.status(410).json({error:'DEVICE_NOT_REGISTERED'});
  const minute=Math.floor(Date.now()/60000);
  const testClaimKey=sessionKey('test:'+id+':'+minute);
  if (!await store.claimExamPush(testClaimKey,Date.now()+120000)) {
    return res.status(429).json({error:'TEST_ALREADY_SENT'});
  }
  try {
    if (process.env.VERCEL === '1') {
      await queueExamPushTest(owner,id);
      res.status(202).json({queued:true});
    } else {
      await runExamPush(store,{test:{owner,id}});
      res.status(200).json({sent:true});
    }
  } catch {
    await store.retryExamPush(testClaimKey).catch(()=>{});
    res.status(502).json({error:'PUSH_QUEUE_FAILED'});
  }
}));

// University sign-in is performed only through the attended VTOP flow.
app.post('/api/sources/connect',handleAsync(async (req,res)=>{
  if(!await requireSession(req,res))return;
  return res.status(409).json({success:false,error:'USE_VTOP_LOGIN',message:'Sign in through VTOP, then sync LMS or VITOL to use the private account details published there.'});
}));

app.post('/api/sources/disconnect',handleAsync(async (req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  const source=req.body?.source;
  if(!['vtop','lms','vitol'].includes(source))return res.status(400).json({success:false,error:'INVALID_SOURCE'});
  getConnectors(session)[source as 'vtop'|'lms'|'vitol'].clearSession();
  const store = sharedStorage();
  if (store && !await store.updateSession(sessionKey(session.token),session.revision!,saveSession(session))) {
    return res.status(409).json({success:false,error:'SESSION_CHANGED'});
  }
  return res.json({success:true});
}));

app.get('/api/sources/status', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const store = sharedStorage();
  const [data, job, dailyEnabled] = await Promise.all([
    studentRepository(session), store?.activeJob(session.user.studentId), store?.dailyEnabled(session.user.studentId),
  ]);
  res.json({ success:true, statusReports:personalSourceStatus(session,data), health:personalHealth(session,data),
    syncJob:job ? publicJob(job) : undefined, dailySync:{available:!!store && dailyAllowed(),enabled:dailyEnabled ?? false} });
}));

app.get('/api/classrooms', handleAsync(async (req, res) => {
  const session = await requireSession(req, res);
  if (!session) return;
  res.set('Cache-Control', 'no-store');
  const storage = sharedStorage()?.classrooms ?? localClassrooms;
  res.json(await storage.snapshot(session.user.studentId));
}));

app.post('/api/classrooms', handleAsync(async (req, res) => {
  const session = await requireSession(req, res);
  if (!session) return;
  res.set('Cache-Control', 'no-store');
  if (!req.is('application/json')) return res.status(415).json({ message: 'Send a JSON calendar action.' });
  const storage = sharedStorage()?.classrooms ?? localClassrooms;
  try {
    const roomId = await storage.apply(session.user, req.body);
    res.json({ roomId, ...await storage.snapshot(session.user.studentId) });
  } catch (error) {
    if (!(error instanceof ClassroomError)) throw error;
    res.status(error.status).json({ message: error.message });
  }
}));

app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
  if (res.headersSent) return;
  if (isPayloadTooLarge(error)) {
    return res.status(413).json({ success: false, error: 'PAYLOAD_TOO_LARGE', message: 'Request payload is too large.' });
  }
  res.status(500).json({success:false,error:'INTERNAL_ERROR',message:'The operation could not be completed safely.'});
});

// SPA Client Route Fallback
app.get('*', (req: Request, res: Response) => {
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    return res.status(404).json({ success: false, error: `Endpoint not found: ${req.path}` });
  }
  const distIndex = path.join(rootDir, 'public', 'dist', 'index.html');
  if (fs.existsSync(distIndex)) {
    return res.status(readPageRoute(req.path).screen === 'not-found' ? 404 : 200).sendFile(distIndex);
  }
  res.status(503).send('React build is unavailable. Run npm run build, or open the Vite development server on port 5173.');
});

const PORT = process.env.PORT || 3000;
if (process.env.NODE_ENV !== 'test' && process.env.VERCEL !== '1') {
  app.listen(PORT, () => {
    console.log(`[CATalyst] Stage 2C Server running at http://localhost:${PORT}`);
  });
}

export { app };
