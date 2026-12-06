/**
 * Support tickets from companies to Eigen Estate. Members create and reply in their company
 * (withMember); staff work in their own context (withUser: the database lets staff read every
 * ticket but none of the company's other data); the worker runs the clocks (withOrg).
 * Response targets come from the company's plan, counted in our business hours.
 */
import {
  addBusinessHours,
  type BusinessCalendar,
  businessHoursSchema,
  businessMinutesBetween,
  DEFAULT_BUSINESS_HOURS,
  inBusinessHours,
  type SupportPriorityLevel,
  ticketTargetHours,
} from "@eigen/shared";
import type {
  Prisma,
  SupportAuthor,
  SupportTicket,
  SupportTicketSource,
  SupportTicketStatus,
} from "@prisma/client";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor, SYSTEM_ACTOR } from "../outbox.ts";

export class TicketError extends Error {
  constructor(
    readonly code:
      "NOT_FOUND" | "TICKET_CLOSED" | "URGENT_NOT_ALLOWED" | "ALREADY_RATED" | "INVALID",
  ) {
    super(code);
  }
}

/** Categories where URGENT is allowed: outages, security problems or a blocked company. */
export const URGENT_CATEGORIES = new Set(["OUTAGE", "SECURITY", "BILLING", "ACCOUNT"]);

export async function supportSettings(tx: TenantTx) {
  return tx.platformSupportSettings.findUniqueOrThrow({ where: { id: 1 } });
}

export function supportCalendar(s: {
  businessHours: unknown;
  holidays: string[];
}): BusinessCalendar {
  const hours = businessHoursSchema.safeParse(s.businessHours);
  return { ...(hours.success ? hours.data : DEFAULT_BUSINESS_HOURS), holidays: s.holidays };
}

/** The plan code and its response targets, read in the company's context. */
async function planTargets(tx: TenantTx, orgId: string) {
  const account = await tx.billingAccount.findUnique({ where: { organizationId: orgId } });
  if (!account) return { code: null, targets: null };
  const plan = await tx.billingPlan.findUnique({ where: { id: account.planId } });
  return { code: plan?.code ?? null, targets: plan?.supportTargets ?? null };
}

export async function ticketDueAt(
  tx: TenantTx,
  input: { priority: SupportPriorityLevel; planTargets: unknown; from: Date },
): Promise<Date> {
  const cal = supportCalendar(await supportSettings(tx));
  return addBusinessHours(cal, input.from, ticketTargetHours(input.priority, input.planTargets));
}

export async function createTicket(
  tx: TenantTx,
  input: {
    orgId: string;
    subject: string;
    body: string;
    category: string;
    priority: SupportPriorityLevel;
    source: SupportTicketSource;
    requesterUserId: string | null;
    diagnosis?: Prisma.InputJsonValue | null;
    requestIds?: string[];
    proactiveAlertId?: string | null;
    actor: EventActor;
    now?: Date;
  },
): Promise<SupportTicket> {
  const now = input.now ?? new Date();
  if (input.priority === "URGENT" && !URGENT_CATEGORIES.has(input.category)) {
    throw new TicketError("URGENT_NOT_ALLOWED");
  }
  const plan = await planTargets(tx, input.orgId);
  const dueAt = await ticketDueAt(tx, {
    priority: input.priority,
    planTargets: plan.targets,
    from: now,
  });
  const ticket = await tx.supportTicket.create({
    data: {
      organizationId: input.orgId,
      subject: input.subject.slice(0, 200),
      category: input.category,
      priority: input.priority,
      source: input.source,
      requesterUserId: input.requesterUserId,
      watcherUserIds: input.requesterUserId ? [input.requesterUserId] : [],
      planCode: plan.code,
      diagnosis: input.diagnosis ?? undefined,
      requestIds: input.requestIds ?? [],
      proactiveAlertId: input.proactiveAlertId ?? null,
      dueAt,
      lastCustomerReplyAt: now,
      createdAt: now,
    },
  });
  await tx.supportTicketMessage.create({
    data: {
      organizationId: input.orgId,
      ticketId: ticket.id,
      author: input.source === "PROACTIVE" ? "SYSTEM" : "CUSTOMER",
      authorUserId: input.requesterUserId,
      body: input.body.slice(0, 10_000),
      createdAt: now,
    },
  });
  await emitEvent(tx, {
    type: "ticket.created",
    organizationId: input.orgId,
    payload: {
      ticketId: ticket.id,
      number: ticket.number,
      source: input.source,
      priority: input.priority,
    },
    actor: input.actor,
    entity: { type: "support_ticket", id: ticket.id },
  });
  return ticket;
}

/**
 * A message on a ticket. A customer reply reopens it and restarts our clock; a staff reply
 * (not an internal note) is our response: the ticket waits on the customer.
 */
export async function addTicketMessage(
  tx: TenantTx,
  input: {
    ticketId: string;
    author: SupportAuthor;
    authorUserId: string | null;
    body: string;
    internal?: boolean;
    liveChat?: boolean;
    actor: EventActor;
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  const ticket = await tx.supportTicket.findUnique({ where: { id: input.ticketId } });
  if (!ticket) throw new TicketError("NOT_FOUND");
  if (ticket.status === "CLOSED" || ticket.status === "MERGED")
    throw new TicketError("TICKET_CLOSED");
  const internal = input.author === "STAFF" && Boolean(input.internal);
  const message = await tx.supportTicketMessage.create({
    data: {
      organizationId: ticket.organizationId,
      ticketId: ticket.id,
      author: input.author,
      authorUserId: input.authorUserId,
      internal,
      liveChat: Boolean(input.liveChat),
      body: input.body.slice(0, 10_000),
      createdAt: now,
    },
  });
  if (internal) return message;
  let data: Prisma.SupportTicketUpdateInput;
  if (input.author === "STAFF") {
    data = {
      status: "WAITING_ON_CUSTOMER",
      firstRespondedAt: ticket.firstRespondedAt ?? now,
      lastStaffReplyAt: now,
      dueAt: null,
      warnedAt: null,
    };
  } else {
    const plan = await planTargets(tx, ticket.organizationId);
    data = {
      status: ticket.status === "NEW" ? "NEW" : "OPEN",
      lastCustomerReplyAt: now,
      resolvedAt: null,
      dueAt:
        ticket.dueAt ??
        (await ticketDueAt(tx, {
          priority: ticket.priority,
          planTargets: plan.targets,
          from: now,
        })),
    };
  }
  await tx.supportTicket.update({ where: { id: ticket.id }, data });
  await emitEvent(tx, {
    type: "ticket.replied",
    organizationId: ticket.organizationId,
    payload: { ticketId: ticket.id, messageId: message.id, author: input.author },
    actor: input.actor,
    entity: { type: "support_ticket", id: ticket.id },
  });
  return message;
}

export async function setTicketStatus(
  tx: TenantTx,
  input: {
    ticketId: string;
    status: Exclude<SupportTicketStatus, "MERGED">;
    actor: EventActor;
    now?: Date;
  },
): Promise<SupportTicket> {
  const now = input.now ?? new Date();
  const ticket = await tx.supportTicket.findUnique({ where: { id: input.ticketId } });
  if (!ticket) throw new TicketError("NOT_FOUND");
  if (ticket.status === input.status) return ticket;
  if (ticket.status === "MERGED") throw new TicketError("TICKET_CLOSED");
  const updated = await tx.supportTicket.update({
    where: { id: ticket.id },
    data: {
      status: input.status,
      ...(input.status === "RESOLVED" ? { resolvedAt: now, dueAt: null } : {}),
      ...(input.status === "CLOSED" ? { closedAt: now, dueAt: null } : {}),
      ...(input.status === "WAITING_ON_CUSTOMER" ? { dueAt: null } : {}),
    },
  });
  await emitEvent(tx, {
    type: "ticket.status_changed",
    organizationId: ticket.organizationId,
    payload: { ticketId: ticket.id, from: ticket.status, to: input.status },
    actor: input.actor,
    entity: { type: "support_ticket", id: ticket.id },
  });
  return updated;
}

export async function rateTicket(
  tx: TenantTx,
  input: { ticketId: string; score: number; comment?: string | null },
): Promise<void> {
  if (!Number.isInteger(input.score) || input.score < 1 || input.score > 5)
    throw new TicketError("INVALID");
  const done = await tx.supportTicket.updateMany({
    where: { id: input.ticketId, csatScore: null, status: { in: ["RESOLVED", "CLOSED"] } },
    data: { csatScore: input.score, csatComment: input.comment ?? null },
  });
  if (done.count === 0) {
    const t = await tx.supportTicket.findUnique({ where: { id: input.ticketId } });
    if (!t) throw new TicketError("NOT_FOUND");
    throw new TicketError(t.csatScore ? "ALREADY_RATED" : "INVALID");
  }
}

/** Staff merge a duplicate into another ticket of the same company. */
export async function mergeTicket(
  tx: TenantTx,
  input: { fromId: string; intoId: string; staffUserId: string; now?: Date },
) {
  const now = input.now ?? new Date();
  const [from, into] = await Promise.all([
    tx.supportTicket.findUnique({ where: { id: input.fromId } }),
    tx.supportTicket.findUnique({ where: { id: input.intoId } }),
  ]);
  if (!from || !into || from.id === into.id || from.organizationId !== into.organizationId) {
    throw new TicketError("INVALID");
  }
  await tx.supportTicket.update({
    where: { id: from.id },
    data: { status: "MERGED", mergedIntoId: into.id, closedAt: now, dueAt: null },
  });
  await tx.supportTicket.update({
    where: { id: into.id },
    data: {
      watcherUserIds: [...new Set([...into.watcherUserIds, ...from.watcherUserIds])],
      requestIds: [...new Set([...into.requestIds, ...from.requestIds])],
    },
  });
  await tx.supportTicketMessage.create({
    data: {
      organizationId: into.organizationId,
      ticketId: into.id,
      author: "SYSTEM",
      authorUserId: input.staffUserId,
      body: `Ticket #${from.number} was merged into this ticket: ${from.subject}`,
      createdAt: now,
    },
  });
  await emitEvent(tx, {
    type: "ticket.status_changed",
    organizationId: from.organizationId,
    payload: { ticketId: from.id, from: from.status, to: "MERGED" },
    actor: { type: "USER", userId: input.staffUserId },
    entity: { type: "support_ticket", id: from.id },
  });
}

/**
 * The ticket clocks (worker, company context): a warning an hour before the promised time,
 * a breach after it (each once), and auto-close after the quiet days.
 */
export async function runTicketClock(
  tx: TenantTx,
  input: { ticketId: string; now?: Date },
): Promise<"WARNED" | "BREACHED" | "CLOSED" | null> {
  const now = input.now ?? new Date();
  const settings = await supportSettings(tx);
  const ticket = await tx.supportTicket.findUnique({ where: { id: input.ticketId } });
  if (!ticket) return null;
  const quietSince = new Date(now.getTime() - settings.autoCloseDays * 86_400_000);
  if (
    (ticket.status === "RESOLVED" && ticket.resolvedAt && ticket.resolvedAt < quietSince) ||
    (ticket.status === "WAITING_ON_CUSTOMER" &&
      ticket.lastStaffReplyAt &&
      ticket.lastStaffReplyAt < quietSince)
  ) {
    await setTicketStatus(tx, { ticketId: ticket.id, status: "CLOSED", actor: SYSTEM_ACTOR, now });
    return "CLOSED";
  }
  if (!ticket.dueAt || ticket.breachedAt || !["NEW", "OPEN"].includes(ticket.status)) return null;
  const level =
    ticket.dueAt <= now
      ? "BREACHED"
      : ticket.dueAt.getTime() - now.getTime() <= 3_600_000
        ? "WARNING"
        : null;
  if (!level || (level === "WARNING" && ticket.warnedAt)) return null;
  await tx.supportTicket.update({
    where: { id: ticket.id },
    data: level === "BREACHED" ? { breachedAt: now } : { warnedAt: now },
  });
  await emitEvent(tx, {
    type: "ticket.sla_breached",
    organizationId: ticket.organizationId,
    payload: { ticketId: ticket.id, level },
    actor: SYSTEM_ACTOR,
    entity: { type: "support_ticket", id: ticket.id },
    idempotencyKey: `ticket.sla:${ticket.id}:${level}`,
  });
  return level === "BREACHED" ? "BREACHED" : "WARNED";
}

/** Business minutes left before the promised time (negative: late). */
export function minutesLeft(
  cal: BusinessCalendar,
  dueAt: Date | null,
  now = new Date(),
): number | null {
  if (!dueAt) return null;
  return dueAt >= now
    ? businessMinutesBetween(cal, now, dueAt)
    : -businessMinutesBetween(cal, dueAt, now);
}

/** Live chat is open during business hours when someone is available (seen in the last 2 minutes). */
export async function supportPresence(tx: TenantTx, now = new Date()) {
  const settings = await supportSettings(tx);
  const cal = supportCalendar(settings);
  const open = inBusinessHours(cal, now);
  const rows = await tx.$queryRaw<Array<{ available: boolean }>>`
    SELECT support_staff_available(${new Date(now.getTime() - 120_000)}) AS available`;
  return {
    inBusinessHours: open,
    staffAvailable: open && Boolean(rows[0]?.available),
    nextOpenAt: open ? null : addBusinessHours(cal, now, 0),
  };
}
