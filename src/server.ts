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
import { initVtopSession, authenticateVtop, sessionMap, VtopLoginRateLimit } from './connectors/vtop/vtopAuth.js';
import { isVisibleOfficialExam } from './domain/examVisibility.js';
import { plannerAlerts } from './domain/plannerAlerts.js';
import type { ClassroomSnapshot } from './domain/classrooms.js';
import { sharedStorage, sessionKey } from './persistence/sharedStorage.js';
import { ClassroomError, ClassroomStorage } from './persistence/classroomStorage.js';
import type { SharedStorage, SyncJob, SyncSource } from './persistence/sharedStorage.js';
import type { VtopSessionState } from './connectors/vtop/vtopAuth.js';
import type { CanonicalEvent } from './domain/types.js';
import { send } from '@vercel/queue';
import { pushKeys, queueExamPushSweep, queueExamPushTest, scheduleExamPush, validExamSubscription, validPushEndpoint } from './engine/examPush.js';
import {validPushPreferences} from './domain/pushPreferences.js';
import type {ConnectorErrorCode} from './connectors/types.js';
import {failedSource, sourceResult, summarizeSources} from './connectors/syncResult.js';
import type {AcademicSource, SourceSyncResults} from './connectors/syncResult.js';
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

const app = express();
if (process.env.VERCEL === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.json({limit:'128kb'}));
app.use((err: unknown, req: Request, res: Response, next: express.NextFunction) => {
  if (err instanceof SyntaxError && 'status' in err && (err as { status: number }).status === 400) {
    return res.status(400).json({ success: false, error: 'Malformed JSON payload' });
  }
  if (err && typeof err === 'object' && 'status' in err && err.status === 413) {
    return res.status(413).json({success:false,error:'PAYLOAD_TOO_LARGE'});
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
  expiresAt?: number;
  revision?: number;
  vitolSessionSemester?: string;
  connectors?: {
    vtop: VtopConnector;
    lms: LmsConnector;
    vitol: VitolConnector;
  };
}

export const appSessions = new Map<string, AppSession>();

const SESSION_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const SESSION_RENEW_WINDOW_MS = SESSION_TTL_MS - 12 * 60 * 60 * 1000;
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
  return saved ? restoreSession(token, saved.state, saved.revision, saved.expiresAt) : undefined;
}

async function maybeRenewSession(res: Response, session: AppSession, knownExpiresAt?: number): Promise<number | null> {
  const store = sharedStorage();
  let expiresAt = knownExpiresAt ?? session.expiresAt ?? session.createdAt + SESSION_TTL_MS;
  if (expiresAt - Date.now() < SESSION_RENEW_WINDOW_MS) {
    const target = Date.now() + SESSION_TTL_MS;
    const renewed = store
      ? await store.renewSession(sessionKey(session.token), target)
      : (session.createdAt = Date.now()) + SESSION_TTL_MS;
    if (!renewed) return null;
    expiresAt = renewed;
    session.expiresAt = expiresAt;
    const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' ? '; Secure' : '';
    const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
    res.append('Set-Cookie', `catalyst_session=${session.token}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${maxAge}`);
  }
  return expiresAt;
}

async function requireSession(req: Request, res: Response): Promise<AppSession | null> {
  const session = await loadSession(req);
  if (!session) {
    res.status(401).json({ success: false, error: 'AUTH_REQUIRED', message: 'Sign in to CATlas first.' });
    return null;
  }
  const renewed = await maybeRenewSession(res, session);
  if (!renewed) {
    res.status(401).json({ success: false, error: 'AUTH_REQUIRED', message: 'Sign in to CATlas first.' });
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
function restoreSession(token:string, snapshot:SessionSnapshot, revision:number, expiresAt?:number): AppSession {
  const session: AppSession = {token, user:snapshot.user, createdAt:snapshot.createdAt,
    expiresAt, vitolSessionSemester:snapshot.vitolSessionSemester, revision};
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
  const checked=report.courseCheckSemester===semesterId ? report : {...report,courseAvailability:undefined,enrolledCourseCount:undefined,courseCheckSemester:undefined};
  if (!semesterId || !report.semesterId || report.semesterId === semesterId) return checked;
  return {...checked, status: checked.lastErrorMessage ? checked.status : report.isConfigured ? 'connected' : 'unconfigured', matchedCourses: undefined, itemsDetected: 0};
}

function visibleEvents(session: AppSession, data = repository) {
  const connectors = getConnectors(session);
  const semester = connectors.vtop.getStatusReport().semesterId;
  return data.getAllEvents(session.user.studentId).filter(event => {
    if (!isVisibleOfficialExam(event)) return false;
    // Preserve last verified records during outages. Explicitly linked older semesters stay filtered.
    if(event.origin==='vtop') return true;
    if(event.origin==='lms'||event.origin==='vitol'){
      const source=connectors[event.origin];
      const report=source.getStatusReport();
      if (source.isAssessmentBlocked(event.sourceEventId)) return false;
      // A personal portal record may be genuine even if the VTOP mapping is unknown.
      // Never promote arbitrary old saved rows or a known previous-semester account.
      if (event.semesterVerification === 'unverified' && !event.semesterId) {
        if (semester && report.semesterId && report.semesterId!==semester) return false;
        if (event.origin==='vitol' && semester && session.vitolSessionSemester && session.vitolSessionSemester!==semester) return false;
        return event.personalCalendarVerified===true || (!semester && !report.semesterId && !connectors.vtop.getVerifiedTimetable());
      }
      if (!semester && !report.lastSuccessfulSyncAt) return true;
      const verifiedSemester=semester || report.semesterId;
      if(!verifiedSemester || event.semesterId!==verifiedSemester) return false;
      const timetable=connectors.vtop.getVerifiedTimetable();
      if(timetable && !event.classId.split(' / ').every(classId=>timetable.registrations.some(row=>row.classId===classId && row.courseCode===event.courseCode && row.faculty===event.faculty))) return false;
      // Only display assessments which this source actually verified. Preserve the
      // verified set on partial/error syncs; never expose arbitrary saved records.
      if(source.hasVerifiedAssignment(event.sourceEventId,verifiedSemester)) return true;
      // Legacy VITOL snapshots recorded the matched course list rather than IDs.
      return event.origin==='vitol' && report.semesterId===verifiedSemester && !!report.matchedCourses?.some(course=>course.classId===event.classId && course.courseCode===event.courseCode && course.faculty===event.faculty);
    }
    return true;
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
      if (new URL(origin).host !== host || new URL(origin).protocol !== `${req.protocol}:`) {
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

app.get(['/api/auth/session','/api/v1/session'], handleAsync(async (req: Request, res: Response) => {
  const session = await loadSession(req);
  if (!session) return res.json({ authenticated: false, user: null });
  const expiresAt = await maybeRenewSession(res, session);
  if (!expiresAt) return res.json({ authenticated: false, user: null });
  session.user.vtopConnected = !!getConnectors(session).vtop.getSession();
  return res.json({ authenticated: true, user: session.user, expiresAt });
}));

app.post('/api/v1/academic-calendar', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const rawGroup = typeof req.body?.classGroupId === 'string' ? req.body.classGroupId.trim() : '';
  if (!rawGroup || !/^[A-Z0-9_-]{1,24}$/i.test(rawGroup)) {
    return res.status(400).json({ success: false, error: 'INVALID_GROUP', message: 'Select a valid academic calendar option.' });
  }
  const store = sharedStorage();
  if (store && await store.activeJob(session.user.studentId)) {
    return res.status(409).json({ success: false, error: 'SYNC_IN_PROGRESS', message: 'Wait for the running sync to finish before changing the academic calendar.' });
  }
  const vtop = getConnectors(session).vtop;
  const vtopSession = vtop.getSession();
  if (!vtopSession) {
    return res.status(409).json({ success: false, error: 'VTOP_NOT_CONNECTED', message: 'Reconnect VTOP to load this academic calendar.' });
  }
  try {
    const result = await vtop.syncAcademicCalendar(vtopSession, rawGroup === '__ALL_GROUPS__' ? 25_000 : 15_000, rawGroup, true);
    if (vtop.getStatusReport().status === 'auth_required') {
      if (store && !await store.activeJob(session.user.studentId)) {
        await store.updateSession(sessionKey(session.token), session.revision!, saveSession(session)).catch(() => false);
      }
      return res.status(409).json({
        success: false,
        error: 'VTOP_AUTH_EXPIRED',
        message: 'Your VTOP session expired. Reconnect VTOP to load this calendar.',
      });
    }
    if (store) {
      if (await store.activeJob(session.user.studentId) ||
          !await store.updateSession(sessionKey(session.token), session.revision!, saveSession(session))) {
        return res.status(409).json({
          success: false,
          error: 'SESSION_CHANGED',
          message: 'Your session updated while loading the academic calendar. Refresh and try again.',
        });
      }
    }
    return res.json({
      success: true,
      classGroupId: result.groupId,
      groups: result.groups,
      entries: result.entries,
      byGroup: result.byGroup,
    });
  } catch {
    return res.status(502).json({ success: false, error: 'CALENDAR_FETCH_FAILED', message: 'Could not load that VTOP academic calendar right now.' });
  }
}));

app.post('/api/v1/vtop-keepalive', handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const store = sharedStorage();
  if (store && await store.activeJob(session.user.studentId)) {
    return res.json({ success: true, alive: true, busy: true });
  }
  const vtop = getConnectors(session).vtop;
  const before = vtop.getSession();
  if (!before) {
    return res.json({ success: true, alive: false });
  }
  const beforeStatus = vtop.getStatusReport();
  const result = await vtop.keepAlive(8000);
  if (result === 'busy') {
    return res.json({ success: true, alive: true, busy: true });
  }
  const after = vtop.getSession();
  const afterStatus = vtop.getStatusReport();
  const changed = !after || after.cookies !== before.cookies || after.csrfToken !== before.csrfToken ||
    afterStatus.retryAfterAt !== beforeStatus.retryAfterAt || afterStatus.status !== beforeStatus.status;
  if (store && changed && !await store.activeJob(session.user.studentId)) {
    const saved=await store.updateSession(sessionKey(session.token), session.revision!, saveSession(session)).catch(() => false);
    if(saved&&afterStatus.status==='auth_required'){
      await store.mutateRepository(session.user.studentId,data=>data.setPortalReconnect(session.user.studentId,'vtop',true)).catch(()=>{});
      await scheduleExamPush(store,session.user.studentId).catch(()=>{});
    }
  }
  return res.json({ success: true, alive: result, status: afterStatus.status });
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
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' ? '; Secure' : '';
  res.setHeader('Set-Cookie', [
    `catalyst_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    `catalyst_login=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
    `catalyst_login=; Path=/api/sources/vtop; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
  ]);
  res.json({ success: true, message: 'Logged out successfully' });
});
// Keep legacy paths for deployed clients; the versioned API shares the same session.
app.post('/api/sources/vtop/logout', logout);
app.post(['/api/auth/logout','/api/v1/logout'], logout);

app.get(['/api/workspace','/api/v1/workspace'], handleAsync(async (req: Request, res: Response) => {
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
    ? saved && restoreSession(token,saved.state,saved.revision,saved.expiresAt)
    : getSession(req);
  if (!session) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});

  const expiresAt = await maybeRenewSession(res, session, saved?.expiresAt);
  if (!expiresAt) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
  const data = saved?.repository ?? repository;
  const events = visibleEvents(session,data);
  const visibleIds = new Set(events.map(event=>event.id));
  const statusReports = personalSourceStatus(session,data,events);
  res.json({
    user:{...session.user,vtopConnected:statusReports.vtop.isConfigured},
    expiresAt,
    events,
    academicCalendar:session.connectors?.vtop.getAcademicCalendar() ?? [],
    academicCalendarGroups:session.connectors?.vtop.getAcademicCalendarGroups() ?? [],
    academicCalendarGroupId:session.connectors?.vtop.getAcademicCalendarGroupId() ?? 'ALL',
    academicCalendarByGroup:session.connectors?.vtop.getAcademicCalendarByGroup() ?? {},
    statusReports, health:personalHealth(session,data,statusReports),
    changes:data.getAllFieldChanges().filter(change=>visibleIds.has(change.eventId)),
    notifications:await visibleNotifications(session,data,visibleIds),
    plannerAlertsEnabled:data.plannerAlertsEnabled(session.user.studentId),
    syncJob:saved?.job ? publicJob(saved.job) : undefined,
    dailySync:{available:!!store && dailyAllowed(),enabled:saved?.dailyEnabled ?? false},
  });
}));

app.get(['/api/events','/api/v1/events'], handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const data = await studentRepository(session);
  const events = visibleEvents(session, data);
  res.json({ success: true, count: events.length, events, health: personalHealth(session, data) });
}));

// Dedicated first-party exam API. Reads never trigger upstream traffic.
app.get('/api/v1/status', (_req, res) => {
  res.json({success:true, service:'CATlas API', version:1, provider:'self-hosted',
    sources:['vtop','lms','vitol'], release:process.env.VERCEL_DEPLOYMENT_ID?.replace(/^dpl_/,'') ?? process.env.VERCEL_GIT_COMMIT_SHA,
    timetableMatching:'required-for-semester-classification', authentication:'attended-vtop',
    liveUpstreamHealth:'not_checked'});
});
app.get('/api/v1/semesters', handleAsync(async (req,res) => {
  const session=await requireSession(req,res); if(!session)return;
  const report=getConnectors(session).vtop.getStatusReport();
  res.json({success:true, semesterId:report.semesterId ?? null, semesters:report.semesters ?? [],
    registrationVerified:!!getConnectors(session).vtop.getVerifiedTimetable()});
}));
app.get('/api/v1/timetable', handleAsync(async (req,res) => {
  const session=await requireSession(req,res); if(!session)return;
  const timetable=getConnectors(session).vtop.getVerifiedTimetable();
  if(!timetable)return res.status(409).json({success:false,error:'TIMETABLE_VERIFICATION_REQUIRED',
    message:'Sync your authenticated VTOP timetable before importing assessments.'});
  return res.json({success:true,...timetable});
}));
for(const [route,source] of [['exams','vtop'],['assignments','lms'],['quizzes','vitol']] as const){
  app.get(`/api/v1/${route}`, handleAsync(async(req,res)=>{
    const session=await requireSession(req,res); if(!session)return;
    const data=await studentRepository(session);
    const events=visibleEvents(session,data).filter(event=>event.origin===source);
    const report=personalSourceStatus(session,data)[source];
    return res.json({success:true,source,count:events.length,events,
      semesterId:report.semesterId ?? null, sourceStatus:report.status,
      lastVerifiedAt:report.lastSuccessfulSyncAt ?? null,
      freshness:report.status==='live_synced'?'last_verified':'stale_or_unavailable',
      message:report.lastErrorMessage ?? null});
  }));
}

app.get(['/api/updates','/api/v1/changes'], handleAsync(async (req: Request, res: Response) => {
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
    const ids = data.markVisibleNotificationsRead(session.user.studentId,new Set(visibleEvents(session,data).map(event=>event.id)));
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
app.get(['/api/sources/vtop/captcha','/api/v1/login/challenge'], handleAsync(async (req: Request, res: Response) => {
  try {
    const previous = parseCookie(req.headers.cookie).catalyst_login;
    const store = sharedStorage();
    if (previous) {
      if (store) await store.removeCaptcha(previous);
      else sessionMap.delete(previous);
    }
    const initData = await initVtopSession(store?.putCaptcha.bind(store));
    const secure=process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' ? '; Secure' : '';
    res.setHeader('Set-Cookie', [
      `catalyst_login=; Path=/api/sources/vtop; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
      `catalyst_login=${initData.sessionId}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=600${secure}`,
    ]);
    res.setHeader('Cache-Control','no-store');
    res.json({
      success: true,
      sessionId: initData.sessionId,
      captchaImage: initData.captchaImage,
      expiresAt: initData.expiresAt,
    });
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : '';
    if (err instanceof VtopLoginRateLimit) {
      const seconds = Math.max(1,Math.ceil((err.retryAt-Date.now())/1000));
      return res.set({'Cache-Control':'no-store','Retry-After':String(seconds)}).status(429).json({
        success:false,error:'VTOP_RATE_LIMITED',message:`VTOP is limiting sign-in requests. Try again in ${Math.ceil(seconds/60)} minutes.`,
      });
    }
    const known = ['VTOP_INTERACTIVE_CHALLENGE_UNSUPPORTED','VTOP_ACCESS_RESTRICTED','VTOP_INITIAL_LOGIN_REJECTED','VTOP_INITIAL_CSRF_MISSING','VTOP_LOGIN_PAGE_REJECTED','VTOP_STUDENT_FORM_UNRECOGNIZED','VTOP_STUDENT_FORM_ACTION_REJECTED','VTOP_STUDENT_FORM_CSRF_MISSING','VTOP_CAPTCHA_IMAGE_MISSING','VTOP_CAPTCHA_IMAGE_UNAVAILABLE','VTOP_REDIRECT_REJECTED','VTOP_CHALLENGE_STORAGE_FAILED'];
    const code = known.find(value => detail === value || detail.startsWith(value + ':')) ||
      (/timed out|ETIMEDOUT/i.test(detail) ? 'VTOP_UPSTREAM_TIMEOUT' :
      /certificate|TLS|SSL/i.test(detail) ? 'VTOP_TLS_FAILURE' :
      /ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(detail) ? 'VTOP_NETWORK_FAILURE' : 'VTOP_INITIALIZATION_FAILED');
    const interactive = code === 'VTOP_INTERACTIVE_CHALLENGE_UNSUPPORTED';
    const reason = interactive ? 'VTOP_INTERACTIVE_CHALLENGE' : code;
    if (process.env.VERCEL === '1') console.info(JSON.stringify({event:'vtop_sign_in_failed',
      stage:'captcha',reason:code}));
    res.setHeader('Cache-Control','no-store');
    res.status(code === 'VTOP_ACCESS_RESTRICTED' ? 403 : code === 'VTOP_UPSTREAM_TIMEOUT' ? 504 : 502).json({
      success: false,
      error: reason,
      message: interactive
        ? 'Complete the security check on the official VTOP portal.'
        : code === 'VTOP_ACCESS_RESTRICTED' ? 'VTOP denied the sign-in request. Your saved CATlas data is still available.'
        : code === 'VTOP_CHALLENGE_STORAGE_FAILED'
          ? 'CATlas could not save the login session. Please try again.'
          : code === 'VTOP_UPSTREAM_TIMEOUT' || code === 'VTOP_NETWORK_FAILURE'
            ? 'VTOP is not responding. Try again later.'
            : 'Could not load the VTOP CAPTCHA. Try again later.',
    });
  }
}));

// 5.2 Real VTOP Login & Ingest
app.post(['/api/sources/vtop/login','/api/v1/login'], handleAsync(async (req: Request, res: Response) => {
  const { sessionId, username, password, captchaStr, syncAll = false, deferSync = false, autoCaptchaRetry = false } = req.body || {};
  if (![sessionId, username, password, captchaStr].every((v) => typeof v === 'string' && v.length > 0)) {
    return res.status(400).json({ success: false, error: 'MISSING_FIELDS' });
  }
  if ([sessionId, username, password, captchaStr].some((v) => v.length > 512)) {
    return res.status(400).json({ success: false, error: 'INPUT_TOO_LONG' });
  }
  if (typeof syncAll !== 'boolean' || typeof deferSync !== 'boolean' || typeof autoCaptchaRetry !== 'boolean') return res.status(400).json({success:false,error:'INVALID_SOURCE'});
  if (parseCookie(req.headers.cookie).catalyst_login !== sessionId) {
    return res.status(403).json({success:false,error:'LOGIN_CHALLENGE_MISMATCH',message:'Start a fresh secure sign-in in this browser.'});
  }

  const store = sharedStorage();
  delete req.body.password;
  const priorSession = await loadSession(req);
  const authRes = await authenticateVtop(sessionId, username, password, captchaStr,
    store ? id => store.takeCaptcha<VtopSessionState>(id) : undefined,
    autoCaptchaRetry ? async () => {
      const {solveCaptcha} = await import('./connectors/vtop/vtopCaptchaSolver.js');
      const retry = await initVtopSession();
      try {
        const captcha = await solveCaptcha(retry.captchaImage);
        if (!/^[A-Z2-9]{6}$/.test(captcha)) throw new Error('CAPTCHA_NOT_RECOGNIZED');
        return {sessionId:retry.sessionId,captcha};
      } catch (error) {
        sessionMap.delete(retry.sessionId);
        throw error;
      }
    } : undefined);
  if (!authRes.success || !authRes.cookies || !authRes.authorizedID || !authRes.studentId || !authRes.csrf) {
    const error=authRes.error || 'AUTH_RESPONSE_UNRECOGNIZED';
    if (process.env.VERCEL === '1') console.info(JSON.stringify({event:'vtop_sign_in_failed',stage:'verification',reason:error}));
    const status=error==='VTOP_RATE_LIMITED' ? 429 : error==='VTOP_INTERACTIVE_CHALLENGE' ? 409 : error==='UPSTREAM_TIMEOUT' ? 504 :
      ['UPSTREAM_ERROR','UPSTREAM_REDIRECT_REJECTED','TLS_VERIFICATION_ERROR','PROTECTED_RESOURCE_REJECTED','AUTH_RESPONSE_UNRECOGNIZED'].includes(error) ? 502 : 401;
    return res.status(status).json({
      success: false,
      error,
      message: authRes.message || 'VTOP did not verify your student login.',
    });
  }

  // A fresh authenticated application session replaces any prior browser session.
  const previous = await loadSession(req);
  if (priorSession && !previous) {
    return res.status(409).json({success:false,error:'SESSION_CHANGED',message:'Your CATlas session changed. Start sign-in again.'});
  }
  const sameAccount = previous?.user.studentId === authRes.studentId;
  const priorSnapshot = sameAccount && previous ? saveSession(previous) : undefined;
  if (previous && !store) {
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
  const session: AppSession = priorSnapshot ? restoreSession(token,{...priorSnapshot,user,createdAt:Date.now()},0) : { token, user, createdAt: Date.now() };
  if (!store) appSessions.set(token, session);
  const connector = getConnectors(session).vtop;
  connector.setSession({
    source: 'vtop',
    cookies: authRes.cookies,
    authorizedId: authRes.authorizedID, // Server-issued upstream form field, NOT student ID
    csrfToken: authRes.csrf,
    createdAt: new Date().toISOString(),
  }, !!priorSnapshot, true);
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' ? '; Secure' : '';
  const issueSessionCookie=()=>{
  res.setHeader('Set-Cookie', [
    `catalyst_session=${token}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${SESSION_TTL_MS / 1000}`,
    `catalyst_login=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
  ]);
  };

  const sessionExpiresAt = session.createdAt + SESSION_TTL_MS;
  session.expiresAt = sessionExpiresAt;
  if (store) {
    const oldToken = parseCookie(req.headers.cookie).catalyst_session;
    const key = sessionKey(token);
    const installed = await store.createSession(key, studentId, saveSession(session), sessionExpiresAt,
      oldToken ? sessionKey(oldToken) : undefined, !!priorSession);
    if (!installed) return res.status(409).json({success:false,error:'SESSION_CHANGED',message:'Your CATlas session changed. Start sign-in again.'});
    issueSessionCookie();
    const job = await store.reserveJob(studentId,key,syncAll ? 'all' : 'vtop').catch(()=>{
      console.warn('Could not reserve exam sync after verified VTOP sign-in.');
      return undefined;
    });
    const enq = job ? await enqueue(job) : undefined;
    const queued = !!enq?.queued;
    if (job && enq?.sendFailed && !job.dispatched_at) {
      await store.failUndispatchedJob(job.id).catch(() => {});
    }
    return res.json({success:true, protectedResourceVerified:true, user, expiresAt:sessionExpiresAt, studentName:authRes.studentName,
      report:connector.getStatusReport(),
      syncJob:job && queued ? publicJob(job) : undefined,
      message:queued ? (syncAll ? 'Signed in to VTOP. Syncing all sources next.' : 'VTOP sign-in verified. Exam sync is queued.')
        : 'VTOP sign-in verified. Use Sync to try again.'});
  }

  issueSessionCookie();
  // Browser sign-in returns immediately; initial retrieval uses the regular sync API.
  if (deferSync) return res.json({success:true,protectedResourceVerified:true,user,expiresAt:sessionExpiresAt,studentName:authRes.studentName,
    report:connector.getStatusReport(),syncDeferred:true,message:'Signed in. Loading your academic data…'});
  if (syncAll) {
    const result = await performSync(session,'all',undefined,()=>appSessions.get(token)===session,
      (source,events,partial)=>{detector.processBatch(source,events,partial,false);});
    if (!result || appSessions.get(token)!==session) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
    const events = visibleEvents(session);
    const statusReports = personalSourceStatus(session,repository,events);
    const syncSuccess = Object.keys(result.failures).length===0;
    return res.json({success:true,protectedResourceVerified:true,user,expiresAt:sessionExpiresAt,studentName:authRes.studentName,
      syncSuccess, events, report:statusReports.vtop, statusReports, health:personalHealth(session,repository,statusReports),
      message:syncSuccess ? 'All sources synced.' : summarizeSources(result.results)});
  }

  // Exam-fetch failure is not login failure, and login success is not sync success.
  const syncResult=await connector.sync({studentId,deadlineAt:Date.now()+40_000});
  if (appSessions.get(token) !== session) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
  if (syncResult.errorClassification !== 'AUTH_EXPIRED') {
    const vtopSession = connector.getSession();
    if (vtopSession) {
      await connector.syncAcademicCalendar(vtopSession, 20_000).catch(() => {});
    }
  }
  if (syncResult.success) {
    detector.processBatch('vtop', syncResult.normalizedEvents, syncResult.isPartial, false);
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
    expiresAt: sessionExpiresAt,
    studentName: authRes.studentName,
    events,
    academicCalendar: connector.getAcademicCalendar(),
    academicCalendarGroups: connector.getAcademicCalendarGroups(),
    academicCalendarGroupId: connector.getAcademicCalendarGroupId(),
    academicCalendarByGroup: connector.getAcademicCalendarByGroup(),
    report: personalSourceStatus(session).vtop,
    health: personalHealth(session).vtop,
    statusReports:personalSourceStatus(session),
    syncError: syncResult.success ? undefined : syncResult.errorClassification,
  });
}));

const queueTopic = 'catalyst-sync';
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const dailyAllowed = () => process.env.CATALYST_ALLOW_DAILY_SYNC === 'true';
const academicSources = ['vtop','lms','vitol'] as const;
const requestedSources = (source:SyncSource): readonly AcademicSource[] => source === 'all' ? academicSources : [source];
const publicJob = (job: Pick<SyncJob,'id'|'source'|'status'|'message'|'results'|'automatic'> & {daily_day?:string|null}) => ({
  id:job.id,source:job.source,status:job.status,message:job.message,
  ...((job.automatic||job.daily_day)?{automatic:true}:{}),
  results: job.status === 'queued' || job.status === 'running'
    ? Object.fromEntries(requestedSources(job.source).map(source => [source,{state:job.status}]))
    : job.results,
});

async function enqueue(job: SyncJob): Promise<{ queued: boolean; sendFailed: boolean }> {
  if (job.status !== 'queued' || job.dispatched_at) return { queued: true, sendFailed: false };
  let sent = false;
  try {
    if (process.env.VERCEL === '1') await send(queueTopic, {id:job.id}, {idempotencyKey:job.id});
    else if (process.env.CATALYST_LOCAL_WORKER !== 'true') return { queued: false, sendFailed: true };
    else scheduleLocalJob(job.id);
    sent = true;
    await sharedStorage()?.markDispatched(job.id);
    return { queued: true, sendFailed: false };
  } catch {
    return { queued: sent, sendFailed: !sent };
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

async function performSync(session:AppSession, source:SyncSource, semesterId:string|undefined,
  stillAuthorized:()=>boolean|Promise<boolean>, accept:(source:Exclude<SyncSource,'all'>, events:CanonicalEvent[], partial:boolean)=>void,
  existingSessionsOnly = false, frequent = false) {
  const connectors = getConnectors(session);
  const deadlineAt = Date.now() + 245_000;
  const credentialCache: {page?: Promise<string>; deadlineAt: number} = {deadlineAt};
  const failures: Record<string, string> = {};
  const results: SourceSyncResults = {};
  let successes = 0;
  for (const key of requestedSources(source)) {
    if (!await stillAuthorized()) return;
    let dependency: 'vtop' | undefined;
    try {
      const timeout = () => {
        const remaining = deadlineAt - Date.now();
        if (remaining <= 0) throw new MoodleError('NETWORK_TIMEOUT','The sync reached its time limit. Try this source again.');
        return Math.min(remaining, 20_000);
      };
      timeout();
      const current = connectors[key].getSession();
      const report=connectors[key].getStatusReport();
      // Frequent checks prioritize LMS/VITOL. A recent VTOP sync avoids repeating
      // full exam, registration and academic-calendar requests every half hour.
      if(frequent&&key==='vtop'&&current&&report.status==='live_synced'&&report.lastSuccessfulSyncAt&&Date.now()-Date.parse(report.lastSuccessfulSyncAt)<4*3600000)continue;
      const vtopReport=connectors.vtop.getStatusReport();
      const canRecover=key!=='vtop' && !!connectors.vtop.getSession() && vtopReport.status!=='auth_required' && !(vtopReport.retryAfterAt && vtopReport.retryAfterAt>Date.now()) && !(report.retryAfterAt && report.retryAfterAt>Date.now()) && (report.credentialsVerified||!!report.lastSuccessfulSyncAt) && (current||report.status==='auth_required');
      if(existingSessionsOnly&&report.retryAfterAt&&report.retryAfterAt>Date.now()){
        results[key]=failedSource('RATE_LIMITED',new Date().toISOString());failures[key]='RATE_LIMITED';continue;
      }
      if (existingSessionsOnly && !current && !canRecover) {
        results[key] = {state:'not_connected'};
        failures[key]='AUTH_EXPIRED';
        continue;
      }
      const connectFromVtop = async (portal:'lms'|'vitol') => {
        dependency = 'vtop';
        const account = await connectors.vtop.fetchPortalAccount(portal, undefined, credentialCache);
        if(existingSessionsOnly && portal==='vitol' && report.host && account.host!==report.host)throw new PortalCredentialError('AUTH_EXPIRED','VITOL account has changed. Confirm the published account in Sources.');
        if (!await stillAuthorized()) throw new PortalCredentialError('AUTH_EXPIRED','Application session expired.');
        dependency = undefined;
        await connectors[portal].authenticatePublished(account,timeout());
        if (portal === 'vitol') session.vitolSessionSemester = connectors.vtop.getVerifiedTimetable()?.semesterId;
      };
      if (key !== 'vtop' && !current) await connectFromVtop(key);
      const timetable = key === 'vtop' || (key === 'vitol' && session.vitolSessionSemester &&
        session.vitolSessionSemester !== connectors.vtop.getVerifiedTimetable()?.semesterId)
        ? undefined : connectors.vtop.getVerifiedTimetable();

      const options = {studentId:session.user.studentId,semesterId,timetable,deadlineAt};
      let result = key === 'vtop'
        ? await connectors.vtop.sync({...options,deadlineAt:Math.min(deadlineAt,Date.now()+65_000)})
        : await connectors[key].sync(options);
      if ((!existingSessionsOnly||canRecover) && key !== 'vtop' && current && !result.success && result.errorClassification === 'AUTH_EXPIRED') {
        await connectFromVtop(key);
        const renewedTimetable = key === 'vitol' ? connectors.vtop.getVerifiedTimetable() : timetable;
        result = await connectors[key].sync({...options,timetable:renewedTimetable});
      }
      if (!await stillAuthorized()) return;
      results[key] = sourceResult(result);
      if (key === 'vtop' && result.errorClassification !== 'AUTH_EXPIRED') {
        const vtopSession = connectors.vtop.getSession();
        if (vtopSession && Date.now() < deadlineAt - 2000) {
          await connectors.vtop.syncAcademicCalendar(vtopSession, Math.min(24_000, Math.max(2000, deadlineAt - Date.now()))).catch(() => {});
        }
      }
      if (!result.success) {
        failures[key] = result.errorClassification ?? 'PARSER_ERROR';
        continue;
      }
      accept(key,result.normalizedEvents,result.isPartial);
      successes++;
      if (result.isPartial) failures[key] = 'PARTIAL';
    } catch (error) {
      if (!await stillAuthorized()) return;
      const known = error instanceof MoodleError || error instanceof PortalCredentialError;
      const code = (known ? error.code : 'PARSER_ERROR') as ConnectorErrorCode;
      const message = known ? error.message : 'University connection could not be verified.';
      if (key !== 'vtop') connectors[key].recordFailure(code,dependency ? 'We do this for your safety — just enter the CAPTCHA to refresh.' : message, known ? error.retryAfterAt : undefined);
      results[key] = failedSource(code,new Date().toISOString(),dependency);
      failures[key] = code;
    }
  }
  return {successes,failures,results};
}

export async function runQueuedSync(payload: unknown) {
  const id = (payload as {id?:unknown} | null)?.id;
  if (typeof id !== 'string' || !idPattern.test(id)) return;
  const store = sharedStorage();
  if (!store) return;
  const job = await store.claimJob(id);
  if (job === 'busy') throw new Error('Sync worker is busy.');
  if (!job) return;
  let requeue;
  try {
    requeue = await syncClaimedJob(store,job);
  } catch (error) {
    const retry = job.attempts < 3;
    // Release only this worker's lease. If storage is still down, the lease expires on its own.
    await store.finishJob(job,retry ? 'queued' : 'failed',
      retry ? 'CATlas was temporarily unavailable. Retrying.' : 'CATlas could not finish sync. Try again.'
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
  if ((job.daily_day||job.automatic) && (!dailyAllowed() || !await store.dailyEnabled(job.owner))) {
    await store.finishJob(job,'failed','Daily sync is turned off.');
    return;
  }
  const session = restoreSession('',saved.state,saved.revision);
  const priorReports=personalSourceStatus(session);
  const accepted: Array<{source:Exclude<SyncSource,'all'>; events:CanonicalEvent[]; partial:boolean}> = [];
  const syncStarted = performance.now();
  const result = await performSync(session,job.source,job.semester ?? undefined,
    ()=>store.isSessionCurrent(job.session_id,saved.revision),
    (source,events,partial)=>accepted.push({source,events,partial}),!!(job.daily_day||job.automatic),!!job.automatic);
  if (process.env.VERCEL === '1') {
    console.info(JSON.stringify({
      event:'sync_attempt', source:job.source, daily:!!job.daily_day, automatic:!!job.automatic, queueWaitMs:job.queueWaitMs,
      durationMs:Math.round(performance.now()-syncStarted),
      failures:result?.failures ?? {}, sessionChanged:!result,
    }));
  }
  if (!result) {
    await store.finishJob(job,'auth_required','The session changed during sync. Sign in or sync again.');
    return;
  }
  const codes = Object.values(result.failures);
  // A frequent job can intentionally skip a recently synced VTOP session.
  // Missing Moodle sessions must not mark the whole account auth-required if
  // another usable portal session remains; that would stop background discovery.
  const anyUsablePortal=academicSources.some(source=>{const connector=getConnectors(session)[source];return !!connector.getSession()&&connector.getStatusReport().status!=='auth_required';});
  const authRequired = codes.length > 0 && codes.every(code=>code === 'AUTH_EXPIRED' || code === 'CAPTCHA_REQUIRED') && (!job.automatic||!anyUsablePortal);
  const retry = !result.successes && codes.length > 0 && job.attempts < 3 &&
    codes.every(code=>['NETWORK_TIMEOUT','UPSTREAM_5XX'].includes(code));
  const status = retry ? 'queued' : result.successes ? 'succeeded' : authRequired ? 'auth_required' : 'failed';
  const message = retry ? 'University portal temporarily unavailable. Retrying.' :
    codes.length ? summarizeSources(result.results) :
    'Verified source sync completed for ' + job.source.toUpperCase() + '.';
  const finished = await store.finishJob(job,status,message,{
    revision:saved.revision,session:saveSession(session),results:result.results,
    edit:data=>{
      const changeDetector = new ChangeDetector(data,new NotificationGenerator(data));
      for (const item of accepted) changeDetector.processBatch(item.source,item.events,item.partial,false);
      data.setAcademicPushVisibility(job.owner,visibleEvents(session,data));
      for(const source of requestedSources(job.source)){
        const report=getConnectors(session)[source].getStatusReport();
        const code=result.failures[source];
        if(accepted.some(item=>item.source===source))data.setPortalReconnect(job.owner,source,false);
        else if((code==='AUTH_EXPIRED'||code==='CAPTCHA_REQUIRED') && (priorReports[source].isConfigured||priorReports[source].lastSuccessfulSyncAt||report.status==='auth_required'))data.setPortalReconnect(job.owner,source,true);
      }
    },
  });
  await scheduleExamPush(store,job.owner).catch(()=>console.warn('Academic notifications will retry scheduling in the daily sweep.'));
  return finished;
}

// 5.3 Trigger on-demand sync for a source or all sources.
app.post(['/api/sources/sync','/api/v1/sync'], handleAsync(async (req: Request, res: Response) => {
  const session = await requireSession(req, res);
  if (!session) return;
  const source = req.body?.source || 'all';
  if (!['all', 'vtop', 'lms', 'vitol'].includes(source)) {
    return res.status(400).json({ success: false, error: 'INVALID_SOURCE' });
  }
  const semesterId = req.body?.semesterId;
  if (semesterId !== undefined && (!['vtop','all'].includes(source) || typeof semesterId !== 'string' || !/^CH\d{8,}$/.test(semesterId))) {
    return res.status(400).json({success:false,error:'INVALID_SEMESTER'});
  }
  const store = sharedStorage();
  if (store) {
    const job = await store.reserveJob(session.user.studentId,sessionKey(session.token),source,semesterId);
    const enq = job ? await enqueue(job) : undefined;
    if (!job || !enq?.queued) {
      if (job && enq?.sendFailed && !job.dispatched_at) await store.failUndispatchedJob(job.id).catch(() => {});
      return res.status(503).json({success:false,message:'Could not queue the sync. Try again.'});
    }
    if(job.source!==source || (job.semester??null)!==(semesterId??null))return res.status(409).json({success:false,job:publicJob(job),message:'Another academic sync is already running. Wait for it to finish, then retry.'});
    return res.status(202).json({success:true, job:publicJob(job)});
  }
  const outcomes: Record<string, SyncOutcome> = {};
  const result = await performSync(session,source,semesterId,()=>appSessions.get(session.token)===session,
    (key,events,partial)=>{outcomes[key] = detector.processBatch(key,events,partial,false);});
  if (!result) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
  const {failures} = result;
  return res.status(Object.keys(failures).length && !result.successes ? 502 : 200).json({
    success: Object.keys(failures).length === 0,
    partial: result.successes > 0 && Object.keys(failures).length > 0,
    outcomes,
    results:result.results,
    failures,
    message:summarizeSources(result.results),
    statusReports: personalSourceStatus(session),
    health: personalHealth(session),
  });
}));

app.get(['/api/sources/sync/:id','/api/v1/sync/:id'], handleAsync(async (req,res) => {
  const id = String(req.params.id);
  const store = sharedStorage();
  const token = parseCookie(req.headers.cookie).catalyst_session;
  const status = store && token ? await store.readSyncStatus(sessionKey(token), idPattern.test(id) ? id : null) : undefined;
  if (store ? !status : !getSession(req)) return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
  if (!status?.job) return res.status(404).json({success:false,error:'NOT_FOUND'});
  return res.json({success:true,job:publicJob(status.job)});
}));

app.post('/api/sources/refresh-if-stale',handleAsync(async(req,res)=>{
  const session=await requireSession(req,res);
  if(!session)return;
  const store=sharedStorage();
  if(!store||!dailyAllowed())return res.status(200).json({scheduled:false});
  const connectors=getConnectors(session);
  const ready=academicSources.some(source=>{
    const report=connectors[source].getStatusReport();
    return !!connectors[source].getSession()&&report.status!=='auth_required'&&!(report.retryAfterAt&&report.retryAfterAt>Date.now());
  });
  if(!ready)return res.json({scheduled:false});
  const job=await store.reserveAutomaticJob(session.user.studentId,sessionKey(session.token));
  if(!job)return res.json({scheduled:false});
  const result=await enqueue(job);
  if(!result.queued){if(result.sendFailed)await store.failUndispatchedJob(job.id).catch(()=>{});return res.status(503).json({scheduled:false});}
  return res.status(202).json({scheduled:true,job:publicJob(job)});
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
    console.info(JSON.stringify({event:'daily_sync_triggered',day}));
    return res.status(202).json({scheduled:true});
  }
  const counts = await scheduleDailyBatches(day);
  return res.status(counts.failed ? 503 : 200).json(counts);
}));

// Bounded, oldest-first scheduled dispatch. The same database lease and
// cooldown are shared with foreground checks, so multiple triggers cannot
// continuously poll one student or bypass portal rate limits.
async function scheduleAcademicFreshness() {
  const store=sharedStorage();
  if(!store||!dailyAllowed())return {queued:0,failed:0};
  const configured=Number(process.env.CATALYST_FRESHNESS_BATCH_SIZE??'8');
  const limit=Number.isFinite(configured)?Math.min(40,Math.max(1,Math.trunc(configured))):8;
  const targets=await store.academicFreshnessBatch(limit);
  let queued=0,failed=0;
  for(const target of targets){
    const job=await store.reserveAutomaticJob(target.owner,target.id);
    if(!job)continue;
    const result=await enqueue(job);
    if(result.queued)queued++;
    else{failed++;if(result.sendFailed)await store.failUndispatchedJob(job.id).catch(()=>{});}
  }
  return {queued,failed};
}

app.get('/api/internal/academic-freshness',handleAsync(async(req,res)=>{
  const secret=process.env.CRON_SECRET;
  const header=req.get('authorization')||'';
  if(!secret||!crypto.timingSafeEqual(Buffer.from(sessionKey(header)),Buffer.from(sessionKey('Bearer '+secret))))return res.status(401).end();
  if(!dailyAllowed()||process.env.CATALYST_DISABLE_FREQUENT_SYNC==='true')return res.json({scheduled:false});
  const slot=Math.floor(Date.now()/1800000);
  if(process.env.VERCEL==='1'){
    await send(queueTopic,{freshness:slot},{idempotencyKey:'academic-freshness-'+slot,retentionSeconds:1800});
    return res.status(202).json({scheduled:true});
  }
  const result=await scheduleAcademicFreshness();
  return res.status(result.failed?503:200).json(result);
}));

async function scheduleDailyBatches(day:string) {
  const store = sharedStorage()!;
  let queued = 0;
  let failed = 0;
  const pending = await store.pendingDailyDispatch(day);
  for (let start = 0; start < pending.length; start += 10) {
    const results = await Promise.all(pending.slice(start,start+10).map(enqueue));
    queued += results.filter(r => r.queued).length;
    failed += results.filter(r => !r.queued).length;
  }
  if (failed) return {queued,failed};
  for (let batch = 0; batch < 10; batch++) {
    const targets = await store.dailyBatch(day);
    if (!targets.length) break;
    for (let start = 0; start < targets.length; start += 10) {
      const results = await Promise.all(targets.slice(start,start+10).map(async ({owner,id})=>{
        const job = await store.reserveJob(owner,id,'all',undefined,day);
        if (!job) return 'failed';
        if (job.status !== 'queued') return 'skipped';
        return (await enqueue(job)).queued ? 'queued' : 'failed';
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
  const freshness=(payload as {freshness?:unknown}|null)?.freshness;
  if(freshness!==undefined){
    if(typeof freshness==='number'&&Number.isInteger(freshness)&&freshness<=Math.floor(Date.now()/1800000)&&freshness>=Math.floor(Date.now()/1800000)-1&&dailyAllowed()&&process.env.CATALYST_DISABLE_FREQUENT_SYNC!=='true'){
      const result=await scheduleAcademicFreshness();
      console.info(JSON.stringify({event:'academic_freshness_dispatch',...result}));
      if(result.failed)throw new Error('Some academic freshness jobs could not be queued.');
    }
    return;
  }
  const value = (payload as {daily?:unknown} | null)?.daily;
  if (value === undefined) return runQueuedSync(payload);
  if (dailyAllowed() && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const result = await scheduleDailyBatches(value);
    if (process.env.VERCEL === '1') console.info(JSON.stringify({event:'daily_sync_dispatch',day:value,...result}));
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
  const existing=(await store.examPushSubscriptions(owner)).find(device=>device.id===sessionKey(req.body.endpoint));
  const academicSince=(req.body as {academic?:unknown}).academic===true ? existing?.academicSince??Date.now() : existing?.academicSince;
  await store.saveExamPush(owner,{endpoint:req.body.endpoint,keys:{p256dh:req.body.keys.p256dh,auth:req.body.keys.auth}},academicSince,existing?.preferences);
  if(academicSince)await store.mutateRepository(owner,data=>data.setAcademicPushVisibility(owner,visibleEvents(session,data)));
  await scheduleExamPush(store,owner).catch(()=>console.warn('Academic notifications will retry scheduling in the daily sweep.'));
  res.status(201).json({enabled:true,academic:!!academicSince});
}));

app.post('/api/exam-push/device',handleAsync(async(req,res)=>{
  const session=await requireSession(req,res);
  if (!session) return;
  const store=sharedStorage();
  if (!store || !pushKeys()) return res.status(503).json({error:'PUSH_UNAVAILABLE'});
  if (!validPushEndpoint(req.body?.endpoint) || !['status','disable','test','preferences'].includes(req.body?.action)) {
    return res.status(400).json({error:'INVALID_DEVICE'});
  }
  const owner=session.user.studentId;
  const id=sessionKey(req.body.endpoint);
  if (req.body.action==='disable') {
    await store.deleteExamPush(owner,id);
    return res.json({enabled:false});
  }
  if(req.body.action==='status'){
    const device=(await store.examPushSubscriptions(owner)).find(item=>item.id===id);
    return res.json({enabled:!!device,academic:!!device?.academicSince,preferences:device?.preferences});
  }
  if(req.body.action==='preferences'){
    if(!validPushPreferences(req.body.preferences))return res.status(400).json({error:'INVALID_PREFERENCES'});
    if(!await store.updatePushPreferences(owner,id,req.body.preferences))return res.status(410).json({error:'DEVICE_NOT_REGISTERED'});
    await scheduleExamPush(store,owner).catch(()=>{});
    return res.json({enabled:true,academic:true,preferences:req.body.preferences});
  }
  if (!await store.hasExamPush(owner,id)) return res.status(410).json({error:'DEVICE_NOT_REGISTERED'});
  const minute=Math.floor(Date.now()/60000);
  const claimId=sessionKey('test:'+id+':'+minute);
  if (!await store.claimExamPush(claimId,Date.now()+120000)) {
    return res.status(429).json({error:'TEST_ALREADY_SENT'});
  }
  try {
    await queueExamPushTest(owner,id);
    res.status(202).json({queued:true});
  } catch {
    await store.retryExamPush(claimId).catch(() => {});
    res.status(502).json({error:'PUSH_QUEUE_FAILED'});
  }
}));

// University sign-in is performed only through the attended VTOP flow.
app.post('/api/sources/connect',handleAsync(async (req,res)=>{
  if(!await requireSession(req,res))return;
  return res.status(409).json({success:false,error:'USE_VTOP_LOGIN',message:'Sign in through VTOP, then sync LMS or VITOL to use the private account details published there.'});
}));

async function handlePortalConnectError(
  res: Response,
  session: AppSession,
  store: SharedStorage | undefined,
  error: unknown,
  fallbackMessage: string
) {
  const known = error instanceof PortalCredentialError || error instanceof MoodleError;
  const code = known ? error.code : undefined;
  const message = known ? error.message : fallbackMessage;
  if (code === 'AUTH_EXPIRED' || code === 'RATE_LIMITED') {
    if (store && !await store.activeJob(session.user.studentId)) {
      await store.updateSession(sessionKey(session.token), session.revision!, saveSession(session)).catch(() => false);
    }
    if (code === 'RATE_LIMITED') {
      const retryAfterMs = known && error.retryAfterAt ? Math.max(1000, error.retryAfterAt - Date.now()) : 60_000;
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
      return res.status(429).json({ success: false, error: 'RATE_LIMITED', message });
    }
    const status = error instanceof PortalCredentialError ? 409 : 401;
    return res.status(status).json({ success: false, error: 'AUTH_EXPIRED', message });
  }
  return res.status(502).json({ success: false, ...(code ? { error: code } : {}), message });
}

// Read only the labels and hosts of the signed-in student's published accounts.
app.post('/api/sources/vitol/published-accounts',handleAsync(async(req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  const store=sharedStorage();
  if(store && await store.activeJob(session.user.studentId))
    return res.status(409).json({success:false,message:'Wait for the active academic sync to finish.'});
  const connectors=getConnectors(session);
  try{
    const accounts=await connectors.vtop.fetchPortalAccountOptions('vitol');
    if(store && (await store.activeJob(session.user.studentId) || !await store.updateSession(sessionKey(session.token),session.revision!,saveSession(session))))
      return res.status(409).json({success:false,message:'Your workspace changed. Refresh and try again.'});
    if(!store && appSessions.get(session.token)!==session)return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
    return res.json({success:true,accounts});
  }catch(error){
    return handlePortalConnectError(res,session,store,error,'Could not read your published VITOL accounts.');
  }
}));

app.post('/api/sources/vitol/connect-published',handleAsync(async(req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  const label=req.body?.label,host=req.body?.host;
  if(typeof label!=='string'||label.length>512||typeof host!=='string'||!/^vitolcc[12]?\.vit\.ac\.in$/.test(host))
    return res.status(400).json({success:false,message:'Select one of your published VITOL accounts.'});
  const store=sharedStorage();
  if(store && await store.activeJob(session.user.studentId))
    return res.status(409).json({success:false,message:'Wait for the active academic sync to finish.'});
  const connectors=getConnectors(session);
  try{
    const account=await connectors.vtop.fetchPortalAccount('vitol',{label,host});
    await connectors.vitol.authenticatePublished(account);
    session.vitolSessionSemester=connectors.vtop.getVerifiedTimetable()?.semesterId;
    if(store && (await store.activeJob(session.user.studentId) || !await store.updateSession(sessionKey(session.token),session.revision!,saveSession(session))))
      return res.status(409).json({success:false,message:'Your workspace changed. Refresh and try again.'});
    if(!store && appSessions.get(session.token)!==session)return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
    return res.json({success:true,message:'VITOL connected using the details published in VTOP.'});
  }catch(error){
    return handlePortalConnectError(res,session,store,error,'Could not connect the published account.');
  }
}));

// Optional direct LMS login when the student changed their Moodle password from VTOP's default.
// The university account is constrained to the authenticated CATlas student.
app.post('/api/sources/lms/connect',handleAsync(async (req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  const password=req.body?.password;
  if(typeof password!=='string'||!password.length||password.length>512)
    return res.status(400).json({success:false,message:'Enter your LMS password.'});
  delete req.body.password;
  const store=sharedStorage();
  if(store && await store.activeJob(session.user.studentId))
    return res.status(409).json({success:false,message:'An academic sync is running. Try again when it finishes.'});
  const connectors=getConnectors(session);
  try {
    await connectors.lms.authenticatePublished({username:session.user.studentId,password,host:'lms.vit.ac.in'});
  } catch(error) {
    return handlePortalConnectError(res,session,store,error,'LMS could not confirm your login. Try again.');
  }
  if(store){
    if(await store.activeJob(session.user.studentId) || !await store.updateSession(sessionKey(session.token),session.revision!,saveSession(session)))
      return res.status(409).json({success:false,message:'Your workspace changed. Open Sources and try again.'});
    const job=await store.reserveJob(session.user.studentId,sessionKey(session.token),'lms').catch(()=>undefined);
    const enq=job ? await enqueue(job) : undefined;
    const queued=!!enq?.queued;
    if(job && enq?.sendFailed && !job.dispatched_at){
      await store.failUndispatchedJob(job.id).catch(()=>{});
    }
    const data=await store.getRepository(session.user.studentId);
    const events=visibleEvents(session,data);
    const statusReports=personalSourceStatus(session,data,events);
    res.setHeader('Cache-Control','no-store');
    return res.json({
      success:true,
      syncJob:queued ? publicJob(job!) : undefined,
      message:queued ? 'LMS sign-in verified. Syncing LMS next.' : 'LMS sign-in verified. Use Sync to check your assignments.',
      statusReports,
      health:personalHealth(session,data,statusReports),
      events,
    });
  }
  const result=await performSync(
    session,
    'lms',
    undefined,
    ()=>appSessions.get(session.token)===session,
    (key,events,partial)=>detector.processBatch(key,events,partial,false),
    true,
  );
  if(!result || appSessions.get(session.token)!==session)
    return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
  const events=visibleEvents(session,repository);
  const statusReports=personalSourceStatus(session,repository,events);
  res.setHeader('Cache-Control','no-store');
  return res.json({
    success:true,
    message:Object.keys(result.failures).length?summarizeSources(result.results):'LMS sign-in verified and synced.',
    statusReports,
    health:personalHealth(session,repository,statusReports),
    events,
  });
}));

// Optional direct VITOL login when VTOP's published credentials menu is unavailable.
// The university account is constrained to the authenticated CATlas student.
app.post('/api/sources/vitol/connect',handleAsync(async (req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  const password=req.body?.password,site=req.body?.site;
  if(typeof password!=='string'||!password.length||password.length>512||!['vitolcc','vitolcc1','vitolcc2'].includes(site))
    return res.status(400).json({success:false,message:'Enter your VITOL password and select its official portal.'});
  delete req.body.password;
  const store=sharedStorage();
  if(store && await store.activeJob(session.user.studentId))
    return res.status(409).json({success:false,message:'An academic sync is running. Try again when it finishes.'});
  const connectors=getConnectors(session);
  try {
    await connectors.vitol.authenticate(session.user.studentId,password,site);
    session.vitolSessionSemester=connectors.vtop.getVerifiedTimetable()?.semesterId;
    if(store && (await store.activeJob(session.user.studentId) || !await store.updateSession(sessionKey(session.token),session.revision!,saveSession(session))))
      return res.status(409).json({success:false,message:'Your workspace changed. Open Sources and try again.'});
    if(!store && appSessions.get(session.token)!==session)
      return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
    res.setHeader('Cache-Control','no-store');
    return res.json({success:true,message:'VITOL sign-in verified. Sync to check your quizzes.'});
  } catch(error) {
    return handlePortalConnectError(res,session,store,error,'VITOL could not confirm your login. Try again.');
  }
}));

app.post('/api/sources/disconnect',handleAsync(async (req,res)=>{
  const session=await requireSession(req,res);if(!session)return;
  const source=req.body?.source;
  if(!['vtop','lms','vitol'].includes(source))return res.status(400).json({success:false,error:'INVALID_SOURCE'});
  const store = sharedStorage();
  if(store && await store.activeJob(session.user.studentId))return res.status(409).json({success:false,error:'SYNC_ACTIVE',message:'An academic sync is running. Wait for it to finish before disconnecting.'});
  getConnectors(session)[source as 'vtop'|'lms'|'vitol'].clearSession();
  if (store && (await store.activeJob(session.user.studentId) || !await store.updateSession(sessionKey(session.token),session.revision!,saveSession(session)))) {
    return res.status(409).json({success:false,error:'SESSION_CHANGED'});
  }
  if(store)await store.mutateRepository(session.user.studentId,data=>{
    data.setPortalReconnect(session.user.studentId,source as 'vtop'|'lms'|'vitol',false);
    data.setAcademicPushVisibility(session.user.studentId,visibleEvents(session,data).filter(event=>event.origin!==source));
  });
  return res.json({success:true});
}));

app.get(['/api/sources/status','/api/v1/sources'], handleAsync(async (req: Request, res: Response) => {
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

// SPA Client Route Fallback
app.use('/api',(_req:Request,res:Response)=>res.status(404).json({success:false,error:'NOT_FOUND',message:'This API endpoint does not exist.'}));
app.use((error:unknown,req:Request,res:Response,next:express.NextFunction)=>{
  if(res.headersSent)return next(error);
  if(!req.path.startsWith('/api'))return next(error);
  // Never log upstream HTML, cookies, tokens or credentials.
  console.error(JSON.stringify({event:'api_request_failed',method:req.method,category:'unexpected_backend_error'}));
  return res.status(503).json({success:false,error:'BACKEND_UNAVAILABLE',message:'CATlas could not complete this request. Saved academic data is retained.'});
});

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
    console.log(`[CATlas] Stage 2C Server running at http://localhost:${PORT}`);
  });
}

export { app };
