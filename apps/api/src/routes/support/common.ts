import { ServiceDeskError, TicketError, type TenantTx } from "@eigen/db";
import {
  AppError,
  ErrorCode,
  hasPlatformPermission,
  type PlatformPermission,
  type PlatformStaffRole,
} from "@eigen/shared";
import type {
  ProactiveAlert,
  ServiceRequest,
  ServiceRequestMessage,
  Snag,
  SupportTicket,
} from "@prisma/client";
import { type Auth, requirePlatformAdmin } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import type { ApiRequest } from "../../http/types.ts";

/** TicketError / ServiceDeskError (from @eigen/db) → API error code. */
export function supportErrorToApp(err: unknown): never {
  if (err instanceof TicketError) {
    const code = {
      NOT_FOUND: ErrorCode.NOT_FOUND,
      TICKET_CLOSED: ErrorCode.TICKET_CLOSED,
      URGENT_NOT_ALLOWED: ErrorCode.URGENT_NOT_ALLOWED,
      ALREADY_RATED: ErrorCode.ALREADY_RATED,
      INVALID: ErrorCode.BAD_REQUEST,
    }[err.code];
    throw new AppError(code, { cause: err });
  }
  if (err instanceof ServiceDeskError) {
    const code = {
      NOT_FOUND: ErrorCode.NOT_FOUND,
      SNAGS_OPEN: ErrorCode.SNAGS_OPEN,
      INVALID: ErrorCode.BAD_REQUEST,
    }[err.code];
    throw new AppError(code, { cause: err });
  }
  throw err;
}

/** Runs fn and turns support errors into API errors. */
export async function supportCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    return supportErrorToApp(err);
  }
}

/**
 * Eigen Estate staff with the platform permission (staff roles: SUPER_ADMIN, SUPPORT_LEAD,
 * SUPPORT_AGENT, CONTENT_EDITOR). Anyone else gets "not found".
 */
export async function requireStaff(
  ctx: AppContext,
  req: ApiRequest,
  permission: PlatformPermission,
): Promise<Auth & { staffRole: PlatformStaffRole }> {
  const auth = requirePlatformAdmin(req);
  const rows = await ctx.db.withUser(
    auth.user.id,
    (tx) => tx.$queryRaw<Array<{ role: string | null }>>`SELECT app_platform_role() AS role`,
  );
  const role = (rows[0]?.role ?? null) as PlatformStaffRole | null;
  if (!hasPlatformPermission(role, permission)) throw new AppError(ErrorCode.NOT_FOUND);
  return Object.assign(auth, { staffRole: role! });
}

/** Writes a staff action to the platform audit log (the database checks the action name). */
export async function staffAudit(
  tx: TenantTx,
  action: string,
  orgId: string | null,
  metadata: Record<string, unknown> = {},
) {
  await tx.$executeRaw`SELECT support_staff_audit(${action}, ${orgId}::uuid, ${JSON.stringify(metadata)}::jsonb)`;
}

export const ticketSummary = (t: SupportTicket) => ({
  id: t.id,
  number: t.number,
  subject: t.subject,
  category: t.category,
  priority: t.priority,
  status: t.status,
  source: t.source,
  dueAt: ["NEW", "OPEN"].includes(t.status) ? (t.dueAt?.toISOString() ?? null) : null,
  breached: Boolean(t.breachedAt),
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

/** The full ticket. Internal notes are included only for staff (the database hides them too). */
export async function ticketDetail(tx: TenantTx, t: SupportTicket, staff: boolean) {
  const [messages, callbacks, access] = await Promise.all([
    tx.supportTicketMessage.findMany({
      where: { ticketId: t.id, ...(staff ? {} : { internal: false }) },
      orderBy: { createdAt: "asc" },
    }),
    tx.supportCallback.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: "asc" } }),
    tx.supportAccessRequest.findMany({ where: { ticketId: t.id }, orderBy: { createdAt: "asc" } }),
  ]);
  const authorIds = [...new Set(messages.map((m) => m.authorUserId).filter(Boolean))] as string[];
  const people = authorIds.length
    ? await tx.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
    : [];
  const name = new Map(people.map((p) => [p.id, p.name]));
  return {
    ...ticketSummary(t),
    messages: messages.map((m) => ({
      id: m.id,
      author: m.author,
      authorName:
        m.author === "STAFF" && !staff
          ? "Eigen Estate support"
          : m.authorUserId
            ? (name.get(m.authorUserId) ?? null)
            : null,
      internal: m.internal,
      liveChat: m.liveChat,
      body: m.body,
      createdAt: m.createdAt.toISOString(),
    })),
    diagnosis: t.diagnosis ?? null,
    requestIds: t.requestIds,
    csatScore: t.csatScore,
    callbacks: callbacks.map((c) => ({
      id: c.id,
      phone: c.phone,
      slotAt: c.slotAt?.toISOString() ?? null,
      status: c.status,
      outcome: c.outcome,
    })),
    accessRequests: access.map((a) => ({
      id: a.id,
      hours: a.hours,
      reason: a.reason,
      status: a.status,
      createdAt: a.createdAt.toISOString(),
    })),
  };
}

export const alertView = (a: ProactiveAlert) => ({
  id: a.id,
  kind: a.kind as never,
  severity: a.severity,
  facts: (a.facts ?? {}) as Record<string, unknown>,
  fixLink: a.fixLink,
  occurrences: a.occurrences,
  firstSeenAt: a.firstSeenAt.toISOString(),
  lastSeenAt: a.lastSeenAt.toISOString(),
});

export const serviceRow = (
  r: ServiceRequest,
  names: { contact: Map<string, string>; users: Map<string, string> },
) => ({
  id: r.id,
  reference: r.reference,
  category: r.category,
  priority: r.priority,
  status: r.status,
  source: r.source,
  subject: r.subject,
  contactId: r.contactId,
  contactName: names.contact.get(r.contactId) ?? "",
  assigneeUserId: r.assigneeUserId,
  assigneeName: r.assigneeUserId ? (names.users.get(r.assigneeUserId) ?? null) : null,
  dueAt: r.dueAt?.toISOString() ?? null,
  breached: Boolean(r.breachedAt),
  flagged: Boolean(r.flaggedAt),
  flagTerms: r.flagTerms,
  createdAt: r.createdAt.toISOString(),
});

export async function serviceNames(tx: TenantTx, rows: ServiceRequest[]) {
  const contactIds = [...new Set(rows.map((r) => r.contactId))];
  const userIds = [...new Set(rows.map((r) => r.assigneeUserId).filter(Boolean))] as string[];
  const [contacts, users] = await Promise.all([
    tx.contact.findMany({ where: { id: { in: contactIds } }, select: { id: true, name: true } }),
    userIds.length
      ? tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [],
  ]);
  return {
    contact: new Map(contacts.map((c) => [c.id, c.name])),
    users: new Map(users.map((u) => [u.id, u.name])),
  };
}

export const serviceMessageView = (
  m: ServiceRequestMessage,
  names: Map<string, string>,
  delivery: Map<string, string>,
) => ({
  id: m.id,
  author: m.author,
  authorName: m.authorUserId ? (names.get(m.authorUserId) ?? null) : null,
  internal: m.internal,
  body: m.body,
  documentId: m.documentId,
  deliveryStatus: m.notificationMessageId ? (delivery.get(m.notificationMessageId) ?? null) : null,
  createdAt: m.createdAt.toISOString(),
});

export const snagView = (s: Snag) => ({
  id: s.id,
  room: s.room,
  category: s.category,
  description: s.description,
  status: s.status,
  assigneeUserId: s.assigneeUserId,
  beforeDocumentIds: s.beforeDocumentIds,
  afterDocumentIds: s.afterDocumentIds,
  unitId: s.unitId,
  createdAt: s.createdAt.toISOString(),
});
