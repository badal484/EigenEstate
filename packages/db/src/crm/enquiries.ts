import type { EnquiryPurpose, LeadSource, Requirement } from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor } from "../outbox.ts";
import { CrmError } from "./errors.ts";
import { changeRequirement } from "./requirements.ts";

export interface NewEnquiry {
  contactId: string;
  purpose: EnquiryPurpose;
  /** False when the purpose is only a default (an automatic lead); see ADR 0076. */
  purposeConfirmed?: boolean;
  source: LeadSource;
  sourceDetail: string | null;
  ownerUserId: string | null;
  channelPartnerFirmId: string | null;
  requirement: Requirement;
  projectIds: string[];
  listingIds: string[];
}

/**
 * Creates an enquiry with its interests and (if given) its first requirement version.
 * Used by the API, the website form, partner registration and CSV imports.
 */
export async function createEnquiry(
  tx: TenantTx,
  orgId: string,
  input: NewEnquiry,
  actor: EventActor,
) {
  for (const id of input.projectIds) {
    if (!(await tx.project.findUnique({ where: { id } }))) throw new CrmError("NOT_FOUND");
  }
  for (const id of input.listingIds) {
    if (!(await tx.listing.findUnique({ where: { id } }))) throw new CrmError("NOT_FOUND");
  }
  const e = await tx.enquiry.create({
    data: {
      organizationId: orgId,
      contactId: input.contactId,
      purpose: input.purpose,
      purposeConfirmed: input.purposeConfirmed ?? true,
      source: input.source,
      sourceDetail: input.sourceDetail,
      ownerUserId: input.ownerUserId,
      channelPartnerFirmId: input.channelPartnerFirmId,
    },
  });
  if (input.projectIds.length || input.listingIds.length) {
    await tx.enquiryInterest.createMany({
      data: [
        ...input.projectIds.map((projectId) => ({
          organizationId: orgId,
          enquiryId: e.id,
          projectId,
        })),
        ...input.listingIds.map((listingId) => ({
          organizationId: orgId,
          enquiryId: e.id,
          listingId,
        })),
      ],
    });
  }
  await emitEvent(tx, {
    type: "enquiry.created",
    organizationId: orgId,
    payload: { enquiryId: e.id, contactId: input.contactId },
    actor,
  });
  if (Object.values(input.requirement).some((v) => v !== null && v !== undefined)) {
    await changeRequirement(
      tx,
      orgId,
      e.id,
      input.requirement,
      input.source === "IMPORT" ? "IMPORT" : "USER",
      actor,
    );
  }
  return e;
}
