import React, {useState} from 'react';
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

const PAST_CATEGORY_ORDER = ['CAT I', 'CAT II', 'CAT', 'FAT', 'Lab', 'Other'] as const;

export function pastExamCategory(event: CanonicalEvent): string {
  const title = event.title || '';
  if (/\bcat\s*(?:-|–)?\s*(?:1|i)\b/i.test(title)) return 'CAT I';
  if (/\bcat\s*(?:-|–)?\s*(?:2|ii)\b/i.test(title)) return 'CAT II';
  if (event.kind === 'cat' || /\bcat\b/i.test(title)) return 'CAT';
  if (event.kind === 'fat' || /\bfat\b/i.test(title)) return 'FAT';
  if ((event.kind as string) === 'lab' || /\blab\b/i.test(title)) return 'Lab';
  return 'Other';
}

function ExamGroups({upcoming,past,allPast,compact=false,onOpenVtop}:{upcoming:CanonicalEvent[];past:CanonicalEvent[];allPast:CanonicalEvent[];compact?:boolean;onOpenVtop?:()=>void}) {
  const {navigateTo,sourceReports,isOffline,syncJob}=useApp();
  const [showAllPast,setShowAllPast]=useState(false);
  const [pastCategory,setPastCategory]=useState('All');
  const vtop=sourceReports.vtop;
  const needsSignIn=vtop?.status==='auth_required' || vtop?.status==='unconfigured';
  const cards=(list:CanonicalEvent[])=>list.map((event,index)=><ExamTicketCard key={event.id} event={event} index={Math.min(index, 7)} density={compact ? 'dashboard' : undefined}>
    <button type="button" className="workspace-text-link" onClick={()=>navigateTo('exam-detail',{eventId:event.id})}>Exam details and seating <ArrowRight size={15} aria-hidden="true"/></button>
  </ExamTicketCard>);
  const categoryCounts=new Map<string,number>();
  for (const event of allPast) {
    const category=pastExamCategory(event);
    categoryCounts.set(category,(categoryCounts.get(category) ?? 0)+1);
  }
  const categoryOptions=PAST_CATEGORY_ORDER.filter(cat=>categoryCounts.has(cat));
  const activeCategory=pastCategory==='All' || categoryCounts.has(pastCategory) ? pastCategory : 'All';
  const displayedPast=showAllPast
    ? allPast.filter(event=>activeCategory==='All' || pastExamCategory(event)===activeCategory)
    : past;
  return <>
    <section aria-label="Upcoming exams" className="workspace-panel workspace-exam-panel">
      <div className="workspace-section-heading">
        <div><p className="workspace-kicker">VTOP</p><h2>Upcoming exams</h2></div>
        {compact && <button type="button" className="workspace-text-link" onClick={()=>navigateTo('exams')}>All exams <ArrowRight size={15} aria-hidden="true"/></button>}
      </div>
      {upcoming.length ? <div className="space-y-3">{cards(compact?upcoming.slice(0,2):upcoming)}</div>
        : needsSignIn ? <div className="workspace-note flex flex-wrap items-center justify-between gap-2">
          <p>{isOffline ? 'Go online to check for new exams.' : vtop?.lastSuccessfulSyncAt ? 'No upcoming exams in your saved schedule.' : 'Sign in to VTOP to check for new exams.'}</p>
          {!isOffline && onOpenVtop && !syncJob && <button type="button" className="workspace-text-link" onClick={onOpenVtop}>
            {vtop?.status==='auth_required' ? 'Enter CAPTCHA' : 'Connect VTOP'}
          </button>}
        </div> : <p className="workspace-note">{sourceReports.vtop?.lastErrorMessage ||
          (sourceReports.vtop?.status==='live_synced'?'No upcoming exams were returned.':'Sync VTOP to check for upcoming exams.')}</p>}
    </section>
    {(past.length>0 || allPast.length>0) && <section aria-label="Recent past exams" className="workspace-panel">
      <details open={!compact || showAllPast}>
        <summary className="workspace-disclosure">Recent past exams <span>{showAllPast ? allPast.length : past.length}</span></summary>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {!showAllPast && <p className="text-xs text-[var(--ink-2)]">{past.length===0 ? 'No exams in the past month. Exams from the past month are shown by default.' : 'Exams from the past month are shown.'}</p>}
          {allPast.length>0 && <button type="button" className="workspace-text-link" onClick={()=>setShowAllPast(v=>{if(v)setPastCategory('All');return !v;})}>
            {showAllPast ? 'Show past month only' : `View all past exams by category (${allPast.length})`}
          </button>}
        </div>
        {showAllPast && <div className="calendar-filters mt-3" role="group" aria-label="Filter past exams by category">
          <button type="button" aria-pressed={activeCategory==='All'} onClick={()=>setPastCategory('All')}>All ({allPast.length})</button>
          {categoryOptions.map(category=><button key={category} type="button" aria-pressed={activeCategory===category} onClick={()=>setPastCategory(category)}>
            {category} ({categoryCounts.get(category)})
          </button>)}
        </div>}
        {displayedPast.length>0 && <div className="mt-4 space-y-3">{cards(displayedPast)}</div>}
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
  const sortDesc=(a:CanonicalEvent,b:CanonicalEvent)=>(b.startsOn || '').localeCompare(a.startsOn || '');
  return {
    upcoming:exams.filter(event=>!isPast(event) && event.status!=='cancelled')
      .sort((a,b)=>`${a.startsOn} ${a.startsAt || ''}`.localeCompare(`${b.startsOn} ${b.startsAt || ''}`)),
    past:exams.filter(event=>isRecentPastExam(event)).sort(sortDesc),
    allPast:exams.filter(isPast).sort(sortDesc),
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
  const deadline=(e:CanonicalEvent)=>{
    if(e.dueAt)return Date.parse(e.dueAt);
    if(!e.startsOn)return NaN;
    const rawTime=e.startsAt || '23:59';
    const time=/^\d{2}:\d{2}$/.test(rawTime)?`${rawTime}:00`:rawTime;
    return Date.parse(`${e.startsOn}T${time}+05:30`);
  };
  const nextWork=pending.filter(e=>Number.isFinite(deadline(e))&&deadline(e)>=now).sort((a,b)=>deadline(a)-deadline(b)).slice(0,4);
  return <div className="workspace-dashboard catlas-home">
    <div className="catlas-page-heading"><div><p className="catlas-date">{dateLabel}</p><h1>Your academic dashboard</h1><p>{currentUser?.studentId || 'VIT Chennai'}{semester?.label ? ` · ${semester.label}` : ''}</p></div><button type="button" className="catlas-outline" onClick={()=>navigateTo('calendar')}><CalendarDays size={17} aria-hidden="true"/> Calendar <ArrowRight size={15} aria-hidden="true"/></button></div>
    <div className="workspace-shortcuts">
      {shortcuts.map(({label,count,page,Icon,tone})=><button key={page} type="button" onClick={()=>navigateTo(page)} className={`workspace-shortcut ${tone}`}><span className={`workspace-icon ${tone}`}><Icon size={19} aria-hidden="true"/></span><span><strong>{countLabel(page,count)}</strong><span>{label}</span></span><ArrowRight size={16} aria-hidden="true"/></button>)}
    </div>
    <div className="catlas-home-grid">
      <section className="catlas-next"><div className="catlas-next-top"><span><CalendarDays size={18} aria-hidden="true"/> NEXT EXAM</span><span className="catlas-next-badges">{nextExam && examCountdown(nextExam.startsOn) && <span className="catlas-countdown-pill">{examCountdown(nextExam.startsOn)}</span>}<span>VTOP</span></span></div>
      {nextExam ? <><p className="catlas-next-date">{nextExam.startsOn ? safeFormatDate(parseValidDate(nextExam.startsOn), examDateLabel, nextExam.startsOn) : 'Date to be announced'}</p><h2>{nextExam.title}</h2><p>{nextExam.courseCode}</p><div className="catlas-next-meta"><span><Clock size={16} aria-hidden="true"/>{nextExam.startsAt || 'Time pending'}{nextExam.endsAt ? ` – ${nextExam.endsAt}` : ''}</span><span><MapPin size={16} aria-hidden="true"/>{nextExam.venue || 'Venue pending'}{nextExam.seatNo ? ` · Seat ${nextExam.seatNo}` : ''}</span></div><button type="button" onClick={()=>navigateTo('exam-detail',{eventId:nextExam.id})}>Exam details & seating <ArrowRight size={17} aria-hidden="true"/></button></> : (sourceReports.vtop?.status==='live_synced' || Boolean(sourceReports.vtop?.lastSuccessfulSyncAt)) ? <div className="catlas-empty-exams"><img src={noExamsImage} alt="Happy celebratory illustration" className="catlas-empty-exams-image"/><div className="catlas-empty-exams-copy"><h2>There are no exams, Yay!</h2><p>No upcoming exams are in your current VTOP schedule. Relax a little and keep an eye on assignments and quizzes.</p></div><button type="button" onClick={()=>navigateTo('sources')}>Manage connection <ArrowRight size={17} aria-hidden="true"/></button></div> : <><h2>Exam schedule not yet confirmed</h2><p>{sourceReports.vtop?.lastErrorMessage || 'Sync VTOP to check for upcoming exams.'}</p><button type="button" onClick={()=>navigateTo('sources')}>Manage connection <ArrowRight size={17} aria-hidden="true"/></button></>}
      </section>
      <section className="workspace-panel catlas-agenda"><div className="workspace-section-heading"><h2>Next deadlines</h2><button type="button" className="workspace-text-link" onClick={()=>navigateTo('calendar')}>Calendar <ArrowRight size={15} aria-hidden="true"/></button></div>
      {nextWork.length ? nextWork.map(e=><button type="button" className="catlas-agenda-row" key={e.id} onClick={()=>navigateTo(e.origin==='lms'?'assignments':'quizzes')}><span className={`workspace-icon ${e.origin==='lms'?'is-lms':'is-vitol'}`}>{e.origin==='lms'?<ClipboardList size={17} aria-hidden="true"/>:<GraduationCap size={17} aria-hidden="true"/>}</span><span><strong>{e.title}</strong><small>{e.courseCode} · {new Date(deadline(e)).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZone:'Asia/Kolkata'})}</small></span><ArrowRight size={15} aria-hidden="true"/></button>):<p className="workspace-note">{(sourceReports.lms?.status==='live_synced' || Boolean(sourceReports.lms?.lastSuccessfulSyncAt)) && (sourceReports.vitol?.status==='live_synced' || Boolean(sourceReports.vitol?.lastSuccessfulSyncAt)) ? 'No upcoming deadlines in your synced data.' : 'The latest assignment and quiz deadlines haven’t been verified.'}</p>}
      </section>
    </div>
    <ExamGroups {...groups} onOpenVtop={onOpenVtop} compact/>
    <div className="workspace-portal-grid"><PortalWork source="lms" compact/><PortalWork source="vitol" compact/></div>
  </div>;
}
