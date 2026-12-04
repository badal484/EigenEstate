import { randomUUID } from "node:crypto";
import {
  DEFAULT_PIPELINE,
  DEFAULT_TIMEZONE,
  type Locale,
  type OrganizationType,
  type OnboardingStep,
} from "@eigen/shared";
import type { Db } from "./client.ts";
import { emitEvent, type EventActor } from "./outbox.ts";

/** URL-friendly, unique-enough company slug: "Asha Realty" -> "asha-realty-3f9a1c". */
export function makeSlug(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "company"}-${randomUUID().slice(0, 6)}`;
}

export interface CompanyProfileInput {
  name: string;
  type?: OrganizationType;
  city?: string | null;
  state?: string | null;
  reraNumber?: string | null;
  gstin?: string | null;
  pan?: string | null;
  defaultLocale?: Locale;
  languages?: Locale[];
}

/**
 * Creates a company for an existing (verified) person, who becomes its OWNER, and
 * announces `organization.created` in the same transaction. Runs as a trusted system
 * step because the person is not a member until this transaction commits.
 */
export async function createOrganizationForUser(
  db: Db,
  input: CompanyProfileInput & {
    id?: string;
    slug?: string;
    ownerUserId: string;
    actor?: EventActor;
    onboardingStep?: OnboardingStep;
  },
) {
  const orgId = input.id ?? randomUUID();
  return db.withContext({ actor: "system", orgId, userId: input.ownerUserId }, async (tx) => {
    const organization = await tx.organization.create({
      data: {
        id: orgId,
        name: input.name,
        slug: input.slug ?? makeSlug(input.name),
        type: input.type ?? "OTHER",
        city: input.city ?? null,
        state: input.state ?? null,
        reraNumber: input.reraNumber ?? null,
        gstin: input.gstin ?? null,
        pan: input.pan ?? null,
        defaultLocale: input.defaultLocale ?? "en",
        languages: input.languages ?? [input.defaultLocale ?? "en"],
        timezone: DEFAULT_TIMEZONE,
        onboardingStep: input.onboardingStep ?? "DONE",
      },
    });
    const membership = await tx.membership.create({
      data: { organizationId: orgId, userId: input.ownerUserId, role: "OWNER" },
    });
    // CRM defaults: contact rules and the default sales pipeline.
    await tx.crmSettings.create({ data: { organizationId: orgId } });
    await tx.pipelineStage.createMany({
      data: DEFAULT_PIPELINE.map((s, i) => ({
        organizationId: orgId,
        key: s.key,
        type: s.type,
        position: i + 1,
        probability: s.probability,
      })),
    });
    await emitEvent(tx, {
      organizationId: orgId,
      type: "organization.created",
      payload: {
        organizationId: orgId,
        name: organization.name,
        slug: organization.slug,
        createdByUserId: input.ownerUserId,
      },
      actor: input.actor ?? { type: "SYSTEM" },
      idempotencyKey: `organization.created:${orgId}`,
    });
    return { organization, membership };
  });
}

/** Creates a verified person (no password) as a system step. Used by seed and tests. */
export async function createUser(
  db: Db,
  input: {
    id?: string;
    email: string;
    name: string;
    locale?: Locale;
    passwordHash?: string | null;
    verified?: boolean;
  },
) {
  const userId = input.id ?? randomUUID();
  return db.withContext({ actor: "system", userId }, (tx) =>
    tx.user.create({
      data: {
        id: userId,
        email: input.email.trim().toLowerCase(),
        name: input.name,
        locale: input.locale ?? "en",
        status: "ACTIVE",
        passwordHash: input.passwordHash ?? null,
        emailVerifiedAt: input.verified === false ? null : new Date(),
      },
    }),
  );
}

export interface CreateOrganizationInput extends CompanyProfileInput {
  id?: string;
  slug: string;
  owner: {
    id?: string;
    email: string;
    name: string;
    locale?: Locale;
    passwordHash?: string | null;
  };
}

/** Creates a person and a company they own. Used by seed and tests. */
export async function createOrganizationWithOwner(db: Db, input: CreateOrganizationInput) {
  const owner = await createUser(db, {
    ...input.owner,
    locale: input.owner.locale ?? input.defaultLocale ?? "en",
  });
  const { organization } = await createOrganizationForUser(db, {
    ...input,
    ownerUserId: owner.id,
  });
  return { organization, owner };
}
