import {
  applyRequirementChange,
  type Requirement,
  requirementSchema,
  type RequirementSource,
} from "@eigen/shared";
import type { Prisma } from "@prisma/client";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { CrmError } from "./errors.ts";

/**
 * Changes an enquiry's requirement and keeps the full history (a new version each time).
 * USER and IMPORT changes apply as given. AI_ADVISOR changes may only add; any value that
 * disagrees with what is there becomes a suggestion for the owner (sync rule 4).
 */
export async function changeRequirement(
  tx: TenantTx,
  orgId: string,
  enquiryId: string,
  change: Requirement,
  source: RequirementSource,
  actor: EventActor,
) {
  const parsed = requirementSchema.parse(change);
  const enquiry = await tx.enquiry.findUnique({ where: { id: enquiryId } });
  if (!enquiry) throw new CrmError("NOT_FOUND");
  const current = requirementSchema.parse(enquiry.requirement ?? {});
  const result = applyRequirementChange(current, parsed, source);
  let version = enquiry.requirementVersion;
  if (result.changedFields.length) {
    version += 1;
    // Optimistic lock: fails if someone else saved a version in the meantime.
    const updated = await tx.enquiry.updateMany({
      where: { id: enquiryId, requirementVersion: enquiry.requirementVersion },
      data: {
        requirement: result.next as Prisma.InputJsonValue,
        requirementVersion: version,
      },
    });
    if (updated.count !== 1) throw new CrmError("VERSION_CONFLICT");
    await tx.enquiryRequirementVersion.create({
      data: {
        organizationId: orgId,
        enquiryId,
        version,
        requirement: result.next as Prisma.InputJsonValue,
        changedFields: result.changedFields,
        source,
        changedByUserId: source === "USER" ? (actor.userId ?? null) : null,
      },
    });
    await emitEvent(tx, {
      type: "enquiry.requirement_changed",
      organizationId: orgId,
      payload: { enquiryId, version, source, changedFields: result.changedFields },
      actor,
    });
  }
  const suggestionIds: string[] = [];
  for (const c of result.conflicts) {
    const pending = await tx.enquirySuggestion.findFirst({
      where: { enquiryId, field: c.field, status: "PENDING" },
    });
    if (pending && JSON.stringify(pending.suggestedValue) === JSON.stringify(c.suggested)) continue;
    const s = await tx.enquirySuggestion.create({
      data: {
        organizationId: orgId,
        enquiryId,
        field: c.field,
        currentValue: (c.current ?? null) as Prisma.InputJsonValue,
        suggestedValue: c.suggested as Prisma.InputJsonValue,
        source,
      },
    });
    suggestionIds.push(s.id);
    await emitEvent(tx, {
      type: "enquiry.suggestion_created",
      organizationId: orgId,
      payload: { enquiryId, suggestionId: s.id, field: c.field },
      actor,
    });
  }
  return { requirement: result.next, version, changedFields: result.changedFields, suggestionIds };
}

/** A person accepts or rejects a suggestion. Accepting applies it as the person's own change. */
export async function resolveSuggestion(
  tx: TenantTx,
  orgId: string,
  suggestionId: string,
  accept: boolean,
  actor: EventActor,
) {
  const s = await tx.enquirySuggestion.findUnique({ where: { id: suggestionId } });
  if (!s || s.status !== "PENDING") throw new CrmError("NOT_FOUND");
  if (accept) {
    await changeRequirement(
      tx,
      orgId,
      s.enquiryId,
      { [s.field]: s.suggestedValue } as Requirement,
      "USER",
      actor,
    );
  }
  await tx.enquirySuggestion.update({
    where: { id: s.id },
    data: {
      status: accept ? "ACCEPTED" : "REJECTED",
      resolvedByUserId: actor.userId ?? null,
      resolvedAt: new Date(),
    },
  });
  await emitEvent(tx, {
    type: "enquiry.suggestion_resolved",
    organizationId: orgId,
    payload: { enquiryId: s.enquiryId, suggestionId: s.id, accepted: accept },
    actor,
  });
}
