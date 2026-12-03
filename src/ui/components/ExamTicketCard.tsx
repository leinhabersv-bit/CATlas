import React from 'react';
import {getExamTiming,publishedExamSession} from '../../domain/examVisibility.js';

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

export function dateParts(e: { startsOn?: string; dueAt?: string }): {
  raw: string;
  day: string;
  mon: string;
  wk: string;
} {
  const src = e.startsOn || e.dueAt;
  const d = src ? new Date(src) : null;
  if (!d || isNaN(d.getTime())) {
    return { raw: src || 'Date TBD', day: '', mon: '', wk: '' };
  }
  return {
    raw: '',
    day: d.toLocaleDateString('en-IN', { day: '2-digit', timeZone:'Asia/Kolkata' }),
    mon: d.toLocaleDateString('en-IN', { month: 'short', timeZone:'Asia/Kolkata' }),
    wk: d.toLocaleDateString('en-IN', { weekday: 'long', timeZone:'Asia/Kolkata' }),
  };
}

export function getSourceColor(source?: string): string {
  if (source === 'vtop') return 'var(--vtop)';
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
  const timeLabel = isPortalWork ? (event.startsAt ? 'Opens' : 'Due') : 'Time';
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
  ) : event.dueAt ? (
    <>
      {new Date(event.dueAt).toLocaleTimeString('en-IN', { timeZone:'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })}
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

  const lastVerifiedTime = event.lastVerifiedAt
    ? `${new Date(event.lastVerifiedAt).toLocaleTimeString('en-IN', { timeZone:'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })} IST`
    : 'Verified Sync';

  return (
    <article
      data-event-id={event.id}
      data-exam-timing={timing}
      data-density={density}
      data-portal-work={isPortalWork || undefined}
      className={`event-card rise ${cardClass} ${className}`}
      style={{ ['--i' as string]: index + 1 }}
      onClick={onSelect}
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
              {event.kind && <span className="chip plain">{event.kind}</span>}
              {event.provenance && (density !== 'calendar' || origin === 'room') && <span className="chip plain">{event.provenance}</span>}
              {event.slot && <span className="chip plain">Slot {event.slot}</span>}
            </div>
            <h2 className="event-title">
              {isPortalWork && event.submissionUrl
                ? <a href={event.submissionUrl} target="_blank" rel="noreferrer" className="underline" onClick={e=>e.stopPropagation()}>{event.title}</a>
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
              {event.courseCode}
              {!isPortalWork && !density && <span className="sub">{event.classId}</span>}
            </span>
          </div>
          {!isPortalWork && !density && <div className="meta-item">
            <span className="meta-label">Last verified</span>
            <span className="meta-val">{lastVerifiedTime}</span>
          </div>}
        </div>

        {children && <div className="event-actions mt-4 pt-3 border-t border-[var(--line)]">{children}</div>}
      </div>
    </article>
  );
};
