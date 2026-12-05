const MIN_COOLDOWN_MS = 5_000;
const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 15 * 60_000;

/** Convert an upstream retry hint to a bounded cooldown without stalling a worker. */
export function retryAfterAt(value?: string | string[], now = Date.now()): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const header = raw?.trim();
  if (!header) return now + DEFAULT_COOLDOWN_MS;
  const time = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  if (!Number.isFinite(time) || time <= now) return now + DEFAULT_COOLDOWN_MS;
  return Math.min(Math.max(time, now + MIN_COOLDOWN_MS), now + MAX_COOLDOWN_MS);
}
