import {
  campaignReconciliationReport,
  crmReconciliationReport,
  type Db,
  outboxProblemReport,
  type OutboxProblemReport,
  rateLimitPrune,
  voiceReconciliationReport,
} from "@eigen/db";
import { advisorReconciliationReport } from "@eigen/agent";
import type { Logger } from "@eigen/shared/node";

export const RECONCILE_QUEUE = "nightly-reconciliation";

/**
 * Nightly reconciliation (sync rule 5). It reports stuck or failed outbox events and CRM
 * records that disagree (units vs holds and bookings, stuck imports). Later modules add their own checks here (e.g. data that two sources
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
  // CRM: units, holds, bookings and imports that disagree. Reported for a person to decide
  // (sync rule 4); nothing is changed automatically.
  const crm = await crmReconciliationReport(deps.db);
  if (crm.length) {
    const byCheck: Record<string, number> = {};
    for (const i of crm) byCheck[i.check] = (byCheck[i.check] ?? 0) + 1;
    deps.logger.warn({ byCheck, samples: crm.slice(0, 20) }, "reconciliation: CRM problems found");
  } else {
    deps.logger.info("reconciliation: CRM consistent");
  }
  // AI advisor: stuck or failed turns, knowledge that could not be indexed, handovers nobody
  // answered for a day. Reported only; a person decides.
  const advisor = await advisorReconciliationReport(deps.db);
  if (advisor.length) {
    const byCheck: Record<string, number> = {};
    for (const i of advisor) byCheck[i.check] = (byCheck[i.check] ?? 0) + 1;
    deps.logger.warn(
      { byCheck, samples: advisor.slice(0, 20) },
      "reconciliation: advisor problems found",
    );
  } else {
    deps.logger.info("reconciliation: advisor healthy");
  }
  // Voice: ended calls without their after-call record, recordings kept past retention.
  const voice = await voiceReconciliationReport(deps.db);
  if (voice.length) {
    const byProblem: Record<string, number> = {};
    for (const v of voice) byProblem[v.problem] = (byProblem[v.problem] ?? 0) + 1;
    deps.logger.warn(
      {
        byProblem,
        samples: voice.slice(0, 20).map((v) => ({ callId: v.call_id, problem: v.problem })),
      },
      "reconciliation: voice problems found",
    );
  } else {
    deps.logger.info("reconciliation: voice healthy");
  }
  // Campaigns and journeys: stuck enrollments, campaigns past their end, late journey steps.
  const campaigns = await campaignReconciliationReport(deps.db);
  if (campaigns.length) {
    const byProblem: Record<string, number> = {};
    for (const c of campaigns) byProblem[c.problem] = (byProblem[c.problem] ?? 0) + 1;
    deps.logger.warn(
      {
        byProblem,
        samples: campaigns.slice(0, 20).map((c) => ({ id: c.item_id, problem: c.problem })),
      },
      "reconciliation: campaign problems found",
    );
  } else {
    deps.logger.info("reconciliation: campaigns healthy");
  }
  // Housekeeping: rate-limit counters older than a day are no longer needed.
  const pruned = await rateLimitPrune(deps.db, 24 * 60);
  deps.logger.info({ pruned }, "reconciliation: old rate-limit counters removed");
  return report;
}
