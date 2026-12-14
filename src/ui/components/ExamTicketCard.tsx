import React from 'react';
import {getExamTiming,publishedExamSession} from '../../domain/examVisibility.js';
import {formatIstTime,formatIstTimeValue,parseValidDate,safeFormatDate,safeHref} from '../format.js';

export interface ExamTicketCardProps {
  event: {
    id: string;
    title: string;
    courseCode: string;
    origin?: string;
    startsOn?: string;
    startsAt?: string;
    endsAt?: string;
    examSession?: string;
    reportingAt?: string;
    venue?: string;
    seatNo?: string;
    seatLocation?: string;
    kind?: string;
    provenance?: string;
    currentVersion?: number;
    status?: string;
    cancellationReason?: string;
    dueAt?: string;
    submissionUrl?: string;
    lastVerifiedAt?: string;
    classId?: string;
    slot?: string;
    [key: string]: any;
  };
  index?: number;
  children?: React.ReactNode;
  onSelect?: () => void;
  className?: string;
  density?: 'calendar' | 'dashboard';
}

const stubDayFormat = new Intl.DateTimeFormat('en-IN', { day: '2-digit', timeZone:'Asia/Kolkata' });
const stubMonFormat = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone:'Asia/Kolkata' });
const stubWkFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone:'Asia/Kolkata' });

export function dateParts(e: { startsOn?: string; dueAt?: string; calendarDate?: string }): {
  raw: string;
  day: string;
  mon: string;
  wk: string;
} {
  const src = e.startsOn || e.dueAt || e.calendarDate;
  const d = parseValidDate(src);
  if (!d) {
    return { raw: src || 'Date TBD', day: '', mon: '', wk: '' };
  }
  return {
    raw: '',
    day: safeFormatDate(d, stubDayFormat, ''),
    mon: safeFormatDate(d, stubMonFormat, ''),
    wk: safeFormatDate(d, stubWkFormat, ''),
  };
}

export function getSourceColor(source?: string): string {
  if (source === 'vtop') return 'var(--vtop)';
  if (source === 'academic') return 'var(--ok)';
  if (source === 'lms') return 'var(--lms)';
  if (source === 'vitol') return 'var(--vitol)';
  if (source === 'room') return 'var(--room-text, var(--ok))';
  if (source === 'personal') return 'var(--brand)';
  return 'var(--ink-3)';
}

export const ExamTicketCard: React.FC<ExamTicketCardProps> = ({
  event,
  index = 0,
  children,
  onSelect,
  className = '',
  density,
}) => {
  const p = dateParts(event);
  const origin = event.origin || 'vtop';
  const isPortalWork = origin === 'lms' || origin === 'vitol';
  const isQuiz = origin === 'vitol';
  const timeLabel = isPortalWork ? (event.calendarDate && !event.dueAt && !event.startsAt ? 'Time' : isQuiz ? (event.startsAt ? 'Opens' : 'Closes') : 'Due') : 'Time';
  const isCancelled = event.status === 'cancelled';
  const isRescheduled = event.status === 'moved';
  const isMissing = event.status === 'unconfirmed_missing';
  const timing=getExamTiming(event);
  const isPast=timing==='past' || timing==='completed' || (isPortalWork && (event.status==='completed' || (!!event.dueAt && Date.parse(event.dueAt)<Date.now())));

  let statusClass = 'status-scheduled';
  let cardClass = '';
  let statusText = 'Scheduled';

  if (isCancelled) {
    statusClass = 'status-cancelled';
    cardClass = 'is-cancelled';
    statusText = `Cancelled: ${event.cancellationReason || 'Upstream notice'}`;
  } else if (isPast) {
    statusClass='status-past';cardClass='is-past';
    statusText=event.status==='completed' || timing==='completed' ? 'Completed' : isPortalWork ? 'Past deadline' : 'Past exam';
  } else if (timing==='active') {
    statusText='Active now';
  } else if (timing==='today') {
    statusText='Today';
  } else if (isRescheduled) {
    statusClass = 'status-rescheduled';
    cardClass = 'is-changed';
    statusText = 'Rescheduled';
  } else if (isMissing) {
    statusClass = 'status-missing';
    cardClass = 'is-missing';
    statusText = 'Missing upstream, unconfirmed';
  }

  const needsMapping = isPortalWork && event.semesterVerification === 'unverified';

  const formattedDue = formatIstTimeValue(event.dueAt);
  const timeStr = event.startsAt ? (
    <>
      {event.startsAt}
      {event.endsAt ? ` – ${event.endsAt}` : ''}
      {!isPortalWork && event.examSession && <span className="sub">{publishedExamSession(event.examSession)}</span>}
      {event.reportingAt ? (
        <span className="sub">Report by {event.reportingAt}</span>
      ) : !isPortalWork && density === undefined && (
        <span className="sub">Reporting time not published</span>
      )}
    </>
  ) : formattedDue ? (
    <>
      {formattedDue}
      <span className="sub">IST</span>
    </>
  ) : (
    <span>Time not published</span>
  );

  const seatStr = event.seatNo ? (
    <>
      Seat {event.seatNo}
      {event.seatLocation && <span className="sub">{event.seatLocation}</span>}
    </>
  ) : (
    <span className="sub">No seat assigned</span>
  );

  const lastVerifiedTime = formatIstTime(event.lastVerifiedAt, 'Verified Sync');
  const safeSubmissionUrl = safeHref(event.submissionUrl);

  return (
    <article
      data-event-id={event.id}
      data-exam-timing={timing}
      data-density={density}
      data-portal-work={isPortalWork || undefined}
      className={`event-card rise ${cardClass} ${className}`}
      style={{ ['--i' as string]: index + 1 }}
      onClick={onSelect}
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onKeyDown={onSelect ? (e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onSelect();
        }
      } : undefined}
    >
      {/* Left Stub */}
      <div className="stub">
        {p.raw ? (
          <div className="raw">{p.raw}</div>
        ) : (
          <>
            <div className="day">{p.day}</div>
            <div>
              <div className="mon">{p.mon}</div>
              <div className="wk">{p.wk}</div>
            </div>
          </>
        )}
        <div className="bars" aria-hidden="true" />
      </div>

      {/* Right Ticket */}
      <div className="ticket">
        <div className="event-header">
          <div>
            <div className="chips">
              <span className="chip" style={{ ['--c' as string]: getSourceColor(origin) }}>
                <i />
                {origin.toUpperCase()}
              </span>
              {event.kind && <span className="chip plain">{event.kind.toUpperCase()}</span>}
              {event.provenance && !isPortalWork && (density !== 'calendar' || origin === 'room') && <span className="chip plain">{event.provenance}</span>}
              {event.slot && <span className="chip plain">Slot {event.slot}</span>}
            </div>
            <h2 className="event-title">
              {isPortalWork && safeSubmissionUrl
                ? <a href={safeSubmissionUrl} target="_blank" rel="noopener noreferrer" className="underline" onClick={e=>e.stopPropagation()}>{event.title}</a>
                : event.title}
            </h2>
          </div>
          {((!density && !isPortalWork) || statusText !== 'Scheduled') &&
            <span className={`status-badge ${statusClass}`}>{statusText}</span>}
        </div>

        {/* 5-point metadata grid */}
        <div className="event-meta">
          <div className="meta-item">
            <span className="meta-label">{timeLabel}</span>
            <span className="meta-val">{timeStr}</span>
          </div>
          {isQuiz && event.startsAt && formattedDue && <div className="meta-item">
            <span className="meta-label">Closes</span>
            <span className="meta-val">{safeFormatDate(parseValidDate(event.dueAt),new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'Asia/Kolkata'}),'')} · {formattedDue} <span className="sub">IST</span></span>
          </div>}
          {!isPortalWork && (!density || event.venue) && <div className="meta-item">
            <span className="meta-label">Venue</span>
            <span className="meta-val">{event.venue || 'No venue yet'}</span>
          </div>}
          {!isPortalWork && (!density || event.seatNo || event.seatLocation) && <div className="meta-item">
            <span className="meta-label">Seat</span>
            <span className="meta-val">{event.seatNo ? seatStr : event.seatLocation || seatStr}</span>
          </div>}
          <div className="meta-item">
            <span className="meta-label">{isPortalWork || density ? 'Course' : 'Course and class'}</span>
            <span className="meta-val">
              {isPortalWork && event.courseCode === 'UNKNOWN' ? (event.courseTitle || 'Course not identified') : event.courseCode}
              {!isPortalWork && !density && event.classId && <span className="sub catlas-class-id">{event.classId}</span>}
            </span>
          </div>
          {!isPortalWork && !density && <div className="meta-item">
            <span className="meta-label">Last verified</span>
            <span className="meta-val">{lastVerifiedTime}</span>
          </div>}
        </div>

        {needsMapping && <p className="portal-verification-note">{event.personalCalendarVerified ? 'From your portal · Course mapping pending' : 'Course mapping pending'}</p>}
        {children && <div className="event-actions mt-4 pt-3 border-t border-[var(--line)]">{children}</div>}
      </div>
    </article>
  );
};
