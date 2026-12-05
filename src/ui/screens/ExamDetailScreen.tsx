import React from 'react';
import {ArrowLeft, CalendarDays, History, MapPin} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {parseUtcDateKey, safeFormatDate} from '../format.js';
import {ProvenanceBadge, StatusBadge} from '../components/Badge.js';
import {SeatingCard} from '../components/SeatingCard.js';
import {DiffViewer} from '../components/DiffViewer.js';
import {getExamTiming, publishedExamSession} from '../../domain/examVisibility.js';

const dateFormat = new Intl.DateTimeFormat('en-IN', {dateStyle:'long', timeZone:'UTC'});

export function ExamDetailScreen() {
  const {events, changes, selectedEventId, navigateTo, isLoading, lockScreenMasking} = useApp();
  const exam = events.find(event=>event.id===selectedEventId && event.origin==='vtop');
  const back = <button type="button" className="workspace-text-link justify-self-start" onClick={()=>navigateTo('exams')}>
    <ArrowLeft size={17} aria-hidden="true"/> All exams
  </button>;

  if (!exam) return <div className="classroom-page max-w-3xl">
    {back}
    <section className="workspace-panel">
      <h1>{isLoading ? 'Loading exam details…' : 'Exam unavailable'}</h1>
      <p className="workspace-note">{isLoading ? 'Reading your saved schedule.' : 'This exam is no longer in your visible VTOP schedule.'}</p>
    </section>
  </div>;

  const timing = getExamTiming(exam);
  const status = exam.status==='cancelled' ? 'cancelled'
    : timing==='completed' ? 'completed'
      : timing==='past' ? 'past exam'
        : exam.status==='moved' ? 'rescheduled'
          : exam.status==='unconfirmed_missing' ? 'awaiting verification' : 'scheduled';
  const startDate = parseUtcDateKey(exam.startsOn);
  const startTime = exam.startsAt ? exam.startsAt + (exam.endsAt ? '–' + exam.endsAt : '') + ' IST' : 'Not published';
  const reporting = exam.reportingAt ? exam.reportingAt + ' IST' : undefined;
  const seatingAvailable = Boolean(exam.venue || exam.seatLocation || exam.seatNo);
  const recordedChanges = changes.filter(change=>change.eventId===exam.id).map(change=>({
    fieldName:change.fieldName, previousValue:change.oldValue || '', newValue:change.newValue || '', detectedAt:change.detectedAt,
  }));

  return <div className="classroom-page exam-detail-page max-w-3xl">
    {back}
    <header className="classroom-hero">
      <div className="classroom-hero-main">
        <span className="classroom-hero-icon"><CalendarDays size={26} aria-hidden="true"/></span>
        <div>
          <p className="workspace-kicker">{exam.courseCode} · {exam.kind.toUpperCase()}</p>
          <h1>{exam.courseTitle || exam.title}</h1>
        </div>
      </div>
    </header>
    <section className="workspace-panel" aria-label="Exam schedule">
      <div className="flex flex-wrap items-center gap-2">
        <ProvenanceBadge provenance="vtop" verified={exam.provenance==='official'}/>
        <StatusBadge status={status}/>
      </div>
      {exam.status==='cancelled' && exam.cancellationReason && <p className="workspace-note">{exam.cancellationReason}</p>}
      <dl className="exam-detail-metadata">
        <div><dt>Date</dt><dd>{startDate ? <time dateTime={exam.startsOn}>{safeFormatDate(startDate, dateFormat, 'Not published')}</time> : 'Not published'}</dd></div>
        <div><dt>Time</dt><dd>{startTime}</dd></div>
        <div><dt>Session</dt><dd>{publishedExamSession(exam.examSession)}</dd></div>
        <div><dt>Reporting time</dt><dd>{reporting ?? 'Not published'}</dd></div>
      </dl>
    </section>
    <section className="workspace-panel" aria-labelledby="seating-heading">
      <div className="classroom-panel-heading"><MapPin size={20} aria-hidden="true"/><h2 id="seating-heading">Venue and seating</h2></div>
      {seatingAvailable ? <SeatingCard key={exam.id} venue={exam.venue || 'Not published'} row={exam.seatLocation || '—'}
        seatNo={exam.seatNo || '—'} reportingTime={reporting} examSlot={exam.slot} session={exam.examSession ? publishedExamSession(exam.examSession) : undefined}
        maskByDefault={Boolean(lockScreenMasking)}/>
        : <p className="workspace-note">Venue and seating details are unavailable for this exam.</p>}
    </section>
    <section className="workspace-panel" aria-labelledby="exam-history">
      <div className="classroom-panel-heading"><History size={20} aria-hidden="true"/><h2 id="exam-history">Schedule changes</h2></div>
      {recordedChanges.length ? <DiffViewer changes={recordedChanges}/>
        : <p className="workspace-note">CATalystCC has no recorded changes for this exam.</p>}
    </section>
  </div>;
}
