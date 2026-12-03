import React, {useState} from 'react';
import toothless from '../assets/toothless-tips.webp';
import {ArrowRight, Link2, Plus, Users} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Modal} from '../components/Modal.js';
import {Button} from '../components/Button.js';

export function RoomsScreen() {
  const {rooms, classroomsLoading, classroomAction, navigateTo} = useApp();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'create' | 'join' | null>(null);
  const creating = dialog === 'create';

  async function submit(event: React.FormEvent<HTMLFormElement>, type: 'create' | 'join') {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const code = String(values.get('invite') ?? '').trim();
      const token = URL.canParse(code) ? new URL(code).searchParams.get('join') ?? '' : code;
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
      <Button type="button" className="classroom-primary" onClick={() => setDialog('create')}
        leftIcon={<Plus size={18} aria-hidden="true"/>}>Create group</Button>
      <Button type="button" variant="outline" onClick={() => setDialog('join')}
        leftIcon={<Link2 size={18} aria-hidden="true"/>}>Join group</Button>
    </div>
    <section className="workspace-panel classroom-tips" aria-labelledby="classroom-tips-title">
      <div className="classroom-tips-head">
        <img src={toothless} alt="Toothless smiling" width={80} height={80} decoding="async"/>
        <div>
          <h2 id="classroom-tips-title">Toothless’s tips</h2>
          <p>Don't let deadlines sneak up on your squad.</p>
        </div>
      </div>
      <ol className="classroom-tips-steps">
        <li><strong>Create or join.</strong> Make a group for your class, or join using an invite link or code.</li>
        <li><strong>Bring your classmates.</strong> Open your group and tap Share invite.</li>
        <li><strong>Plan together.</strong> Leaders and helpers publish deadlines and reminders; members can suggest them for approval.</li>
        <li><strong>Stay on track.</strong> Check shared reminders and mark your tasks done.</li>
      </ol>
    </section>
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
    <Modal isOpen={dialog !== null} onClose={() => setDialog(null)} title={creating ? 'Create a class group' : 'Join a class group'}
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
