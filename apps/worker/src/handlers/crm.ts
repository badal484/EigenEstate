import { type Db, processImportJob, requestWhatsAppOptions, scheduleCallback } from "@eigen/db";
import type { EventHandler } from "./types.ts";

/**
 * Runs a confirmed CSV import in batches. Idempotent: a finished job is skipped, and an
 * interrupted one continues from the last saved batch (progress is saved with each batch).
 */
export function importConfirmedHandler(db: Db): EventHandler<"import.confirmed"> {
  return {
    name: "crm.import-run",
    eventType: "import.confirmed",
    async handle({ event, payload, logger }) {
      const ran = await processImportJob(db, event.organizationId!, payload.importJobId);
      logger.info({ importJobId: payload.importJobId, ran }, "import job processed");
    },
  };
}

/**
 * The advisor's "callback.requested" (ADR 0078): books the timed callback task for the
 * contact's owner (or the assignment rules' pick) and tells them. Idempotent: the same time
 * finds the same open callback and the notification has a dedupe key.
 */
export const callbackScheduleHandler: EventHandler<"callback.requested"> = {
  name: "crm.callback-schedule",
  eventType: "callback.requested",
  async handle({ tx, event, payload, logger }) {
    const result = await scheduleCallback(
      tx,
      event.organizationId!,
      {
        contactId: payload.contactId,
        at: new Date(payload.at),
        summary: payload.summary,
        callerWords: payload.callerWords,
      },
      { type: "AI_ADVISOR" },
      // Checked against when it was asked, so a slow retry does not refuse it.
      new Date(event.createdAt.getTime()),
    );
    if (!result.ok) logger.warn({ problem: result.problem }, "callback not booked");
    else logger.info({ taskId: result.taskId, moved: result.moved }, "callback booked");
  },
};

/**
 * The advisor's "options.requested": a task for the person who follows the buyer up, to send
 * options on WhatsApp. Idempotent: an open task for the contact is kept, not doubled.
 */
export const optionsRequestHandler: EventHandler<"options.requested"> = {
  name: "crm.options-request",
  eventType: "options.requested",
  async handle({ tx, event, payload, logger }) {
    const result = await requestWhatsAppOptions(
      tx,
      event.organizationId!,
      {
        contactId: payload.contactId,
        summary: payload.summary,
        callerWords: payload.callerWords,
      },
      { type: "AI_ADVISOR" },
      new Date(event.createdAt.getTime()),
    );
    if (!result.ok) logger.warn({ problem: result.problem }, "options task not created");
    else logger.info({ taskId: result.taskId, created: result.created }, "options task");
  },
};
