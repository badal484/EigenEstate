import { randomUUID } from "node:crypto";
import { DEFAULT_TIMEZONE, type Locale } from "@eigen/shared";
import type { Db } from "./client.ts";
import { emitEvent } from "./outbox.ts";

export interface CreateOrganizationInput {
  id?: string;
  name: string;
  slug: string;
  defaultLocale?: Locale;
  timezone?: string;
  owner: { id?: string; email: string; name: string; locale?: Locale };
}

/**
 * Creates a company with its first owner, and announces `organization.created`
 * in the same transaction.
 */
export async function createOrganizationWithOwner(db: Db, input: CreateOrganizationInput) {
  const orgId = input.id ?? randomUUID();
  const userId = input.owner.id ?? randomUUID();
  return db.withContext({ orgId, userId }, async (tx) => {
    const organization = await tx.organization.create({
      data: {
        id: orgId,
        name: input.name,
        slug: input.slug,
        defaultLocale: input.defaultLocale ?? "en",
        timezone: input.timezone ?? DEFAULT_TIMEZONE,
      },
    });
    const owner = await tx.user.create({
      data: {
        id: userId,
        email: input.owner.email.trim().toLowerCase(),
        name: input.owner.name,
        locale: input.owner.locale ?? input.defaultLocale ?? "en",
        status: "ACTIVE",
      },
    });
    await tx.membership.create({ data: { organizationId: orgId, userId, role: "OWNER" } });
    await emitEvent(tx, {
      organizationId: orgId,
      type: "organization.created",
      payload: {
        organizationId: orgId,
        name: organization.name,
        slug: organization.slug,
        createdByUserId: userId,
      },
      idempotencyKey: `organization.created:${orgId}`,
    });
    return { organization, owner };
  });
}
