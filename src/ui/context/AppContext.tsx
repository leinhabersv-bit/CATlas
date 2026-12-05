import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {readPageRoute} from '../../pageRoute.js';
import {clearOfflineSchedule, offlineScheduleKey, readOfflineSchedule, saveOfflineSchedule} from '../offlineSchedule.js';
import {currentExamSubscription} from '../components/ExamPushSettings.js';
import { 
  CanonicalEvent, 
  EventFieldChange, 
  NotificationRecord, 
  SourceHealth, 
  SourceStatusReport,
  ScreenId, 
  ClassRoom, 
  AppUser
} from '../types.js';

import type { ClassroomAction, ClassroomSnapshot, PersonalEvent } from '../../domain/classrooms.js';

const maskSeatingKey = 'catalyst-mask-seating-v1';
class WorkspaceResponseError extends Error {}

type SyncJobView = {id:string; source:string; status:string; message?:string};
type DailySyncPreference = {available:boolean; enabled:boolean};
type VtopLoginFields = {sessionId:string; username:string; password:string; captchaStr:string; syncAll?:boolean};

interface AppContextType {
  activeScreen: ScreenId;
  navigateTo: (screen: ScreenId, params?: { eventId?: string; roomId?: string }) => void;
  selectedEventId: string | null;
  selectedRoomId: string | null;
  
  // User Authentication State
  currentUser: AppUser | null;
  isAuthenticated: boolean;
  isOffline: boolean;
  logout: () => Promise<void>;

  // Real VTOP Auth Flow
  fetchVtopCaptcha: () => Promise<{ success: boolean; sessionId?: string; captchaImage?: string; error?: string; interactiveChallenge?: boolean }>;
  loginVtop: (params: VtopLoginFields) => Promise<{ success: boolean; syncSuccess?: boolean; message?: string; error?: string; eventCount?: number }>;
  
  // Real API state
  events: CanonicalEvent[];
  health: Record<string, SourceHealth>;
  sourceReports: Record<string, SourceStatusReport>;
  changes: EventFieldChange[];
  notifications: NotificationRecord[];
  isLoading: boolean;
  feedbackMessage: { text: string; type: 'success' | 'warning' | 'error' | 'info' } | null;
  
  // Actions
  refreshData: () => Promise<void>;
  syncSource: (source?: 'vtop' | 'lms' | 'vitol' | 'all', semesterId?: string) => Promise<void>;
  syncJob: SyncJobView | null;
  dailySync: DailySyncPreference;
  setDailySync: (enabled:boolean)=>Promise<void>;
  markNotificationRead: (id: string) => void;
  disconnectSource: (source:'vtop'|'lms'|'vitol')=>Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  plannerAlertsEnabled: boolean;
  setPlannerAlerts: (enabled:boolean) => Promise<void>;
  clearFeedback: () => void;
  
  // Theme & Preferences
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  lockScreenMasking: boolean;
  setLockScreenMasking: (enabled: boolean) => void;
  
  // Collaborative Rooms State
  rooms: ClassRoom[];
  personalEvents: PersonalEvent[];
  classroomsLoading: boolean;
  classroomAction: (action: ClassroomAction) => Promise<{ roomId?: string } | null>;
}

const initialRooms: ClassRoom[] = [];

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const authEpoch = useRef(0);
  const workspaceRead = useRef(0);
  const finishedJob = useRef<string>(undefined);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const [workspaceExpiry, setWorkspaceExpiry] = useState<number>();

  const [activeScreen, setActiveScreen] = useState<ScreenId>(() => readPageRoute(window.location.pathname).screen);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  
  const [events, setEvents] = useState<CanonicalEvent[]>([]);
  const [health, setHealth] = useState<Record<string, SourceHealth>>({});
  const [sourceReports, setSourceReports] = useState<Record<string, SourceStatusReport>>({});
  const [changes, setChanges] = useState<EventFieldChange[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [plannerAlertsEnabled, setPlannerAlertsEnabled] = useState(false);
  
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [syncJob, setSyncJob] = useState<SyncJobView | null>(null);
  const [dailySync, setDailySyncPreference] = useState<DailySyncPreference>({available:false,enabled:false});
  const [feedbackMessage, setFeedbackMessage] = useState<{ text: string; type: 'success' | 'warning' | 'error' | 'info' } | null>(null);
  
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      if (p.get('theme') === 'light') return 'light';
      if (p.get('theme') === 'dark') return 'dark';
      try { if (localStorage.getItem('catalyst-theme') === 'light') return 'light'; } catch {}
    }
    return 'dark';
  });
  const [lockScreenMasking, setLockScreenMaskingState] = useState<boolean>(() => {
    try { return localStorage.getItem(maskSeatingKey) === '1'; } catch { return false; }
  });
  const [rooms, setRooms] = useState<ClassRoom[]>(initialRooms);
  const [personalEvents, setPersonalEvents] = useState<PersonalEvent[]>([]);
  const [classroomsLoading, setClassroomsLoading] = useState(true);
  const classroomRead = useRef(0);
  const classroomPending = useRef(false);
  const invite = useRef(new URLSearchParams(window.location.search).get('join'));

  // Sync theme class to document
  useEffect(() => {
    try { localStorage.setItem('catalyst-theme',theme); } catch {}
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }
  }, [theme]);

  // Resolve directly opened pages and browser back/forward navigation.
  useEffect(() => {
    const readRoute = () => {
      const route = readPageRoute(window.location.pathname);
      setSelectedEventId(route.eventId ?? null);
      setSelectedRoomId(route.roomId ?? null);
      setActiveScreen(route.screen);
    };
    readRoute();
    window.addEventListener('popstate', readRoute);
    return () => window.removeEventListener('popstate', readRoute);
  }, []);

  const navigateTo = useCallback((screen: ScreenId, params?: { eventId?: string; roomId?: string }) => {
    setSelectedEventId(params?.eventId ?? null);
    setSelectedRoomId(params?.roomId ?? null);
    setActiveScreen(screen);
    window.scrollTo({ top: 0, behavior: 'instant' });

    // Update browser history URL
    let path = `/${screen}`;
    if (screen === 'exam-detail' && params?.eventId) path = `/exams/${encodeURIComponent(params.eventId)}`;
    if (screen === 'room-detail' && params?.roomId) path = `/rooms/${encodeURIComponent(params.roomId)}`;
    if ((screen === 'new-deadline' || screen === 'invite') && params?.roomId) path += `/${encodeURIComponent(params.roomId)}`;
    if (screen === 'landing') path = '/';
    window.history.pushState(null, '', path);
  }, []);

  const forgetWorkspace = useCallback(() => {
    authEpoch.current++;
    clearOfflineSchedule();
    setWorkspaceExpiry(undefined);
    setCurrentUser(null); setIsAuthenticated(false);
    setEvents([]); setChanges([]); setNotifications([]); setHealth({}); setSourceReports({});
    setRooms([]); setPersonalEvents([]);
    setIsLoading(false);
    setSyncJob(null);
    setPlannerAlertsEnabled(false);
    setDailySyncPreference({available:false,enabled:false});
  }, []);

  const refreshData = useCallback(async () => {
    const epoch = authEpoch.current;
    const request = ++workspaceRead.current;
    const isCurrent = () => epoch === authEpoch.current && request === workspaceRead.current;
    try {
      setIsLoading(true);
      if (!navigator.onLine) throw new TypeError('Offline');
      const response = await fetch('/api/workspace');
      if (!isCurrent()) return;
      if (response.status === 401) {
        setIsOffline(false);
        forgetWorkspace();
        return;
      }
      if (!response.ok) throw new WorkspaceResponseError('Workspace unavailable');
      const data = await response.json().catch(() => null);
      if (!isCurrent()) return;
      if (!data || !data.user || !Array.isArray(data.events) || !Array.isArray(data.changes) ||
          !Array.isArray(data.notifications) || !data.health || !data.statusReports || !data.dailySync) {
        throw new WorkspaceResponseError('Workspace response incomplete');
      }
      setCurrentUser(data.user);
      setIsAuthenticated(true);
      setIsOffline(false);
      setWorkspaceExpiry(Number.isFinite(data.expiresAt) ? data.expiresAt : undefined);
      saveOfflineSchedule(data);
      setEvents(data.events);
      setChanges(data.changes);
      setNotifications(data.notifications);
      setPlannerAlertsEnabled(data.plannerAlertsEnabled === true);
      setHealth(data.health);
      setSourceReports(data.statusReports);
      if (data.syncJob && data.syncJob.id !== finishedJob.current) setSyncJob(data.syncJob);
      setDailySyncPreference(data.dailySync);
    } catch (err) {
      if (!isCurrent()) return;
      const isNetworkFailure = !navigator.onLine || (err instanceof TypeError && !(err instanceof WorkspaceResponseError));
      if (!isNetworkFailure) {
        setIsOffline(false);
        setFeedbackMessage({
          text: 'CATalystCC server is temporarily unavailable. Please try again.',
          type: 'error',
        });
        return;
      }
      setIsOffline(true);
      const saved = readOfflineSchedule();
      if (!saved) {
        forgetWorkspace();
        return;
      }
      setWorkspaceExpiry(saved.expiresAt);
      setCurrentUser(saved.user);
      setIsAuthenticated(true);
      setEvents(saved.events);
      setHealth(saved.health);
      setSourceReports(saved.statusReports);
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }, [forgetWorkspace]);

  useEffect(() => {
    if (!isOffline || workspaceExpiry === undefined) return;
    let timer: number | undefined;
    const checkExpiry = () => {
      window.clearTimeout(timer);
      const remaining = workspaceExpiry - Date.now();
      if (remaining <= 0) forgetWorkspace();
      else timer = window.setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
    };
    checkExpiry();
    window.addEventListener('focus',checkExpiry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus',checkExpiry);
    };
  }, [forgetWorkspace,isOffline,workspaceExpiry]);

  const watchedJob = syncJob?.id;
  useEffect(() => {
    if (!watchedJob || !isAuthenticated || isOffline) return;
    const controller = new AbortController();
    const epoch = authEpoch.current;
    const startedAt = Date.now();
    let timer: number | undefined;
    let checking = false;
    const retry = (delay:number) => {
      timer = window.setTimeout(() => void check(), delay + Math.random() * 600);
    };
    const check = async () => {
      if (checking || document.hidden || controller.signal.aborted || epoch !== authEpoch.current) return;
      checking = true;
      try {
        const response = await fetch('/api/sources/sync/' + encodeURIComponent(watchedJob),{signal:controller.signal});
        if (controller.signal.aborted || epoch !== authEpoch.current) return;
        if (response.status === 401 || response.status === 404) {
          finishedJob.current = watchedJob;
          setSyncJob(null);
          if (response.status === 401) void refreshData();
          else setFeedbackMessage({text:'Could not confirm sync completion. Try syncing again.',type:'warning'});
          return;
        }
        if (!response.ok) {retry(8000);return;}
        const {job} = await response.json() as {job:SyncJobView};
        if (controller.signal.aborted || epoch !== authEpoch.current) return;
        if (job.status === 'queued' || job.status === 'running') {
          setSyncJob(job);
          const recentlyStarted = Date.now() - startedAt < 12000;
          retry(recentlyStarted ? (job.status === 'running' ? 1300 : 2200) : 4500);
          return;
        }
        finishedJob.current = watchedJob;
        setSyncJob(null);
        setFeedbackMessage({
          text:job.status === 'succeeded'
            ? job.source === 'all' ? 'All sources synced.' : `${job.source.toUpperCase()} synced.`
            : job.message || 'Sync could not be completed.',
          type:job.status === 'succeeded' ? 'success' : 'warning',
        });
        void refreshData();
      } catch {
        if (!controller.signal.aborted) retry(8000);
      } finally {
        checking = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.hidden || checking) return;
      window.clearTimeout(timer);
      void check();
    };
    void check();
    document.addEventListener('visibilitychange',onVisibilityChange);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange',onVisibilityChange);
    };
  }, [watchedJob,isAuthenticated,isOffline,refreshData]);

  const setDailySync = async (enabled:boolean) => {
    const epoch = authEpoch.current;
    try {
      const response = await fetch('/api/sources/daily-sync',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled}),
      });
      if (!response.ok) throw new Error('Preference unavailable.');
      const preference = await response.json();
      if (epoch === authEpoch.current) setDailySyncPreference(preference);
    } catch {
      if (epoch === authEpoch.current) setFeedbackMessage({text:'Could not update daily sync. Try again.',type:'error'});
    }
  };

  const syncSource = async (source: 'vtop' | 'lms' | 'vitol' | 'all' = 'all', semesterId?: string) => {
    if (isOffline || !navigator.onLine) return;
    const epoch=authEpoch.current;
    try {
      setIsLoading(true);
      const res = await fetch('/api/sources/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, semesterId }),
      });
      if (epoch !== authEpoch.current) return;
      if (res.status === 401) { await refreshData(); return; }
      const data = await res.json().catch(() => null);
      if (epoch !== authEpoch.current) return;
      if (!res.ok) {
        if (data?.statusReports) setSourceReports(data.statusReports);
        if (data?.health) setHealth(data.health);
        const reasons = data?.failures
          ? Object.entries(data.failures).map(([key, code]) => `${key.toUpperCase()}: ${data.statusReports?.[key]?.lastErrorMessage || code}`)
          : [];
        setFeedbackMessage({
          text: data?.message || data?.error || (reasons.length ? reasons.join(' • ') : `Source sync failed (HTTP ${res.status}). Please try again.`),
          type: 'error',
        });
        await refreshData();
        return;
      }
      if (!data) {
        setFeedbackMessage({
          text: 'Unexpected response during source sync. Please try again.',
          type: 'error',
        });
        await refreshData();
        return;
      }
      if (data.statusReports) setSourceReports(data.statusReports);
      if (data.health) setHealth(data.health);
      if (res.status === 202 && data.job) {
        setSyncJob(data.job);
        setFeedbackMessage(null);
        return;
      }
      if (data.success) {
        setFeedbackMessage({
          text: source === 'all' ? 'All sources synced.' : `${source.toUpperCase()} synced.`,
          type: 'success',
        });
        await refreshData();
      } else {
        const reasons=Object.entries(data.failures || {}).map(([key,code])=>`${key.toUpperCase()}: ${data.statusReports?.[key]?.lastErrorMessage || code}`);
        setFeedbackMessage({
          text: data.message || data.error || `${Object.keys(data.outcomes || {}).length?'Some sources synced. ':''}${reasons.join(' • ') || 'Source synchronization could not be verified.'}`,
          type: 'error',
        });
        await refreshData();
      }
    } catch {
      if (epoch !== authEpoch.current) return;
      setFeedbackMessage({
        text: 'Could not reach CATalystCC during source sync. Please check your connection and try again.',
        type: 'error',
      });
    } finally {
      if (epoch === authEpoch.current) setIsLoading(false);
    }
  };

  const disconnectSource = async (source: 'vtop' | 'lms' | 'vitol') => {
    if (isOffline || !navigator.onLine) {
      setFeedbackMessage({ text: 'Connect to the internet to disconnect a source.', type: 'warning' });
      return;
    }
    const epoch = authEpoch.current;
    try {
      const res = await fetch('/api/sources/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source }),
      });
      if (epoch !== authEpoch.current) return;
      if (res.status === 401) {
        await refreshData();
        return;
      }
      const data = await res.json().catch(() => null);
      if (epoch !== authEpoch.current) return;
      if (!res.ok) {
        setFeedbackMessage({
          text: typeof data?.message === 'string' ? data.message : `Could not disconnect ${source.toUpperCase()}. Please try again.`,
          type: 'error',
        });
        return;
      }
      setFeedbackMessage({ text: `${source.toUpperCase()} disconnected.`, type: 'info' });
      await refreshData();
    } catch {
      if (epoch !== authEpoch.current) return;
      setFeedbackMessage({
        text: `Could not reach CATalystCC to disconnect ${source.toUpperCase()}.`,
        type: 'error',
      });
    }
  };

  useEffect(() => {
    const onConnectionChange = () => void refreshData();
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== offlineScheduleKey) return;
      if (event.newValue === null) {
        forgetWorkspace();
        if (navigator.onLine) void refreshData();
        return;
      }
      if (navigator.onLine) {
        void refreshData();
      } else {
        const saved = readOfflineSchedule();
        if (!saved) {
          forgetWorkspace();
          return;
        }
        authEpoch.current++;
        setWorkspaceExpiry(saved.expiresAt);
        setCurrentUser(saved.user);
        setIsAuthenticated(true);
        setEvents(saved.events);
        setHealth(saved.health);
        setSourceReports(saved.statusReports);
      }
    };
    void refreshData();
    window.addEventListener('online',onConnectionChange);
    window.addEventListener('offline',onConnectionChange);
    window.addEventListener('storage',onStorage);
    return () => {
      window.removeEventListener('online',onConnectionChange);
      window.removeEventListener('offline',onConnectionChange);
      window.removeEventListener('storage',onStorage);
    };
  }, [forgetWorkspace,refreshData]);

  useEffect(() => {
    if (!isAuthenticated || activeScreen !== 'updates' || !plannerAlertsEnabled) return;
    const refreshOpenInbox = () => { if (!document.hidden) void refreshData(); };
    refreshOpenInbox();
    const timer = window.setInterval(refreshOpenInbox, 60000);
    document.addEventListener('visibilitychange', refreshOpenInbox);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshOpenInbox);
    };
  }, [activeScreen,isAuthenticated,plannerAlertsEnabled,refreshData]);

  const logout = async () => {
    try {
      setIsLoading(true);
      const subscription = await currentExamSubscription().catch(() => undefined);
      const response = await fetch('/api/sources/vtop/logout', subscription
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pushEndpoint: subscription.endpoint }) }
        : { method: 'POST' });
      if (!response.ok) throw new Error('Server did not confirm logout');
      if (subscription) await subscription.unsubscribe().catch(() => false);
      setFeedbackMessage({ text: 'Signed out. Sign in to VTOP again to reconnect.', type: 'info' });
    } catch {
      setFeedbackMessage({ text: 'Signed out on this device. Reconnect online to confirm with the server if needed.', type: 'warning' });
    } finally {
      forgetWorkspace();
      setIsLoading(false);
      navigateTo('landing');
    }
  };

  const fetchVtopCaptcha = async () => {
    const failure = 'Could not load the VTOP CAPTCHA. Select Refresh CAPTCHA to try again.';
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch('/api/sources/vtop/captcha', {
          cache: 'no-store', headers: {Accept: 'application/json'},
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success === true && typeof data.sessionId === 'string' &&
            typeof data.captchaImage === 'string' && data.captchaImage.startsWith('data:image/')) {
          return {success: true, sessionId: data.sessionId, captchaImage: data.captchaImage};
        }
        const blocked = res.status === 401 || res.status === 403 || res.status === 429 ||
          res.headers?.get('cf-mitigated') === 'challenge';
        if (!blocked && attempt === 0 && ((!data && (res.ok || res.status >= 500)) ||
          data?.error === 'UPSTREAM_RESPONSE_UNEXPECTED')) continue;
        return {
          success: false,
          interactiveChallenge: data?.error === 'VTOP_INTERACTIVE_CHALLENGE',
          error: typeof data?.message === 'string' ? data.message : failure,
        };
      }
    } catch {
      return {success: false, error: failure};
    }
    return {success: false, error: failure};
  };

  const loginVtop = async (params: VtopLoginFields) => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 30_000);
    const epoch = ++authEpoch.current;
    let pendingRefresh: Promise<void> | undefined;
    let postLoginEpoch: number | undefined;
    try {
      setIsLoading(true);
      setFeedbackMessage(null);
      const res = await fetch('/api/sources/vtop/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(params),
        signal: controller.signal,
      });
      if (epoch !== authEpoch.current) {
        return { success: false, message: 'VTOP sign-in was cancelled.' };
      }
      const data = await res.json().catch(() => null);
      if (epoch !== authEpoch.current) {
        return { success: false, message: 'VTOP sign-in was cancelled.' };
      }
      if (res.ok && data?.success === true && typeof data.user?.studentId === 'string') {
        const authedId = data.user.studentId;
        const saved = readOfflineSchedule();
        const verifiedCopy = saved?.user.studentId === authedId ? saved : undefined;
        if (!verifiedCopy) clearOfflineSchedule();
        setWorkspaceExpiry(verifiedCopy?.expiresAt);
        const joiningClass = Boolean(invite.current);
        setFeedbackMessage({
          text: data.message || 'VTOP authentication verified.',
          type: data.syncSuccess || data.syncJob ? 'success' : 'warning',
        });
        const studentUser: AppUser = {
          id: `user_${authedId.toLowerCase()}`,
          studentId: authedId,
          name: data.studentName || 'VTOP Student',
          vtopConnected: data.report ? data.report.isConfigured : true,
        };
        setRooms([]);
        setPersonalEvents([]);
        setClassroomsLoading(true);
        setCurrentUser(studentUser);
        setIsAuthenticated(true);
        setSyncJob(data.syncJob ?? null);
        setEvents(data.events ?? verifiedCopy?.events ?? []);
        setChanges([]);
        setNotifications([]);
        setPlannerAlertsEnabled(false);
        const previousReports = {...verifiedCopy?.statusReports};
        delete previousReports.vtop;
        setSourceReports(data.statusReports ?? (data.report ? {...previousReports,vtop:data.report} : previousReports));
        setHealth(data.health ? {vtop:data.health} : verifiedCopy?.health ?? {});
        authEpoch.current++;
        postLoginEpoch = authEpoch.current;
        const route=readPageRoute(window.location.pathname).screen;
        const reconnectingFromHome=!!params.syncAll && (route==='landing' || route==='dashboard');
        if (!joiningClass && route!=='calendar' && (!isAuthenticated || reconnectingFromHome)) navigateTo('calendar');
        pendingRefresh = refreshData();
        return { success: true, syncSuccess: data.syncSuccess, message: data.message, eventCount: data.events?.length };
      } else {
        const msg = typeof data?.message === 'string' ? data.message : 'Could not complete VTOP sign-in. Refresh the CAPTCHA and try again.';
        return { success: false, message: msg, error: typeof data?.error === 'string' ? data.error : undefined };
      }
    } catch {
      if (epoch !== authEpoch.current) {
        return { success: false, message: 'VTOP sign-in was cancelled.' };
      }
      const msg = controller.signal.aborted
        ? 'VTOP sign-in timed out. Please try again.'
        : 'Could not reach CATalystCC for VTOP sign-in. Please try again.';
      return { success: false, message: msg };
    } finally {
      window.clearTimeout(timeoutId);
      if (pendingRefresh) {
        void pendingRefresh.finally(() => {
          if (postLoginEpoch === authEpoch.current) setIsLoading(false);
        });
      } else if (epoch === authEpoch.current) {
        setIsLoading(false);
      }
    }
  };

  const markNotificationRead = (id: string) => {
    const epoch = authEpoch.current;
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    void fetch(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }).then((res) => {
      if (epoch !== authEpoch.current) return;
      if (!res.ok) void refreshData();
    }).catch(() => {
      if (epoch === authEpoch.current) void refreshData();
    });
  };

  const markAllNotificationsRead = async () => {
    const epoch = authEpoch.current;
    try {
      const response = await fetch('/api/notifications/read-all', {method:'POST'});
      if (epoch !== authEpoch.current) return;
      if (response.status === 401) { await refreshData(); return; }
      if (!response.ok) throw new Error();
      const result = await response.json() as {ids: string[]};
      if (epoch !== authEpoch.current) return;
      const readIds = new Set(result.ids);
      setNotifications(items => items.map(item => readIds.has(item.id) ? {...item,isRead:true} : item));
      void refreshData();
    } catch {
      if (epoch === authEpoch.current) setFeedbackMessage({type:'error',text:'Could not mark updates as read. Try again.'});
    }
  };

  const setPlannerAlerts = async (enabled:boolean) => {
    const epoch = authEpoch.current;
    try {
      const response = await fetch('/api/notifications/planner-preference', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({enabled}),
      });
      if (epoch !== authEpoch.current) return;
      if (response.status === 401) {await refreshData(); return;}
      if (!response.ok) throw new Error();
      setPlannerAlertsEnabled(enabled);
      await refreshData();
    } catch {
      if (epoch === authEpoch.current) setFeedbackMessage({type:'error',text:'Could not save Calendar alerts. Try again.'});
    }
  };

  const clearFeedback = useCallback(() => setFeedbackMessage(null), []);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const setLockScreenMasking = useCallback((enabled: boolean) => {
    setLockScreenMaskingState(enabled);
    try { localStorage.setItem(maskSeatingKey, enabled ? '1' : '0'); } catch {}
  }, []);

  const applyClassrooms = useCallback((snapshot: ClassroomSnapshot) => {
    setRooms(snapshot.rooms);
    setPersonalEvents(snapshot.personalEvents);
    setClassroomsLoading(false);
  }, []);

  const classroomAction = useCallback(async (action: ClassroomAction) => {
    if (isOffline || !navigator.onLine) {
      setFeedbackMessage({type:'warning',text:'Connect to the internet to change calendar or classroom data.'});
      return null;
    }
    if (classroomPending.current) {
      setFeedbackMessage({type:'info',text:'Another calendar change is still saving. Please try again in a moment.'});
      return null;
    }
    classroomPending.current = true;
    const epoch = authEpoch.current;
    classroomRead.current++;
    try {
      const response = await fetch('/api/classrooms', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(action),
      });
      if (epoch !== authEpoch.current) return null;
      if (response.status === 401) {
        await refreshData();
        return null;
      }
      const data = await response.json().catch(() => null) as (ClassroomSnapshot & { roomId?: string; message?: string }) | null;
      if (epoch !== authEpoch.current) return null;
      if (!response.ok || !data) throw new Error(data?.message || 'Could not save your calendar change.');
      applyClassrooms(data);
      if (action.type === 'add') {
        const group = data.rooms.find(room => room.id === action.roomId);
        const suggesting = group?.userRole === 'member';
        setFeedbackMessage({
          type: suggesting ? 'info' : 'success',
          text: suggesting ? 'Reminder sent for approval.' : 'Reminder added to the class calendar.',
        });
      } else if (action.type === 'edit' || action.type === 'personal-edit') {
        setFeedbackMessage({type:'success',text:action.type === 'edit' ? 'Class reminder updated.' : 'Personal event updated.'});
      } else if (action.type === 'delete') {
        setFeedbackMessage({type:'success', text:'Class group deleted.'});
      }
      return {roomId: data.roomId};
    } catch (error) {
      if (epoch === authEpoch.current) {
        setFeedbackMessage({type: 'error', text: error instanceof Error ? error.message : 'Could not save your calendar change.'});
      }
      return null;
    } finally {
      classroomPending.current = false;
    }
  }, [applyClassrooms, isOffline, refreshData]);

  useEffect(() => {
    if (!isAuthenticated) {
      setRooms([]);
      setPersonalEvents([]);
      setClassroomsLoading(true);
      return;
    }
    if (isOffline) {
      setClassroomsLoading(false);
      return;
    }
    if (!['calendar', 'rooms', 'room-detail', 'new-deadline', 'invite'].includes(activeScreen)) return;
    const epoch = authEpoch.current;
    const controller = new AbortController();
    const refreshClassrooms = async () => {
      if (classroomPending.current || document.visibilityState === 'hidden') {
        setClassroomsLoading(false);
        return;
      }
      const request = ++classroomRead.current;
      try {
        const response = await fetch('/api/classrooms', {signal: controller.signal});
        if (controller.signal.aborted || epoch !== authEpoch.current) return;
        if (response.status === 401) {
          setClassroomsLoading(false);
          await refreshData();
          return;
        }
        if (!response.ok) throw new Error();
        const data = await response.json().catch(() => null) as ClassroomSnapshot | null;
        if (!controller.signal.aborted && epoch === authEpoch.current && request === classroomRead.current) {
          if (data && Array.isArray(data.rooms) && Array.isArray(data.personalEvents)) applyClassrooms(data);
          else setClassroomsLoading(false);
        }
      } catch {
        if (!controller.signal.aborted && epoch === authEpoch.current && request === classroomRead.current) {
          setClassroomsLoading(false);
        }
      }
    };

    void refreshClassrooms();
    const timer = window.setInterval(refreshClassrooms, 15000 + Math.random() * 2500);
    document.addEventListener('visibilitychange', refreshClassrooms);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshClassrooms);
      controller.abort();
    };
  }, [activeScreen, applyClassrooms, isAuthenticated, isOffline, currentUser?.studentId, refreshData]);

  useEffect(() => {
    if (!isAuthenticated || isOffline || !invite.current) return;
    const token = invite.current;
    invite.current = null;
    const url = new URL(window.location.href);
    url.searchParams.delete('join');
    window.history.replaceState(null, '', url);
    void classroomAction({type: 'join', token}).then(result => {
      if (result?.roomId) navigateTo('room-detail', {roomId: result.roomId});
      else navigateTo('rooms');
    });
  }, [classroomAction, isAuthenticated, isOffline, navigateTo]);

  return (
    <AppContext.Provider
      value={{
        activeScreen,
        navigateTo,
        selectedEventId,
        selectedRoomId,
        currentUser,
        isAuthenticated,
        isOffline,
        logout,
        fetchVtopCaptcha,
        loginVtop,
        events,
        health,
        sourceReports,
        changes,
        notifications,
        isLoading,
        feedbackMessage,
        refreshData,
        syncSource,
        syncJob,
        dailySync,
        setDailySync,
        disconnectSource,
        markNotificationRead,
        markAllNotificationsRead,
        plannerAlertsEnabled,
        setPlannerAlerts,
        clearFeedback,
        theme,
        toggleTheme,
        lockScreenMasking,
        setLockScreenMasking,
        rooms,
        personalEvents,
        classroomsLoading,
        classroomAction,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
