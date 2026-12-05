import React, { useState } from 'react';
import { useApp } from '../context/AppContext.js';
import { formatIstDateTime, safeHref } from '../format.js';
import type { EventFieldChange, NotificationRecord } from '../types.js';
import { 
  CheckCheck, 
  AlertTriangle, 
  Armchair, 
  Filter, 
  ShieldCheck,
  Info
} from 'lucide-react';
import { Button } from '../components/Button.js';
import { DiffViewer } from '../components/DiffViewer.js';

type NotificationFilter = 'all' | 'rescheduled' | 'seating' | 'deadline' | 'cancelled' | 'system';

const changeListFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function filterChangesForNotification(notif: NotificationRecord, changes: EventFieldChange[]): EventFieldChange[] {
  if (!notif.eventId) return [];
  const eventChanges = changes.filter((change) => change.eventId === notif.eventId);
  if (!eventChanges.length || notif.eventVersion === undefined) return eventChanges;

  const direct = eventChanges.filter((change) => {
    const version = (change as { eventVersion?: number; versionNumber?: number }).eventVersion
      ?? (change as { versionNumber?: number }).versionNumber;
    return version === notif.eventVersion || change.versionId === String(notif.eventVersion);
  });
  if (direct.length) return direct;

  const notifTime = Date.parse(notif.createdAt);
  if (Number.isFinite(notifTime)) {
    const groups = new Map<string, EventFieldChange[]>();
    for (const change of eventChanges) {
      const key = change.versionId || change.detectedAt || change.id;
      const list = groups.get(key) ?? [];
      list.push(change);
      groups.set(key, list);
    }
    let bestGroup: EventFieldChange[] | undefined;
    let bestDelta = Infinity;
    for (const group of groups.values()) {
      const detectedAt = Date.parse(group[0]?.detectedAt ?? '');
      if (!Number.isFinite(detectedAt)) continue;
      const delta = Math.abs(notifTime - detectedAt);
      if (delta <= 60_000 && delta < bestDelta) {
        bestDelta = delta;
        bestGroup = group;
      }
    }
    if (bestGroup) return bestGroup;
  }

  return eventChanges;
}

export const UpdatesScreen: React.FC = () => {
  const { 
    notifications, 
    changes, 
    events,
    markNotificationRead, 
    markAllNotificationsRead, 
    navigateTo 
  } = useApp();
  const [activeFilter, setActiveFilter] = useState<NotificationFilter>('all');
  const [showHistory, setShowHistory] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const filteredNotifications = notifications.filter((notif) => {
    if (notif.isRead !== showHistory) return false;
    if (activeFilter === 'all') return true;
    if (activeFilter === 'rescheduled') return notif.notificationType === 'schedule_changed';
    if (activeFilter === 'seating') return notif.notificationType === 'seating_allotted';
    if (activeFilter === 'deadline') {
      return ['deadline_moved', 'new_event', 'quiz_published', 'planner_due', 'planner_rescheduled'].includes(notif.notificationType);
    }
    if (activeFilter === 'cancelled') return notif.notificationType === 'event_cancelled';
    if (activeFilter === 'system') return notif.notificationType === 'source_health_alert';
    return true;
  });

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--line)]">
        <div>
          <div className="flex items-center gap-2">
            <h1
              className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--ink)]"
              style={{ fontFamily: 'var(--display)' }}
            >
              Updates
            </h1>
            {unreadCount > 0 && (
              <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-[var(--warn-soft)] text-[var(--warn)] border border-[var(--warn)]/30">
                {unreadCount} Unread
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-[var(--ink-3)] font-mono tabular-nums mt-0.5">
            Academic changes and calendar alerts
          </p>
        </div>

        {!showHistory && unreadCount > 0 && (
          <Button
            size="sm"
            variant="outline"
            isLoading={markingAll}
            onClick={async()=>{
              setMarkingAll(true);
              try {await markAllNotificationsRead();} finally {setMarkingAll(false);}
            }}
            leftIcon={<CheckCheck className="w-3.5 h-3.5 text-[var(--ok)]" aria-hidden="true" />}
          >
            Mark All Read
          </Button>
        )}
      </div>

      <div className="calendar-view-switch" role="group" aria-label="Updates view">
        <button type="button" aria-pressed={!showHistory} onClick={() => setShowHistory(false)}>Inbox</button>
        <button type="button" aria-pressed={showHistory} onClick={() => setShowHistory(true)}>History</button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label="Filter updates by type">
        <span className="text-[var(--ink-3)] font-semibold flex items-center gap-1 mr-1">
          <Filter className="w-3.5 h-3.5" aria-hidden="true" />
          Filter:
        </span>
        <button
          type="button"
          aria-pressed={activeFilter === 'all'}
          onClick={() => setActiveFilter('all')}
          className={`px-3 py-1 rounded-full font-mono font-semibold border transition-colors cursor-pointer ${
            activeFilter === 'all'
              ? 'bg-[var(--ink)] text-[var(--surface)] border-[var(--ink)]'
              : 'bg-[var(--surface)] text-[var(--ink-2)] border-[var(--line)] hover:border-[var(--brand)]'
          }`}
        >
          All types
        </button>
        <button
          type="button"
          aria-pressed={activeFilter === 'rescheduled'}
          onClick={() => setActiveFilter('rescheduled')}
          className={`px-3 py-1 rounded-full font-mono font-semibold border transition-colors cursor-pointer ${
            activeFilter === 'rescheduled'
              ? 'bg-[var(--warn-soft)] text-[var(--warn)] border-[var(--warn)]'
              : 'bg-[var(--surface)] text-[var(--warn)] border-[var(--line)] hover:border-[var(--warn)]'
          }`}
        >
          Rescheduled
        </button>
        <button
          type="button"
          aria-pressed={activeFilter === 'seating'}
          onClick={() => setActiveFilter('seating')}
          className={`px-3 py-1 rounded-full font-mono font-semibold border transition-colors cursor-pointer ${
            activeFilter === 'seating'
              ? 'bg-[var(--brand-soft)] text-[var(--brand)] border-[var(--brand)]'
              : 'bg-[var(--surface)] text-[var(--brand)] border-[var(--line)] hover:border-[var(--brand)]'
          }`}
        >
          Seating Allotments
        </button>
        <button
          type="button"
          aria-pressed={activeFilter === 'deadline'}
          onClick={() => setActiveFilter('deadline')}
          className={`px-3 py-1 rounded-full font-mono font-semibold border transition-colors cursor-pointer ${
            activeFilter === 'deadline'
              ? 'bg-[var(--ok-soft)] text-[var(--ok)] border-[var(--ok)]'
              : 'bg-[var(--surface)] text-[var(--ok)] border-[var(--line)] hover:border-[var(--ok)]'
          }`}
        >
          Deadlines & Room
        </button>
        <button
          type="button"
          aria-pressed={activeFilter === 'cancelled'}
          onClick={() => setActiveFilter('cancelled')}
          className={`px-3 py-1 rounded-full font-mono font-semibold border transition-colors cursor-pointer ${
            activeFilter === 'cancelled'
              ? 'bg-[var(--bad-soft)] text-[var(--bad)] border-[var(--bad)]'
              : 'bg-[var(--surface)] text-[var(--bad)] border-[var(--line)] hover:border-[var(--bad)]'
          }`}
        >
          Cancelled
        </button>
        <button
          type="button"
          aria-pressed={activeFilter === 'system'}
          onClick={() => setActiveFilter('system')}
          className={`px-3 py-1 rounded-full font-mono font-semibold border transition-colors cursor-pointer ${
            activeFilter === 'system'
              ? 'bg-[var(--pur-soft)] text-[var(--pur)] border-[var(--pur)]'
              : 'bg-[var(--surface)] text-[var(--pur)] border-[var(--line)] hover:border-[var(--pur)]'
          }`}
        >
          System
        </button>
      </div>

      {/* Changes Timeline Section if changes exist */}
      {showHistory && changes.length > 0 && (
        <div className="space-y-3 pb-2">
          <div className="flex items-center justify-between">
            <h2
              className="text-base font-bold text-[var(--ink)] tracking-tight"
              style={{ fontFamily: 'var(--display)' }}
            >
              Schedule changes
            </h2>
            <span className="text-xs font-mono text-[var(--ink-3)]">
              {changes.length} change{changes.length === 1 ? '' : 's'}
            </span>
          </div>

          <ol className="changes">
            {changes.map((c) => (
              <li key={c.id || `${c.eventId}-${c.versionId}-${c.fieldName}-${c.detectedAt}`} className="change">
                <div className="change-top">
                  <strong>{events.find((e) => e.id === c.eventId)?.title || 'Academic Record Update'}</strong>
                  <time dateTime={c.detectedAt}>
                    {formatIstDateTime(c.detectedAt, 'Recently', changeListFormat)}
                  </time>
                </div>
                <span className="diff-pill">{c.fieldName}</span>
                <div className="diff font-mono tabular-nums">
                  <span className="old-val">{c.oldValue || 'none'}</span>
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="w-4 h-4 text-[var(--ink-3)] shrink-0"
                  >
                    <path d="M5 12h14M13 6l6 6-6 6" />
                  </svg>
                  <span className="new-val">{c.newValue || 'none'}</span>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Notifications List */}
      {filteredNotifications.length === 0 ? (
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-12 text-center space-y-3 shadow-[var(--shadow)]">
          <div className="w-12 h-12 rounded-full bg-[var(--ok-soft)] border border-[var(--ok)]/30 flex items-center justify-center text-[var(--ok)] mx-auto">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2
            className="text-base font-bold text-[var(--ink)]"
            style={{ fontFamily: 'var(--display)' }}
          >
            {activeFilter !== 'all' ? 'No updates match this filter' : showHistory ? 'No read updates yet' : 'You’re all caught up'}
          </h2>
          {activeFilter === 'all' && <p className="text-xs text-[var(--ink-3)] max-w-sm mx-auto">
            {showHistory ? 'Updates you mark as read will appear here.' : 'New updates will appear in your inbox.'}
          </p>}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredNotifications.map((notif) => {
            const isUnread = !notif.isRead;
            const isReschedule = notif.notificationType === 'schedule_changed';
            const isCancelled = notif.notificationType === 'event_cancelled';
            const isSeating = notif.notificationType === 'seating_allotted';
            const linkedEvent = events.find(event=>event.id===notif.eventId);
            const portalLink = linkedEvent?.origin === 'lms' || linkedEvent?.origin === 'vitol'
              ? safeHref(linkedEvent.submissionUrl) : undefined;
            const isPlanner = notif.notificationType === 'planner_due' || notif.notificationType === 'planner_rescheduled';
            const relatedChanges = isReschedule ? filterChangesForNotification(notif, changes) : [];

            const cardTypeClass = isCancelled
              ? 'cancelled'
              : isReschedule
              ? 'rescheduled'
              : '';

            return (
              <article
                key={notif.id}
                className={`notif-card transition-all ${cardTypeClass} ${
                  isUnread
                    ? 'ring-1 ring-[var(--warn)]/40 bg-[var(--surface)]'
                    : 'bg-[var(--surface)] opacity-95'
                }`}
              >
                <div className="notif-header">
                  <div className="flex flex-wrap items-center gap-2">
                    {isReschedule && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--warn-soft)] text-[var(--warn)] border border-[var(--warn)]/30 font-mono">
                        <AlertTriangle className="w-3 h-3 text-[var(--warn)]" aria-hidden="true" />
                        {linkedEvent?.origin === 'vtop' ? 'EXAM RESCHEDULED' : 'SCHEDULE UPDATED'}
                      </span>
                    )}
                    {isCancelled && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--bad-soft)] text-[var(--bad)] border border-[var(--bad)]/30 font-mono">
                        CANCELLED
                      </span>
                    )}
                    {isSeating && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] border border-[var(--brand)]/30 font-mono">
                        <Armchair className="w-3 h-3 text-[var(--brand)]" aria-hidden="true" />
                        SEATING ALLOTTED
                      </span>
                    )}
                    {!isReschedule && !isCancelled && !isSeating && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--surface-2)] text-[var(--ink-2)] border border-[var(--line)] font-mono">
                        <Info className="w-3 h-3" aria-hidden="true" />
                        {isPlanner ? 'CALENDAR ALERT' : 'ACADEMIC UPDATE'}
                      </span>
                    )}

                    {isUnread && (
                      <span className="w-2 h-2 rounded-full bg-[var(--warn)] animate-pulse" aria-hidden="true" />
                    )}
                  </div>

                  <time className="notif-time" dateTime={notif.createdAt}>
                    {formatIstDateTime(notif.createdAt)}
                  </time>
                </div>

                <h2
                  className="notif-title text-sm sm:text-base text-[var(--ink)] tracking-tight mb-1"
                  style={{ fontFamily: 'var(--display)' }}
                >
                  {notif.title}
                </h2>
                <p className="notif-body mb-3">
                  {notif.body}
                </p>

                {/* Inline Diff Viewer for Rescheduled Exams */}
                {relatedChanges.length > 0 && (
                  <div className="mb-3">
                    <DiffViewer
                      changes={relatedChanges.map((c) => ({
                        fieldName: c.fieldName,
                        previousValue: c.oldValue || '',
                        newValue: c.newValue || '',
                      }))}
                    />
                  </div>
                )}

                <div className="notif-foot flex flex-wrap items-center gap-2">
                  {isUnread && <Button size="sm" variant="outline" onClick={()=>markNotificationRead(notif.id)}>Mark read</Button>}
                  {portalLink ? (
                    <a href={portalLink} target="_blank" rel="noopener noreferrer" className="workspace-text-link"
                      onClick={() => { if (isUnread) void markNotificationRead(notif.id); }}>
                      {linkedEvent?.origin === 'lms' ? 'Open assignment' : 'Open quiz'}
                    </a>
                  ) : (linkedEvent || isPlanner) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        if (isUnread) markNotificationRead(notif.id);
                        if (linkedEvent?.origin==='vtop') navigateTo('exam-detail',{eventId:linkedEvent.id});
                        else if (linkedEvent?.origin==='lms') navigateTo('assignments');
                        else if (linkedEvent?.origin==='vitol') navigateTo('quizzes');
                        else navigateTo('calendar');
                      }}
                      className="text-xs text-[var(--brand)] h-auto p-0"
                    >
                      {linkedEvent?.origin==='vtop' ? 'Exam details' : linkedEvent?.origin==='lms' ? 'Assignments' : linkedEvent?.origin==='vitol' ? 'Quizzes' : 'Open Calendar'}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
