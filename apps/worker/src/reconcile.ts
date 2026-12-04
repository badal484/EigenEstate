import { type Db, outboxProblemReport, type OutboxProblemReport, rateLimitPrune } from "@eigen/db";
import type { Logger } from "@eigen/shared/node";

export const RECONCILE_QUEUE = "nightly-reconciliation";

/**
 * Nightly reconciliation (sync rule 5). Today it reports stuck or failed outbox
 * events. Later modules add their own checks here (e.g. data that two sources
 * disagree on goes to a person to decide, per sync rule 4).
 */
export async function runReconciliation(deps: {
  db: Db;
  logger: Logger;
  stuckAfterMinutes: number;
}): Promise<OutboxProblemReport> {
  const report = await outboxProblemReport(deps.db, {
    stuckAfterMinutes: deps.stuckAfterMinutes,
    sampleLimit: 50,
  });
  const summary = { failed: report.failedCount, stuck: report.stuckCount };
  if (report.failedCount || report.stuckCount) {
    deps.logger.warn(
      { ...summary, samples: report.samples },
      "reconciliation: outbox problems found",
    );
  } else {
    deps.logger.info(summary, "reconciliation: outbox healthy");
  }
  // Housekeeping: rate-limit counters older than a day are no longer needed.
  const pruned = await rateLimitPrune(deps.db, 24 * 60);
  deps.logger.info({ pruned }, "reconciliation: old rate-limit counters removed");
  return report;
}
