import type PgBoss from "pg-boss";
import { claimOutboxBatch, type Db } from "@eigen/db";
import type { Logger } from "@eigen/shared/node";

export const OUTBOX_QUEUE = "outbox-dispatch";

export interface DispatchJobData {
  eventId: string;
  organizationId: string | null;
  userId: string | null;
  type: string;
}

/**
 * Moves ready outbox rows into the pg-boss queue. If sending fails, the rows
 * stay QUEUED and are claimed again after `requeueAfterMinutes`.
 */
export async function relayOnce(deps: {
  db: Db;
  boss: Pick<PgBoss, "send">;
  logger: Logger;
  batchSize?: number;
  requeueAfterMinutes?: number;
}): Promise<number> {
  const claimed = await claimOutboxBatch(deps.db, {
    limit: deps.batchSize ?? 100,
    requeueAfterMinutes: deps.requeueAfterMinutes ?? 15,
  });
  for (const event of claimed) {
    const data: DispatchJobData = {
      eventId: event.id,
      organizationId: event.organizationId,
      userId: event.userId,
      type: event.type,
    };
    const jobId = await deps.boss.send(OUTBOX_QUEUE, data, { singletonKey: event.id });
    deps.logger.debug({ jobId, eventId: event.id, type: event.type }, "outbox event queued");
  }
  return claimed.length;
}
