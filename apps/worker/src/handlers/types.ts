import type { TenantTx } from "@eigen/db";
import type { EventPayload, EventType } from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";

export interface OutboxEventInfo {
  id: string;
  /** Set for company events. */
  organizationId: string | null;
  /** Set for personal events. */
  userId: string | null;
  type: string;
  attempts: number;
  createdAt: Date;
}

export interface HandlerContext<T extends EventType> {
  /** Transaction scoped to the event's company or person (Row-Level Security applies). */
  tx: TenantTx;
  event: OutboxEventInfo;
  payload: EventPayload<T>;
  logger: Logger;
}

/**
 * An event handler. MUST be idempotent: running it twice for the same event
 * must do no harm (e.g. write with a unique key and skip duplicates).
 */
export interface EventHandler<T extends EventType = EventType> {
  /** Unique, stable name used in logs, e.g. "audit.organization-created". */
  name: string;
  eventType: T;
  handle(ctx: HandlerContext<T>): Promise<void>;
}

export class HandlerRegistry {
  private readonly byType = new Map<string, EventHandler[]>();

  register<T extends EventType>(handler: EventHandler<T>): this {
    const list = this.byType.get(handler.eventType) ?? [];
    if (list.some((h) => h.name === handler.name)) {
      throw new Error(`Handler "${handler.name}" is already registered`);
    }
    list.push(handler as unknown as EventHandler);
    this.byType.set(handler.eventType, list);
    return this;
  }

  handlersFor(type: string): readonly EventHandler[] {
    return this.byType.get(type) ?? [];
  }
}
