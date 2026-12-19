import React, {useEffect, useState} from 'react';
import {useApp} from '../context/AppContext.js';
import {Button} from '../components/Button.js';

export function InviteModal() {
  const {rooms, selectedRoomId, classroomsLoading, navigateTo} = useApp();
  const room = rooms.find(item => item.id === selectedRoomId);
  const url = room && new URL('/rooms?join=' + encodeURIComponent(room.inviteToken), window.location.origin).href;
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    setQr('');
    setStatus('');
    if (!url) return;
    let active = true;
    void import('qrcode').then(({toDataURL}) => toDataURL(url, {width: 240, margin: 3}))
      .then(image => { if (active) setQr(image); })
      .catch(() => { if (active) setStatus('QR unavailable. You can still copy the invite link.'); });
    return () => { active = false; };
  }, [url]);

  if (!room || !url) return <section className="workspace-panel space-y-3">
    <h1>Class invite</h1>
    <p className="workspace-note" role={classroomsLoading ? 'status' : undefined}>
      {classroomsLoading ? 'Loading class invite…' : 'Open a class group to share its invite.'}
    </p>
    <Button onClick={() => navigateTo('rooms')}>Back to Classrooms</Button>
  </section>;

  return <section className="workspace-panel space-y-4 max-w-xl">
    <button type="button" className="workspace-text-link" onClick={() => navigateTo('room-detail', {roomId: room.id})}>{room.name}</button>
    <h1>Share class invite</h1>
    <p className="workspace-note">Classmates can scan the QR code or open the link, then sign in to join {room.name}.</p>
    {qr
      ? <img width={240} height={240} src={qr} alt={'QR code to join ' + room.name} className="rounded-lg"/>
      : !status && <div className="catlas-skeleton rounded-lg" style={{width: 240, height: 240}} aria-hidden="true"/>}
    <label className="planner-field">Invite link<input value={url} readOnly onFocus={event => event.target.select()}/></label>
    <Button onClick={async () => {
      try { await navigator.clipboard.writeText(url); setStatus('Invite link copied.'); }
      catch { setStatus('Select and copy the invite link above.'); }
    }}>Copy link</Button>
    {status && <p className="workspace-note" role="status">{status}</p>}
  </section>;
}
