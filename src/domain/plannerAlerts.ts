import {createHash} from 'node:crypto';
import type {ClassroomSnapshot, PersonalEvent} from './classrooms.js';
import type {NotificationRecord} from './types.js';

const dayLength = 86400000;
const indiaDay = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});

export function plannerAlerts(snapshot: ClassroomSnapshot, userId:string, read:Set<string>, now = new Date()) {
  const alerts: NotificationRecord[] = [];
  const today = indiaDay.format(now);
  const append = (item:PersonalEvent, type:'planner_due' | 'planner_rescheduled', key:string, at:number, group?:string) => {
    const id = 'planner-' + createHash('sha256').update(type + ':' + item.id + ':' + key).digest('base64url');
    const label = type === 'planner_due' ? 'Coming up' : 'Class reminder rescheduled';
    alerts.push({
      id, userId, idempotencyKey:id, channel:'in_app', notificationType:type,
      title:label + ' · ' + item.title, body:(group ? group + ' · ' : '') + item.date + (item.time ? ' at ' + item.time + ' IST' : ''),
      isRead:read.has(id), createdAt:new Date(at).toISOString(),
    });
  };
  const due = (item:PersonalEvent, group?:string) => {
    const timestamp = new Date(item.date + 'T' + (item.time || '00:00') + ':00+05:30').getTime();
    if (!Number.isFinite(timestamp)) return;
    const delta = timestamp - now.getTime();
    if (item.time ? delta>=0 && delta<=dayLength : item.date===today) {
      append(item,'planner_due',item.date + (item.time ?? ''),item.time ? timestamp-dayLength : timestamp,group);
    }
  };
  for (const item of snapshot.personalEvents) due(item);
  for (const room of snapshot.rooms) {
    for (const item of room.deadlines) {
      if (!item.isCompleted) due(item,room.name);
      const at = Date.parse(item.rescheduledAt ?? '');
      if (at <= now.getTime() && at >= now.getTime() - 7 * dayLength) {
        append(item,'planner_rescheduled',item.rescheduledAt!,at,room.name);
      }
    }
  }
  return alerts;
}
