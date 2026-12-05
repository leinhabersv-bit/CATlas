import React, {useState} from 'react';
import {ArrowRight, Link2, Plus, Users} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Modal} from '../components/Modal.js';
import {Button} from '../components/Button.js';

function extractInviteToken(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  try {
    return new URL(trimmed).searchParams.get('join')?.trim() ?? '';
  } catch {
    return trimmed;
  }
}

export function RoomsScreen() {
  const {rooms, classroomsLoading, classroomAction, navigateTo} = useApp();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'create' | 'join' | null>(null);
  const [formError, setFormError] = useState('');
  const creating = dialog === 'create';

  async function submit(event: React.FormEvent<HTMLFormElement>, type: 'create' | 'join') {
    event.preventDefault();
    setFormError('');
    const values = new FormData(event.currentTarget);
    if (type === 'join') {
      const token = extractInviteToken(String(values.get('invite') ?? ''));
      if (!token) {
        setFormError('Enter a valid invite link or code.');
        return;
      }
      setBusy(true);
      try {
        const result = await classroomAction({type, token});
        if (result?.roomId) {
          setDialog(null);
          navigateTo('room-detail', {roomId: result.roomId});
        }
      } catch {
        setFormError('Could not join class group. Please try again.');
      } finally {
        setBusy(false);
      }
      return;
    }

    const name = String(values.get('name') ?? '').trim();
    const courseCode = String(values.get('courseCode') ?? '').trim();
    if (!name) {
      setFormError('Enter a class group name.');
      return;
    }
    setBusy(true);
    try {
      const result = await classroomAction({type, name, courseCode});
      if (result?.roomId) {
        setDialog(null);
        navigateTo('room-detail', {roomId: result.roomId});
      }
    } catch {
      setFormError('Could not create class group. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="classroom-page">
    <header className="classroom-hero">
      <div className="classroom-hero-main">
        <span className="classroom-hero-icon"><Users size={26} aria-hidden="true"/></span>
        <div><h1>Classrooms</h1><p className="classroom-hero-meta">Shared deadlines and reminders</p></div>
      </div>
    </header>
    <div className="classroom-entry-actions">
      <Button type="button" className="classroom-primary" onClick={() => { setFormError(''); setDialog('create'); }}
        leftIcon={<Plus size={18} aria-hidden="true"/>}>Create group</Button>
      <Button type="button" variant="outline" onClick={() => { setFormError(''); setDialog('join'); }}
        leftIcon={<Link2 size={18} aria-hidden="true"/>}>Join group</Button>
    </div>
    <section className="workspace-panel">
      <div className="classroom-panel-heading"><Users size={20} aria-hidden="true"/><h2>Your class groups</h2></div>
      {classroomsLoading && <p className="workspace-note" role="status">Loading classrooms…</p>}
      {!classroomsLoading && !rooms.length && <p className="workspace-note">Create a group or join with an invite.</p>}
      {rooms.length > 0 && <ul className="classroom-list">
        {rooms.map(room => <li key={room.id}><button type="button" className="classroom-group-link"
          onClick={() => navigateTo('room-detail', {roomId: room.id})}>
          <span className="classroom-group-icon"><Users size={18} aria-hidden="true"/></span>
          <span><strong>{room.name}</strong><span>{room.memberCount} {room.memberCount === 1 ? 'member' : 'members'}{room.courseCode ? ' · ' + room.courseCode : ''}</span></span>
          <ArrowRight size={17} aria-hidden="true"/>
        </button></li>)}
      </ul>}
    </section>
    <Modal isOpen={dialog !== null} onClose={() => { setFormError(''); setDialog(null); }} title={creating ? 'Create a class group' : 'Join a class group'}
      className="classroom-entry-dialog" mobileSheet>
      {dialog && <form key={dialog} className="grid gap-3" onSubmit={event => void submit(event, dialog)}>
        {creating ? <>
          <label className="planner-field">Class group name<input name="name" required maxLength={80}/></label>
          <label className="planner-field">Course code (optional)<input name="courseCode" maxLength={20}/></label>
        </> : <label className="planner-field">Invite link or code<input name="invite" required maxLength={400}/></label>}
        {formError && <p role="alert" className="text-sm font-medium text-[var(--bad)]">{formError}</p>}
        <Button type="submit" className="classroom-primary" isLoading={busy}>{creating ? 'Create group' : 'Join group'}</Button>
      </form>}
    </Modal>
  </div>;
}
