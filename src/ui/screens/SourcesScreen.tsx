import React, { useState } from 'react';
import { useApp } from '../context/AppContext.js';
import { 
  Building2, 
  BookOpen, 
  Laptop, 
  RefreshCw, 
  ShieldCheck, 
  Lock, 
  AlertTriangle, 
  CheckCircle2, 
  ExternalLink,
  Info,
  Server,
  KeyRound
} from 'lucide-react';
import { Button } from '../components/Button.js';
import { Modal } from '../components/Modal.js';
import { LastSuccessfulSync } from '../components/LastSuccessfulSync.js';

function sourceLabel(report?: import('../types.js').SourceStatusReport) {
  if (report?.status === 'auth_required') return 'Sign-in required';
  if (report?.lastErrorCode === 'SESSION_UNVERIFIED') return 'Session unverified';
  if (report?.lastErrorCode === 'RATE_LIMITED') return 'Rate limited';
  if (report?.lastErrorCode === 'ACCESS_DENIED') return 'Access denied';
  if (report?.lastErrorCode === 'SEMESTER_UNVERIFIED') return 'Semester unverified';
  if (report?.status === 'degraded') return 'Needs attention';
  if (report?.status === 'live_synced') return 'Verified';
  if (report?.status === 'connected') return 'Signed in';
  return 'Not connected';
}

export function SourcesScreen({onOpenVtop}:{onOpenVtop:(syncAll?:boolean)=>void}) {
  const { health, sourceReports, syncSource, disconnectSource, dailySync, setDailySync, isOffline, syncJob, syncInProgress, currentUser, refreshData } = useApp();
  const [savingDaily, setSavingDaily] = useState(false);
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
      const result=await response.json();
      if(!response.ok||!result.success)throw new Error(result.message||'Could not read VTOP accounts.');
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
      const result=await response.json();
      if(!response.ok||!result.success)throw new Error(result.message||'Connection failed.');
      setPublishedOpen(false);setPublishedAccounts([]);await refreshData();
      setVitolMessage('VITOL connected. Sync VITOL Quizzes to verify current courses.');
    }catch(error){setVitolMessage(error instanceof Error?error.message:'Connection unavailable.');}
    finally{setVitolBusy(false);}
  };
  const connectVitol=async(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();if(vitolBusy)return;
    const form=event.currentTarget;
    const password=String(new FormData(form).get('password')||'');
    setVitolBusy(true);setVitolMessage('');
    try{
      const response=await fetch('/api/sources/vitol/connect',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({site:vitolSite,password})});
      const result=await response.json();
      if(!response.ok||!result.success){setVitolMessage(result.message||'VITOL connection failed.');return;}
      form.reset();setVitolLogin(false);await refreshData();
      setVitolMessage('VITOL connected. Select Sync VITOL Quizzes.');
    }catch{setVitolMessage('VITOL connection unavailable. Try again.');}
    finally{setVitolBusy(false);}
  };
  const needsVtopReconnect = sourceReports.vtop?.status === 'auth_required' || sourceReports.vtop?.lastErrorCode === 'SESSION_UNVERIFIED';
  const canSyncVtop = !needsVtopReconnect && (sourceReports.vtop?.isConfigured ?? !!currentUser?.vtopConnected);
  const vtopSyncActive = syncJob && (syncJob.source === 'vtop' || syncJob.source === 'all');
  const vtopSyncLabel = syncJob?.status === 'running' ? 'Syncing VTOP…' : 'VTOP sync queued';


  const renderStatusBadge = (sourceKey: 'vtop' | 'lms' | 'vitol') => {
    if (sourceKey === 'vtop' && vtopSyncActive) return <span className="vx-badge vx-tone-info">{vtopSyncLabel}</span>;
    const status = sourceReports[sourceKey]?.status ?? (sourceKey === 'vtop' && canSyncVtop ? 'connected' : 'unconfigured');
    const label = {
      live_synced:'LIVE SYNCED', connected:'READY TO SYNC', unconfigured:'NOT CONNECTED',
      auth_required:'SIGN-IN NEEDED', degraded:'NEEDS ATTENTION',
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
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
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
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={dailySync.enabled} disabled={savingDaily} onChange={async event=>{
              setSavingDaily(true);
              try { await setDailySync(event.target.checked); }
              finally { setSavingDaily(false); }
            }}/>
            Sync automatically
          </label>
        </div>
        <p className="text-sm text-[var(--ink-2)]">CATlas checks connected portals daily while their sessions are valid.</p>
      </section>}

      {/* Source 1: VTOP */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card-bg)] p-5 shadow-lg space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-sky-950/80 border border-sky-800/40 flex items-center justify-center text-sky-400">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-[var(--text)]">
                  VTOP (Student Academic Portal)
                </h3>
                {renderStatusBadge('vtop')}
              </div>
              <span className="text-xs text-[var(--text-muted)] font-mono">
                vtopcc.vit.ac.in
              </span>
            </div>
          </div>

          <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
            <LastSuccessfulSync at={sourceReports.vtop?.lastSuccessfulSyncAt}/>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Exams</span>
            <strong className="text-sm text-[var(--text)]">
              {sourceReports.vtop?.visibleExamCount ?? 0} In View
            </strong>
          </div>
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Seating Allotments</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceReports.vtop?.visibleSeatingCount ?? 0} Seats In View
            </strong>
          </div>
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Connection</span>
            <strong className="text-sm text-[var(--text)]">
              {sourceLabel(sourceReports.vtop)}
            </strong>
          </div>
        </div>

        {!vtopSyncActive && (needsVtopReconnect ? <p role="status" className="workspace-note">
          Reconnect VTOP to update your exams. Your saved exams are still available.
        </p> : sourceReports.vtop?.lastErrorMessage && <p role="status" className="workspace-note">{sourceReports.vtop.lastErrorMessage}</p>)}
        {sourceReports.vtop?.registrationVerified && (
          <div className="text-xs text-[var(--ok)]">
            <p>Exam rows verified against your personal VTOP course registrations.</p>
            <p>Showing dated upcoming and past exams. Undated placeholders are hidden.</p>
          </div>
        )}
        {sourceReports.vtop?.semesters?.length ? (
          <label className="block text-xs text-[var(--text-muted)]">Academic semester
            <select aria-label="Academic semester" value={sourceReports.vtop.semesterId || ''}
              disabled={!canSyncVtop || isOffline || !!syncJob || syncInProgress}
              onChange={e => { if (e.target.value) void syncSource('vtop', e.target.value); }}
              className="block mt-1 p-2 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
              <option value="" disabled>Choose a semester to sync</option>
              {sourceReports.vtop.semesters.map(s => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}
            </select>
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button
            size="sm"
            variant="primary"
            disabled={isOffline || !!syncJob || syncInProgress}
            onClick={canSyncVtop ? ()=>void syncSource('vtop') : ()=>onOpenVtop()}
          >
            {vtopSyncActive ? vtopSyncLabel : canSyncVtop ? 'Sync VTOP' : needsVtopReconnect ? 'Reconnect VTOP' : 'Connect VTOP'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={isOffline || !!syncJob || syncInProgress}
            className="text-[var(--bad)]"
            onClick={() => disconnectSource('vtop')}
          >
            Disconnect
          </Button>
        </div>
      </div>

      {/* Source 2: LMS */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card-bg)] p-5 shadow-lg space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-950/80 border border-amber-800/40 flex items-center justify-center text-amber-400">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-[var(--text)]">
                  Moodle LMS (Digital Assignments)
                </h3>
                {renderStatusBadge('lms')}
              </div>
              <span className="text-xs text-[var(--text-muted)] font-mono">
                lms.vit.ac.in
              </span>
            </div>
          </div>

          <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
            <LastSuccessfulSync at={sourceReports.lms?.lastSuccessfulSyncAt}/>
          </span>
        </div>

        <p className="text-xs text-[var(--text-muted)]">
          Syncs assignment deadlines from your authenticated personal LMS calendar.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Assignments Synced</span>
            <strong className="text-sm text-[var(--text)]">
              {sourceReports.lms?.status==='live_synced' ? `${sourceReports.lms.itemsDetected} Tracked` : 'Not confirmed'}
            </strong>
          </div>
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Connection</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceLabel(sourceReports.lms)}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button size="sm" variant="outline" disabled={isOffline || !!syncJob || syncInProgress} onClick={() => syncSource('lms')}>
            Sync LMS Deadlines
          </Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress} onClick={()=>onOpenVtop(true)}>Reconnect through VTOP</Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress} onClick={()=>disconnectSource('lms')}>Disconnect LMS</Button>
        </div>
      </div>

      {sourceReports.lms?.status==='live_synced' && sourceReports.lms.courseAvailability==='empty' && <p className="workspace-note">No courses are currently enrolled in LMS.</p>}
      {sourceReports.lms?.credentialsVerified && <p className="text-xs text-[var(--ok)]">LMS connected.</p>}
      {sourceReports.lms?.lastErrorMessage && <p role="alert" className="workspace-note text-[var(--warn)]">LMS: {sourceReports.lms.lastErrorMessage}</p>}

      {/* Source 3: VITOL */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card-bg)] p-5 shadow-lg space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-purple-950/80 border border-purple-800/40 flex items-center justify-center text-purple-400">
              <Laptop className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-[var(--text)]">
                  VITOL (Online Quizzes)
                </h3>
                {renderStatusBadge('vitol')}
              </div>
              <span className="text-xs text-[var(--text-muted)] font-mono">
                Host: {sourceReports.vitol?.host || 'vitolcc.vit.ac.in'}
              </span>
            </div>
          </div>

          <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
            <LastSuccessfulSync at={sourceReports.vitol?.lastSuccessfulSyncAt}/>
          </span>
        </div>

        <p className="text-xs text-[var(--text-muted)]">
          Tracks quantitative aptitude online test windows and departmental assessment schedules.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Quizzes Tracked</span>
            <strong className="text-sm text-[var(--text)]">
              {sourceReports.vitol?.status === 'live_synced' ? `${sourceReports.vitol.itemsDetected} In calendar` : 'Not synced'}
            </strong>
          </div>
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Status</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceLabel(sourceReports.vitol)}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button size="sm" variant="outline" disabled={isOffline || !!syncJob || syncInProgress} onClick={() => syncSource('vitol')}>
            Sync VITOL Quizzes
          </Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress} onClick={()=>onOpenVtop(true)}>Reconnect through VTOP</Button>
          <Button size="sm" variant="outline" disabled={isOffline || !!syncJob || syncInProgress || vitolBusy || !canSyncVtop} onClick={()=>void loadPublishedAccounts()}>Choose VTOP-published account</Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress || vitolBusy} onClick={()=>{setVitolMessage('');setVitolLogin(true);}}>Connect VITOL directly</Button>
          <Button size="sm" variant="ghost" disabled={isOffline || !!syncJob || syncInProgress} onClick={()=>disconnectSource('vitol')}>Disconnect VITOL</Button>
        </div>
      </div>

      <Modal isOpen={publishedOpen} onClose={()=>{setPublishedOpen(false);setPublishedAccounts([]);}} closeDisabled={vitolBusy} title="VITOL accounts from VTOP" maxWidth="md">
        <div className="space-y-3">
          <p className="workspace-note">Select the account for your semester. No password entry is needed. Only courses verified against your timetable will be imported.</p>
          {vitolBusy&&<p role="status">Connecting to your academic portal…</p>}
          {publishedAccounts.map((account,index)=><button type="button" key={index} disabled={vitolBusy} className="w-full text-left p-3 rounded-lg border border-[var(--border)]" onClick={()=>void connectPublished(account)}><strong>{account.label}</strong><span className="block text-xs text-[var(--text-muted)]">{account.host}</span></button>)}
          {vitolMessage&&<p role="alert">{vitolMessage}</p>}
        </div>
      </Modal>
      <Modal isOpen={vitolLogin} onClose={()=>setVitolLogin(false)} closeDisabled={vitolBusy} title="Connect VITOL" maxWidth="md">
        <form onSubmit={connectVitol} className="space-y-4">
          <p className="workspace-note">Use your own VITOL account. CATlas retains the session, not your password. Quiz imports still require your verified VTOP timetable.</p>
          <label className="block text-sm">Registration number<input className="block w-full mt-1 p-3 rounded-lg border border-[var(--border)] bg-[var(--card-overlay)]" value={currentUser?.studentId||''} readOnly autoComplete="username"/></label>
          <label className="block text-sm">VITOL portal<select className="block w-full mt-1 p-3 rounded-lg border border-[var(--border)] bg-[var(--card-overlay)]" value={vitolSite} onChange={event=>setVitolSite(event.target.value)}><option value="vitolcc">vitolcc.vit.ac.in</option><option value="vitolcc1">vitolcc1.vit.ac.in</option><option value="vitolcc2">vitolcc2.vit.ac.in</option></select></label>
          <label className="block text-sm">VITOL password<input name="password" type="password" required autoComplete="current-password" className="block w-full mt-1 p-3 rounded-lg border border-[var(--border)] bg-[var(--card-overlay)]"/></label>
          {vitolMessage&&<p role="alert">{vitolMessage}</p>}
          <Button type="submit" isLoading={vitolBusy} disabled={vitolBusy}>Connect VITOL</Button>
        </form>
      </Modal>
      {!vitolLogin&&!publishedOpen&&vitolMessage&&<p role="status" className="workspace-note">{vitolMessage}</p>}
      {sourceReports.vitol?.status==='live_synced' && sourceReports.vitol.courseAvailability==='empty' && <p className="workspace-note">No courses are currently enrolled in VITOL.</p>}
      {sourceReports.vitol?.credentialsVerified && <p className="text-xs text-[var(--ok)]">VITOL connected.</p>}
      {sourceReports.vitol?.lastErrorMessage && <p role="alert" className="workspace-note text-[var(--warn)]">VITOL: {sourceReports.vitol.lastErrorMessage}</p>}
    </div>
  );
};
