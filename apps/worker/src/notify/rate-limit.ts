/**
 * Per-connection send rate (messages per second), so one company's burst never exceeds its
 * provider's limit (WhatsApp limits are per phone number; stored on the connection).
 * In memory per worker process: with several workers, set the per-connection value lower.
 */
export interface SendRateLimiter {
  /** True if a message may be sent now (and counts it). */
  take(key: string, perSecond: number): boolean;
}

export function createSendRateLimiter(clock: () => number = Date.now): SendRateLimiter {
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    take(key, perSecond) {
      const now = clock();
      const b = buckets.get(key) ?? { tokens: perSecond, at: now };
      b.tokens = Math.min(perSecond, b.tokens + ((now - b.at) / 1000) * perSecond);
      b.at = now;
      if (b.tokens < 1) {
        buckets.set(key, b);
        return false;
      }
      b.tokens -= 1;
      buckets.set(key, b);
      return true;
    },
  };
}
