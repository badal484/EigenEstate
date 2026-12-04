import type { Db } from "./client.ts";

/** Counts one attempt for an already-hashed key; true while within the limit. Shared by all processes. */
export async function rateLimitTake(
  db: Db,
  keyHash: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  const rows = await db.prisma.$queryRaw<Array<{ ok: boolean }>>`
    SELECT rate_limit_take(${keyHash}, ${limit}::int, ${windowMs}::int) AS ok`;
  return rows[0]?.ok === true;
}

/** Deletes counters older than the given number of minutes. Returns how many. */
export async function rateLimitPrune(db: Db, olderThanMinutes = 60): Promise<number> {
  const rows = await db.prisma.$queryRaw<Array<{ n: number }>>`
    SELECT rate_limit_prune(make_interval(mins => ${olderThanMinutes}::int)) AS n`;
  return rows[0]?.n ?? 0;
}
