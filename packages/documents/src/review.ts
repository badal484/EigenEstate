import { emitEvent, type TenantTx } from "@eigen/db";
import { isCalendarDate, quoteOnPage } from "@eigen/shared";
import type { ExtractedField, Prisma } from "@prisma/client";
import { refreshBrokerage, setBrokerage } from "./brokerage.ts";
import { consistencyChecks } from "./checks.ts";
import { applyConfirmedField } from "./deadlines.ts";
import { activity } from "./pipeline.ts";

export type ReviewAction =
  | { action: "ACCEPT" }
  | { action: "EDIT"; value: unknown; note?: string }
  | { action: "REJECT"; note?: string };

export class ReviewError extends Error {
  constructor(
    public readonly code:
      "FIELD_NOT_FOUND" | "FIELD_ALREADY_REVIEWED" | "INVALID_VALUE" | "QUOTE_NOT_FOUND",
  ) {
    super(code);
  }
}

/** A person's value for a field, checked against its type (dates as YYYY-MM-DD, money in paise). */
export function checkEditedValue(
  valueType: string,
  value: unknown,
): { value: Prisma.InputJsonValue; display: string } {
  const bad = () => {
    throw new ReviewError("INVALID_VALUE");
  };
  switch (valueType) {
    case "DATE":
      if (typeof value !== "string" || !isCalendarDate(value)) bad();
      return { value: value as string, display: value as string };
    case "MONEY":
      if (typeof value !== "string" || !/^\d{1,15}$/.test(value)) bad();
      return {
        value: value as string,
        display: `₹${(Number(value) / 100).toLocaleString("en-IN")}`,
      };
    case "PERCENT":
    case "MONTHS":
    case "DAYS":
    case "NUMBER":
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000)
        bad();
      return {
        value: value as number,
        display: valueType === "PERCENT" ? `${(value as number) / 100}%` : String(value),
      };
    default:
      if (typeof value === "string" && value.trim().length > 0 && value.length <= 2000)
        return { value: value.trim(), display: value.trim().slice(0, 500) };
      if (value && typeof value === "object")
        return {
          value: value as Prisma.InputJsonValue,
          display: JSON.stringify(value).slice(0, 500),
        };
      return bad();
  }
}

/**
 * Accept, edit or reject a proposed field. Accepting or editing makes it CONFIRMED/EDITED and,
 * in the same transaction, creates what it feeds (deadlines, registration, checks). A field is
 * reviewed once; a later change is a new review of a new value (edit again).
 */
export async function reviewField(
  tx: TenantTx,
  orgId: string,
  fieldId: string,
  userId: string,
  review: ReviewAction,
): Promise<ExtractedField> {
  const field = await tx.extractedField.findUnique({ where: { id: fieldId } });
  if (!field) throw new ReviewError("FIELD_NOT_FOUND");
  if (review.action !== "EDIT" && field.status !== "PROPOSED")
    throw new ReviewError("FIELD_ALREADY_REVIEWED");
  const now = new Date();
  let updated: ExtractedField;
  if (review.action === "REJECT") {
    updated = await tx.extractedField.update({
      where: { id: field.id },
      data: {
        status: "REJECTED",
        reviewedByUserId: userId,
        reviewedAt: now,
        note: review.note ?? null,
      },
    });
  } else if (review.action === "ACCEPT") {
    updated = await tx.extractedField.update({
      where: { id: field.id },
      data: { status: "CONFIRMED", reviewedByUserId: userId, reviewedAt: now },
    });
  } else {
    const checked = checkEditedValue(field.valueType, review.value);
    // The new value must match words on the page, or a note must say why it differs.
    if (!review.note || review.note.trim().length < 3) {
      const page = await tx.documentPage.findFirst({
        where: { documentId: field.documentId, pageNumber: field.page },
        select: { text: true },
      });
      const shown = [checked.display, String(review.value)];
      if (!page || !shown.some((v) => quoteOnPage(v, page.text)))
        throw new ReviewError("QUOTE_NOT_FOUND");
    }
    updated = await tx.extractedField.update({
      where: { id: field.id },
      data: {
        status: "EDITED",
        value: checked.value,
        displayValue: checked.display,
        note: review.note ?? null,
        reviewedByUserId: userId,
        reviewedAt: now,
      },
    });
  }
  await activity(
    tx,
    { id: field.documentId, organizationId: orgId },
    { ACCEPT: "FIELD_CONFIRMED", EDIT: "FIELD_EDITED", REJECT: "FIELD_REJECTED" }[review.action],
    {
      fieldId: field.id,
      key: field.key,
      ...(review.action === "EDIT"
        ? { before: field.displayValue, after: updated.displayValue }
        : {}),
    },
    userId,
  );
  await emitEvent(tx, {
    type: review.action === "REJECT" ? "field.rejected" : "field.confirmed",
    organizationId: orgId,
    payload: { documentId: field.documentId, fieldId: field.id, key: field.key },
    actor: { type: "USER", userId },
    entity: { type: "extracted_field", id: field.id },
  });
  if (review.action !== "REJECT") {
    await applyConfirmedField(tx, orgId, updated, userId);
    await consistencyChecks(tx, orgId, updated);
    await feedBrokerage(tx, orgId, updated, userId);
  }
  return updated;
}

/** Partner agreement terms set the deal's brokerage; a confirmed agreement for sale may make it due. */
async function feedBrokerage(tx: TenantTx, orgId: string, field: ExtractedField, userId: string) {
  const doc = await tx.document.findUnique({
    where: { id: field.documentId },
    select: { id: true, type: true, dealId: true },
  });
  if (!doc?.dealId) return;
  const actor = { type: "USER" as const, userId };
  if (
    (doc.type === "CHANNEL_PARTNER_AGREEMENT" || doc.type === "BROKERAGE_MANDATE") &&
    field.key.startsWith("commission")
  ) {
    const booking = await tx.booking.count({ where: { dealId: doc.dealId, status: "ACTIVE" } });
    if (booking)
      await setBrokerage(tx, orgId, doc.dealId, { source: "FIELDS", documentId: doc.id }, actor);
  }
  if (doc.type === "AGREEMENT_FOR_SALE") await refreshBrokerage(tx, orgId, doc.dealId, actor);
}
