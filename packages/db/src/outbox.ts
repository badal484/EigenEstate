import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { type EventPayload, type EventType, parseEventPayload } from "@eigen/shared";
import type { Db, TenantTx } from "./client.ts";

/**
 * Sync rule 2: every change is announced.
 * Call emitEvent with the SAME transaction (TenantTx) that makes the change,
 * so the change and its announcement are saved together or not at all.
 */
export async function emitEvent<T extends EventType>(
  tx: TenantTx,
  event: {
    organizationId: string;
    type: T;
    payload: EventPayload<T>;
    /** Same key twice = one event. Defaults to a fresh UUID. */
    idempotencyKey?: string;
  },
): Promise<void> {
  const payload = parseEventPayload(event.type, event.payload);
  await tx.outboxEvent.createMany({
    data: {
      organizationId: event.organizationId,
      type: event.type,
      payload: payload as Prisma.InputJsonValue,
      idempotencyKey: event.idempotencyKey ?? randomUUID(),
    },
    skipDuplicates: true,
  });
}

export interface ClaimedOutboxEvent {
  id: string;
  organizationId: string;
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
    Array<{ id: string; organization_id: string; type: string }>
  >`SELECT * FROM outbox_claim_batch(${options.limit}::int, make_interval(mins => ${options.requeueAfterMinutes}::int))`;
  return rows.map((r) => ({ id: r.id, organizationId: r.organization_id, type: r.type }));
}

export interface OutboxProblem {
  problem: "failed" | "stuck";
  eventId: string;
  organizationId: string;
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
      organization_id: string;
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
