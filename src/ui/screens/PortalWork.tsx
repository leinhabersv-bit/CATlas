import React from 'react';
import {ArrowUpRight, BookOpen, GraduationCap} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {safeHref} from '../format.js';
import {ExamTicketCard} from '../components/ExamTicketCard.js';

export function PortalWork({source,compact = false}:{source:'lms'|'vitol';compact?:boolean}) {
  const {events,sourceReports,navigateTo}=useApp();
  const isLms=source==='lms';
  const page=isLms?'assignments':'quizzes';
  const title=isLms?'LMS assignments':'VITOL quizzes';
  const report=sourceReports[source];
  const vtopStatus=sourceReports.vtop?.status;
  const statusMessage =
    report?.status === 'auth_required' ||
    (!report?.isConfigured && (vtopStatus === 'auth_required' || vtopStatus === 'unconfigured'))
      ? 'We do this for your safety — just enter the CAPTCHA to refresh.'
      : report?.lastErrorCode === 'RATE_LIMITED'
        ? 'Please wait a moment and try syncing again.'
        : report?.status === 'degraded'
          ? 'Some course details are pending verification. Showing available assessments. Sync again to refresh.'
          : undefined;
  const courses=report?.matchedCourses;
  const assessments=events.filter(event=>event.origin===source)
    .sort((a,b)=>{
      const aDate=a.dueAt || a.startsOn || a.calendarDate;
      const bDate=b.dueAt || b.startsOn || b.calendarDate;
      if (!aDate && !bDate) return 0;
      if (!aDate) return 1;
      if (!bDate) return -1;
      return aDate.localeCompare(bDate);
    });
  const finished=assessments.filter(event=>event.status==='completed'||event.status==='cancelled');
  const open=assessments.filter(event=>!finished.includes(event));
  const overdue=open.filter(event=>!!event.dueAt && Date.parse(event.dueAt)<Date.now());
  const upcoming=open.filter(event=>!overdue.includes(event));
  const visible=compact?[...upcoming,...overdue].slice(0,2):assessments;
  const Icon=isLms?BookOpen:GraduationCap;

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

    {statusMessage && <p className="workspace-note" role="status">{statusMessage}</p>}
    {visible.length ? <div className="space-y-3">
      {compact ? visible.map(event=><ExamTicketCard key={event.id} event={event} density="dashboard"/>) :
        ([['Upcoming / pending',upcoming],['Overdue / past',overdue],['Completed / cancelled',finished]] as const).map(([label,items])=>items.length>0&&<section key={label} className="workspace-panel space-y-3"><h2 className="font-semibold">{label} · {items.length}</h2>{items.map(event=><ExamTicketCard key={event.id} event={event}/>)}</section>)}
    </div> : !statusMessage && <p className="workspace-note">{report?.status === 'live_synced' ? (isLms ? 'There are no assignments yet.' : 'There are no quizzes yet.') : 'Sync this source to check for assessments.'}</p>}

    {!!courses?.length && <details className="workspace-panel">
      <summary className="workspace-disclosure">Connected courses · {courses.length}</summary>
      <ul className={compact?'workspace-course-list':'workspace-course-list workspace-course-grid'}>
        {(compact?courses.slice(0,2):courses).map(course=>{
          const safeUrl=safeHref(course.url);
          return <li key={course.url}>
            {safeUrl ? (
              <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                <span><strong>{course.courseCode}</strong>{course.courseTitle && ` · ${course.courseTitle}`}</span>
                <ArrowUpRight size={15} aria-hidden="true"/>
              </a>
            ) : (
              <span><strong>{course.courseCode}</strong>{course.courseTitle && ` · ${course.courseTitle}`}</span>
            )}
            {course.faculty && <p>{course.faculty}</p>}
          </li>;
        })}
      </ul>
    </details>}
  </section>;
}
