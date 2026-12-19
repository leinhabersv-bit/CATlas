import React, { useState } from 'react';
import { useApp } from '../context/AppContext.js';
import { 
  Building2, 
  BookOpen, 
  Laptop, 
  RefreshCw, 
  Lock
} from 'lucide-react';
import { Button } from '../components/Button.js';
import { Modal } from '../components/Modal.js';
import { PasswordInput } from '../components/PasswordInput.js';
import { LastSuccessfulSync } from '../components/LastSuccessfulSync.js';
import { formatIstTime, formatIstDateTime } from '../format.js';
import '../components/ui.css';

function retryHint(report?: import('../types.js').SourceStatusReport) {
  if (!report?.retryAfterAt || report.retryAfterAt <= Date.now()) return undefined;
  const at = formatIstTime(new Date(report.retryAfterAt).toISOString());
  return at ? `Portal cooldown active — retry available at ${at}.` : undefined;
}

const INTERNAL_PORTAL_DIAGNOSTICS = /VTOP account discovery is required|Some course or calendar details|Using the current and next month|no confirmed VTOP semester match|could not be refreshed|VTOP timetable unavailable|Sync again to continue reading|Source not connected/i;

function renderPortalNote(label: string, report?: import('../types.js').SourceStatusReport) {
  if (report?.status === 'auth_required') {
    return <p role="status" className="workspace-note">We do this for your safety — just enter the CAPTCHA to refresh.</p>;
  }
  const msg = report?.lastErrorMessage;
  if (!msg || INTERNAL_PORTAL_DIAGNOSTICS.test(msg)) return null;
  return <p role="alert" className="workspace-note text-[var(--warn)]">{label}: {msg}</p>;
}

function sourceLabel(report?: import('../types.js').SourceStatusReport) {
  if (report?.status === 'auth_required') return 'Safety check';
  if (report?.lastErrorCode === 'SESSION_UNVERIFIED') return 'Session unverified';
  if (report?.lastErrorCode === 'RATE_LIMITED') return 'Rate limited';
  if (report?.lastErrorCode === 'ACCESS_DENIED') return 'Access denied';
  if (report?.lastErrorCode === 'SEMESTER_UNVERIFIED') return 'Semester unverified';
  if (report?.status === 'degraded' && report.isConfigured && report.lastErrorMessage?.startsWith('Connected; partial sync:')) return 'Connected · partial sync';
  if (report?.status === 'degraded') return 'Needs attention';
  if (report?.status === 'live_synced') return 'Verified';
  if (report?.status === 'connected') return 'Signed in';
  return 'Not connected';
}

function PortalVerification({report}: {report?: import('../types.js').SourceStatusReport}) {
  if (!report) return null;
  const labels = {matched:'Faculty and course verified',course_only:'Course identity matched · faculty not verified',no_registration:'No matching current registration',instructor_missing:'Instructor not published',instructor_mismatch_or_ambiguous:'Instructor or section not uniquely matched'};
  return <>
    {report.calendarVerifiedAt && report.calendarAssessmentCount !== undefined && <p className="workspace-note">Personal calendar checked: {report.calendarAssessmentCount === 0 ? 'no assessment records returned' : `${report.calendarAssessmentCount} assessment records returned`} on {formatIstDateTime(report.calendarVerifiedAt)}. Course verification is separate.</p>}
    {!!report.courseMapping?.length && <details className="workspace-panel">
      <summary className="workspace-disclosure">Course verification · {report.courseMapping.filter(course=>course.state==='matched'||course.state==='course_only').length}/{report.courseMapping.filter(course=>course.candidateCodes.length>0).length} current subjects matched · {report.courseMapping.length} enrolled</summary>
      <ul className="space-y-3 mt-3">
        {report.courseMapping.map((course,i)=><li key={i} className="text-xs border-b border-[var(--line)] pb-2">
          <strong>{course.title}</strong>
          <p>{labels[course.state]}{course.candidateCodes.length ? ` · ${course.candidateCodes.join(', ')}` : ''}</p>
          {!!course.instructors.length && <p>Instructor: {course.instructors.join(' / ')}</p>}
        </li>)}
      </ul>
    </details>}
  </>;
}

export function SourcesScreen({onOpenVtop}:{onOpenVtop:(syncAll?:boolean)=>void}) {
  const { events = [], sourceReports, syncSource, disconnectSource, dailySync, setDailySync, isOffline, syncJob, syncInProgress, currentUser, refreshData } = useApp();
  const [savingDaily, setSavingDaily] = useState(false);
  const [disconnecting, setDisconnecting] = useState<'vtop' | 'lms' | 'vitol' | null>(null);
  const handleDisconnect = async (source: 'vtop' | 'lms' | 'vitol') => {
    if (disconnecting) return;
    setDisconnecting(source);
    try { await disconnectSource(source); }
    finally { setDisconnecting(null); }
  };
  const [lmsLogin,setLmsLogin]=useState(false);
  const [lmsBusy,setLmsBusy]=useState(false);
  const [lmsMessage,setLmsMessage]=useState('');
  const [vitolLogin,setVitolLogin]=useState(false);
  const [vitolSite,setVitolSite]=useState('vitolcc');
  const [vitolBusy,setVitolBusy]=useState(false);
  const [vitolMessage,setVitolMessage]=useState('');
  const [publishedOpen,setPublishedOpen]=useState(false);
  const [publishedAccounts,setPublishedAccounts]=useState<Array<{label:string;host:string}>>([]);
  const loadPublishedAccounts=async()=>{
    if(vitolBusy)return;
    setPublishedOpen(true);setVitolBusy(true);setVitolMessage('');setPublishedAccounts([]);
    try{
      const response=await fetch('/api/sources/vitol/published-accounts',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result?.success)throw new Error(result?.message||'Could not read VTOP accounts.');
      setPublishedAccounts(result.accounts||[]);
      if(!result.accounts?.length)setVitolMessage('VTOP has not published a VITOL account.');
    }catch(error){setVitolMessage(error instanceof Error?error.message:'Connection unavailable.');}
    finally{setVitolBusy(false);}
  };
  const connectPublished=async(account:{label:string;host:string})=>{
    if(vitolBusy)return;
    setVitolBusy(true);setVitolMessage('');
    try{
      const response=await fetch('/api/sources/vitol/connect-published',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(account)});
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result?.success)throw new Error(result?.message||'Connection failed.');
      setPublishedOpen(false);setPublishedAccounts([]);await refreshData();
      setVitolMessage('VITOL connected. Sync VITOL Quizzes to verify current courses.');
    }catch(error){setVitolMessage(error instanceof Error?error.message:'Connection unavailable.');}
    finally{setVitolBusy(false);}
  };
  const connectLms=async(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();if(lmsBusy)return;
    const form=event.currentTarget;
    const password=String(new FormData(form).get('password')||'');
    setLmsBusy(true);setLmsMessage('');
    try{
      const response=await fetch('/api/sources/lms/connect',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({password})});
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result?.success){setLmsMessage(result?.message||'LMS connection failed.');return;}
      form.reset();setLmsLogin(false);await refreshData();
      setLmsMessage('LMS connected and synced.');
    }catch{setLmsMessage('LMS connection unavailable. Try again.');}
    finally{setLmsBusy(false);}
  };
  const connectVitol=async(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();if(vitolBusy)return;
    const form=event.currentTarget;
    const password=String(new FormData(form).get('password')||'');
    setVitolBusy(true);setVitolMessage('');
    try{
      const response=await fetch('/api/sources/vitol/connect',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({site:vitolSite,password})});
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result?.success){setVitolMessage(result?.message||'VITOL connection failed.');return;}
      form.reset();setVitolLogin(false);await refreshData();
      setVitolMessage('VITOL connected. Select Sync VITOL Quizzes.');
    }catch{setVitolMessage('VITOL connection unavailable. Try again.');}
    finally{setVitolBusy(false);}
  };
  const needsVtopReconnect = sourceReports.vtop?.status === 'auth_required';
  const canSyncVtop = !needsVtopReconnect && (sourceReports.vtop?.isConfigured ?? !!currentUser?.vtopConnected);
  const vtopSyncActive = syncJob && (syncJob.source === 'vtop' || syncJob.source === 'all');
  const vtopSyncLabel = syncJob?.status === 'running' ? 'Syncing VTOP…' : 'VTOP sync queued';
  const lmsEventsCount = Math.max(sourceReports.lms?.itemsDetected ?? 0, events.filter(e => e.origin === 'lms').length);
  const vitolEventsCount = Math.max(sourceReports.vitol?.itemsDetected ?? 0, events.filter(e => e.origin === 'vitol').length);


  const renderStatusBadge = (sourceKey: 'vtop' | 'lms' | 'vitol') => {
    if (sourceKey === 'vtop' && vtopSyncActive) return <span className="vx-badge vx-tone-info">{vtopSyncLabel}</span>;
    const status = sourceReports[sourceKey]?.status ?? (sourceKey === 'vtop' && canSyncVtop ? 'connected' : 'unconfigured');
    if(sourceKey !== 'vtop' && status === 'degraded' && sourceReports[sourceKey]?.isConfigured && sourceReports[sourceKey]?.lastErrorMessage?.startsWith('Connected; partial sync:')) return <span className="vx-badge vx-tone-warn">PARTIAL SYNC</span>;
    const label = {
      live_synced:'LIVE SYNCED', connected:'READY TO SYNC', unconfigured:'NOT CONNECTED',
      auth_required:'SAFETY CHECK', degraded:'NEEDS ATTENTION',
    }[status];
    const tone = {
      live_synced:'ok', connected:'info', unconfigured:'neutral', auth_required:'warn', degraded:'bad',
    }[status];
    return <span className={`vx-badge vx-tone-${tone}`}>{label}</span>;
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="workspace-section-heading">
        <div>
          <p className="workspace-kicker">Academic portals</p>
          <h1>Sources</h1>
        </div>

        <Button
          size="sm"
          variant="outline"
          onClick={() => canSyncVtop || sourceReports.lms?.isConfigured || sourceReports.vitol?.isConfigured ? void syncSource('all') : onOpenVtop(true)}
          disabled={isOffline || !!syncJob || syncInProgress}
          leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          Sync all sources
        </Button>
      </div>

      {/* Security Architecture Callout */}
      <div className="workspace-source-guidance">
        <Lock size={17} aria-hidden="true"/>
        <p>CATlas uses the LMS and VITOL links and credentials published in your VTOP account. If multiple VITOL accounts are listed, select the appropriate account below.</p>
      </div>

      {dailySync?.available && <section className="workspace-panel" aria-labelledby="daily-sync-title">
        <div className="workspace-section-heading">
          <h2 id="daily-sync-title">Daily sync</h2>
          <label className="catlas-checkbox-label text-sm">
            <input type="checkbox" checked={dailySync.enabled} disabled={savingDaily} onChange={async event=>{
              setSavingDaily(true);
              try { await setDailySync(event.target.checked); }
              finally { setSavingDaily(false); }
            }}/>
            Sync automatically
          </label>
        </div>
        <p className="text-sm text-[var(--ink-2)]">CATlas checks connected portals daily and when the app is open or reopened. Devices with academic notifications also qualify for scheduled background checks about every 30 minutes, subject to queue capacity and portal availability. Automatic checks do not open a CAPTCHA dialog.</p>
      </section>}

      {/* Source 1: VTOP */}
      <section aria-label="VTOP source" className="workspace-panel space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--line)]">
          <div className="flex items-center gap-3">
            <span className="workspace-icon is-vtop"><Building2 size={19} aria-hidden="true" /></span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[var(--ink)]">
                  VTOP (Student Academic Portal)
                </h2>
                {renderStatusBadge('vtop')}
              </div>
              <span className="text-xs text-[var(--ink-2)] font-mono">
                vtopcc.vit.ac.in
              </span>
            </div>
          </div>

          <span className="text-xs text-[var(--ink-2)] font-mono tabular-nums">
            <LastSuccessfulSync at={sourceReports.vtop?.lastSuccessfulSyncAt}/>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
          <div className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--line)]">
            <span className="text-[10px] text-[var(--ink-3)] uppercase block">Exams</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceReports.vtop?.visibleExamCount ?? 0} In View
            </strong>
          </div>
          <div className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--line)]">
            <span className="text-[10px] text-[var(--ink-3)] uppercase block">Seating Allotments</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceReports.vtop?.visibleSeatingCount ?? 0} Seats In View
            </strong>
          </div>
          <div className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--line)]">
            <span className="text-[10px] text-[var(--ink-3)] uppercase block">Connection</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceLabel(sourceReports.vtop)}
            </strong>
          </div>
        </div>

        {!vtopSyncActive && (needsVtopReconnect ? <p role="status" className="workspace-note">
          We do this for your safety — just enter the CAPTCHA to update your exams. Your saved exams are still available.
        </p> : sourceReports.vtop?.lastErrorMessage && <p role="status" className="workspace-note">{sourceReports.vtop.lastErrorMessage}</p>)}
        {retryHint(sourceReports.vtop) && <p role="status" className="workspace-note">{retryHint(sourceReports.vtop)}</p>}
        {sourceReports.vtop?.registrationVerified && (
          <div className="text-xs text-[var(--ok)]">
            <p>Exam rows verified against your personal VTOP course registrations.</p>
            <p>Showing dated upcoming and past exams. Undated placeholders are hidden.</p>
          </div>
        )}
        {sourceReports.vtop?.semesters?.length ? (
          <label className="block min-w-0 max-w-full text-xs text-[var(--ink-2)]">Academic semester
            <select aria-label="Academic semester" value={sourceReports.vtop.semesterId || ''}
              disabled={!canSyncVtop || isOffline || !!syncJob || syncInProgress}
              onChange={e => { if (e.target.value) void syncSource('vtop', e.target.value); }}
              className="workspace-semester-select block w-full sm:w-auto max-w-full mt-1 px-3 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--line)] text-[var(--ink)]">
              <option value="" disabled>Choose a semester to sync</option>
              {sourceReports.vtop.semesters.map(s => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}
            </select>
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button
            size="sm"
            variant="primary"
            disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null}
            onClick={canSyncVtop ? ()=>void syncSource('vtop') : ()=>onOpenVtop()}
          >
            {vtopSyncActive ? vtopSyncLabel : canSyncVtop ? 'Sync VTOP' : needsVtopReconnect ? 'Enter CAPTCHA' : 'Connect VTOP'}
          </Button>
          {canSyncVtop && sourceReports.vtop?.lastErrorCode === 'SESSION_UNVERIFIED' &&
            <Button size="sm" variant="outline" disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null} onClick={()=>onOpenVtop()}>Enter CAPTCHA</Button>}
          <Button
            size="sm"
            variant="ghost"
            isLoading={disconnecting === 'vtop'}
            disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null}
            className="text-[var(--bad)]"
            onClick={() => void handleDisconnect('vtop')}
          >
            Disconnect
          </Button>
        </div>
      </section>

      {/* Source 2: LMS */}
      <section aria-label="LMS source" className="workspace-panel space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--line)]">
          <div className="flex items-center gap-3">
            <span className="workspace-icon is-lms"><BookOpen size={19} aria-hidden="true" /></span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[var(--ink)]">
                  Moodle LMS (Digital Assignments)
                </h2>
                {renderStatusBadge('lms')}
              </div>
              <span className="text-xs text-[var(--ink-2)] font-mono">
                lms.vit.ac.in
              </span>
            </div>
          </div>

          <span className="text-xs text-[var(--ink-2)] font-mono tabular-nums">
            <LastSuccessfulSync at={sourceReports.lms?.lastSuccessfulSyncAt}/>
          </span>
        </div>

        <p className="text-xs text-[var(--ink-2)]">
          Syncs assignment deadlines from your authenticated personal LMS calendar.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono tabular-nums">
          <div className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--line)]">
            <span className="text-[10px] text-[var(--ink-3)] uppercase block">Assignments Synced</span>
            <strong className="text-sm text-[var(--ink)]">
              {(sourceReports.lms?.status==='live_synced' || lmsEventsCount > 0) ? `${lmsEventsCount} Tracked` : 'Not confirmed'}
            </strong>
          </div>
          <div className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--line)]">
            <span className="text-[10px] text-[var(--ink-3)] uppercase block">Connection</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceLabel(sourceReports.lms)}
            </strong>
          </div>
        </div>

        {renderPortalNote('LMS', sourceReports.lms)}
        <PortalVerification report={sourceReports.lms}/>
        {retryHint(sourceReports.lms) && <p role="status" className="workspace-note">{retryHint(sourceReports.lms)}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button size="sm" variant="outline" disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null} onClick={() => syncSource('lms')}>
            Sync LMS Deadlines
          </Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null} onClick={()=>onOpenVtop(true)}>{needsVtopReconnect || sourceReports.lms?.status === 'auth_required' ? 'Enter CAPTCHA via VTOP' : 'Reconnect through VTOP'}</Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress || lmsBusy || disconnecting !== null} onClick={()=>{setLmsMessage('');setLmsLogin(true);}}>Connect LMS directly</Button>
          <Button size="sm" variant="ghost" isLoading={disconnecting === 'lms'} disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null} onClick={()=>void handleDisconnect('lms')}>Disconnect LMS</Button>
        </div>
      </section>

      {/* Source 3: VITOL */}
      <section aria-label="VITOL source" className="workspace-panel space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--line)]">
          <div className="flex items-center gap-3">
            <span className="workspace-icon is-vitol"><Laptop size={19} aria-hidden="true" /></span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[var(--ink)]">
                  VITOL (Online Quizzes)
                </h2>
                {renderStatusBadge('vitol')}
              </div>
              <span className="text-xs text-[var(--ink-2)] font-mono">
                Host: {sourceReports.vitol?.host || 'vitolcc.vit.ac.in'}
              </span>
            </div>
          </div>

          <span className="text-xs text-[var(--ink-2)] font-mono tabular-nums">
            <LastSuccessfulSync at={sourceReports.vitol?.lastSuccessfulSyncAt}/>
          </span>
        </div>

        <p className="text-xs text-[var(--ink-2)]">
          Tracks quantitative aptitude online test windows and departmental assessment schedules.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono tabular-nums">
          <div className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--line)]">
            <span className="text-[10px] text-[var(--ink-3)] uppercase block">Quizzes Tracked</span>
            <strong className="text-sm text-[var(--ink)]">
              {(sourceReports.vitol?.status === 'live_synced' || vitolEventsCount > 0) ? `${vitolEventsCount} In calendar` : 'Not synced'}
            </strong>
          </div>
          <div className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--line)]">
            <span className="text-[10px] text-[var(--ink-3)] uppercase block">Status</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceLabel(sourceReports.vitol)}
            </strong>
          </div>
        </div>

        {renderPortalNote('VITOL', sourceReports.vitol)}
        <PortalVerification report={sourceReports.vitol}/>
        {retryHint(sourceReports.vitol) && <p role="status" className="workspace-note">{retryHint(sourceReports.vitol)}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button size="sm" variant="outline" disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null} onClick={() => syncSource('vitol')}>
            Sync VITOL Quizzes
          </Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null} onClick={()=>onOpenVtop(true)}>{needsVtopReconnect || sourceReports.vitol?.status === 'auth_required' ? 'Enter CAPTCHA via VTOP' : 'Reconnect through VTOP'}</Button>
          <Button size="sm" variant="outline" disabled={isOffline || !!syncJob || syncInProgress || vitolBusy || !canSyncVtop || disconnecting !== null} onClick={()=>void loadPublishedAccounts()}>Choose VTOP-published account</Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress || vitolBusy || disconnecting !== null} onClick={()=>{setVitolMessage('');setVitolLogin(true);}}>Connect VITOL directly</Button>
          <Button size="sm" variant="ghost" isLoading={disconnecting === 'vitol'} disabled={isOffline || !!syncJob || syncInProgress || disconnecting !== null} onClick={()=>void handleDisconnect('vitol')}>Disconnect VITOL</Button>
        </div>
      </section>

      <Modal isOpen={publishedOpen} onClose={()=>{setPublishedOpen(false);setPublishedAccounts([]);setVitolMessage('');}} closeDisabled={vitolBusy} title="VITOL accounts from VTOP" maxWidth="md">
        <div className="space-y-3">
          <p className="workspace-note">Select the account for your semester. No password entry is needed. Only courses verified against your timetable will be imported.</p>
          {vitolBusy && (
            <div className="space-y-2" aria-busy="true">
              <p className="sr-only" role="status">Connecting to your academic portal…</p>
              <div className="catlas-skeleton h-14 rounded-lg" aria-hidden="true" />
              <div className="catlas-skeleton h-14 rounded-lg" aria-hidden="true" />
            </div>
          )}
          {publishedAccounts.map((account,index)=><button type="button" key={index} disabled={vitolBusy} className="w-full text-left p-3 rounded-lg border border-[var(--line)] hover:border-[var(--brand)] transition-colors cursor-pointer" onClick={()=>void connectPublished(account)}><strong>{account.label}</strong><span className="block text-xs text-[var(--ink-2)]">{account.host}</span></button>)}
          {vitolMessage&&<p role="alert">{vitolMessage}</p>}
        </div>
      </Modal>
      <Modal isOpen={lmsLogin} onClose={()=>{setLmsLogin(false);setLmsMessage('');}} closeDisabled={lmsBusy} title="Connect LMS" maxWidth="md">
        <form onSubmit={connectLms} className="space-y-4">
          <p className="workspace-note">Use your own LMS account if you changed your Moodle password from VTOP’s default credentials. CATlas retains the session, not your password.</p>
          <label className="block text-sm">VTOP username<input className="block w-full mt-1 p-3 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]" value={currentUser?.studentId||''} readOnly autoComplete="username"/></label>
          <label className="block text-sm">LMS portal<input className="block w-full mt-1 p-3 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]" value="lms.vit.ac.in" readOnly/></label>
          <div className="text-sm"><label htmlFor="sources-lms-password" className="block">LMS password</label><PasswordInput id="sources-lms-password" name="password" required autoComplete="current-password" className="block w-full mt-1 p-3 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]"/></div>
          {lmsMessage&&<p role="alert">{lmsMessage}</p>}
          <Button type="submit" isLoading={lmsBusy} disabled={lmsBusy}>Connect LMS</Button>
        </form>
      </Modal>
      {!lmsLogin&&lmsMessage&&<p role="status" className="workspace-note">{lmsMessage}</p>}
      <Modal isOpen={vitolLogin} onClose={()=>{setVitolLogin(false);setVitolMessage('');}} closeDisabled={vitolBusy} title="Connect VITOL" maxWidth="md">
        <form onSubmit={connectVitol} className="space-y-4">
          <p className="workspace-note">Use your own VITOL account. CATlas retains the session, not your password. Quiz imports still require your verified VTOP timetable.</p>
          <label className="block text-sm">VTOP username<input className="block w-full mt-1 p-3 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]" value={currentUser?.studentId||''} readOnly autoComplete="username"/></label>
          <label className="block text-sm">VITOL portal<select className="block w-full mt-1 p-3 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]" value={vitolSite} onChange={event=>setVitolSite(event.target.value)}><option value="vitolcc">vitolcc.vit.ac.in</option><option value="vitolcc1">vitolcc1.vit.ac.in</option><option value="vitolcc2">vitolcc2.vit.ac.in</option></select></label>
          <div className="text-sm"><label htmlFor="sources-vitol-password" className="block">VITOL password</label><PasswordInput id="sources-vitol-password" name="password" required autoComplete="current-password" className="block w-full mt-1 p-3 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]"/></div>
          {vitolMessage&&<p role="alert">{vitolMessage}</p>}
          <Button type="submit" isLoading={vitolBusy} disabled={vitolBusy}>Connect VITOL</Button>
        </form>
      </Modal>
      {!vitolLogin&&!publishedOpen&&vitolMessage&&<p role="status" className="workspace-note">{vitolMessage}</p>}
    </div>
  );
};
