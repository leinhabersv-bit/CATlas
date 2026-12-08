import React, {useEffect, useRef, useState} from 'react';
import {ArrowLeft, CalendarDays, Check, Clock3, Plus, QrCode, Trash2, Users} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Button} from '../components/Button.js';
import {PlannerEventForm} from '../components/PlannerEventForm.js';
import {Modal} from '../components/Modal.js';
import {parseUtcDateKey, safeFormatDate, safeHref} from '../format.js';
import type {ClassroomAction, RoomDeadline} from '../../domain/classrooms.js';

const todayInIndia = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit',
});
const monthLabel = new Intl.DateTimeFormat('en-IN', {month:'short', timeZone:'UTC'});
const dayLabel = new Intl.DateTimeFormat('en-IN', {day:'numeric', month:'long', year:'numeric', timeZone:'UTC'});
const roleLabels = {cr:'Leader', moderator:'Helper', member:'Member'};
const kindLabels = {event:'Event', reminder:'Reminder', deadline:'Deadline', project:'Project'};

function ReminderRow({item, children}: {item: RoomDeadline; children?: React.ReactNode}) {
  const date = parseUtcDateKey(item.date);
  const link = safeHref(item.submissionLink);
  return <li className="classroom-reminder-row" data-done={item.isCompleted || undefined}>
    <time className="classroom-date" dateTime={item.date} aria-label={safeFormatDate(date, dayLabel, item.date)}>
      <span>{safeFormatDate(date, monthLabel, 'TBD')}</span><strong>{date ? date.getUTCDate() : '—'}</strong>
    </time>
    <div className="classroom-reminder-copy">
      <div className="classroom-reminder-title">
        <strong>{item.title}</strong>
        {item.isCompleted && <span className="classroom-done"><Check size={13} aria-hidden="true"/> Done</span>}
      </div>
      <p className="classroom-reminder-meta">{kindLabels[item.kind]}{item.time ? ' · ' + item.time + ' IST' : ''} · {item.postedBy}</p>
      {item.notes && <p className="classroom-reminder-notes">{item.notes}</p>}
      {link && <a className="workspace-text-link" href={link} target="_blank" rel="noopener noreferrer">Open link</a>}
    </div>
    {children && <div className="classroom-row-actions">{children}</div>}
  </li>;
}

export function RoomDetailScreen() {
  const {rooms, selectedRoomId, classroomsLoading, navigateTo, classroomAction} = useApp();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<RoomDeadline | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const reminderPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    setEditing(null);
    setConfirmation('');
    setDeleteError('');
    deleteDialog.current?.close();
  }, [selectedRoomId]);
  const room = rooms.find(item => item.id === selectedRoomId);
  if (!room) return <section className="workspace-panel space-y-3">
    <h1 role={classroomsLoading ? 'status' : undefined}>{classroomsLoading ? 'Loading class group…' : 'Class group unavailable.'}</h1>
    <Button onClick={() => navigateTo('rooms')}>Back to Classrooms</Button>
  </section>;

  const canPublish = room.userRole !== 'member';
  const isLeader = room.userRole === 'cr';
  const reminders = room.deadlines.slice().sort((a, b) =>
    a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));

  async function update(action: ClassroomAction) {
    setBusy(true);
    try { await classroomAction(action); } finally { setBusy(false); }
  }

  async function deleteGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room || confirmation !== room.name || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const result = await classroomAction({type:'delete', roomId:room.id, name:confirmation});
      if (result) {
        deleteDialog.current?.close();
        navigateTo('rooms');
      } else {
        setDeleteError('Could not confirm deletion. Refresh the class list before trying again.');
      }
    } finally {
      setDeleting(false);
    }
  }

  return <div className="classroom-page">
    <button type="button" className="workspace-text-link" onClick={() => navigateTo('rooms')}>
      <ArrowLeft size={16} aria-hidden="true"/> All classrooms
    </button>
    <header className="classroom-hero">
      <div className="classroom-hero-main">
        <span className="classroom-hero-icon"><Users size={26} aria-hidden="true"/></span>
        <div>
          {room.courseCode && <p className="workspace-kicker">{room.courseCode}</p>}
          <h1>{room.name}</h1>
          <p className="classroom-hero-meta">{room.memberCount} {room.memberCount === 1 ? 'member' : 'members'} <span>·</span> {roleLabels[room.userRole]}</p>
        </div>
      </div>
      <Button variant="outline" className="classroom-invite" leftIcon={<QrCode size={17} aria-hidden="true"/>}
        onClick={() => navigateTo('invite', {roomId:room.id})}>Share invite</Button>
    </header>

    <div className="classroom-layout">
      <div className="classroom-stack">
        <section className="workspace-panel classroom-composer" ref={reminderPanel}>
          <div className="classroom-panel-heading"><Plus size={20} aria-hidden="true"/>
            <h2>{canPublish ? 'Add a reminder' : 'Suggest a reminder'}</h2>
          </div>
          <PlannerEventForm key={room.id} date={todayInIndia.format(new Date())} roomId={room.id} quick/>
        </section>

        <section className="workspace-panel">
          <div className="classroom-panel-heading"><CalendarDays size={20} aria-hidden="true"/><h2>Class reminders</h2></div>
          {reminders.length === 0 ? <div className="classroom-empty">
            <p>No reminders yet.</p>
            <button type="button" className="workspace-text-link"
              onClick={() => reminderPanel.current?.querySelector<HTMLInputElement>('input[name="title"]')?.focus()}>
              {canPublish ? 'Add the first reminder' : 'Suggest the first reminder'}
            </button>
          </div> : <ul className="classroom-list">
            {reminders.map(item => <ReminderRow key={item.id} item={item}>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void update({type:'complete',roomId:room.id,eventId:item.id,completed:!item.isCompleted})}>
                {item.isCompleted ? 'Mark undone' : 'Mark done'}
              </Button>
              {canPublish && <>
                <Button size="sm" variant="ghost" disabled={busy} aria-label={'Edit ' + item.title} onClick={() => setEditing(item)}>Edit</Button>
                <Button size="sm" variant="ghost" disabled={busy} aria-label={'Remove ' + item.title}
                  onClick={() => void update({type:'remove',roomId:room.id,eventId:item.id})}>Remove</Button>
              </>}
            </ReminderRow>)}
          </ul>}
        </section>

        {room.moderationQueue.length > 0 && <section className="workspace-panel">
          <div className="classroom-panel-heading"><Clock3 size={20} aria-hidden="true"/><h2>Awaiting approval</h2></div>
          <ul className="classroom-list">{room.moderationQueue.map(item => <ReminderRow key={item.id} item={item}>
            {canPublish && <>
              <Button size="sm" disabled={busy} onClick={() => void update({type:'approve',roomId:room.id,eventId:item.id})}>Publish</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void update({type:'remove',roomId:room.id,eventId:item.id})}>Decline</Button>
            </>}
          </ReminderRow>)}</ul>
        </section>}
      </div>

      <aside className="classroom-stack" aria-label="Class group management">
        <section className="workspace-panel">
          <div className="classroom-panel-heading"><Users size={20} aria-hidden="true"/><h2>Members</h2></div>
          <ul className="classroom-list">
            {room.members.map(member => <li key={member.id} className="classroom-member">
              <div className="classroom-member-name"><strong>{member.name}</strong><span>{roleLabels[member.role]}</span></div>
              {isLeader && member.role !== 'cr' && <Button size="sm" variant="outline" disabled={busy}
                aria-label={(member.role === 'moderator' ? 'Remove helper role from ' : 'Make helper: ') + member.name}
                onClick={() => void update({type:'role',roomId:room.id,memberId:member.id,role:member.role === 'moderator' ? 'member' : 'moderator'})}>
                {member.role === 'moderator' ? 'Remove helper' : 'Make helper'}
              </Button>}
            </li>)}
          </ul>
        </section>

        {isLeader && <section className="workspace-panel classroom-settings">
          <h2>Group settings</h2>
          <button type="button" className="classroom-delete-trigger" disabled={busy} onClick={() => {
            setConfirmation('');
            setDeleteError('');
            deleteDialog.current?.showModal();
          }}><Trash2 size={16} aria-hidden="true"/> Delete class group</button>
        </section>}
      </aside>
    </div>

    <Modal isOpen={!!editing && canPublish} onClose={() => setEditing(null)} title="Edit class reminder" className="planner-dialog">
      {editing && <PlannerEventForm key={editing.id} date={editing.date} roomId={room.id} existing={editing}
        onSaved={() => setEditing(null)}/>}
    </Modal>
    {isLeader && <dialog ref={deleteDialog} className="classroom-delete-dialog" aria-labelledby="classroom-delete-heading"
      onCancel={event => { if (deleting) event.preventDefault(); }}>
      <form className="space-y-4" onSubmit={event => void deleteGroup(event)}>
        <h2 id="classroom-delete-heading">Delete {room.name}?</h2>
        <p>This permanently removes the group and its shared reminders for everyone. The invite link will stop working.</p>
        <label className="planner-field">Type the exact group name
          <input autoComplete="off" value={confirmation} maxLength={80} disabled={deleting}
            onChange={event => setConfirmation(event.target.value)}/>
        </label>
        {deleteError && <p role="alert">{deleteError}</p>}
        <div className="classroom-row-actions">
          <Button type="button" variant="outline" autoFocus disabled={deleting} onClick={() => deleteDialog.current?.close()}>Cancel</Button>
          <Button type="submit" variant="danger" isLoading={deleting} disabled={confirmation !== room.name}>Delete group</Button>
        </div>
      </form>
    </dialog>}
  </div>;
}
