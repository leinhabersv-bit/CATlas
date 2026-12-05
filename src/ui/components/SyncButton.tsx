import React,{useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowRight, BookOpen, CalendarDays, GraduationCap, Loader2, RefreshCw} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Button} from './Button.js';
import {Modal} from './Modal.js';
import {LastSuccessfulSync} from './LastSuccessfulSync.js';
import {formatIstTime} from '../format.js';

const options = [
  {id:'all', label:'All', description:'VTOP, LMS and VITOL', Icon:RefreshCw},
  {id:'vtop', label:'VTOP', description:'Exams and seating', Icon:CalendarDays},
  {id:'lms', label:'LMS', description:'Digital assignments', Icon:BookOpen},
  {id:'vitol', label:'VITOL', description:'Online quizzes', Icon:GraduationCap},
] as const;

type SyncSource = typeof options[number]['id'];

export function SyncButton({onReconnectVtop}:{onReconnectVtop:(syncAll?:boolean)=>void}){
  const {syncSource,syncJob,sourceReports,currentUser,isOffline,syncInProgress}=useApp();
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
  return <>
    <Button size="sm" variant="primary" className="workspace-sync-button" disabled={isOffline || syncInProgress || !!syncJob} leftIcon={<RefreshCw className={syncJob?.status === 'running' ? 'w-4 h-4 motion-safe:animate-spin' : 'w-4 h-4'} aria-hidden="true"/>} onClick={()=>setOpen(true)}>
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
          const actionLabel = id !== 'vtop' ? label : needsReconnect ? 'Reconnect VTOP' : needsConnection ? 'Connect VTOP' : label;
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
              <span id={`sync-description-${id}`}>{busy === id ? 'Starting…' : syncJob?.source === id ? activeLabel : cooldownTime ? `Cooldown until ${cooldownTime}` : requiresLogin ? 'VTOP sign-in required' : description}</span>
              {id !== 'all' && <LastSuccessfulSync at={sourceReports[id]?.lastSuccessfulSyncAt}/>}
            </span>
            {busy === id
              ? <Loader2 size={17} className="animate-spin sync-option-arrow" aria-hidden="true"/>
              : <ArrowRight size={17} className="sync-option-arrow" aria-hidden="true"/>}
          </button>
          );
        })}
      </div>
    </Modal>, document.body)}
  </>;
}
