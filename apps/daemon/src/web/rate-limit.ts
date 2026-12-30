/**
 * In-memory sliding-window rate limiter for the web role, keyed by profile id. It assumes ONE web process (as the chat
 * "in flight" guard does); with several instances each would allow `max` requests, which still bounds the load. For limits that
 * must be exact and survive restarts (paid calls per day) use `takeQuota` instead.
 */
export interface RateLimiter {
  /** Records a request for `key`; `ok: false` when `max` requests already happened in the last `windowMs`. */
  hit(key: number | string): { ok: true } | { ok: false; retryAfterSeconds: number };
}

export function createRateLimiter(o: {
  max: number;
  windowMs: number;
  now?: () => number;
}): RateLimiter {
  const now = o.now ?? Date.now;
  const seen = new Map<string, number[]>();
  let lastSweep = 0;
  return {
    hit(key) {
      const t = now();
      // Drop idle keys now and then so the map does not grow with every profile ever seen.
      if (t - lastSweep > o.windowMs) {
        lastSweep = t;
        for (const [k, ts] of seen) {
          if (ts.length === 0 || (ts[ts.length - 1] ?? 0) <= t - o.windowMs) seen.delete(k);
        }
      }
      const id = String(key);
      const recent = (seen.get(id) ?? []).filter((x) => x > t - o.windowMs);
      if (recent.length >= o.max) {
        seen.set(id, recent);
        const oldest = recent[0] ?? t;
        return {
          ok: false,
          retryAfterSeconds: Math.max(1, Math.ceil((oldest + o.windowMs - t) / 1000)),
        };
      }
      recent.push(t);
      seen.set(id, recent);
      return { ok: true };
    },
  };
}
