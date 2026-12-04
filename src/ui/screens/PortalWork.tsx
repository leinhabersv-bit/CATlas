import React from 'react';
import anyaImage from '../assets/anya-no-deadlines.webp';
import {ArrowUpRight, BookOpen, GraduationCap} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {ExamTicketCard} from '../components/ExamTicketCard.js';

export function PortalWork({source,compact = false}:{source:'lms'|'vitol';compact?:boolean}) {
  const {events,sourceReports,navigateTo}=useApp();
  const isLms=source==='lms';
  const page=isLms?'assignments':'quizzes';
  const title=isLms?'LMS assignments':'VITOL quizzes';
  const report=sourceReports[source];
  const vtopStatus=sourceReports.vtop?.status;
  const statusMessage=report?.lastErrorMessage || ((!report?.isConfigured && (vtopStatus==='auth_required' || vtopStatus==='unconfigured')) ? 'Reconnect through VTOP to obtain a new portal session. Previously retrieved work is retained.' : undefined);
  const courses=report?.matchedCourses;
  const assessments=events.filter(event=>event.origin===source)
    .sort((a,b)=>(a.dueAt || a.startsOn || '').localeCompare(b.dueAt || b.startsOn || ''));
  const finished=assessments.filter(event=>event.status==='completed'||event.status==='cancelled');
  const open=assessments.filter(event=>!finished.includes(event));
  const overdue=open.filter(event=>!!event.dueAt && Date.parse(event.dueAt)<Date.now());
  const upcoming=open.filter(event=>!overdue.includes(event));
  const visible=compact?[...upcoming,...overdue].slice(0,2):assessments;
  const Icon=isLms?BookOpen:GraduationCap;
  const peacefulAssignments = !compact && isLms && report?.status==='live_synced' && !statusMessage && open.length===0;

  return <section aria-label={title} className={compact?'workspace-panel':'space-y-6'}>
    <div className="workspace-section-heading">
      <div className="flex items-center gap-3">
        <span className={isLms?'workspace-icon is-lms':'workspace-icon is-vitol'}><Icon size={19} aria-hidden="true"/></span>
        <div>
          <p className="workspace-kicker">{isLms?'Moodle LMS':'VITOL'}</p>
          {compact?<h2>{title}</h2>:<h1>{isLms?'Assignments':'Quizzes'}</h1>}
        </div>
      </div>
      {compact
        ? <button type="button" className="workspace-text-link" onClick={()=>navigateTo(page)}>View all <ArrowUpRight size={15}/></button>
        : <button type="button" className="workspace-text-link" onClick={()=>navigateTo('sources')}>Source settings <ArrowUpRight size={15}/></button>}
    </div>

    {report?.status==='live_synced' && report.courseAvailability==='empty' && <p className="workspace-note" role="status">No courses are currently enrolled in {isLms?'LMS':'VITOL'}.</p>}
    {assessments.some(event=>event.semesterVerification==='unverified') && <p className="workspace-note">Some records are from your personal portal calendar and still need semester verification.</p>}
    {statusMessage && <p className="workspace-note" role="status">{statusMessage}</p>}
    {peacefulAssignments && <figure className="workspace-panel flex flex-col items-center gap-3 text-center">
      <img src={anyaImage} alt="Anya with a mischievous smile" width={320} height={180} loading="lazy" decoding="async" style={{width:'100%',maxWidth:280,height:'auto',borderRadius:12}}/>
      <figcaption><h2 className="font-semibold">No pending assignments. Suspiciously peaceful.</h2><p className="text-sm text-[var(--text-muted)] mt-1">Enjoy the calm while it lasts.</p></figcaption>
    </figure>}
    {visible.length ? <div className="space-y-3">
      {compact ? visible.map(event=><ExamTicketCard key={event.id} event={event} density="dashboard"/>) :
        ([['Upcoming / pending',upcoming],['Overdue / past',overdue],['Completed / cancelled',finished]] as const).map(([label,items])=>items.length>0&&<section key={label} className="workspace-panel space-y-3"><h2 className="font-semibold">{label} · {items.length}</h2>{items.map(event=><ExamTicketCard key={event.id} event={event}/>)}</section>)}
    </div> : !peacefulAssignments && !statusMessage && report?.courseAvailability!=='empty' && <p className="workspace-note">
      {compact && assessments.length>0 ? 'No pending work.' : courses === undefined ? `Choose Sync → ${source.toUpperCase()} to check your courses.`
        : courses.length && report?.status==='live_synced' ? isLms ? 'No dated assignments returned for the matched courses.' : 'No dated assessments were returned for the matched courses.'
        : 'Course availability has not yet been confirmed. Sync this source to check.'}
    </p>}

    {!!courses?.length && <details className="workspace-panel">
      <summary className="workspace-disclosure">Connected courses · {courses.length}</summary>
      <ul className={compact?'workspace-course-list':'workspace-course-list workspace-course-grid'}>
        {(compact?courses.slice(0,2):courses).map(course=><li key={course.url}>
          <a href={course.url} target="_blank" rel="noreferrer">
            <span><strong>{course.courseCode}</strong>{course.courseTitle && ` · ${course.courseTitle}`}</span>
            <ArrowUpRight size={15} aria-hidden="true"/>
          </a>
          {course.faculty && <p>{course.faculty}</p>}
        </li>)}
      </ul>
    </details>}
  </section>;
}
