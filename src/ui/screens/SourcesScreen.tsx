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
import { LastSuccessfulSync } from '../components/LastSuccessfulSync.js';

export function SourcesScreen({onOpenVtop}:{onOpenVtop:(syncAll?:boolean)=>void}) {
  const { health, sourceReports, syncSource, disconnectSource, dailySync, setDailySync, isOffline, syncJob, currentUser } = useApp();
  const [savingDaily, setSavingDaily] = useState(false);
  const [disconnecting, setDisconnecting] = useState<'vtop' | 'lms' | 'vitol' | null>(null);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const needsVtopReconnect = sourceReports.vtop?.status === 'auth_required';
  const canSyncVtop = !needsVtopReconnect && (sourceReports.vtop?.isConfigured ?? !!currentUser?.vtopConnected);
  const vtopSyncActive = syncJob && (syncJob.source === 'vtop' || syncJob.source === 'all');
  const vtopSyncLabel = syncJob?.status === 'running' ? 'Syncing VTOP…' : 'VTOP sync queued';
  const actionDisabled = isOffline || !!syncJob || disconnecting !== null;

  const handleDisconnect = async (source: 'vtop' | 'lms' | 'vitol') => {
    if (actionDisabled) return;
    setDisconnecting(source);
    setDisconnectError(null);
    try {
      await disconnectSource(source);
    } catch {
      setDisconnectError(`Could not disconnect ${source.toUpperCase()}. Please try again.`);
    } finally {
      setDisconnecting(null);
    }
  };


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
          onClick={() => canSyncVtop ? void syncSource('all') : onOpenVtop(true)}
          disabled={actionDisabled}
          leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          Sync all sources
        </Button>
      </div>

      {disconnectError && (
        <p role="alert" className="workspace-note text-[var(--bad)]">
          {disconnectError}
        </p>
      )}

      {/* Security Architecture Callout */}
      <div className="workspace-source-guidance">
        <Lock size={17} aria-hidden="true"/>
        <p>Sign in through VTOP to sync all three portals. CATalystCC uses the LMS and VITOL sign-in details listed in your VTOP account.</p>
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
        <p className="text-sm text-[var(--ink-2)]">CATalystCC checks connected portals daily while their sessions are valid.</p>
      </section>}

      {/* Source 1: VTOP */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card-bg)] p-5 shadow-lg space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-sky-950/80 border border-sky-800/40 flex items-center justify-center text-sky-400">
              <Building2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[var(--text)]">
                  VTOP (Student Academic Portal)
                </h2>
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
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Exams Verified</span>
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
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Auth Method</span>
            <strong className="text-sm text-[var(--text)]">
              {canSyncVtop ? 'Attended Session' : 'Not Connected'}
            </strong>
          </div>
        </div>

        {!vtopSyncActive && (needsVtopReconnect ? <p role="status" className="workspace-note">
          Your VTOP session expired. Reconnect here to update your exams. Your saved exams are still available.
        </p> : sourceReports.vtop?.lastErrorMessage && <p role="status" className="workspace-note">{sourceReports.vtop.lastErrorMessage}</p>)}
        {sourceReports.vtop?.registrationVerified && (
          <div className="text-xs text-[var(--ok)]">
            <p>Exam rows verified against your personal VTOP course registrations.</p>
            <p>Showing upcoming exams and the previous calendar month. Older exams and undated placeholders are hidden.</p>
          </div>
        )}
        {sourceReports.vtop?.semesters?.length ? (
          <label className="block text-xs text-[var(--text-muted)]">Academic semester
            <select aria-label="Academic semester" value={sourceReports.vtop.semesterId || ''}
              disabled={!canSyncVtop || isOffline || !!syncJob}
              onChange={e => void syncSource('vtop', e.target.value)}
              className="block mt-1 p-2 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
              {sourceReports.vtop.semesters.map(s => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}
            </select>
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button
            size="sm"
            variant="primary"
            disabled={actionDisabled}
            onClick={canSyncVtop ? ()=>void syncSource('vtop') : ()=>onOpenVtop()}
          >
            {vtopSyncActive ? vtopSyncLabel : canSyncVtop ? 'Sync VTOP' : needsVtopReconnect ? 'Reconnect VTOP' : 'Connect VTOP'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={actionDisabled}
            isLoading={disconnecting === 'vtop'}
            className="text-[var(--bad)]"
            onClick={() => void handleDisconnect('vtop')}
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
              <BookOpen className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[var(--text)]">
                  Moodle LMS (Digital Assignments)
                </h2>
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
              {sourceReports.lms?.itemsDetected ?? health.lms?.itemsDetected ?? 0} Tracked
            </strong>
          </div>
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Connection Mode</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceReports.lms?.connectionMethod === 'moodle_api' ? 'Official Web Services Token' : (sourceReports.lms?.connectionMethod === 'attended_session' ? 'Attended Session' : 'Not Connected')}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button size="sm" variant="outline" disabled={actionDisabled} onClick={() => void syncSource('lms')}>
            Sync LMS Deadlines
          </Button>
          <Button size="sm" variant="ghost" disabled={actionDisabled} onClick={()=>onOpenVtop()}>Reconnect through VTOP</Button>
          <Button size="sm" variant="ghost" disabled={actionDisabled} isLoading={disconnecting === 'lms'} onClick={()=>void handleDisconnect('lms')}>Disconnect LMS</Button>
        </div>
      </div>

      {sourceReports.lms?.credentialsVerified && <p className="text-xs text-[var(--ok)]">LMS account verified through VTOP.</p>}
      {sourceReports.lms?.lastErrorMessage && <p role="alert" className="workspace-note text-[var(--warn)]">LMS: {sourceReports.lms.lastErrorMessage}</p>}

      {/* Source 3: VITOL */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card-bg)] p-5 shadow-lg space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-purple-950/80 border border-purple-800/40 flex items-center justify-center text-purple-400">
              <Laptop className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-[var(--text)]">
                  VITOL (Online Quizzes)
                </h2>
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
              {sourceReports.vitol?.status === 'live_synced' ? `${sourceReports.vitol.itemsDetected} In calendar` : 'Not verified'}
            </strong>
          </div>
          <div className="p-2.5 rounded bg-[var(--card-overlay)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--text-muted)] uppercase block">Status</span>
            <strong className="text-sm text-[var(--ink)]">
              {sourceReports.vitol?.status === 'live_synced' ? 'Live Synced' : sourceReports.vitol?.status === 'connected' ? 'Ready to sync' : 'Reconnect through VTOP'}
            </strong>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <Button size="sm" variant="outline" disabled={actionDisabled} onClick={() => void syncSource('vitol')}>
            Sync VITOL Quizzes
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={actionDisabled}
            onClick={()=>onOpenVtop()}
          >
            Reconnect through VTOP
          </Button>
          <Button size="sm" variant="ghost" disabled={actionDisabled} isLoading={disconnecting === 'vitol'} onClick={()=>void handleDisconnect('vitol')}>Disconnect VITOL</Button>
        </div>
      </div>

      {sourceReports.vitol?.credentialsVerified && <p className="text-xs text-[var(--ok)]">VITOL account verified for the selected semester.</p>}
      {sourceReports.vitol?.lastErrorMessage && <p role="alert" className="workspace-note text-[var(--warn)]">VITOL: {sourceReports.vitol.lastErrorMessage}</p>}
    </div>
  );
};
