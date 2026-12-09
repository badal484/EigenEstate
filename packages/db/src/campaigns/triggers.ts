import {
  BUYER_DEADLINE_KINDS,
  BUYER_DEADLINE_TASK,
  isBuyerDeadlineKind,
  languageChain,
  todayIn,
} from "@eigen/shared";
import type { Journey } from "@prisma/client";
import type { Db, TenantTx } from "../client.ts";
import { enterJourney, type EnterResult } from "./journeys.ts";

/**
 * Time-based journey triggers (Prompt 7), scanned by the worker every few minutes:
 *  - PAYMENT_DUE: a buyer instalment deadline (from the booking's frozen payment schedule or a
 *    confirmed agreement's plan) falls due in N days (default 7) and is still open. Entered from
 *    the deadline.created event when it is already that close (enterPaymentReminders), otherwise
 *    by this scan when it reaches the window. The starter journey then sends the 7-, 3-, 1-day
 *    and due-day reminders and stops when the payment is recorded.
 *  - DEADLINE_DUE: one of the buyer's own deadlines other than instalments (TDS, registration,
 *    possession, loan sanction expiry, rent dates: BUYER_DEADLINE_KINDS) falls due in N days and
 *    is still open. Entered the same two ways, keyed by deadline (ADR 0073).
 *  - NO_REPLY: our last message to a contact with an open enquiry is N days old and they have
 *    not written since.
 *  - DEAL_STUCK: an open deal has stayed in the same stage for N days.
 * Each thing enters a journey once (the trigger key), so scanning again changes nothing.
 */

interface ScheduleLine {
  position?: number;
  name: Record<string, string>;
  amountMinor: string;
  dueDate: string | null;
}

const config = (j: Journey) => (j.triggerConfig ?? {}) as { days?: number; stageId?: string };
const addDays = (ymd: string, days: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export async function scanTimeTriggers(
  db: Db,
  orgId: string,
  journeyId: string,
  now: Date,
  limit = 500,
): Promise<number> {
  return db.withOrg(orgId, async (tx) => {
    const journey = await tx.journey.findUnique({ where: { id: journeyId } });
    if (!journey || journey.status !== "ON") return 0;
    let results: EnterResult[] = [];
    if (journey.trigger === "PAYMENT_DUE") results = await paymentDue(tx, journey, now, limit);
    else if (journey.trigger === "DEADLINE_DUE") {
      results = await deadlineDue(tx, journey, now, limit);
    } else if (journey.trigger === "NO_REPLY") results = await noReply(tx, journey, now, limit);
    else if (journey.trigger === "DEAL_STUCK") results = await dealStuck(tx, journey, now, limit);
    return results.filter((r) => r === "ENROLLED").length;
  });
}

type DeadlineRow = NonNullable<Awaited<ReturnType<TenantTx["deadline"]["findUnique"]>>>;

/**
 * One buyer instalment deadline into one PAYMENT_DUE journey, if it is open and falls due within
 * the journey's days. Keyed `deadline:<id>`, so the event handler and the time scan together
 * enter it exactly once, wherever the deadline came from (the booking's schedule or a confirmed
 * agreement).
 */
async function enterForDeadline(
  tx: TenantTx,
  journey: Journey,
  d: DeadlineRow,
  now: Date,
): Promise<EnterResult | null> {
  if (d.kind !== "INSTALMENT" || d.audience !== "BUYER" || !d.contactId || !d.dueDate) return null;
  if (!["UPCOMING", "DUE_SOON", "OVERDUE"].includes(d.status)) return null;
  const today = todayIn("Asia/Kolkata", now);
  const dueDate = d.dueDate.toISOString().slice(0, 10);
  if (dueDate < today || dueDate > addDays(today, config(journey).days ?? 7)) return null;
  const booking = d.bookingId
    ? await tx.booking.findUnique({
        where: { id: d.bookingId },
        include: { unit: { select: { unitNumber: true } } },
      })
    : null;
  // A cancelled booking's instalments are not reminded.
  if (booking && booking.status !== "ACTIVE") return null;
  const deal = d.dealId
    ? await tx.deal.findUnique({
        where: { id: d.dealId },
        select: { unit: { select: { unitNumber: true } } },
      })
    : null;
  const line = booking
    ? ((booking.paymentSchedule ?? []) as unknown as ScheduleLine[]).find(
        (l, i) => (l.position ?? i) === d.scheduleIndex,
      )
    : undefined;
  return enterJourney(tx, journey, {
    contactId: d.contactId,
    triggerKey: `deadline:${d.id}`,
    context: {
      deadlineId: d.id,
      bookingId: booking?.id,
      dealId: d.dealId ?? booking?.dealId,
      scheduleIndex: d.scheduleIndex ?? undefined,
      dueDate,
      values: {
        // The template renders these in the customer's language (money in paise, date).
        amount: (d.amountMinor ?? (line ? BigInt(line.amountMinor) : 0n)).toString(),
        due_date: dueDate,
        unit: booking?.unit.unitNumber ?? deal?.unit?.unitNumber ?? "",
      },
    },
    now,
  });
}

/**
 * A buyer instalment deadline was created (deadline.created): it enters every ON payment
 * reminders journey now if it is already due within the journey's days; later ones are entered
 * by the time scan when they reach the window. Safe to run twice.
 */
export async function enterPaymentReminders(
  tx: TenantTx,
  deadlineId: string,
  now: Date,
): Promise<number> {
  const d = await tx.deadline.findUnique({ where: { id: deadlineId } });
  if (!d) return 0;
  const journeys = await tx.journey.findMany({ where: { trigger: "PAYMENT_DUE", status: "ON" } });
  let entered = 0;
  for (const j of journeys) if ((await enterForDeadline(tx, j, d, now)) === "ENROLLED") entered++;
  return entered;
}

async function paymentDue(tx: TenantTx, journey: Journey, now: Date, limit: number) {
  const days = config(journey).days ?? 7;
  const today = todayIn("Asia/Kolkata", now);
  const target = addDays(today, days);
  // Buyer instalment deadlines are the one home for "what is due when" (Prompt 8): the
  // journey reads them, keyed by deadline, so one instalment is reminded once.
  const due = await tx.deadline.findMany({
    where: {
      kind: "INSTALMENT",
      audience: "BUYER",
      status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] },
      contactId: { not: null },
      // Due within the next N days (catches up if the worker was down on the exact day).
      dueDate: { gte: new Date(`${today}T00:00:00Z`), lte: new Date(`${target}T00:00:00Z`) },
    },
    orderBy: { dueDate: "asc" },
    take: 2_000,
  });
  const out: EnterResult[] = [];
  for (const d of due) {
    const r = await enterForDeadline(tx, journey, d, now);
    if (r) out.push(r);
    if (out.length >= limit) return out;
  }
  return out;
}

/**
 * One of the buyer's own deadlines into one DEADLINE_DUE journey, if it is open and falls due
 * within the journey's days. The buyer is the deadline's contact, else the deal's main contact.
 * Keyed `deadline:<id>`, so the event handler and the time scan enter it exactly once.
 */
async function enterForBuyerDeadline(
  tx: TenantTx,
  journey: Journey,
  d: DeadlineRow,
  now: Date,
): Promise<EnterResult | null> {
  if (!isBuyerDeadlineKind(d.kind) || !d.dueDate) return null;
  if (!["UPCOMING", "DUE_SOON", "OVERDUE"].includes(d.status)) return null;
  const today = todayIn("Asia/Kolkata", now);
  const dueDate = d.dueDate.toISOString().slice(0, 10);
  if (dueDate < today || dueDate > addDays(today, config(journey).days ?? 7)) return null;
  if (d.bookingId) {
    const booking = await tx.booking.findUnique({
      where: { id: d.bookingId },
      select: { status: true },
    });
    // A cancelled booking's deadlines are not reminded.
    if (booking && booking.status !== "ACTIVE") return null;
  }
  const contactId =
    d.contactId ??
    (d.dealId
      ? (
          await tx.dealContact.findFirst({
            where: { dealId: d.dealId },
            orderBy: [{ isMain: "desc" }, { createdAt: "asc" }],
            select: { contactId: true },
          })
        )?.contactId
      : null);
  if (!contactId) return null;
  // The sentence goes in the language the message will be written in (the hub's chain: the
  // buyer's language, then the company's, then English); the starters exist in en and hi.
  const contact = await tx.contact.findUnique({
    where: { id: contactId },
    select: { preferredLocale: true },
  });
  const org = await tx.organization.findUnique({
    where: { id: journey.organizationId },
    select: { defaultLocale: true },
  });
  const lang =
    languageChain(contact?.preferredLocale, org?.defaultLocale).find(
      (l) => l === "en" || l === "hi",
    ) ?? "en";
  return enterJourney(tx, journey, {
    contactId,
    triggerKey: `deadline:${d.id}`,
    context: {
      deadlineId: d.id,
      bookingId: d.bookingId ?? undefined,
      dealId: d.dealId ?? undefined,
      dueDate,
      values: { task: BUYER_DEADLINE_TASK[d.kind][lang], due_date: dueDate },
    },
    now,
  });
}

/**
 * A buyer deadline other than an instalment was created (deadline.created): it enters every ON
 * buyer deadline reminders journey now if it is already due within the journey's days; later
 * ones are entered by the time scan. Safe to run twice.
 */
export async function enterBuyerDeadlineReminders(
  tx: TenantTx,
  deadlineId: string,
  now: Date,
): Promise<number> {
  const d = await tx.deadline.findUnique({ where: { id: deadlineId } });
  if (!d || !isBuyerDeadlineKind(d.kind)) return 0;
  const journeys = await tx.journey.findMany({ where: { trigger: "DEADLINE_DUE", status: "ON" } });
  let entered = 0;
  for (const j of journeys) {
    if ((await enterForBuyerDeadline(tx, j, d, now)) === "ENROLLED") entered++;
  }
  return entered;
}

async function deadlineDue(tx: TenantTx, journey: Journey, now: Date, limit: number) {
  const days = config(journey).days ?? 7;
  const today = todayIn("Asia/Kolkata", now);
  const target = addDays(today, days);
  const due = await tx.deadline.findMany({
    where: {
      kind: { in: [...BUYER_DEADLINE_KINDS] },
      status: { in: ["UPCOMING", "DUE_SOON", "OVERDUE"] },
      dueDate: { gte: new Date(`${today}T00:00:00Z`), lte: new Date(`${target}T00:00:00Z`) },
    },
    orderBy: { dueDate: "asc" },
    take: 2_000,
  });
  const out: EnterResult[] = [];
  for (const d of due) {
    const r = await enterForBuyerDeadline(tx, journey, d, now);
    if (r) out.push(r);
    if (out.length >= limit) return out;
  }
  return out;
}

async function noReply(tx: TenantTx, journey: Journey, now: Date, limit: number) {
  const days = config(journey).days ?? 3;
  const olderThan = new Date(now.getTime() - days * 86_400_000);
  // Only messages that just crossed the line (one extra day), so old silences are not swept up.
  const notBefore = new Date(olderThan.getTime() - 86_400_000);
  const rows = await tx.$queryRaw<Array<{ contact_id: string; message_id: string }>>`
    SELECT last.contact_id, last.id AS message_id FROM (
      SELECT DISTINCT ON (m.contact_id) m.contact_id, m.id, m.created_at
        FROM messages m
       WHERE m.direction = 'OUTBOUND' AND m.recipient_type = 'CONTACT'
         AND m.status IN ('SENT', 'DELIVERED', 'READ')
       ORDER BY m.contact_id, m.created_at DESC
    ) last
    WHERE last.created_at < ${olderThan} AND last.created_at >= ${notBefore}
      AND NOT EXISTS (SELECT 1 FROM messages i WHERE i.contact_id = last.contact_id
                        AND i.direction = 'INBOUND' AND i.created_at > last.created_at)
      AND EXISTS (SELECT 1 FROM enquiries q WHERE q.contact_id = last.contact_id
                    AND q.status IN ('NEW', 'ACTIVE'))
    LIMIT ${limit}`;
  const out: EnterResult[] = [];
  for (const r of rows) {
    out.push(
      await enterJourney(tx, journey, {
        contactId: r.contact_id,
        triggerKey: `noreply:${r.message_id}`,
        context: {},
        now,
      }),
    );
  }
  return out;
}

async function dealStuck(tx: TenantTx, journey: Journey, now: Date, limit: number) {
  const cfg = config(journey);
  const days = cfg.days ?? 14;
  const olderThan = new Date(now.getTime() - days * 86_400_000);
  const rows = await tx.$queryRaw<
    Array<{ deal_id: string; stage_id: string; since: Date; contact_id: string | null }>
  >`
    SELECT d.id AS deal_id, d.stage_id,
           COALESCE((SELECT max(a.created_at) FROM activities a
                      WHERE a.deal_id = d.id AND a.type = 'STAGE_CHANGE'), d.created_at) AS since,
           (SELECT dc.contact_id FROM deal_contacts dc WHERE dc.deal_id = d.id
             ORDER BY dc.is_main DESC, dc.created_at LIMIT 1) AS contact_id
      FROM deals d JOIN pipeline_stages s ON s.id = d.stage_id
     WHERE s.type = 'OPEN'
     LIMIT 5000`;
  const out: EnterResult[] = [];
  for (const r of rows) {
    if (!r.contact_id || r.since >= olderThan) continue;
    if (cfg.stageId && r.stage_id !== cfg.stageId) continue;
    out.push(
      await enterJourney(tx, journey, {
        contactId: r.contact_id,
        triggerKey: `stuck:${r.deal_id}:${r.stage_id}:${r.since.toISOString().slice(0, 10)}`,
        context: { dealId: r.deal_id, stageId: r.stage_id },
        now,
      }),
    );
    if (out.length >= limit) break;
  }
  return out;
}
