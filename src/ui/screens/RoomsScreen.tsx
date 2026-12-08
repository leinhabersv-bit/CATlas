import React, {useState} from 'react';
import classroomBuddy from '../assets/classroom-buddy.jpg';
import {ArrowRight, Link2, Plus, Users} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Modal} from '../components/Modal.js';
import {Button} from '../components/Button.js';

export function RoomsScreen() {
  const {rooms, classroomsLoading, classroomAction, navigateTo, isOffline} = useApp();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'create' | 'join' | null>(null);
  const creating = dialog === 'create';

  async function submit(event: React.FormEvent<HTMLFormElement>, type: 'create' | 'join') {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const code = String(values.get('invite') ?? '').trim();
      let token = code;
      try {
        const parsed = new URL(code);
        token = parsed.searchParams.get('join') ?? code;
      } catch {
        // Raw invite token (not a full URL).
      }
      const result = await classroomAction(type === 'join' ? {type, token} : {
        type, name: String(values.get('name') ?? ''), courseCode: String(values.get('courseCode') ?? ''),
      });
      if (result?.roomId) {
        setDialog(null);
        navigateTo('room-detail', {roomId: result.roomId});
      }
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
      <Button type="button" className="classroom-primary" disabled={isOffline} onClick={() => setDialog('create')}
        leftIcon={<Plus size={18} aria-hidden="true"/>}>Create group</Button>
      <Button type="button" variant="outline" disabled={isOffline} onClick={() => setDialog('join')}
        leftIcon={<Link2 size={18} aria-hidden="true"/>}>Join group</Button>
    </div>
    <section className="workspace-panel classroom-tips" aria-labelledby="classroom-tips-title">
      <div className="classroom-tips-portrait">
        <img src={classroomBuddy} alt="Happy golden retriever smiling at you" className="object-cover" width={590} height={428} decoding="async"/>
      </div>
      <div className="classroom-tips-copy">
        <p className="workspace-kicker">Your study buddy</p>
        <h2 id="classroom-tips-title">Classroom tips</h2>
        <p className="classroom-tips-intro">Fetch deadlines together so your squad never misses a due date.</p>
        <ol className="classroom-tips-steps">
          <li><strong>Create or join.</strong> Make a class group or use an invite link or code.</li>
          <li><strong>Invite your classmates.</strong> Open the group and tap Share invite.</li>
          <li><strong>Plan together.</strong> Leaders and helpers publish reminders; members can suggest them.</li>
          <li><strong>Stay on track.</strong> Check shared deadlines and mark your tasks done.</li>
        </ol>
      </div>
    </section>
    <section className="workspace-panel">
      <div className="classroom-panel-heading"><Users size={20} aria-hidden="true"/><h2>Your class groups</h2></div>
      {classroomsLoading && (
        <div className="space-y-2.5" aria-busy="true">
          <p className="sr-only" role="status">Loading classrooms…</p>
          <div className="catlas-skeleton h-14 rounded-xl" aria-hidden="true" />
          <div className="catlas-skeleton h-14 rounded-xl" aria-hidden="true" />
        </div>
      )}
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
    <Modal isOpen={dialog !== null} onClose={() => { if (!busy) setDialog(null); }} closeDisabled={busy} title={creating ? 'Create a class group' : 'Join a class group'}
      className="classroom-entry-dialog" mobileSheet>
      {dialog && <form key={dialog} className="grid gap-3" onSubmit={event => void submit(event, dialog)}>
        {creating ? <>
          <label className="planner-field">Class group name<input name="name" required maxLength={80}/></label>
          <label className="planner-field">Course code (optional)<input name="courseCode" maxLength={20}/></label>
        </> : <label className="planner-field">Invite link or code<input name="invite" required maxLength={400}/></label>}
        <Button type="submit" className="classroom-primary" isLoading={busy}>{creating ? 'Create group' : 'Join group'}</Button>
      </form>}
    </Modal>
  </div>;
}
