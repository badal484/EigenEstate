/**
 * Brokerage (commission) per deal: terms from confirmed fields of the channel-partner agreement
 * or mandate, or entered by hand with a note. The amount is calculated in paise and always shown
 * with its steps; GST and TDS are estimates (the invoice and the accountant decide). It becomes
 * invoiceable once the deal has an active booking and a confirmed agreement for sale.
 */
import { emitEvent, type EventActor, type TenantTx } from "@eigen/db";
import { calculateCommission, type CommissionTerms, commissionTermsSchema } from "@eigen/shared";
import type { BrokerageItem, Prisma } from "@prisma/client";

export class BrokerageError extends Error {
  constructor(
    public readonly code:
      | "BROKERAGE_NO_BOOKING"
      | "BROKERAGE_NOTE_REQUIRED"
      | "BROKERAGE_NOT_FOUND"
      | "BROKERAGE_INVALID",
  ) {
    super(code);
  }
}

const CLOSED = ["PAID", "CANCELLED"];

async function dealBase(tx: TenantTx, dealId: string) {
  const booking = await tx.booking.findFirst({ where: { dealId, status: "ACTIVE" } });
  if (!booking) return null;
  const sheet = booking.costSheet as { totalMinor?: string; subtotalMinor?: string } | null;
  return {
    booking,
    agreementValue: BigInt(sheet?.totalMinor ?? "0"),
    basicPrice: BigInt(sheet?.subtotalMinor ?? sheet?.totalMinor ?? "0"),
  };
}

async function invoiceable(tx: TenantTx, dealId: string) {
  const agreement = await tx.extractedField.count({
    where: {
      status: { in: ["CONFIRMED", "EDITED"] },
      document: { dealId, type: "AGREEMENT_FOR_SALE", status: "READY" },
    },
  });
  return agreement > 0;
}

/** Terms from the confirmed fields of a partner agreement (rate or a fixed amount). */
export async function termsFromDocument(
  tx: TenantTx,
  documentId: string,
): Promise<CommissionTerms | null> {
  const fields = await tx.extractedField.findMany({
    where: { documentId, status: { in: ["CONFIRMED", "EDITED"] } },
  });
  const rate = fields.find((f) => f.key === "commissionRate" && f.valueType === "PERCENT");
  if (!rate) return null;
  const base = fields.find((f) => f.key === "commissionBase")?.value;
  return commissionTermsSchema.parse({
    rateBps: rate.value as number,
    base: typeof base === "string" && /basic/i.test(base) ? "BASIC_PRICE" : "AGREEMENT_VALUE",
  });
}

/**
 * Sets (or refreshes) a deal's brokerage. With a document, the terms come from its confirmed
 * fields; by hand, a note of at least 3 characters says where they come from.
 */
export async function setBrokerage(
  tx: TenantTx,
  orgId: string,
  dealId: string,
  input:
    | { source: "FIELDS"; documentId: string }
    | { source: "MANUAL"; terms: CommissionTerms; note: string },
  actor: EventActor,
): Promise<BrokerageItem | null> {
  const base = await dealBase(tx, dealId);
  if (!base) throw new BrokerageError("BROKERAGE_NO_BOOKING");
  let terms: CommissionTerms | null;
  if (input.source === "MANUAL") {
    if (input.note.trim().length < 3) throw new BrokerageError("BROKERAGE_NOTE_REQUIRED");
    const parsed = commissionTermsSchema.safeParse(input.terms);
    if (!parsed.success) throw new BrokerageError("BROKERAGE_INVALID");
    terms = parsed.data;
  } else {
    terms = await termsFromDocument(tx, input.documentId);
    if (!terms) return null;
  }
  const baseMinor =
    terms.base === "BASIC_PRICE"
      ? base.basicPrice
      : terms.base === "FIXED"
        ? 0n
        : base.agreementValue;
  const calc = calculateCommission(terms, baseMinor);
  const existing = await tx.brokerageItem.findUnique({ where: { dealId } });
  if (existing && CLOSED.includes(existing.status)) return existing;
  const status =
    existing && existing.status !== "NOT_YET_DUE" && existing.status !== "INVOICEABLE"
      ? existing.status
      : (await invoiceable(tx, dealId))
        ? "INVOICEABLE"
        : "NOT_YET_DUE";
  const data = {
    termsSource: input.source,
    termsDocumentId: input.source === "FIELDS" ? input.documentId : null,
    terms: terms as Prisma.InputJsonValue,
    termsNote: input.source === "MANUAL" ? input.note.trim() : null,
    expectedMinor: BigInt(calc.expectedMinor),
    calculation: calc as unknown as Prisma.InputJsonValue,
    channelPartnerFirmId: base.booking.channelPartnerFirmId,
    status,
  } as const;
  const item = existing
    ? await tx.brokerageItem.update({ where: { id: existing.id }, data })
    : await tx.brokerageItem.create({ data: { organizationId: orgId, dealId, ...data } });
  if (status === "INVOICEABLE" && existing?.status !== "INVOICEABLE") {
    await emitEvent(tx, {
      type: "brokerage.invoiceable",
      organizationId: orgId,
      payload: { brokerageItemId: item.id, dealId },
      actor,
      entity: { type: "brokerage_item", id: item.id },
    });
  }
  return item;
}

/** The agreement got confirmed or a booking changed: re-check whether it is invoiceable. */
export async function refreshBrokerage(
  tx: TenantTx,
  orgId: string,
  dealId: string,
  actor: EventActor,
) {
  const item = await tx.brokerageItem.findUnique({ where: { dealId } });
  if (item?.status !== "NOT_YET_DUE" || !(await invoiceable(tx, dealId))) return item;
  const moved = await tx.brokerageItem.updateMany({
    where: { id: item.id, status: "NOT_YET_DUE" },
    data: { status: "INVOICEABLE" },
  });
  if (moved.count) {
    await emitEvent(tx, {
      type: "brokerage.invoiceable",
      organizationId: orgId,
      payload: { brokerageItemId: item.id, dealId },
      actor,
      entity: { type: "brokerage_item", id: item.id },
    });
  }
  return tx.brokerageItem.findUnique({ where: { dealId } });
}

/** Records the invoice we raised, or money received (part or full). Amounts in paise. */
export async function updateBrokerage(
  tx: TenantTx,
  orgId: string,
  itemId: string,
  change:
    | { action: "INVOICED"; reference: string; on: string }
    | { action: "RECEIVED"; amountMinor: bigint }
    | { action: "DISPUTED" | "CANCELLED"; note: string },
  actor: EventActor,
) {
  const item = await tx.brokerageItem.findUnique({ where: { id: itemId } });
  if (!item) throw new BrokerageError("BROKERAGE_NOT_FOUND");
  if (change.action === "INVOICED") {
    return tx.brokerageItem.update({
      where: { id: item.id },
      data: {
        status: "INVOICED",
        invoiceReference: change.reference.slice(0, 100),
        invoicedOn: new Date(`${change.on}T00:00:00Z`),
      },
    });
  }
  if (change.action === "RECEIVED") {
    if (change.amountMinor <= 0n) throw new BrokerageError("BROKERAGE_INVALID");
    const received = item.receivedMinor + change.amountMinor;
    const paid = received >= item.expectedMinor;
    const updated = await tx.brokerageItem.update({
      where: { id: item.id },
      data: { receivedMinor: received, status: paid ? "PAID" : "PART_PAID" },
    });
    if (paid && item.status !== "PAID") {
      await emitEvent(tx, {
        type: "brokerage.paid",
        organizationId: orgId,
        payload: { brokerageItemId: item.id, dealId: item.dealId },
        actor,
        entity: { type: "brokerage_item", id: item.id },
      });
    }
    return updated;
  }
  return tx.brokerageItem.update({
    where: { id: item.id },
    data: { status: change.action, note: change.note.slice(0, 500) },
  });
}
