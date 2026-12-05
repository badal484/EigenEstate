import type { Db } from "@eigen/db";
import {
  checkDeadline,
  deadlinesForBooking,
  deadlinesToCheck,
  onPaymentRecorded,
  onPossessionRecorded,
  startChecklists,
} from "@eigen/documents";
import type { Logger } from "@eigen/shared/node";
import type { EventHandler } from "./handlers/types.ts";

export const DEADLINE_QUEUE = "deadline-tick";
/** Hourly from 08:05 to 20:05 India time; the first pass of the day sends the reminders. */
export const DEADLINE_CRON = "5 8-20 * * *";

/** Deadline handlers (each idempotent: deadlines have a unique sourceKey, checks a dedupeKey). */
export function createDocumentHandlers(): EventHandler[] {
  const booked: EventHandler<"booking.created"> = {
    name: "documents.booking-deadlines",
    eventType: "booking.created",
    async handle({ tx, event, payload }) {
      await deadlinesForBooking(tx, event.organizationId!, payload.bookingId);
      await startChecklists(tx, event.organizationId!, payload.bookingId);
    },
  };
  const paid: EventHandler<"booking.payment_recorded"> = {
    name: "documents.payment-recorded",
    eventType: "booking.payment_recorded",
    async handle({ tx, event, payload }) {
      await onPaymentRecorded(tx, event.organizationId!, payload.bookingPaymentId);
    },
  };
  const possession: EventHandler<"booking.possession_recorded"> = {
    name: "documents.possession-recorded",
    eventType: "booking.possession_recorded",
    async handle({ tx, event, payload }) {
      await onPossessionRecorded(tx, event.organizationId!, payload.bookingId);
    },
  };
  return [booked, paid, possession] as EventHandler[];
}

/**
 * The deadline pass (hourly; each step is keyed so running it more often changes nothing):
 * statuses, team reminders for today's day count, escalation after the configured days.
 */
export async function runDeadlineTick(db: Db, logger: Logger, now = new Date()) {
  let checked = 0;
  for (const row of await deadlinesToCheck(db)) {
    try {
      await db.withOrg(row.organization_id, (tx) =>
        checkDeadline(tx, row.organization_id, row.deadline_id, now),
      );
      checked++;
    } catch (err) {
      logger.error({ err, deadlineId: row.deadline_id }, "deadline check failed");
    }
  }
  return checked;
}
