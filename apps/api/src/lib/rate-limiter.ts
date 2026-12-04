import { type Db, rateLimitTake } from "@eigen/db";
import { hashToken } from "@eigen/shared/node";

/** Counts attempts per key in a fixed window (sign-in, sign-up, reset, lead capture...). */
export interface AttemptLimiter {
  /** Counts one attempt. Resolves false if the key is over its limit. */
  take(key: string): Promise<boolean>;
}

/**
 * The real limiter: counters in Postgres, so every API process shares the same limits.
 * Keys are hashed before they are stored (no emails or IP addresses in the table).
 */
export class PostgresRateLimiter implements AttemptLimiter {
  constructor(
    private readonly db: Db,
    private readonly name: string,
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  take(key: string): Promise<boolean> {
    return rateLimitTake(this.db, hashToken(`${this.name}:${key}`), this.limit, this.windowMs);
  }
}

/** In-memory version for unit tests (no database). Same behaviour, one process only. */
export class MemoryRateLimiter implements AttemptLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  async take(key: string): Promise<boolean> {
    const t = this.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      this.hits.set(key, { count: 1, resetAt: t + this.windowMs });
      if (this.hits.size > 10_000) {
        for (const [k, e] of this.hits) if (e.resetAt <= t) this.hits.delete(k);
      }
      return true;
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }
}
