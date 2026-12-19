export function safeHref(url?: string): string | undefined {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function parseValidDate(value?: string | Date | null): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

export function parseUtcDateKey(dateKey?: string): Date | undefined {
  if (typeof dateKey !== 'string') return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return date;
}

export function safeFormatDate(
  date: Date | undefined,
  formatter: Intl.DateTimeFormat,
  fallback = 'Date unavailable'
): string {
  if (!date || !Number.isFinite(date.getTime())) return fallback;
  try {
    return formatter.format(date);
  } catch {
    return fallback;
  }
}

const istTimeFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  hourCycle: 'h23',
});

const istDateTimeFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

export function formatIstTime(iso?: string, fallback = ''): string {
  const date = parseValidDate(iso);
  if (!date) return fallback;
  try {
    return `${istTimeFormat.format(date)} IST`;
  } catch {
    return fallback;
  }
}

export function formatIstTimeValue(iso?: string): string | undefined {
  const date = parseValidDate(iso);
  if (!date) return undefined;
  try {
    return istTimeFormat.format(date);
  } catch {
    return undefined;
  }
}

export function formatIstDateTime(
  iso?: string,
  fallback = 'Time unavailable',
  formatter: Intl.DateTimeFormat = istDateTimeFormat
): string {
  const date = parseValidDate(iso);
  if (!date) return fallback;
  try {
    return `${formatter.format(date)} IST`;
  } catch {
    return fallback;
  }
}

const istIsoDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
});

export function todayIstIso(now: Date = new Date()): string {
  return istIsoDateFormat.format(now);
}

export function formatRelativeAge(timestamp?: string | number | null): string | undefined {
  if (timestamp == null) return undefined;
  const ms = typeof timestamp === 'number' ? timestamp : parseValidDate(timestamp)?.getTime();
  if (ms == null || !Number.isFinite(ms)) return undefined;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}
