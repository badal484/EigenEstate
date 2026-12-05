import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { type EventPayload, type EventType, eventScope, parseEventPayload } from "@eigen/shared";
import type { Db, TenantTx } from "./client.ts";

export interface EventActor {
  type: "USER" | "PLATFORM_ADMIN" | "SYSTEM" | "AI_ADVISOR";
  userId?: string | null;
  /** Display name at the time of the action (kept in the audit log). */
  label?: string | null;
}

export const SYSTEM_ACTOR: EventActor = { type: "SYSTEM" };

export interface EmitEventInput<T extends EventType> {
  type: T;
  payload: EventPayload<T>;
  /** Required for company events. */
  organizationId?: string | null;
  /** Required for personal events: the person the event is about. */
  userId?: string | null;
  actor?: EventActor;
  /** What the audit entry is about; defaults are derived from the event. */
  entity?: { type: string; id?: string | null };
  /** Extra, non-personal details for the audit entry. */
  metadata?: Record<string, unknown>;
  /** Same key twice = one event. Defaults to a fresh UUID. */
  idempotencyKey?: string;
  /** IP address for personal security entries (sign-in). */
  ip?: string | null;
}

/**
 * Sync rule 2: every change is announced.
 * Call with the SAME transaction (TenantTx) that makes the change: the outbox event
 * and its audit entry are saved together with the change, or not at all.
 * Returns the event id, or null if an event with the same idempotency key exists.
 */
export async function emitEvent<T extends EventType>(
  tx: TenantTx,
  event: EmitEventInput<T>,
): Promise<string | null> {
  const payload = parseEventPayload(event.type, event.payload);
  const scope = eventScope(event.type);
  const organizationId = scope === "organization" ? (event.organizationId ?? null) : null;
  const userId = scope === "user" ? (event.userId ?? null) : null;
  if (scope === "organization" && !organizationId) {
    throw new Error(`${event.type} is a company event: organizationId is required`);
  }
  if (scope === "user" && !userId) {
    throw new Error(`${event.type} is a personal event: userId is required`);
  }
  const id = randomUUID();
  const created = await tx.outboxEvent.createMany({
    data: {
      id,
      organizationId,
      userId,
      type: event.type,
      payload: payload as Prisma.InputJsonValue,
      idempotencyKey: event.idempotencyKey ?? id,
    },
    skipDuplicates: true,
  });
  if (created.count === 0) return null;

  const actor = event.actor ?? SYSTEM_ACTOR;
  const firstId = Object.entries(payload as Record<string, unknown>).find(
    ([k, v]) => k.endsWith("Id") && typeof v === "string",
  )?.[1] as string | undefined;
  // createMany: no RETURNING (the advisor may write audit rows but never read them).
  await tx.auditEvent.createMany({
    data: {
      organizationId,
      subjectUserId: userId,
      actorType: actor.type,
      actorUserId: actor.userId ?? null,
      actorLabel: actor.label ?? null,
      action: event.type,
      entityType: event.entity?.type ?? event.type.split(".")[0]!,
      entityId: event.entity ? (event.entity.id ?? null) : (firstId ?? null),
      metadata: {
        ...(event.metadata ?? {}),
        ...(event.ip ? { ip: event.ip } : {}),
      } as Prisma.InputJsonObject,
      sourceEventId: id,
    },
  });
  return id;
}

export interface ClaimedOutboxEvent {
  id: string;
  organizationId: string | null;
  userId: string | null;
  type: string;
}

/**
 * Claims ready events from all companies (marks them QUEUED). Goes through a
 * narrow database function; the app role cannot read other companies' outbox rows directly.
 */
export async function claimOutboxBatch(
  db: Db,
  options: { limit: number; requeueAfterMinutes: number },
): Promise<ClaimedOutboxEvent[]> {
  const rows = await db.prisma.$queryRaw<
    Array<{ id: string; organization_id: string | null; user_id: string | null; type: string }>
  >`SELECT * FROM outbox_claim_batch(${options.limit}::int, make_interval(mins => ${options.requeueAfterMinutes}::int))`;
  return rows.map((r) => ({
    id: r.id,
    organizationId: r.organization_id,
    userId: r.user_id,
    type: r.type,
  }));
}

export interface OutboxProblem {
  problem: "failed" | "stuck";
  eventId: string;
  organizationId: string | null;
  userId: string | null;
  type: string;
  attempts: number;
  lastError: string | null;
  since: Date;
}

export interface OutboxProblemReport {
  failedCount: number;
  stuckCount: number;
  samples: OutboxProblem[];
}

/** Reconciliation (sync rule 5): failed events, and events waiting too long. */
export async function outboxProblemReport(
  db: Db,
  options: { stuckAfterMinutes: number; sampleLimit?: number },
): Promise<OutboxProblemReport> {
  const rows = await db.prisma.$queryRaw<
    Array<{
      problem: "failed" | "stuck";
      event_id: string;
      organization_id: string | null;
      user_id: string | null;
      type: string;
      attempts: number;
      last_error: string | null;
      since: Date;
      total: bigint;
    }>
  >`SELECT * FROM outbox_problem_report(make_interval(mins => ${options.stuckAfterMinutes}::int), ${options.sampleLimit ?? 50}::int)`;
  const count = (p: string) => Number(rows.find((r) => r.problem === p)?.total ?? 0n);
  return {
    failedCount: count("failed"),
    stuckCount: count("stuck"),
    samples: rows.map((r) => ({
      problem: r.problem,
      eventId: r.event_id,
      organizationId: r.organization_id,
      userId: r.user_id,
      type: r.type,
      attempts: r.attempts,
      lastError: r.last_error,
      since: r.since,
    })),
  };
}

/** Exponential backoff for retries: 10s, 20s, 40s ... capped at 1 hour. */
export function retryDelayMs(attempt: number): number {
  return Math.min(10_000 * 2 ** Math.max(0, attempt - 1), 3_600_000);
}
