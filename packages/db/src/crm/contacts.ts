import { fieldsWithAadhaar, type LeadSource } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { grantConsentOnAdd } from "./consent.ts";
import { CrmError } from "./errors.ts";

/** Refuses Aadhaar-like numbers in any free text (names, notes, tags, details...). */
export function assertNoAadhaar(values: Record<string, unknown>): void {
  const fields = fieldsWithAadhaar(values);
  if (fields.length) throw new CrmError("AADHAAR_NOT_ALLOWED", { fields });
}

export interface ContactInput {
  name: string;
  phones: Array<{ e164: string; label?: string | null; isPrimary?: boolean }>;
  emails?: Array<{ email: string; label?: string | null; isPrimary?: boolean }>;
  types?: string[];
  tags?: string[];
  preferredLocale?: string;
  /** Who chose the language: a person (USER, default when a language is given), an import,
   *  the company default (DEFAULT) or the AI advisor. */
  preferredLocaleSource?: "USER" | "IMPORT" | "DEFAULT" | "AI_ADVISOR";
  city?: string | null;
  source?: LeadSource;
  sourceDetail?: string | null;
  ownerUserId?: string | null;
  channelPartnerFirmId?: string | null;
  notes?: string | null;
  isNri?: boolean;
  country?: string | null;
  /** False when the person adding said this contact did NOT agree (e.g. "no" in an upload's
   *  consent column): the company's "leads we add are consented" setting is not applied. */
  consentOnAdd?: boolean;
}

export interface DuplicateMatch {
  contactId: string;
  /** False when the existing contact belongs to someone the person cannot see. */
  visible: boolean;
  name: string | null;
}

/** A contact in this company that already has one of these phone numbers (unique per company). */
export async function findDuplicateContact(
  tx: TenantTx,
  phones: readonly string[],
): Promise<DuplicateMatch | null> {
  for (const e164 of phones) {
    const rows = await tx.$queryRaw<Array<{ id: string | null }>>`
      SELECT crm_contact_id_by_phone(${e164}) AS id`;
    const id = rows[0]?.id;
    if (!id) continue;
    const visible = await tx.contact.findUnique({ where: { id }, select: { name: true } });
    return { contactId: id, visible: !!visible, name: visible?.name ?? null };
  }
  return null;
}

/** Creates a contact after the duplicate and Aadhaar checks; announces contact.created. */
export async function createContact(
  tx: TenantTx,
  orgId: string,
  input: ContactInput,
  actor: EventActor,
) {
  assertNoAadhaar({
    name: input.name,
    notes: input.notes,
    sourceDetail: input.sourceDetail,
    tags: input.tags,
    city: input.city,
  });
  const phones = [...new Set(input.phones.map((p) => p.e164))];
  const dup = await findDuplicateContact(tx, phones);
  if (dup) throw new CrmError("DUPLICATE_CONTACT", dup);
  const contact = await tx.contact.create({
    data: {
      organizationId: orgId,
      name: input.name.trim(),
      types: input.types ?? [],
      tags: input.tags ?? [],
      preferredLocale: input.preferredLocale ?? "en",
      preferredLocaleSource:
        input.preferredLocaleSource ?? (input.preferredLocale ? "USER" : "DEFAULT"),
      city: input.city ?? null,
      source: input.source ?? "OTHER",
      sourceDetail: input.sourceDetail ?? null,
      ownerUserId: input.ownerUserId ?? null,
      channelPartnerFirmId: input.channelPartnerFirmId ?? null,
      notes: input.notes ?? null,
      isNri: input.isNri ?? false,
      country: input.country ?? null,
      createdByUserId: actor.userId ?? null,
    },
  });
  const anyPrimaryPhone = input.phones.some((p) => p.isPrimary);
  if (phones.length) {
    await tx.contactPhone.createMany({
      data: phones.map((e164, i) => {
        const p = input.phones.find((x) => x.e164 === e164)!;
        return {
          organizationId: orgId,
          contactId: contact.id,
          e164,
          label: p.label ?? null,
          isPrimary: anyPrimaryPhone ? !!p.isPrimary : i === 0,
        };
      }),
    });
  }
  const emails = [...new Set((input.emails ?? []).map((e) => e.email.trim().toLowerCase()))];
  if (emails.length) {
    await tx.contactEmail.createMany({
      data: emails.map((email, i) => ({
        organizationId: orgId,
        contactId: contact.id,
        email,
        isPrimary: i === 0,
      })),
    });
  }
  await emitEvent(tx, {
    type: "contact.created",
    organizationId: orgId,
    payload: { contactId: contact.id, source: contact.source },
    actor,
  });
  if (input.consentOnAdd !== false) {
    await grantConsentOnAdd(tx, orgId, contact.id, contact.source, actor);
  }
  return contact;
}

/**
 * Merges `mergeId` into `keepId`: phones, emails, enquiries, deals, activities, tasks, site
 * visits and listings move to the kept contact; consent history is copied (never edited) with
 * its original times; the merged contact stays as a "merged into" record for tracing.
 */
export async function mergeContacts(
  tx: TenantTx,
  orgId: string,
  keepId: string,
  mergeId: string,
  actor: EventActor,
) {
  if (keepId === mergeId) throw new CrmError("VALIDATION_FAILED");
  const [keep, merge] = await Promise.all([
    tx.contact.findUnique({ where: { id: keepId } }),
    tx.contact.findUnique({ where: { id: mergeId } }),
  ]);
  if (!keep || !merge) throw new CrmError("NOT_FOUND");
  if (keep.mergedIntoId || merge.mergedIntoId) throw new CrmError("CONTACT_MERGED");

  await tx.contactPhone.updateMany({
    where: { contactId: mergeId },
    data: { contactId: keepId, isPrimary: false },
  });
  await tx.contactEmail.updateMany({
    where: { contactId: mergeId },
    data: { contactId: keepId, isPrimary: false },
  });
  await tx.enquiry.updateMany({ where: { contactId: mergeId }, data: { contactId: keepId } });
  const keepDeals = new Set(
    (await tx.dealContact.findMany({ where: { contactId: keepId } })).map((d) => d.dealId),
  );
  for (const dc of await tx.dealContact.findMany({ where: { contactId: mergeId } })) {
    if (keepDeals.has(dc.dealId)) await tx.dealContact.delete({ where: { id: dc.id } });
    else await tx.dealContact.update({ where: { id: dc.id }, data: { contactId: keepId } });
  }
  await tx.activity.updateMany({ where: { contactId: mergeId }, data: { contactId: keepId } });
  await tx.crmTask.updateMany({ where: { contactId: mergeId }, data: { contactId: keepId } });
  await tx.siteVisit.updateMany({ where: { contactId: mergeId }, data: { contactId: keepId } });
  await tx.listing.updateMany({
    where: { ownerContactId: mergeId },
    data: { ownerContactId: keepId },
  });
  const consents = await tx.consentRecord.findMany({ where: { contactId: mergeId } });
  if (consents.length) {
    await tx.consentRecord.createMany({
      data: consents.map((c) => ({
        organizationId: orgId,
        contactId: keepId,
        channel: c.channel,
        purpose: c.purpose,
        status: c.status,
        recordedAt: c.recordedAt,
        source: c.source,
        evidence: `${c.evidence} [copied from merged contact ${mergeId}, record ${c.id}]`,
        recordedByUserId: c.recordedByUserId,
      })),
    });
  }
  await tx.contact.update({
    where: { id: keepId },
    data: {
      types: [...new Set([...keep.types, ...merge.types])],
      tags: [...new Set([...keep.tags, ...merge.tags])],
      city: keep.city ?? merge.city,
      notes: [keep.notes, merge.notes].filter(Boolean).join("\n\n") || null,
      country: keep.country ?? merge.country,
      isNri: keep.isNri || merge.isNri,
      optedOutAll: keep.optedOutAll || merge.optedOutAll,
      optedOutAt: keep.optedOutAt ?? merge.optedOutAt,
    },
  });
  await tx.contact.update({
    where: { id: mergeId },
    data: { mergedIntoId: keepId, mergedAt: new Date() },
  });
  await tx.activity.create({
    data: {
      organizationId: orgId,
      type: "SYSTEM",
      contactId: keepId,
      body: null,
      metadata: { action: "merged", mergedContactId: mergeId },
      actorUserId: actor.userId ?? null,
    },
  });
  await emitEvent(tx, {
    type: "contact.merged",
    organizationId: orgId,
    payload: { keptContactId: keepId, mergedContactId: mergeId },
    actor,
    entity: { type: "contact", id: keepId },
  });
}
