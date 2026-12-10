import { type Db, emitEvent, expireHold, sendCallbackAlert } from "@eigen/db";
import type { Logger } from "@eigen/shared/node";

export const CRM_TICK_QUEUE = "crm-tick";
/** Every minute: end holds whose time is up, queue site-visit reminders, callback alerts. */
export const CRM_TICK_CRON = "* * * * *";

/**
 * Ends every hold whose time is up (unit back to AVAILABLE, hold.expired event).
 * Safe to run twice: a hold that is no longer active is left alone.
 */
export async function expireDueHolds(db: Db, logger: Logger, limit = 200): Promise<number> {
  const due = await db.prisma.$queryRaw<Array<{ organization_id: string; hold_id: string }>>`
    SELECT * FROM crm_expired_holds(${limit}::int)`;
  let expired = 0;
  for (const h of due) {
    try {
      if (
        await db.withOrg(h.organization_id, (tx) => expireHold(tx, h.organization_id, h.hold_id))
      ) {
        expired++;
      }
    } catch (err) {
      logger.error({ err, holdId: h.hold_id }, "hold expiry failed");
    }
  }
  if (expired) logger.info({ expired }, "holds expired");
  return expired;
}

/**
 * Marks site visits whose reminder time has come and announces site_visit.reminder_due
 * (the email handler sends it). The mark and the event are one transaction, so each visit
 * gets one reminder; a rescheduled visit is reminded again.
 */
export async function queueSiteVisitReminders(
  db: Db,
  logger: Logger,
  limit = 200,
): Promise<number> {
  const due = await db.prisma.$queryRaw<Array<{ organization_id: string; site_visit_id: string }>>`
    SELECT * FROM crm_due_site_visit_reminders(${limit}::int)`;
  let queued = 0;
  for (const v of due) {
    await db.withOrg(v.organization_id, async (tx) => {
      const marked = await tx.siteVisit.updateMany({
        where: { id: v.site_visit_id, reminderSentAt: null, status: "SCHEDULED" },
        data: { reminderSentAt: new Date() },
      });
      if (marked.count !== 1) return;
      const visit = await tx.siteVisit.findUniqueOrThrow({ where: { id: v.site_visit_id } });
      await emitEvent(tx, {
        type: "site_visit.reminder_due",
        organizationId: v.organization_id,
        payload: { siteVisitId: v.site_visit_id },
        idempotencyKey: `site_visit.reminder_due:${v.site_visit_id}:${visit.scheduledAt.toISOString()}`,
      });
      queued++;
    });
  }
  if (queued) logger.info({ queued }, "site visit reminders queued");
  return queued;
}

/**
 * Timed callbacks the buyer chose (ADR 0078): reminds the person 10 minutes before and tells
 * the owners and admins when one is still open 30 minutes after. Safe to run twice.
 */
export async function sendCallbackAlerts(db: Db, logger: Logger, limit = 200): Promise<number> {
  const due = await db.prisma.$queryRaw<
    Array<{ organization_id: string; task_id: string; kind: "REMIND" | "MISSED" }>
  >`SELECT * FROM crm_due_callback_alerts(${limit}::int)`;
  let sent = 0;
  for (const a of due) {
    try {
      if (
        await db.withOrg(a.organization_id, (tx) =>
          sendCallbackAlert(tx, a.organization_id, a.task_id, a.kind),
        )
      ) {
        sent++;
      }
    } catch (err) {
      logger.error({ err, taskId: a.task_id }, "callback alert failed");
    }
  }
  if (sent) logger.info({ sent }, "callback alerts sent");
  return sent;
}

export async function runCrmTick(db: Db, logger: Logger) {
  return {
    holdsExpired: await expireDueHolds(db, logger),
    remindersQueued: await queueSiteVisitReminders(db, logger),
    callbackAlerts: await sendCallbackAlerts(db, logger),
  };
}
