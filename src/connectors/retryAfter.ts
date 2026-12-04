/** Convert an upstream retry hint to a cooldown without stalling a worker. */
export function retryAfterAt(value?: string | string[], now = Date.now()): number {
  const header = Array.isArray(value) ? value[0] : value;
  if (!header) return now + 60_000;
  const time = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isFinite(time) && time > now ? time : now + 60_000;
}
