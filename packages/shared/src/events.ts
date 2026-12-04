import { z } from "zod";

/**
 * Catalogue of domain events (rule 2: every change is announced).
 * Each event type has a Zod schema for its payload. Writers validate before
 * saving the outbox row; handlers validate again before acting.
 *
 * Naming: "<module>.<thing>.<past-tense-verb>" or "<thing>.<past-tense-verb>".
 */
export const EVENT_PAYLOAD_SCHEMAS = {
  "organization.created": z.object({
    organizationId: z.uuid(),
    name: z.string().min(1),
    slug: z.string().min(1),
    createdByUserId: z.uuid().nullable(),
  }),
} as const;

export type EventType = keyof typeof EVENT_PAYLOAD_SCHEMAS;
export type EventPayload<T extends EventType> = z.infer<(typeof EVENT_PAYLOAD_SCHEMAS)[T]>;

export const EVENT_TYPES = Object.keys(EVENT_PAYLOAD_SCHEMAS) as EventType[];

export function isEventType(value: string): value is EventType {
  return Object.hasOwn(EVENT_PAYLOAD_SCHEMAS, value);
}

export function parseEventPayload<T extends EventType>(type: T, payload: unknown): EventPayload<T> {
  return EVENT_PAYLOAD_SCHEMAS[type].parse(payload) as EventPayload<T>;
}

/** Outbox row states. PENDING -> QUEUED -> PROCESSED, or back to PENDING to retry, or FAILED. */
export const OUTBOX_STATUSES = ["PENDING", "QUEUED", "PROCESSED", "FAILED"] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];
