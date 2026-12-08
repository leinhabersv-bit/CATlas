import React,{useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight, BookOpen, CalendarDays, ChevronDown, GraduationCap, Loader2, RefreshCw} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import type {SourceStatusReport} from '../types.js';
import {Button} from './Button.js';
import {Modal} from './Modal.js';
import {LastSuccessfulSync} from './LastSuccessfulSync.js';
import {formatIstTime} from '../format.js';
import {isVisibleOfficialExam} from '../../domain/examVisibility.js';

const options = [
  {id:'all', label:'All', description:'VTOP, LMS and VITOL', Icon:RefreshCw},
  {id:'vtop', label:'VTOP', description:'Exams and seating', Icon:CalendarDays},
  {id:'lms', label:'LMS', description:'Digital assignments', Icon:BookOpen},
  {id:'vitol', label:'VITOL', description:'Online quizzes', Icon:GraduationCap},
] as const;

type SyncSource = typeof options[number]['id'];
type PortalSource = 'vtop' | 'lms' | 'vitol';

function syncStatusPill(id: PortalSource, report?: SourceStatusReport, vtopConnected?: boolean) {
  if (report?.status === 'auth_required') return { label: 'Safety check', tone: 'warn' as const };
  if (report?.status === 'degraded') return { label: 'Note', tone: 'warn' as const };
  if (report?.status === 'live_synced' || report?.status === 'connected' || (id === 'vtop' && !report && vtopConnected)) {
    return { label: 'Synced', tone: 'ok' as const };
  }
  return { label: 'Not connected', tone: 'neutral' as const };
}

function formatCount(count: number, singular: string, plural: string, empty: string) {
  if (count === 0) return empty;
  return `${count} ${count === 1 ? singular : plural}`;
}

export function SyncButton({onReconnectVtop}:{onReconnectVtop:(syncAll?:boolean)=>void}){
  const {syncSource,syncJob,sourceReports,currentUser,isOffline,syncInProgress,events = [],academicCalendar = [],academicCalendarByGroup = {}}=useApp();
  const [open,setOpen]=useState(false);const [busy,setBusy]=useState<SyncSource|null>(null);
  const activeLabel = syncJob?.status === 'running' ? 'Syncing…' : 'Waiting to sync';
  const vtop = sourceReports.vtop;
  const needsReconnect = vtop?.status === 'auth_required';
  const needsConnection = vtop?.status === 'unconfigured' || !(vtop?.isConfigured ?? currentUser?.vtopConnected);
  const needsSignIn = needsReconnect || needsConnection;
  const sync=async(source:SyncSource)=>{
    if(busy || syncJob || isOffline || syncInProgress)return;
    setBusy(source);
    try{await syncSource(source);}finally{setBusy(null);setOpen(false);}
  };

  const vtopCount = events.filter(e => e.origin === 'vtop' && isVisibleOfficialExam(e)).length;
  const lmsCount = events.filter(e => e.origin === 'lms').length;
  const vitolCount = events.filter(e => e.origin === 'vitol').length;
  const calendarDays = new Set(
    [...academicCalendar, ...Object.values(academicCalendarByGroup).flat()].map(e =>
      e.id ?? `${e.date}|${e.title ?? ''}|${e.type ?? ''}|${(e as {label?:string}).label ?? ''}|${(e as {dayType?:string}).dayType ?? ''}|${e.classGroupId ?? ''}`
    )
  ).size;

  const syncedSources = [
    {
      id: 'vtop' as const,
      label: 'VTOP',
      countText: calendarDays > 0
        ? `${formatCount(vtopCount, 'exam', 'exams', 'No exams published')} · ${formatCount(calendarDays, 'calendar day', 'calendar days', '')}`
        : formatCount(vtopCount, 'exam', 'exams', 'No exams published'),
    },
    {
      id: 'lms' as const,
      label: 'LMS',
      countText: formatCount(lmsCount, 'assignment', 'assignments', 'No assignments'),
    },
    {
      id: 'vitol' as const,
      label: 'VITOL',
      countText: formatCount(vitolCount, 'quiz', 'quizzes', 'No quizzes'),
    },
  ].map(item => {
    const report = sourceReports[item.id];
    return {
      ...item,
      pill: syncStatusPill(item.id, report, currentUser?.vtopConnected),
      note: report?.lastErrorMessage,
      lastSuccessfulSyncAt: report?.lastSuccessfulSyncAt,
    };
  });

  return <>
    <Button size="sm" variant="primary" className="workspace-sync-button" disabled={isOffline || syncInProgress || !!syncJob} leftIcon={<RefreshCw className={syncInProgress || syncJob?.status === 'running' ? 'w-4 h-4 motion-safe:animate-spin' : 'w-4 h-4'} aria-hidden="true"/>} onClick={()=>{if(needsSignIn)onReconnectVtop(true);else setOpen(true);}}>
      <span aria-live="polite">
        <span className={syncJob && !isOffline ? 'workspace-sync-full-label' : undefined}>{isOffline ? 'Offline' : syncInProgress ? 'Syncing…' : syncJob ? activeLabel : 'Sync'}</span>
        {syncJob && !isOffline && <span className="workspace-sync-short-label" aria-hidden="true">Sync…</span>}
      </span>
    </Button>
    {open && createPortal(<Modal isOpen={open} onClose={()=>{if(!busy)setOpen(false);}} title="What would you like to sync?" maxWidth="sm" className="sync-picker">
      <div className="sync-options" aria-busy={busy !== null}>
        <p className="sync-intro">{isOffline
          ? 'Reconnect to sync. Your saved schedule is still available.'
          : 'Refresh your academic sources. Your last synced schedule stays available offline.'}</p>
        {options.map(({id,label,description,Icon}) => {
          const independent=(id==='all' ? !!(sourceReports.lms?.isConfigured||sourceReports.vitol?.isConfigured) : id!=='vtop' && !!sourceReports[id]?.isConfigured && sourceReports[id]?.status!=='auth_required');
          const requiresLogin=needsSignIn && !independent;
          const actionLabel = id !== 'vtop' ? label : needsReconnect ? 'Enter CAPTCHA' : needsConnection ? 'Connect VTOP' : label;
          const report = id === 'all' ? undefined : sourceReports[id];
          const cooldownTime = report?.retryAfterAt && report.retryAfterAt > Date.now()
            ? formatIstTime(new Date(report.retryAfterAt).toISOString())
            : undefined;
          return (
          <button key={id} type="button" className="sync-option" data-source={id}
            aria-label={actionLabel} aria-describedby={`sync-description-${id}`}
            disabled={isOffline || busy !== null || !!syncJob || syncInProgress} onClick={()=>{
              if (requiresLogin) {
                setOpen(false);
                onReconnectVtop(id !== 'vtop');
              } else {
                void sync(id);
              }
            }}>
            <span className="sync-option-icon"><Icon size={19} aria-hidden="true"/></span>
            <span className="sync-option-copy">
              <strong>{id === 'all' ? 'Sync all sources' : actionLabel}</strong>
              <span id={`sync-description-${id}`}>{busy === id ? 'Starting…' : syncJob?.source === id ? activeLabel : cooldownTime ? `Cooldown until ${cooldownTime}` : requiresLogin ? 'We do this for your safety — just enter the CAPTCHA' : description}</span>
              {id !== 'all' && <LastSuccessfulSync at={sourceReports[id]?.lastSuccessfulSyncAt}/>}
            </span>
            {busy === id
              ? <Loader2 size={17} className="animate-spin sync-option-arrow" aria-hidden="true"/>
              : <ArrowRight size={17} className="sync-option-arrow" aria-hidden="true"/>}
          </button>
          );
        })}
      </div>
      <details className="sync-status-details" open>
        <summary className="sync-status-summary">
          <span>What's synced</span>
          <ChevronDown size={16} className="sync-status-chevron" aria-hidden="true"/>
        </summary>
        <ul className="sync-status-list">
          {syncedSources.map(({id, label, countText, pill, note, lastSuccessfulSyncAt}) => (
            <li key={id} className="sync-status-row" data-source={id}>
              <div className="sync-status-head">
                <strong>{label}</strong>
                <span className="sync-status-pill" data-tone={pill.tone}>{pill.label}</span>
              </div>
              <p className="sync-status-counts">{countText}</p>
              {note && <p className="sync-status-note">{note}</p>}
              <p className="sync-status-time"><LastSuccessfulSync at={lastSuccessfulSyncAt}/></p>
            </li>
          ))}
        </ul>
      </details>
    </Modal>, document.body)}
  </>;
}
