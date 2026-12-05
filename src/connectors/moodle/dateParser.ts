const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

function toIstDate(
  year: number,
  month: number,
  day: number,
  hourStr?: string,
  minStr?: string,
  secStr?: string,
  msStr?: string,
  ampm?: string
): Date | undefined {
  if (!isValidCalendarDate(year, month, day)) return undefined;
  let hour = hourStr !== undefined ? Number(hourStr) : 0;
  const minute = minStr !== undefined ? Number(minStr) : 0;
  const second = secStr !== undefined ? Number(secStr) : 0;
  const period = ampm?.toUpperCase();
  if (period) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (period === 'PM' ? 12 : 0);
  } else if (hour > 23) {
    return undefined;
  }
  if (hour < 0 || minute < 0 || minute > 59 || second < 0 || second > 59) return undefined;
  const frac = msStr ? `.${msStr.padEnd(3, '0')}` : '';
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}${frac}+05:30`;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function hasValidExplicitCalendar(text: string): boolean {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]|$)/.exec(text);
  if (iso) {
    return isValidCalendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const dmy = /^(\d{1,2})(?:st|nd|rd|th)?[\s,/-]+([a-z]{3,9})[\s,/-]+(\d{4})\b/i.exec(text);
  if (dmy) {
    const month = MONTHS[dmy[2]!.toLowerCase()] ?? 0;
    return isValidCalendarDate(Number(dmy[3]), month, Number(dmy[1]));
  }
  const mdy = /^([a-z]{3,9})[\s.-]+(\d{1,2})(?:st|nd|rd|th)?(?:[\s,]+|-)(\d{4})\b/i.exec(text);
  if (mdy) {
    const month = MONTHS[mdy[1]!.toLowerCase()] ?? 0;
    return isValidCalendarDate(Number(mdy[3]), month, Number(mdy[2]));
  }
  return true;
}

export function formatIstDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function parseValidDate(raw: string): Date | undefined {
  let text = raw.trim();
  if (!text || /^\d+$/.test(text) || !/\b(?:19|20)\d{2}\b/.test(text)) return undefined;

  text = text
    .replace(/^(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\s*,?\s+/i, '')
    .trim();
  if (!text) return undefined;

  if (/(?:Z|[+-]\d{2}:?\d{2}|\b(?:GMT|UTC)(?:[+-]\d{1,4})?)$/i.test(text)) {
    if (!hasValidExplicitCalendar(text)) return undefined;
    const ts = Date.parse(text);
    if (!Number.isFinite(ts)) return undefined;
    const date = new Date(ts);
    const year = date.getUTCFullYear();
    if (year < 2000 || year > 2100) return undefined;
    return date;
  }

  text = text.replace(/\s*\bIST$/i, '').trim();
  if (!text) return undefined;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(AM|PM)?)?$/i.exec(text);
  if (iso) {
    return toIstDate(Number(iso[1]), Number(iso[2]), Number(iso[3]), iso[4], iso[5], iso[6], iso[7], iso[8]);
  }

  const dmyNum = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[\s,T]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(text);
  if (dmyNum) {
    return toIstDate(Number(dmyNum[3]), Number(dmyNum[2]), Number(dmyNum[1]), dmyNum[4], dmyNum[5], dmyNum[6], undefined, dmyNum[7]);
  }

  const dmyName = /^(\d{1,2})(?:st|nd|rd|th)?[\s,/-]+([a-z]{3,9})[\s,/-]+(\d{4})(?:[\s,T]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(text);
  if (dmyName) {
    const month = MONTHS[dmyName[2]!.toLowerCase()];
    if (!month) return undefined;
    return toIstDate(Number(dmyName[3]), month, Number(dmyName[1]), dmyName[4], dmyName[5], dmyName[6], undefined, dmyName[7]);
  }

  const mdyName = /^([a-z]{3,9})[\s.-]+(\d{1,2})(?:st|nd|rd|th)?(?:[\s,]+|-)(\d{4})(?:[\s,T]+(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i.exec(text);
  if (mdyName) {
    const month = MONTHS[mdyName[1]!.toLowerCase()];
    if (!month) return undefined;
    return toIstDate(Number(mdyName[3]), month, Number(mdyName[2]), mdyName[4], mdyName[5], mdyName[6], undefined, mdyName[7]);
  }

  return undefined;
}
