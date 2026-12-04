import { type Db, retryDelayMs, type TenantTx } from "@eigen/db";
import { isEventType, parseEventPayload, redactString } from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import type { HandlerRegistry } from "../handlers/index.ts";

export type ProcessResult = "processed" | "skipped" | "retry" | "failed";

/** Which outbox row to process: company events have organizationId, personal ones userId. */
export interface EventRef {
  eventId: string;
  organizationId?: string | null;
  userId?: string | null;
}

/** Company events run in the company's system context; personal events in the person's. */
export function withEventContext<T>(
  db: Db,
  ref: EventRef,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  if (ref.organizationId) return db.withOrg(ref.organizationId, fn);
  if (ref.userId) return db.withContext({ actor: "system", userId: ref.userId }, fn);
  throw new Error(`Outbox event ${ref.eventId} has neither a company nor a person`);
}

/**
 * Runs all handlers for one outbox event, inside the event's company context.
 * Handlers and the PROCESSED mark are committed in one transaction. On error
 * the transaction is rolled back and the event is scheduled for a retry with
 * backoff, or marked FAILED after `maxAttempts`.
 */
export async function processOutboxEvent(
  deps: { db: Db; registry: HandlerRegistry; logger: Logger; maxAttempts: number },
  ref: EventRef,
): Promise<ProcessResult> {
  const { db, registry, logger } = deps;
  const log = logger.child({ eventId: ref.eventId, organizationId: ref.organizationId });
  try {
    return await withEventContext(db, ref, async (tx) => {
      const [event] = await tx.$queryRaw<
        Array<{
          id: string;
          type: string;
          payload: unknown;
          status: string;
          attempts: number;
          created_at: Date;
        }>
      >`SELECT id, type, payload, status, attempts, created_at FROM outbox_events
         WHERE id = ${ref.eventId}::uuid FOR UPDATE`;
      if (!event || event.status === "PROCESSED" || event.status === "FAILED") {
        log.debug({ status: event?.status ?? "missing" }, "outbox event skipped");
        return "skipped";
      }
      if (!isEventType(event.type)) throw new Error(`Unknown event type "${event.type}"`);
      const payload = parseEventPayload(event.type, event.payload);
      const info = {
        id: event.id,
        organizationId: ref.organizationId ?? null,
        userId: ref.userId ?? null,
        type: event.type,
        attempts: event.attempts,
        createdAt: event.created_at,
      };
      for (const handler of registry.handlersFor(event.type)) {
        await handler.handle({
          tx,
          event: info,
          payload,
          logger: log.child({ handler: handler.name }),
        });
      }
      await tx.outboxEvent.update({
        where: { id: event.id },
        data: { status: "PROCESSED", processedAt: new Date(), lastError: null },
      });
      log.info({ type: event.type }, "outbox event processed");
      return "processed";
    });
  } catch (error) {
    return recordFailure(deps, ref, error, log);
  }
}

async function recordFailure(
  deps: { db: Db; maxAttempts: number },
  ref: EventRef,
  error: unknown,
  log: Logger,
): Promise<ProcessResult> {
  const message = redactString(error instanceof Error ? error.message : String(error)).slice(
    0,
    2000,
  );
  return withEventContext(deps.db, ref, async (tx) => {
    const event = await tx.outboxEvent.findUnique({ where: { id: ref.eventId } });
    if (!event) return "skipped";
    const attempts = event.attempts + 1;
    const failed = attempts >= deps.maxAttempts;
    await tx.outboxEvent.update({
      where: { id: event.id },
      data: {
        attempts,
        lastError: message,
        status: failed ? "FAILED" : "PENDING",
        availableAt: new Date(Date.now() + retryDelayMs(attempts)),
      },
    });
    if (failed) log.error({ attempts, err: error }, "outbox event FAILED (retry limit reached)");
    else log.warn({ attempts, err: error }, "outbox event failed; will retry");
    return failed ? "failed" : "retry";
  });
}
