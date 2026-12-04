import type { Prisma } from "@eigen/db";
import type { EventHandler } from "./types.ts";

/**
 * Sample handler: makes sure a company's creation is in its audit log.
 * Since Prompt 2 the audit entry is written together with the change (emitEvent), so
 * this normally finds it already there and does nothing: a safety net, and the
 * reference example of an idempotent handler. audit_events.source_event_id is unique
 * and duplicates are skipped, so running it any number of times leaves one row.
 */
export const auditOrganizationCreated: EventHandler<"organization.created"> = {
  name: "audit.organization-created",
  eventType: "organization.created",
  async handle({ tx, event, payload }) {
    await tx.auditEvent.createMany({
      data: {
        organizationId: payload.organizationId,
        actorUserId: payload.createdByUserId,
        action: "organization.created",
        entityType: "organization",
        entityId: payload.organizationId,
        metadata: { name: payload.name, slug: payload.slug } satisfies Prisma.InputJsonObject,
        sourceEventId: event.id,
      },
      skipDuplicates: true,
    });
  },
};
