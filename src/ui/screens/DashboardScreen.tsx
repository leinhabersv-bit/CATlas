import React from 'react';
import {ArrowRight, ArrowUpRight, CalendarDays, ClipboardList, GraduationCap} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {parseValidDate, safeFormatDate} from '../format.js';
import {ExamTicketCard} from '../components/ExamTicketCard.js';
import {PortalWork} from './PortalWork.js';
import {getExamTiming,isVisibleOfficialExam} from '../../domain/examVisibility.js';
import type {CanonicalEvent} from '../types.js';

const examDateLabel = new Intl.DateTimeFormat('en-IN', {day:'numeric', month:'short', timeZone:'Asia/Kolkata'});

function ExamGroups({upcoming,past,compact=false,onOpenVtop}:{upcoming:CanonicalEvent[];past:CanonicalEvent[];compact?:boolean;onOpenVtop?:()=>void}) {
  const {navigateTo,sourceReports,isOffline,syncJob}=useApp();
  const vtop=sourceReports.vtop;
  const needsSignIn=vtop?.status==='auth_required' || vtop?.status==='unconfigured';
  const cards=(list:CanonicalEvent[])=>list.map(event=><ExamTicketCard key={event.id} event={event} density={compact ? 'dashboard' : undefined}>
    <button type="button" className="workspace-text-link" onClick={()=>navigateTo('exam-detail',{eventId:event.id})}>Exam details and seating <ArrowRight size={15} aria-hidden="true"/></button>
  </ExamTicketCard>);
  return <>
    <section aria-label="Upcoming exams" className="workspace-panel workspace-exam-panel">
      <div className="workspace-section-heading">
        <div><p className="workspace-kicker">VTOP</p><h2>Upcoming exams</h2></div>
        {compact && <button type="button" className="workspace-text-link" onClick={()=>navigateTo('exams')}>All exams <ArrowRight size={15} aria-hidden="true"/></button>}
      </div>
      {upcoming.length ? <div className="space-y-3">{cards(compact?upcoming.slice(0,2):upcoming)}</div>
        : needsSignIn ? <div className="workspace-note flex flex-wrap items-center justify-between gap-2">
          <p>{isOffline ? 'Go online to check for new exams.' : 'Sign in to VTOP to check for new exams.'}</p>
          {!isOffline && onOpenVtop && !syncJob && <button type="button" className="workspace-text-link" onClick={onOpenVtop}>
            {vtop?.status==='auth_required' ? 'Reconnect VTOP' : 'Connect VTOP'}
          </button>}
        </div> : <p className="workspace-note">{sourceReports.vtop?.lastErrorMessage ||
          (sourceReports.vtop?.status==='live_synced'?'No upcoming exams were returned.':'Sync VTOP to check for upcoming exams.')}</p>}
    </section>
    {past.length>0 && <section aria-label="Recent past exams" className="workspace-panel">
      <details open={!compact}>
        <summary className="workspace-disclosure">Recent past exams <span>{past.length}</span></summary>
        <div className="mt-4 space-y-3">{cards(past)}</div>
      </details>
    </section>}
  </>;
}

function useExamGroups() {
  const {events}=useApp();
  const exams=events.filter(event=>event.origin==='vtop' && isVisibleOfficialExam(event));
  const isPast=(event:CanonicalEvent)=>{
    const timing=getExamTiming(event);
    return timing==='past' || timing==='completed';
  };
  return {
    upcoming:exams.filter(event=>!isPast(event) && event.status!=='cancelled')
      .sort((a,b)=>`${a.startsOn} ${a.startsAt || ''}`.localeCompare(`${b.startsOn} ${b.startsAt || ''}`)),
    past:exams.filter(isPast).sort((a,b)=>(b.startsOn || '').localeCompare(a.startsOn || '')),
  };
}

export function ExamsScreen({onOpenVtop}:{onOpenVtop?:()=>void}={}) {
  const groups=useExamGroups();
  return <div className="space-y-5">
    <div className="workspace-section-heading"><div><p className="workspace-kicker">VTOP</p><h1>Exams</h1></div></div>
    <ExamGroups {...groups} onOpenVtop={onOpenVtop}/>
  </div>;
}

export function DashboardScreen({onOpenVtop}:{onOpenVtop?:()=>void}={}) {
  const {events,sourceReports,navigateTo}=useApp();
  const groups=useExamGroups();
  const semester=sourceReports.vtop?.semesters?.find(option=>option.id===sourceReports.vtop.semesterId);
  const nextExam=groups.upcoming[0];
  const shortcuts=[
    {label:'Upcoming exams',count:groups.upcoming.length,page:'exams',Icon:CalendarDays,tone:'is-vtop'},
    {label:'LMS assignments',count:events.filter(event=>event.origin==='lms').length,page:'assignments',Icon:ClipboardList,tone:'is-lms'},
    {label:'VITOL quizzes',count:events.filter(event=>event.origin==='vitol').length,page:'quizzes',Icon:GraduationCap,tone:'is-vitol'},
  ] as const;
  return <div className="workspace-dashboard">
    <section className="workspace-banner">
      <div className="workspace-banner-copy">
        <p className="workspace-kicker">{semester?.label || 'VIT Chennai'}</p>
        <h1>Dashboard</h1>
        <button type="button" className="workspace-banner-button" onClick={()=>navigateTo('calendar')}>Open calendar <ArrowRight size={17} aria-hidden="true"/></button>
      </div>
      <div className="workspace-banner-visual">
        {nextExam?.startsOn && parseValidDate(nextExam.startsOn) && <button type="button" className="workspace-next-exam"
          onClick={()=>navigateTo('exam-detail',{eventId:nextExam.id})}>
          <span className="workspace-next-date"><time dateTime={nextExam.startsOn}>{safeFormatDate(parseValidDate(nextExam.startsOn), examDateLabel, nextExam.startsOn)}</time></span>
          <span><span className="workspace-kicker">Next exam</span><strong>{nextExam.title}</strong></span>
          <ArrowUpRight size={16} aria-hidden="true"/>
        </button>}
      </div>
    </section>
    <div className="workspace-shortcuts">
    {shortcuts.map(({label,count,page,Icon,tone})=><button key={page} type="button" onClick={()=>navigateTo(page)} className={`workspace-shortcut ${tone}`}>
        <span className={`workspace-icon ${tone}`}><Icon size={19} aria-hidden="true"/></span>
        <span><strong>{count}</strong><span>{label}</span></span>
        <ArrowRight size={16} aria-hidden="true"/>
      </button>)}
    </div>
    <ExamGroups {...groups} onOpenVtop={onOpenVtop} compact/>
    <div className="workspace-portal-grid">
      <PortalWork source="lms" compact/>
      <PortalWork source="vitol" compact/>
    </div>
  </div>;
}
