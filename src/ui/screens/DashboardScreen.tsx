import React from 'react';
import noExamsImage from '../assets/no-exams-yay.webp';
import {ArrowRight, CalendarDays, ClipboardList, GraduationCap, Clock, MapPin} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {ExamTicketCard} from '../components/ExamTicketCard.js';
import {PortalWork} from './PortalWork.js';
import {getExamTiming,isRecentPastExam,isVisibleOfficialExam} from '../../domain/examVisibility.js';
import {parseValidDate,safeFormatDate} from '../format.js';
import type {CanonicalEvent} from '../types.js';

const examDateLabel = new Intl.DateTimeFormat('en-IN', {day:'numeric', month:'short', timeZone:'Asia/Kolkata'});

function examCountdown(startsOn?: string): string | undefined {
  const target = parseValidDate(startsOn);
  if (!target) return undefined;
  const now = new Date();
  const istNow = new Date(now.getTime() + 330 * 60_000);
  const todayUtc = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate());
  const targetUtc = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  const days = Math.round((targetUtc - todayUtc) / 86_400_000);
  if (days < 0) return undefined;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `In ${days} days`;
}

function ExamGroups({upcoming,past,compact=false,onOpenVtop}:{upcoming:CanonicalEvent[];past:CanonicalEvent[];compact?:boolean;onOpenVtop?:()=>void}) {
  const {navigateTo,sourceReports,isOffline,syncJob}=useApp();
  const vtop=sourceReports.vtop;
  const needsSignIn=vtop?.status==='auth_required' || vtop?.status==='unconfigured';
  const cards=(list:CanonicalEvent[])=>list.map(event=><ExamTicketCard key={event.id} event={event} density={compact ? 'dashboard' : undefined}>
    <button type="button" className="workspace-text-link" onClick={()=>navigateTo('exam-detail',{eventId:event.id})}>Exam details and seating <ArrowRight size={15}/></button>
  </ExamTicketCard>);
  return <>
    <section aria-label="Upcoming exams" className="workspace-panel workspace-exam-panel">
      <div className="workspace-section-heading">
        <div><p className="workspace-kicker">VTOP</p><h2>Upcoming exams</h2></div>
        {compact && <button type="button" className="workspace-text-link" onClick={()=>navigateTo('exams')}>All exams <ArrowRight size={15}/></button>}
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
    past:exams.filter(event=>isRecentPastExam(event)).sort((a,b)=>(b.startsOn || '').localeCompare(a.startsOn || '')),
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
  const {events,sourceReports,navigateTo,currentUser}=useApp();
  const groups=useExamGroups();
  const semester=sourceReports.vtop?.semesters?.find(option=>option.id===sourceReports.vtop.semesterId);
  const nextExam=groups.upcoming[0];
  const shortcuts=[
    {label:'Upcoming exams',count:groups.upcoming.length,page:'exams',Icon:CalendarDays,tone:'is-vtop'},
    {label:'LMS assignments',count:events.filter(event=>event.origin==='lms'&&event.status!=='completed'&&event.status!=='cancelled').length,page:'assignments',Icon:ClipboardList,tone:'is-lms'},
    {label:'VITOL quizzes',count:events.filter(event=>event.origin==='vitol'&&event.status!=='completed'&&event.status!=='cancelled').length,page:'quizzes',Icon:GraduationCap,tone:'is-vitol'},
  ] as const;
  const countLabel=(page:string,count:number)=>{
    if(count)return String(count);
    const report=sourceReports[page==='exams'?'vtop':page==='assignments'?'lms':'vitol'];
    return report?.status==='live_synced'?'0':'—';
  };
  const dateLabel=new Intl.DateTimeFormat('en-IN',{weekday:'long',day:'numeric',month:'long',timeZone:'Asia/Kolkata'}).format(new Date());
  const pending=events.filter(e=>(e.origin==='lms'||e.origin==='vitol')&&e.status!=='completed'&&e.status!=='cancelled');
  const now=Date.now();
  const deadline=(e:CanonicalEvent)=>e.dueAt?Date.parse(e.dueAt):e.startsOn?Date.parse(`${e.startsOn}T${e.startsAt || '23:59'}:00+05:30`):NaN;
  const nextWork=pending.filter(e=>Number.isFinite(deadline(e))&&deadline(e)>=now).sort((a,b)=>deadline(a)-deadline(b)).slice(0,4);
  return <div className="workspace-dashboard catlas-home">
    <div className="catlas-page-heading"><div><p className="catlas-date">{dateLabel}</p><h1>Your academic dashboard</h1><p>{currentUser?.studentId || 'VIT Chennai'}{semester?.label ? ` · ${semester.label}` : ''}</p></div><button type="button" className="catlas-outline" onClick={()=>navigateTo('calendar')}><CalendarDays size={17} aria-hidden="true"/> Calendar <ArrowRight size={15} aria-hidden="true"/></button></div>
    <div className="workspace-shortcuts">
      {shortcuts.map(({label,count,page,Icon,tone})=><button key={page} type="button" onClick={()=>navigateTo(page)} className={`workspace-shortcut ${tone}`}><span className={`workspace-icon ${tone}`}><Icon size={19} aria-hidden="true"/></span><span><strong>{countLabel(page,count)}</strong><span>{label}</span></span><ArrowRight size={16}/></button>)}
    </div>
    <div className="catlas-home-grid">
      <section className="catlas-next"><div className="catlas-next-top"><span><CalendarDays size={18} aria-hidden="true"/> NEXT EXAM</span><span className="catlas-next-badges">{nextExam && examCountdown(nextExam.startsOn) && <span className="catlas-countdown-pill">{examCountdown(nextExam.startsOn)}</span>}<span>VTOP</span></span></div>
      {nextExam ? <><p className="catlas-next-date">{nextExam.startsOn ? safeFormatDate(parseValidDate(nextExam.startsOn), examDateLabel, nextExam.startsOn) : 'Date to be announced'}</p><h2>{nextExam.title}</h2><p>{nextExam.courseCode}</p><div className="catlas-next-meta"><span><Clock size={16} aria-hidden="true"/>{nextExam.startsAt || 'Time pending'}{nextExam.endsAt ? ` – ${nextExam.endsAt}` : ''}</span><span><MapPin size={16} aria-hidden="true"/>{nextExam.venue || 'Venue pending'}{nextExam.seatNo ? ` · Seat ${nextExam.seatNo}` : ''}</span></div><button type="button" onClick={()=>navigateTo('exam-detail',{eventId:nextExam.id})}>Exam details & seating <ArrowRight size={17} aria-hidden="true"/></button></> : sourceReports.vtop?.status==='live_synced' ? <div className="catlas-empty-exams"><img src={noExamsImage} alt="Happy celebratory illustration" className="catlas-empty-exams-image"/><div className="catlas-empty-exams-copy"><h2>There are no exams, Yay!</h2><p>No upcoming exams are in your current VTOP schedule. Relax a little and keep an eye on assignments and quizzes.</p></div><button type="button" onClick={()=>navigateTo('sources')}>Manage connection <ArrowRight size={17} aria-hidden="true"/></button></div> : <><h2>Exam schedule not yet confirmed</h2><p>{sourceReports.vtop?.lastErrorMessage || 'Sync VTOP to check for upcoming exams.'}</p><button type="button" onClick={()=>navigateTo('sources')}>Manage connection <ArrowRight size={17} aria-hidden="true"/></button></>}
      </section>
      <section className="workspace-panel catlas-agenda"><div className="workspace-section-heading"><h2>Next deadlines</h2><button type="button" className="workspace-text-link" onClick={()=>navigateTo('calendar')}>Calendar <ArrowRight size={15} aria-hidden="true"/></button></div>
      {nextWork.length ? nextWork.map(e=><button type="button" className="catlas-agenda-row" key={e.id} onClick={()=>navigateTo(e.origin==='lms'?'assignments':'quizzes')}><span className={`workspace-icon ${e.origin==='lms'?'is-lms':'is-vitol'}`}>{e.origin==='lms'?<ClipboardList size={17} aria-hidden="true"/>:<GraduationCap size={17} aria-hidden="true"/>}</span><span><strong>{e.title}</strong><small>{e.courseCode} · {new Date(deadline(e)).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'})}</small></span><ArrowRight size={15} aria-hidden="true"/></button>):<p className="workspace-note">{sourceReports.lms?.status==='live_synced' && sourceReports.vitol?.status==='live_synced' ? 'No upcoming deadlines in your synced data.' : 'The latest assignment and quiz deadlines haven’t been verified.'}</p>}
      </section>
    </div>
    <ExamGroups {...groups} onOpenVtop={onOpenVtop} compact/>
    <div className="workspace-portal-grid"><PortalWork source="lms" compact/><PortalWork source="vitol" compact/></div>
  </div>;
}
