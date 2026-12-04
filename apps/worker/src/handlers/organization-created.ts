import type { Prisma } from "@eigen/db";
import type { EventHandler } from "./types.ts";

/**
 * Sample handler: records an audit entry when a company is created.
 * Idempotent: audit_events.source_event_id is unique, and duplicates are skipped,
 * so running it twice for the same event leaves exactly one audit row.
 */
export const auditOrganizationCreated: EventHandler<"organization.created"> = {
  name: "audit.organization-created",
  eventType: "organization.created",
  async handle({ tx, event, payload }) {
    await tx.auditEvent.createMany({
      data: {
        organizationId: event.organizationId,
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
