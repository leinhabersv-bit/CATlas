import type {CanonicalEvent} from './types.js';

const IST_DATE = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});

export function getExamTiming(event:{origin?:string;startsOn?:string;startsAt?:string;endsAt?:string},now=new Date()) {
  if (event.origin !== 'vtop' || !event.startsOn) return undefined;
  const today=IST_DATE.format(now);
  if (event.startsOn < today) return 'past';
  if (event.startsOn > today) return 'upcoming';
  const clock=(time?:string)=>time && /^\d{2}:\d{2}$/.test(time) ? Date.parse(`${event.startsOn}T${time}:00+05:30`) : undefined;
  const start=clock(event.startsAt),end=clock(event.endsAt);
  if (end !== undefined && now.getTime() >= end) return 'completed';
  if (start !== undefined && end !== undefined && now.getTime() >= start && now.getTime() < end) return 'active';
  return start !== undefined && now.getTime() < start ? 'upcoming' : 'today';
}

export function publishedExamSession(session?:string) {
  if (/^(?:FN|FORENOON)$/i.test(session || '')) return 'Forenoon (FN)';
  if (/^(?:AN|AFTERNOON)$/i.test(session || '')) return 'Afternoon (AN)';
  return session || 'Not published';
}

/** Keep all dated official exams available, including past semesters. */
export function isVisibleOfficialExam(event: Pick<CanonicalEvent,'origin'|'startsOn'>, _now=new Date()): boolean {
  if (event.origin !== 'vtop') return true;
  return !!event.startsOn && /^\d{4}-\d{2}-\d{2}$/.test(event.startsOn);
}

export function isRecentPastExam(event: Pick<CanonicalEvent, 'origin' | 'startsOn' | 'startsAt' | 'endsAt'>, now = new Date()): boolean {
  if (event.origin !== 'vtop' || !event.startsOn || !/^\d{4}-\d{2}-\d{2}$/.test(event.startsOn)) return false;
  const timing = getExamTiming(event, now);
  if (timing !== 'past' && timing !== 'completed') return false;
  const [year = 0, month = 1, day = 1] = IST_DATE.format(now).split('-').map(Number);
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const cutoff = `${prevYear}-${String(prevMonth).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
  return event.startsOn >= cutoff;
}
