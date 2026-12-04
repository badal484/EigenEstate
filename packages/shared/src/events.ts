import { z } from "zod";
import { MEMBERSHIP_ROLES } from "./roles.ts";

/**
 * Catalogue of domain events (rule 2: every change is announced).
 * Each event type has a Zod schema for its payload. Writers validate before
 * saving the outbox row; handlers validate again before acting.
 *
 * Payloads carry ids, not personal data: handlers look details up when they run.
 *
 * Scope:
 *  - "organization" events belong to one company (organization_id set).
 *  - "user" events belong to one person and no company (login, password, two-step).
 */
const id = z.uuid();
const role = z.enum(MEMBERSHIP_ROLES);

export const EVENT_DEFINITIONS = {
  // --- people (user scope) ---
  "user.signed_up": { scope: "user", payload: z.object({ userId: id }) },
  "user.verification_requested": { scope: "user", payload: z.object({ userId: id }) },
  "user.email_verified": { scope: "user", payload: z.object({ userId: id }) },
  "user.password_reset_requested": { scope: "user", payload: z.object({ userId: id }) },
  "user.password_reset": { scope: "user", payload: z.object({ userId: id }) },
  "user.password_changed": { scope: "user", payload: z.object({ userId: id }) },
  "auth.login_succeeded": {
    scope: "user",
    payload: z.object({ userId: id, sessionId: id, newDevice: z.boolean() }),
  },
  "auth.login_failed": {
    scope: "user",
    payload: z.object({
      userId: id,
      reason: z.enum(["BAD_PASSWORD", "LOCKED", "DISABLED", "BAD_TWO_STEP_CODE"]),
    }),
  },
  "auth.locked": { scope: "user", payload: z.object({ userId: id, until: z.iso.datetime() }) },
  "session.revoked": {
    scope: "user",
    payload: z.object({
      userId: id,
      sessionId: id.nullable(),
      scope: z.enum(["ONE", "OTHERS", "ALL"]),
      reason: z.enum(["USER", "PASSWORD_RESET", "PASSWORD_CHANGED", "LOGOUT"]),
    }),
  },
  "mfa.enabled": { scope: "user", payload: z.object({ userId: id }) },
  "mfa.disabled": { scope: "user", payload: z.object({ userId: id }) },

  // --- companies (organization scope) ---
  "organization.created": {
    scope: "organization",
    payload: z.object({
      organizationId: id,
      name: z.string().min(1),
      slug: z.string().min(1),
      createdByUserId: id.nullable(),
    }),
  },
  "organization.updated": {
    scope: "organization",
    payload: z.object({ organizationId: id, changedFields: z.array(z.string()) }),
  },
  "organization.suspended": {
    scope: "organization",
    payload: z.object({ organizationId: id, reason: z.string().max(500).nullable() }),
  },
  "organization.reactivated": { scope: "organization", payload: z.object({ organizationId: id }) },
  "member.invited": { scope: "organization", payload: z.object({ invitationId: id, role }) },
  "member.invite_resent": { scope: "organization", payload: z.object({ invitationId: id }) },
  "member.invite_revoked": { scope: "organization", payload: z.object({ invitationId: id }) },
  "member.joined": {
    scope: "organization",
    payload: z.object({ membershipId: id, userId: id, role, invitationId: id.nullable() }),
  },
  "member.role_changed": {
    scope: "organization",
    payload: z.object({ membershipId: id, userId: id, fromRole: role, toRole: role }),
  },
  "member.deactivated": {
    scope: "organization",
    payload: z.object({ membershipId: id, userId: id }),
  },
  "member.reactivated": {
    scope: "organization",
    payload: z.object({ membershipId: id, userId: id }),
  },
  "member.removed": { scope: "organization", payload: z.object({ membershipId: id, userId: id }) },
  "ownership.transferred": {
    scope: "organization",
    payload: z.object({ fromUserId: id, toUserId: id }),
  },
  "support_access.granted": {
    scope: "organization",
    payload: z.object({ grantId: id, expiresAt: z.iso.datetime() }),
  },
  "support_access.revoked": { scope: "organization", payload: z.object({ grantId: id }) },
  "privacy.request_created": {
    scope: "organization",
    payload: z.object({ requestId: id, type: z.enum(["EXPORT", "DELETION"]) }),
  },
} as const satisfies Record<string, { scope: "user" | "organization"; payload: z.ZodType }>;

type Defs = typeof EVENT_DEFINITIONS;
export type EventType = keyof Defs;
export type EventPayload<T extends EventType> = z.infer<Defs[T]["payload"]>;
export type EventScope = "user" | "organization";
export type UserEventType = {
  [K in EventType]: Defs[K]["scope"] extends "user" ? K : never;
}[EventType];
export type OrganizationEventType = Exclude<EventType, UserEventType>;

export const EVENT_TYPES = Object.keys(EVENT_DEFINITIONS) as EventType[];

/** Kept for compatibility: payload schemas by type. */
export const EVENT_PAYLOAD_SCHEMAS = Object.fromEntries(
  EVENT_TYPES.map((t) => [t, EVENT_DEFINITIONS[t].payload]),
) as { [K in EventType]: Defs[K]["payload"] };

export function isEventType(value: string): value is EventType {
  return Object.hasOwn(EVENT_DEFINITIONS, value);
}

export function eventScope(type: EventType): EventScope {
  return EVENT_DEFINITIONS[type].scope;
}

export function parseEventPayload<T extends EventType>(type: T, payload: unknown): EventPayload<T> {
  return EVENT_DEFINITIONS[type].payload.parse(payload) as EventPayload<T>;
}

/** Outbox row states. PENDING -> QUEUED -> PROCESSED, or back to PENDING to retry, or FAILED. */
export const OUTBOX_STATUSES = ["PENDING", "QUEUED", "PROCESSED", "FAILED"] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];
