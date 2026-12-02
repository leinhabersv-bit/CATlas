import React from 'react';
import {useApp} from '../context/AppContext.js';
import {PlannerEventForm} from '../components/PlannerEventForm.js';
import {Button} from '../components/Button.js';

const istDate = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Kolkata', year:'numeric', month:'2-digit', day:'2-digit',
});

export function NewDeadlineScreen() {
  const {rooms, selectedRoomId, classroomsLoading, navigateTo} = useApp();
  const room = rooms.find(item => item.id === selectedRoomId);
  if (!room) return <section className="workspace-panel space-y-3">
    <h1>Class reminder</h1>
    <p role="status">{classroomsLoading ? 'Loading class group…' : 'Choose a class group first.'}</p>
    <Button onClick={() => navigateTo('rooms')}>Back to Classrooms</Button>
  </section>;
  const close = () => navigateTo('room-detail', {roomId: room.id});
  return <section className="workspace-panel space-y-4 max-w-xl">
    <button type="button" className="workspace-text-link" onClick={close}>{room.name}</button>
    <h1>{room.userRole === 'member' ? 'Suggest a class reminder' : 'Add a class reminder'}</h1>
    <PlannerEventForm key={room.id} date={istDate.format(new Date())} roomId={room.id} onSaved={close}/>
  </section>;
}
