import type {CanonicalEvent} from './types.js';

export function getExamTiming(event:{origin?:string;startsOn?:string;startsAt?:string;endsAt?:string},now=new Date()) {
  if (event.origin !== 'vtop' || !event.startsOn) return undefined;
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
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

/** Keep upcoming official exams and at most one calendar month of past exams. */
export function isVisibleOfficialExam(event: Pick<CanonicalEvent,'origin'|'startsOn'>, now=new Date()): boolean {
  if (event.origin !== 'vtop') return true;
  if (!event.startsOn || !/^\d{4}-\d{2}-\d{2}$/.test(event.startsOn)) return false;
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const [year,month,day]=today.split('-').map(Number) as [number,number,number];
  const previousMonthDays=new Date(Date.UTC(year,month-1,0)).getUTCDate();
  const cutoff=new Date(Date.UTC(year,month-2,Math.min(day,previousMonthDays))).toISOString().slice(0,10);
  return event.startsOn >= cutoff;
}
