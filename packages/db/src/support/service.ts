/**
 * The buyers' service desk: requests with readable references, response targets in the
 * company's business hours, the thread, snags and the complaints register. Runs in the caller's
 * context: a person (withMember: record scope), the AI advisor (withAdvisor: only the verified
 * buyer's own requests) or the worker (withOrg). Buyer updates are sent by the worker from the
 * events, through the hub (purpose SERVICE, canContact, the buyer's language).
 */
import {
  addBusinessHours,
  type BusinessCalendar,
  businessHoursSchema,
  complaintFlags,
  DEFAULT_BUSINESS_HOURS,
  formatServiceReference,
  type ServiceCategory,
  servicePriority,
  serviceTargetHours,
  SNAG_DONE,
  type SnagStatusValue,
} from "@eigen/shared";
import type { ServiceRequest, ServiceRequestSource, ServiceAuthor, Snag } from "@prisma/client";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor } from "../outbox.ts";

export class ServiceDeskError extends Error {
  constructor(readonly code: "NOT_FOUND" | "SNAGS_OPEN" | "INVALID") {
    super(code);
  }
}

export async function serviceDeskSettings(tx: TenantTx, orgId: string) {
  const s = await tx.serviceDeskSettings.findUnique({ where: { organizationId: orgId } });
  if (!s) throw new ServiceDeskError("NOT_FOUND");
  return s;
}

export function serviceCalendar(s: {
  businessHours: unknown;
  holidays: string[];
}): BusinessCalendar {
  const hours = businessHoursSchema.safeParse(s.businessHours);
  return { ...(hours.success ? hours.data : DEFAULT_BUSINESS_HOURS), holidays: s.holidays };
}

/** Creates a request with the next reference; flags serious complaints at once. */
export async function createServiceRequest(
  tx: TenantTx,
  input: {
    orgId: string;
    contactId: string;
    category: ServiceCategory;
    subject: string;
    description?: string;
    source: ServiceRequestSource;
    dealId?: string | null;
    bookingId?: string | null;
    unitId?: string | null;
    createdByUserId?: string | null;
    advisorSessionId?: string | null;
    actor: EventActor;
    now?: Date;
  },
): Promise<ServiceRequest> {
  const now = input.now ?? new Date();
  const settings = await serviceDeskSettings(tx, input.orgId);
  const rows = await tx.$queryRaw<Array<{ number: number; prefix: string }>>`
    SELECT number, prefix FROM service_request_next_number()`;
  const next = rows[0];
  if (!next) throw new ServiceDeskError("NOT_FOUND");
  const flags = complaintFlags(`${input.subject}\n${input.description ?? ""}`);
  const due = addBusinessHours(
    serviceCalendar(settings),
    now,
    serviceTargetHours(input.category, settings.targets as Record<string, unknown>),
  );
  const request = await tx.serviceRequest.create({
    data: {
      organizationId: input.orgId,
      number: next.number,
      reference: formatServiceReference(next.prefix, next.number),
      contactId: input.contactId,
      dealId: input.dealId ?? null,
      bookingId: input.bookingId ?? null,
      unitId: input.unitId ?? null,
      category: input.category,
      priority: servicePriority(input.category, flags.length > 0),
      source: input.source,
      subject: input.subject.slice(0, 200),
      description: (input.description ?? "").slice(0, 10_000),
      dueAt: due,
      flaggedAt: flags.length ? now : null,
      flagTerms: flags,
      advisorSessionId: input.advisorSessionId ?? null,
      createdByUserId: input.createdByUserId ?? null,
      createdAt: now,
    },
  });
  if (input.description?.trim()) {
    await tx.serviceRequestMessage.create({
      data: {
        organizationId: input.orgId,
        requestId: request.id,
        author: input.source === "STAFF" ? "STAFF" : "BUYER",
        authorUserId: input.source === "STAFF" ? (input.createdByUserId ?? null) : null,
        body: input.description.slice(0, 10_000),
        internal: input.source === "STAFF",
        createdAt: now,
      },
    });
  }
  const entity = { type: "service_request", id: request.id };
  await emitEvent(tx, {
    type: "service_request.created",
    organizationId: input.orgId,
    payload: { requestId: request.id, category: input.category, source: input.source },
    actor: input.actor,
    entity,
  });
  if (flags.length) {
    await emitEvent(tx, {
      type: "complaint.flagged",
      organizationId: input.orgId,
      payload: { requestId: request.id, terms: flags },
      actor: input.actor,
      entity,
    });
  }
  return request;
}

/**
 * Adds to the thread. A staff reply (not internal) is the first response and goes to the buyer
 * (event); "waiting on you" asks the buyer for something. A buyer message reopens the request,
 * restarts the response clock and is checked for serious complaint words.
 */
export async function addServiceMessage(
  tx: TenantTx,
  input: {
    orgId: string;
    requestId: string;
    author: ServiceAuthor;
    body: string;
    authorUserId?: string | null;
    internal?: boolean;
    waitingOnBuyer?: boolean;
    documentId?: string | null;
    actor: EventActor;
    now?: Date;
  },
) {
  const now = input.now ?? new Date();
  const request = await tx.serviceRequest.findUnique({ where: { id: input.requestId } });
  if (!request) throw new ServiceDeskError("NOT_FOUND");
  const internal = input.author === "STAFF" ? Boolean(input.internal) : false;
  const message = await tx.serviceRequestMessage.create({
    data: {
      organizationId: input.orgId,
      requestId: request.id,
      author: input.author,
      authorUserId: input.authorUserId ?? null,
      internal,
      body: input.body.slice(0, 10_000),
      documentId: input.documentId ?? null,
      createdAt: now,
    },
  });
  const entity = { type: "service_request", id: request.id };
  if (input.author === "STAFF" && !internal) {
    await tx.serviceRequest.update({
      where: { id: request.id },
      data: {
        firstRespondedAt: request.firstRespondedAt ?? now,
        status: input.waitingOnBuyer ? "WAITING_ON_BUYER" : "OPEN",
        dueAt: null,
      },
    });
    await emitEvent(tx, {
      type: "service_request.updated",
      organizationId: input.orgId,
      payload: {
        requestId: request.id,
        kind: input.waitingOnBuyer ? "WAITING_ON_BUYER" : "REPLY",
        messageId: message.id,
      },
      actor: input.actor,
      entity,
    });
  } else if (input.author === "BUYER") {
    const settings = await serviceDeskSettings(tx, input.orgId);
    const flags = complaintFlags(input.body).filter((f) => !request.flagTerms.includes(f));
    const reopen = request.status === "WAITING_ON_BUYER" || request.status === "RESOLVED";
    await tx.serviceRequest.update({
      where: { id: request.id },
      data: {
        status: reopen ? "OPEN" : request.status,
        dueAt:
          request.dueAt ??
          addBusinessHours(
            serviceCalendar(settings),
            now,
            serviceTargetHours(request.category, settings.targets as Record<string, unknown>),
          ),
        ...(flags.length
          ? {
              flaggedAt: request.flaggedAt ?? now,
              flagTerms: [...request.flagTerms, ...flags],
              priority: "HIGH" as const,
            }
          : {}),
      },
    });
    await emitEvent(tx, {
      type: "service_request.updated",
      organizationId: input.orgId,
      payload: { requestId: request.id, kind: "BUYER_MESSAGE", messageId: message.id },
      actor: input.actor,
      entity,
    });
    if (flags.length) {
      await emitEvent(tx, {
        type: "complaint.flagged",
        organizationId: input.orgId,
        payload: { requestId: request.id, terms: flags },
        actor: input.actor,
        entity,
      });
    }
  }
  return message;
}

/** Status, priority or assignee changes by a person. RESOLVED asks the buyer for a rating. */
export async function updateServiceRequest(
  tx: TenantTx,
  input: {
    orgId: string;
    requestId: string;
    status?: "OPEN" | "WAITING_ON_BUYER" | "RESOLVED" | "CLOSED";
    priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
    assigneeUserId?: string | null;
    actor: EventActor;
    now?: Date;
  },
): Promise<ServiceRequest> {
  const now = input.now ?? new Date();
  const request = await tx.serviceRequest.findUnique({ where: { id: input.requestId } });
  if (!request) throw new ServiceDeskError("NOT_FOUND");
  if (input.status === "RESOLVED" || input.status === "CLOSED") {
    // Handover waits for snags when the company says so.
    if (request.category === "POSSESSION_AND_HANDOVER" && request.unitId) {
      if (await handoverBlockedBySnags(tx, input.orgId, request.unitId)) {
        throw new ServiceDeskError("SNAGS_OPEN");
      }
    }
  }
  const updated = await tx.serviceRequest.update({
    where: { id: request.id },
    data: {
      ...(input.status ? { status: input.status } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(input.assigneeUserId !== undefined ? { assigneeUserId: input.assigneeUserId } : {}),
      ...(input.status === "RESOLVED" ? { resolvedAt: now, dueAt: null } : {}),
      ...(input.status === "CLOSED" ? { closedAt: now, dueAt: null } : {}),
    },
  });
  const entity = { type: "service_request", id: request.id };
  if (input.status === "RESOLVED" && request.status !== "RESOLVED") {
    await emitEvent(tx, {
      type: "service_request.resolved",
      organizationId: input.orgId,
      payload: { requestId: request.id },
      actor: input.actor,
      entity,
    });
  } else if (input.status || input.assigneeUserId !== undefined) {
    await emitEvent(tx, {
      type: "service_request.updated",
      organizationId: input.orgId,
      payload: {
        requestId: request.id,
        kind: input.assigneeUserId !== undefined ? "ASSIGNED" : "STATUS",
        messageId: null,
      },
      actor: input.actor,
      entity,
    });
  }
  return updated;
}

/** A rating from the buyer (once). */
export async function rateServiceRequest(
  tx: TenantTx,
  input: { requestId: string; score: number; comment?: string | null },
): Promise<boolean> {
  if (!Number.isInteger(input.score) || input.score < 1 || input.score > 5)
    throw new ServiceDeskError("INVALID");
  const done = await tx.serviceRequest.updateMany({
    where: { id: input.requestId, csatScore: null, status: { in: ["RESOLVED", "CLOSED"] } },
    data: { csatScore: input.score, csatComment: input.comment ?? null },
  });
  return done.count === 1;
}

/** Breach check (worker): marks the request and announces it once. */
export async function markServiceBreach(
  tx: TenantTx,
  orgId: string,
  requestId: string,
  now = new Date(),
) {
  const marked = await tx.serviceRequest.updateMany({
    where: { id: requestId, breachedAt: null, status: { in: ["NEW", "OPEN"] }, dueAt: { lt: now } },
    data: { breachedAt: now },
  });
  if (marked.count === 0) return false;
  await emitEvent(tx, {
    type: "service_request.sla_breached",
    organizationId: orgId,
    payload: { requestId },
    actor: { type: "SYSTEM" },
    entity: { type: "service_request", id: requestId },
  });
  return true;
}

// ------------------------------------------------------------------ snags

export async function addSnag(
  tx: TenantTx,
  input: {
    orgId: string;
    requestId: string;
    room: string;
    category: string;
    description: string;
    unitId?: string | null;
    beforeDocumentIds?: string[];
    actor: EventActor;
  },
): Promise<Snag> {
  const request = await tx.serviceRequest.findUnique({ where: { id: input.requestId } });
  if (!request) throw new ServiceDeskError("NOT_FOUND");
  const snag = await tx.snag.create({
    data: {
      organizationId: input.orgId,
      requestId: request.id,
      unitId: input.unitId ?? request.unitId,
      room: input.room,
      category: input.category,
      description: input.description.slice(0, 2000),
      beforeDocumentIds: input.beforeDocumentIds ?? [],
      assigneeUserId: request.assigneeUserId,
    },
  });
  await emitEvent(tx, {
    type: "snag.reported",
    organizationId: input.orgId,
    payload: { snagId: snag.id, requestId: request.id },
    actor: input.actor,
    entity: { type: "snag", id: snag.id },
  });
  return snag;
}

export async function updateSnag(
  tx: TenantTx,
  input: {
    orgId: string;
    snagId: string;
    status?: SnagStatusValue;
    assigneeUserId?: string | null;
    afterDocumentIds?: string[];
    actor: EventActor;
    now?: Date;
  },
): Promise<Snag> {
  const now = input.now ?? new Date();
  const snag = await tx.snag.findUnique({ where: { id: input.snagId } });
  if (!snag) throw new ServiceDeskError("NOT_FOUND");
  const updated = await tx.snag.update({
    where: { id: snag.id },
    data: {
      ...(input.status ? { status: input.status } : {}),
      ...(input.assigneeUserId !== undefined ? { assigneeUserId: input.assigneeUserId } : {}),
      ...(input.afterDocumentIds ? { afterDocumentIds: input.afterDocumentIds } : {}),
      ...(input.status === "FIXED" ? { fixedAt: now } : {}),
      ...(input.status === "VERIFIED_BY_BUYER" ? { verifiedAt: now } : {}),
    },
  });
  if (input.status === "FIXED" && snag.status !== "FIXED") {
    await emitEvent(tx, {
      type: "snag.fixed",
      organizationId: input.orgId,
      payload: { snagId: snag.id, requestId: snag.requestId },
      actor: input.actor,
      entity: { type: "snag", id: snag.id },
    });
  }
  return updated;
}

/** True when the company blocks handover and the unit still has open snags. */
export async function handoverBlockedBySnags(
  tx: TenantTx,
  orgId: string,
  unitId: string,
): Promise<boolean> {
  const settings = await serviceDeskSettings(tx, orgId);
  if (!settings.blockHandoverOnSnags) return false;
  const open = await tx.snag.count({ where: { unitId, status: { notIn: [...SNAG_DONE] } } });
  return open > 0;
}
