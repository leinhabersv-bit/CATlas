import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useApp } from '../context/AppContext.js';
import { safeHref } from '../format.js';
import { getSourceColor } from '../components/ExamTicketCard.js';
import { Button } from '../components/Button.js';
import { Modal } from '../components/Modal.js';
import { LastSuccessfulSync } from '../components/LastSuccessfulSync.js';
import { PlannerEventForm } from '../components/PlannerEventForm.js';
import type { PersonalEvent } from '../../domain/classrooms.js';
import { getExamTiming, isVisibleOfficialExam } from '../../domain/examVisibility.js';
import { mergeCalendarGroups, type AcademicCalendarEntry, type AcademicCalendarEventType } from '../types.js';

const views = ['Month', 'Week', 'Agenda'] as const;
const sources = [
  ['all', 'All sources'], ['vtop', 'VTOP'], ['academic', 'Academic calendar'], ['lms', 'LMS'],
  ['vitol', 'VITOL'], ['room', 'Classrooms'], ['personal', 'Personal'],
] as const;
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const istDate = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit',
});
const dayLabel = new Intl.DateTimeFormat('en-IN', {
  timeZone:'UTC', day:'numeric', month:'long', year:'numeric',
});
const monthLabel = new Intl.DateTimeFormat('en-IN', {timeZone:'UTC', month:'long', year:'numeric'});
const clockLabel = new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Kolkata', hour:'2-digit', minute:'2-digit'});
const asDate = (key: string) => new Date(key + 'T00:00:00Z');
const keyOf = (date: Date) => date.toISOString().slice(0,10);
const classEventLabels = {reminder:'Class reminder', deadline:'Class deadline', project:'Class project', event:'Class event'};
type DayType = AcademicCalendarEventType;
const academicTypeLabels: Record<DayType, string> = {
  holiday: 'Holiday',
  no_instructional: 'No Instructional Day',
  instructional: 'Instructional Day',
  exam: 'Exam / Assessment',
  other: 'Academic Event',
};
const dayBadgeShort: Record<DayType, string> = {
  holiday: 'Hol',
  no_instructional: 'No Inst',
  instructional: 'Inst',
  exam: 'Exam',
  other: 'Event',
};
const dayBadgeFull: Record<DayType, string> = {
  holiday: 'Holiday',
  no_instructional: 'No Instructional Day',
  instructional: 'Instructional Day',
  exam: 'Exam Day',
  other: 'Academic Event',
};

function isHighlightedDetail(detail: string): boolean {
  return !/^\(\s*(?:working\s*day|general)\s*\)$/i.test(detail.trim());
}

function compactDetailLabel(detail: string): string {
  const inner = detail.replace(/^\(|\)$/g, '').trim();
  const parts: string[] = [];
  if (/\bfid\b/i.test(inner)) parts.push('FID');
  if (/\blid\b/i.test(inner)) parts.push('LID');
  if (/\badd\s*or\s*drop\b/i.test(inner)) parts.push('Add/Drop');
  if (/\bfee\s*payment\b/i.test(inner)) parts.push('Fee Due');
  if (/\blab\s*fat\b/i.test(inner)) parts.push('LAB FAT');
  else if (/\bfat\b/i.test(inner)) parts.push('FAT');
  if (/\bcat\s*-?\s*(?:ii|2)\b/i.test(inner)) parts.push('CAT-II');
  else if (/\bcat\s*-?\s*(?:i|1)\b/i.test(inner)) parts.push('CAT-I');
  const dayOrder = /\b(mon|tue|wed|thu|fri|sat)(?:day|nesday|rsday|urday)?\s+day\s*order\b/i.exec(inner);
  if (dayOrder) {
    const abbr = dayOrder[1]!.slice(0, 1).toUpperCase() + dayOrder[1]!.slice(1, 3).toLowerCase();
    parts.push(`${abbr} DO`);
  }
  if (/\bvacation\b/i.test(inner)) parts.push('Vacation');
  if (parts.length > 0) return parts.slice(0, 2).join(' · ');
  if (/^\s*working\s*day\s*$/i.test(inner)) return 'Work';
  return inner.length > 14 ? `${inner.slice(0, 12).trim()}…` : inner;
}

function desktopBadgeLabel(dayType: DayType, acalEntries: AcademicCalendarEntry[]): string {
  if (dayType === 'exam') {
    const match = acalEntries.find(e => e.type === 'exam');
    if (match) {
      if (/^(?:cat|fat|lab\s*fat)/i.test(match.title) && match.title.length <= 20) {
        return match.title;
      }
      const examHint = match.detail?.match(/\b(CAT\s*-?\s*(?:II|I|1|2)|LAB\s*FAT|FAT)\b/i);
      if (examHint) return examHint[1]!.toUpperCase();
    }
  }
  return dayBadgeFull[dayType];
}

type CalendarItem = {
  id: string; title: string; detail?: string; origin: string; date: string; time?: string; label: string;
  roomId?: string; link?: string; notes?: string; past?: boolean;
  academicType?: DayType;
};

export function CalendarScreen({onReconnectVtop}:{onReconnectVtop:()=>void}) {
  const {
    events,
    academicCalendar = [],
    academicCalendarGroups = [],
    academicCalendarGroupId = 'ALL',
    academicCalendarByGroup = {},
    loadingAcademicGroup = null,
    selectAcademicCalendarGroup,
    rooms,
    personalEvents = [],
    navigateTo,
    currentUser,
    sourceReports,
    classroomAction,
    syncJob,
    syncSource,
    isOffline,
    syncInProgress,
  } = useApp();
  const examSync = sourceReports.vtop;
  const syncingExams = !isOffline && (syncJob?.source === 'vtop' || syncJob?.source === 'all');
  const needsReconnect = examSync?.status === 'auth_required';
  const needsConnection = !needsReconnect && !(examSync?.isConfigured ?? currentUser?.vtopConnected);
  const today = istDate.format(new Date());
  const [view, setView] = useState<typeof views[number]>('Month');
  const [source, setSource] = useState<typeof sources[number][0]>('all');
  const [selected, setSelected] = useState(today);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PersonalEvent | null>(null);
  const [removing, setRemoving] = useState<string>();
  const dateGrid = useRef<HTMLElement>(null);
  const dateDetails = useRef<HTMLElement>(null);

  const inspectDate = (date: string, hasEvents: boolean) => {
    setSelected(date);
    if (!hasEvents || !window.matchMedia('(max-width: 800px)').matches) return;
    window.requestAnimationFrame(() => {
      const details = dateDetails.current;
      const navigationTop = document.querySelector('.workspace-mobile')?.getBoundingClientRect().top;
      const visibleBottom = navigationTop ?? document.documentElement.clientHeight;
      if (!details || details.getBoundingClientRect().bottom <= visibleBottom - 8) return;
      details.focus({preventScroll:true});
      details.scrollIntoView({block:'start'});
    });
  };

  const [year, month, day] = selected.split('-').map(Number) as [number, number, number];
  const dateForDay = (number: number) => new Date(Date.UTC(year, month - 1, number));
  const mondayOffset = (date: Date) => (date.getUTCDay() + 6) % 7;
  const offset = view === 'Week' ? mondayOffset(asDate(selected)) : mondayOffset(dateForDay(1));
  const start = (view === 'Week' ? day : 1) - offset;
  const monthLength = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = Array.from({
    length: view === 'Week' ? 7 : 7 * Math.ceil((monthLength + offset) / 7),
  }, (_, index) => dateForDay(start + index));
  const periodKey = view === 'Week' ? keyOf(cells[0]!) : `${year}-${month}`;
  const movePeriod = (step: number) => {
    setSelected(keyOf(view === 'Week' ? dateForDay(day + step * 7) : new Date(Date.UTC(year, month - 1 + step, 1))));
  };

  const officialEvents: CalendarItem[] = events.filter(event => isVisibleOfficialExam(event)).flatMap(event => {
    const instant = event.dueAt && new Date(event.dueAt);
    const validInstant = instant && Number.isFinite(instant.getTime()) ? instant : undefined;
    const date = event.startsOn || (validInstant && istDate.format(validInstant)) || event.calendarDate;
    if (!date) return [];
    return [{
      id:event.id, title:event.title, origin:event.origin, date,
      time:event.startsAt || (validInstant && clockLabel.format(validInstant)),
      label:event.origin.toUpperCase() + (event.courseCode ? ' · ' + event.courseCode : '') + (event.calendarDate && !event.dueAt && !event.startsAt ? ' · Time not published' : ''),
      link:event.origin === 'lms' || event.origin === 'vitol' ? event.submissionUrl : undefined,
      past:['past','completed'].includes(getExamTiming(event) || ''),
    }];
  });
  const classEvents: CalendarItem[] = rooms.flatMap(room => room.deadlines.map(event => ({
    ...event, origin:'room', label:room.name + ' · ' + classEventLabels[event.kind], link:event.submissionLink,
  })));
  const ownEvents: CalendarItem[] = personalEvents.map(event => ({...event, origin:'personal',
    label:'Personal', link:event.submissionLink}));
  const selectedGroupId = academicCalendarGroupId || 'ALL';
  const calendarGroups = mergeCalendarGroups(academicCalendarGroups).filter(g => /^general\b/i.test(g.label));
  const activeGroupId = calendarGroups.some(g => g.id === selectedGroupId) ? selectedGroupId : 'ALL';
  const displayedAcademicEntries =
    academicCalendarByGroup[activeGroupId] ??
    academicCalendar.filter(e => !e.classGroupId || e.classGroupId === activeGroupId);
  const autoLoadedAll = useRef(false);
  const autoLoadingAll = useRef(false);
  useEffect(() => {
    const vtopReady = examSync?.status === 'live_synced' || examSync?.status === 'connected';
    if (!vtopReady) {
      autoLoadedAll.current = false;
      return;
    }
    if (
      !isOffline &&
      !syncJob &&
      !syncInProgress &&
      !loadingAcademicGroup &&
      displayedAcademicEntries.length === 0 &&
      typeof selectAcademicCalendarGroup === 'function' &&
      !autoLoadedAll.current &&
      !autoLoadingAll.current
    ) {
      autoLoadingAll.current = true;
      void selectAcademicCalendarGroup('ALL').then((ok) => {
        if (ok) autoLoadedAll.current = true;
      }).finally(() => {
        autoLoadingAll.current = false;
      });
    }
  }, [
    isOffline,
    syncJob,
    syncInProgress,
    loadingAcademicGroup,
    displayedAcademicEntries.length,
    examSync?.status,
    selectAcademicCalendarGroup,
  ]);
  const groupLabelById = new Map(calendarGroups.map(g => [g.id, g.label]));
  const academicByDate = new Map<string, AcademicCalendarEntry[]>();
  for (const entry of displayedAcademicEntries) {
    const list = academicByDate.get(entry.date) ?? [];
    list.push(entry);
    academicByDate.set(entry.date, list);
  }
  const academicEvents: CalendarItem[] = displayedAcademicEntries.map(entry => {
    const groupLabel = entry.classGroupId ? groupLabelById.get(entry.classGroupId) : undefined;
    const category = entry.category?.trim();
    const typeLabel = academicTypeLabels[entry.type];
    const showCategory = Boolean(
      category &&
      category.toLowerCase() !== 'general' &&
      !entry.title.toLowerCase().includes(category.toLowerCase()) &&
      !typeLabel.toLowerCase().includes(category.toLowerCase())
    );
    return {
      id: entry.id,
      title: entry.title,
      detail: entry.detail,
      origin: 'academic',
      date: entry.date,
      label: `VTOP Academic Calendar${groupLabel ? ` · ${groupLabel}` : ''} · ${typeLabel}${showCategory ? ` (${category})` : ''}`,
      academicType: entry.type,
    };
  });
  const byDate = new Map<string, CalendarItem[]>();
  const calendarItems = [...officialEvents, ...classEvents, ...ownEvents, ...academicEvents];
  for (const item of calendarItems) {
    if (source !== 'all' && source !== item.origin) continue;
    const items = byDate.get(item.date) ?? [];
    items.push(item);
    byDate.set(item.date, items);
  }
  const showAcademic = source === 'all' || source === 'academic';
  const showVtop = source === 'all' || source === 'vtop';
  const holidayDates = new Set(
    showAcademic ? displayedAcademicEntries.filter(e => e.type === 'holiday').map(e => e.date) : []
  );
  const dayTypeByDate = new Map<string, DayType>();
  const rankDayType = (next: DayType, prev?: DayType): DayType => {
    const order: Record<DayType, number> = { exam: 5, holiday: 4, no_instructional: 3, other: 2, instructional: 1 };
    return !prev || order[next] > order[prev] ? next : prev;
  };
  if (showAcademic) {
    for (const entry of displayedAcademicEntries) {
      dayTypeByDate.set(entry.date, rankDayType(entry.type, dayTypeByDate.get(entry.date)));
    }
  }
  if (showVtop) {
    for (const exam of officialEvents) {
      if (exam.origin === 'vtop') {
        dayTypeByDate.set(exam.date, rankDayType('exam', dayTypeByDate.get(exam.date)));
      }
    }
  }
  const selectedEvents = byDate.get(selected) ?? [];
  const verifiedEmpty = sourceReports.vtop?.status === 'live_synced' && sourceReports.vtop.itemsDetected === 0;
  let emptyMessage = view === 'Agenda' ? 'No events match this filter.' : 'No events on this date.';
  if (source === 'all' || source === 'vtop') {
    if (syncingExams) emptyMessage = 'Exam updates will appear when sync finishes.';
    else if (verifiedEmpty) emptyMessage = 'VTOP verified: no examinations published for the selected semester.';
    else if (needsReconnect || needsConnection) emptyMessage = 'No saved VTOP exams on this calendar.';
    else if (examSync?.status !== 'live_synced') emptyMessage = 'No verified exam schedule yet.';
  }

  const shouldShowEventDetail = (event: CalendarItem): boolean => {
    if (!event.detail) return false;
    const trimmed = event.detail.trim();
    if (!trimmed) return false;
    if (event.title.toLowerCase().includes(trimmed.toLowerCase())) return false;
    const unwrapped = trimmed.replace(/^\(\s*|\s*\)$/g, '').trim();
    if (unwrapped && event.title.toLowerCase().includes(unwrapped.toLowerCase())) return false;
    if (event.academicType) {
      const typeLabel = academicTypeLabels[event.academicType].toLowerCase();
      if (trimmed.toLowerCase() === `(${typeLabel})` || unwrapped.toLowerCase() === typeLabel) {
        return false;
      }
    }
    return true;
  };

  const renderEvents = (items: CalendarItem[]) => (
    <ul className="planner-event-list">
      {items.map(event => {
        const link = safeHref(event.link);
        const showDetail = shouldShowEventDetail(event);
        return (
        <li key={event.id} className="planner-event" data-event-id={event.id} data-past={event.past || undefined} data-academic-type={event.academicType}>
          <i style={{background:event.academicType === 'holiday' ? 'var(--bad)' : event.academicType === 'no_instructional' ? 'var(--ink-3)' : event.academicType === 'exam' ? 'var(--warn)' : getSourceColor(event.origin)}} aria-hidden="true"/>
          <div className="min-w-0">
            <div className="catlas-event-title-row">
              <strong>{link && !isOffline ? <a className="workspace-text-link" href={link} target="_blank" rel="noopener noreferrer">{event.title}</a> : event.title}</strong>
              {showDetail && (
                <>
                  {' '}
                  <span className="catlas-acal-event-detail" data-highlight={isHighlightedDetail(event.detail!) || undefined}>
                    {event.detail}
                  </span>
                </>
              )}
              {event.academicType && (
                <>
                  {' '}
                  <span className="catlas-day-pill" data-day-type={event.academicType}>{academicTypeLabels[event.academicType]}</span>
                </>
              )}
            </div>
            <p className="calendar-event-meta">{event.label}{event.time ? ' · ' + event.time + ' IST' : ''}{event.past ? (event.origin === 'vtop' ? ' · Past exam' : ' · Past') : ''}</p>
            {event.notes && <p className="calendar-event-note">{event.notes}</p>}
          </div>
          {event.origin === 'vtop' && (
            <button type="button" className="workspace-text-link"
              onClick={() => navigateTo('exam-detail', {eventId:event.id})}>
              Details & seating <ArrowRight size={15} aria-hidden="true"/>
            </button>
          )}
          {event.roomId && <button type="button" className="workspace-text-link"
            onClick={() => navigateTo('room-detail', {roomId:event.roomId})}>Open group</button>}
          {event.origin === 'personal' && !isOffline && <div className="calendar-personal-actions flex flex-wrap gap-2">
            <button type="button" className="workspace-text-link" aria-label={'Edit ' + event.title}
              onClick={() => setEditing(personalEvents.find(item=>item.id===event.id) ?? null)}>Edit</button>
            <button type="button" className="workspace-text-link" disabled={!!removing}
            aria-label={'Remove ' + event.title} onClick={async () => {
              setRemoving(event.id);
              try { await classroomAction({type:'personal-remove', eventId:event.id}); }
              finally { setRemoving(undefined); }
            }}>Remove</button>
          </div>}
        </li>
        );
      })}
    </ul>
  );

  return (
    <div className="calendar-screen">
      <Modal isOpen={adding || !!editing} onClose={() => {setAdding(false);setEditing(null);}}
        title={editing ? 'Edit personal event' : 'Add to calendar'} className="planner-dialog">
        <PlannerEventForm key={editing?.id ?? 'add'} date={editing?.date ?? selected} existing={editing ?? undefined}
          onSaved={date => {setSelected(date);setSource('all');setAdding(false);setEditing(null);}}/>
      </Modal>
      <div className="calendar-toolbar">
        <div>
          <p className="workspace-kicker">Calendar</p>
          <h1>{view === 'Agenda' ? 'Agenda' : monthLabel.format(asDate(selected))}</h1>
        </div>
        <div className="calendar-actions">
          <Button className="classroom-primary calendar-add-event" disabled={isOffline} leftIcon={<Plus size={17} aria-hidden="true"/>} onClick={() => setAdding(true)}>Add event</Button>
          {view !== 'Agenda' && (
            <div className="calendar-stepper">
              <button type="button" aria-label={view === 'Week' ? 'Previous week' : 'Previous month'} onClick={() => movePeriod(-1)}>
                <ChevronLeft size={16} aria-hidden="true"/><span>Prev</span>
              </button>
              <button type="button" onClick={() => setSelected(today)}>Today</button>
              <button type="button" aria-label={view === 'Week' ? 'Next week' : 'Next month'} onClick={() => movePeriod(1)}>
                <span>Next</span><ChevronRight size={16} aria-hidden="true"/>
              </button>
            </div>
          )}
          <div className="calendar-view-switch" role="group" aria-label="Calendar view">
            {views.map(option => (
              <button key={option} type="button" aria-pressed={view === option} onClick={() => setView(option)}>{option}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="workspace-note flex flex-wrap items-center gap-x-4 gap-y-2">
        <p role="status"><strong>VTOP exams</strong>{' · '}
          {syncingExams
            ? syncJob.status === 'running' ? 'Syncing…' : syncJob.message || 'Waiting to sync…'
            : <LastSuccessfulSync at={examSync?.lastSuccessfulSyncAt}/>}
          {!isOffline && !syncingExams && (needsReconnect || examSync?.lastErrorMessage) && <span className="block mt-1">
            {(needsReconnect || examSync?.lastErrorCode === 'AUTH_EXPIRED' || examSync?.lastErrorCode === 'SESSION_UNVERIFIED')
              ? 'We do this for your safety — just enter the CAPTCHA to refresh.'
              : 'Latest sync failed.'}
            {events.some(event=>event.origin === 'vtop') && ' Showing saved exams.'}
          </span>}
          {displayedAcademicEntries.length > 0 && <span className="block mt-1 text-xs text-[var(--ink-2)]">Academic calendar synced · {displayedAcademicEntries.length} entries</span>}
          {loadingAcademicGroup && (
            <span className="block mt-1 text-xs text-[var(--brand)] font-semibold">
              Loading {groupLabelById.get(loadingAcademicGroup) || loadingAcademicGroup}…
            </span>
          )}
        </p>
        {!isOffline && !syncJob && !syncInProgress && (needsReconnect || needsConnection || examSync?.status === 'degraded') &&
          <button type="button" className="workspace-text-link"
            onClick={needsReconnect || needsConnection ? onReconnectVtop : ()=>void syncSource('vtop')}>
            {needsReconnect ? 'Enter CAPTCHA' : needsConnection ? 'Connect VTOP' : 'Retry VTOP sync'}
          </button>}
      </div>

      <div className="calendar-filters" role="group" aria-label="Filter by source">
        {sources.map(([value,label]) => (
          <button key={value} type="button" aria-pressed={source === value} onClick={() => setSource(value)}>
            {value !== 'all' && <i style={{background:getSourceColor(value)}} aria-hidden="true"/>}
            {label}
          </button>
        ))}
        <select
          id="catlas-acal-select"
          aria-label="Select academic calendar group"
          className="catlas-acal-select"
          value={activeGroupId}
          disabled={Boolean(loadingAcademicGroup || syncInProgress)}
          onChange={e => void selectAcademicCalendarGroup?.(e.target.value)}
        >
          {calendarGroups.map(group => (
            <option key={group.id} value={group.id}>
              {group.label}
            </option>
          ))}
        </select>
      </div>

      {view !== 'Agenda' && (
        <div className="catlas-acal-legend" aria-label="Calendar day color legend">
          <span className="catlas-legend-item" data-day-type="instructional"><i aria-hidden="true"/>Instructional Day</span>
          <span className="catlas-legend-item" data-day-type="holiday"><i aria-hidden="true"/>Holiday</span>
          <span className="catlas-legend-item" data-day-type="no_instructional"><i aria-hidden="true"/>No Instructional Day</span>
          <span className="catlas-legend-item" data-day-type="exam"><i aria-hidden="true"/>Exam</span>
          <span className="catlas-legend-item" data-day-type="other"><i aria-hidden="true"/>Milestone / Event</span>
        </div>
      )}

      {view === 'Agenda' ? (() => {
        const sortedDates = [...byDate.keys()].sort();
        const upcomingDates = sortedDates.filter(date => date >= today);
        const earlierDates = sortedDates.filter(date => date < today).reverse();
        return (
          <div key={`${view}-${source}`} className="calendar-agenda catlas-cal-swap">
            {byDate.size === 0 && <p className="workspace-note">{emptyMessage}</p>}
            {upcomingDates.map(date => (
              <section key={date}>
                <h2><time dateTime={date}>{dayLabel.format(asDate(date))}</time></h2>
                {renderEvents(byDate.get(date)!)}
              </section>
            ))}
            {earlierDates.length > 0 && (
              <div className="calendar-agenda-earlier" role="region" aria-label="Earlier">
                <h2 className="calendar-agenda-section-title">Earlier</h2>
                {earlierDates.map(date => (
                  <section key={date}>
                    <h3><time dateTime={date}>{dayLabel.format(asDate(date))}</time></h3>
                    {renderEvents(byDate.get(date)!)}
                  </section>
                ))}
              </div>
            )}
          </div>
        );
      })() : (
        <div className="calendar-layout">
          <section ref={dateGrid} className="calendar-sheet" aria-label={view === 'Week' ? 'Week dates' : 'Month dates'}>
            <div className="calendar-weekdays" aria-hidden="true">
              {weekdays.map(weekday => <span key={weekday}>{weekday}</span>)}
            </div>
            <div key={`${view}-${periodKey}-${source}`} className="calendar-days catlas-cal-swap">
              {cells.map(date => {
                const key = keyOf(date);
                const items = byDate.get(key) ?? [];
                const isHoliday = holidayDates.has(key);
                const dayType = dayTypeByDate.get(key);
                const acalEntries = (source === 'all' || source === 'academic') ? (academicByDate.get(key) ?? []) : [];
                const acalDetails: string[] = [];
                for (const entry of acalEntries) {
                  const detailText = entry.detail || (entry.category && entry.category !== 'General' ? `(${entry.category})` : undefined);
                  if (detailText && !acalDetails.includes(detailText)) acalDetails.push(detailText);
                }
                const nonAcademicMarkers = items.filter(ev => ev.origin !== 'academic');
                return (
                  <button key={key} type="button" className="calendar-day"
                    aria-label={'Inspect ' + key + (items.length ? ', ' + items.length + (items.length === 1 ? ' event' : ' events') : '')}
                    title={dayType ? desktopBadgeLabel(dayType, acalEntries) : undefined}
                    aria-current={key === today ? 'date' : undefined} aria-pressed={key === selected}
                    data-outside-month={date.getUTCMonth() + 1 !== month || undefined}
                    data-holiday={isHoliday || undefined}
                    data-day-type={dayType}
                    aria-controls="calendar-date-details" onClick={() => inspectDate(key, items.length > 0)}>
                    <span className="calendar-day-top">
                      <span className="calendar-day-number">{date.getUTCDate()}</span>
                      {items.length > 0 && <span className="calendar-day-count" aria-hidden="true">{items.length > 9 ? '9+' : items.length}</span>}
                    </span>
                    {dayType && (
                      <span className="calendar-day-badge" data-day-type={dayType} aria-hidden="true">
                        <span className="calendar-day-badge-full">{desktopBadgeLabel(dayType, acalEntries)}</span>
                        <span className="calendar-day-badge-short">{dayBadgeShort[dayType]}</span>
                      </span>
                    )}
                    {acalDetails.length > 0 && (
                      <>
                        <span className="calendar-acal-details" aria-hidden="true">
                          {acalDetails.map(detailText => (
                            <span
                              key={detailText}
                              title={detailText}
                              className="calendar-acal-detail"
                              data-highlight={isHighlightedDetail(detailText) || undefined}
                            >
                              {detailText}
                            </span>
                          ))}
                        </span>
                        <span
                          className="calendar-acal-detail-mobile"
                          title={acalDetails.join(', ')}
                          data-highlight={acalDetails.some(isHighlightedDetail) || undefined}
                          aria-hidden="true"
                        >
                          {compactDetailLabel(acalDetails[0]!)}
                        </span>
                      </>
                    )}
                    {nonAcademicMarkers.length > 0 && (
                      <span className="calendar-markers" aria-hidden="true">
                        {nonAcademicMarkers.slice(0,2).map(event => (
                          <span className="calendar-marker" key={event.id} title={event.title}
                            data-past={event.past || undefined} data-academic-type={event.academicType}>
                            <i style={{background:event.academicType === 'holiday' ? 'var(--bad)' : event.academicType === 'exam' ? 'var(--warn)' : getSourceColor(event.origin)}}/>
                            <span>{event.title}</span>
                          </span>
                        ))}
                        {nonAcademicMarkers.length > 2 && <span className="calendar-more">{'+' + (nonAcademicMarkers.length - 2)}</span>}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
          <section ref={dateDetails} id="calendar-date-details" className="calendar-selection" tabIndex={-1} aria-label="Selected date">
            <div className="calendar-selection-header">
              <CalendarDays size={18} aria-hidden="true"/>
              <h2><time dateTime={selected}>{dayLabel.format(asDate(selected))}</time></h2>
              <span>{selectedEvents.length} {selectedEvents.length === 1 ? 'event' : 'events'}</span>
            </div>
            <div key={`${selected}-${source}-${view}`} className="catlas-cal-swap">
              {selectedEvents.length ? renderEvents(selectedEvents) : <p className="workspace-note">{emptyMessage}</p>}
            </div>
            <button className="workspace-text-link calendar-back-to-dates" type="button" onClick={()=>{
              const date = dateGrid.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
              date?.focus({preventScroll:true});
              date?.scrollIntoView({block:'center'});
            }}>Back to dates</button>
          </section>
        </div>
      )}
    </div>
  );
}
