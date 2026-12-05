import React, {useId, useState} from 'react';
import type {ClassroomAction, PersonalEvent, PlannerKind} from '../../domain/classrooms.js';
import {useApp} from '../context/AppContext.js';
import {Button} from './Button.js';

export function PlannerEventForm({date, roomId, onSaved, quick = false, existing}: {
  date: string; roomId?: string; onSaved?: (date: string) => void; quick?: boolean; existing?: PersonalEvent;
}) {
  const {rooms, classroomAction} = useApp();
  const [scope, setScope] = useState(roomId ?? '');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const typeId = useId();
  const calendarId = useId();
  const room = rooms.find(item => item.id === scope);
  const suggesting = room?.userRole === 'member';

  async function submit(form: React.FormEvent<HTMLFormElement>) {
    form.preventDefault();
    setFormError('');
    const element = form.currentTarget;
    const values = new FormData(element);
    const field = (key: string) => String(values.get(key) ?? '');
    const title = field('title').trim();
    if (!title) {
      setFormError('Enter a title.');
      return;
    }
    const rawLink = field('link').trim();
    let submissionLink: string | undefined;
    if (rawLink) {
      let parsed: URL | undefined;
      try {
        parsed = new URL(rawLink);
      } catch {
        parsed = undefined;
      }
      if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        setFormError('Link must start with https://');
        return;
      }
      submissionLink = parsed.href;
    }
    const event = {
      title, date:field('date'), time:field('time') || undefined,
      kind:field('kind') as PlannerKind, notes:field('notes').trim(), submissionLink,
    };
    setSaving(true);
    try {
      let action: ClassroomAction;
      if (existing) {
        const edit = {event, eventId:existing.id, revision:existing.revision ?? 0};
        action = roomId ? {type:'edit',roomId,...edit} : {type:'personal-edit',...edit};
      } else {
        action = scope ? {type:'add', roomId:scope, event} : {type:'personal-add', event};
      }
      const result = await classroomAction(action);
      if (result) {
        if (quick) element.reset();
        onSaved?.(event.date);
      }
    } finally {
      setSaving(false);
    }
  }

  const extraFields = <>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="planner-field">Time in IST (optional)<input name="time" type="time" defaultValue={existing?.time}/></label>
      <div className="planner-field"><label htmlFor={typeId}>Type</label>
        <select id={typeId} name="kind" defaultValue={existing?.kind ?? (roomId ? 'reminder' : 'event')}>
          <option value="event">Event</option><option value="reminder">Reminder</option>
          <option value="deadline">Deadline</option><option value="project">Project</option>
        </select>
      </div>
    </div>
    <label className="planner-field">Link (optional)<input name="link" type="url" placeholder="https://" maxLength={1000} defaultValue={existing?.submissionLink}/></label>
    <label className="planner-field">Notes (optional)<textarea name="notes" maxLength={1000} rows={2} defaultValue={existing?.notes}/></label>
  </>;

  return <form className="space-y-3" onSubmit={event => void submit(event)}>
    {!roomId && !existing && <div className="planner-field"><label htmlFor={calendarId}>Calendar</label>
      <select id={calendarId} value={scope} onChange={event => setScope(event.target.value)}>
        <option value="">Personal calendar</option>
        {rooms.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </div>}
    {room && <p className="workspace-note">{suggesting
      ? 'Your suggestion appears on the class calendar after a leader or helper approves it.'
      : 'Everyone in ' + room.name + ' will see this on their calendar.'}</p>}
    <div className={quick ? 'classroom-quick-fields' : 'space-y-3'}>
      <label className="planner-field">Title<input name="title" required maxLength={120} defaultValue={existing?.title} placeholder={quick ? 'e.g. Submit project outline' : undefined}/></label>
      <label className="planner-field">Date<input name="date" type="date" required defaultValue={date} min="2000-01-01" max="2099-12-31"/></label>
    </div>
    {quick ? <details className="classroom-more-options">
      <summary>More options</summary>
      <div className="space-y-3">{extraFields}</div>
    </details> : extraFields}
    {formError && <p role="alert" className="text-sm font-medium text-[var(--bad)]">{formError}</p>}
    <Button type="submit" isLoading={saving} className={quick ? 'classroom-primary' : undefined}>
      {existing ? 'Save changes' : suggesting ? 'Submit suggestion' : quick ? 'Publish reminder' : 'Save to calendar'}
    </Button>
  </form>;
}
