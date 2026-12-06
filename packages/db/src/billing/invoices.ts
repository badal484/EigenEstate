import type { Invoice, InvoicePurpose, Prisma } from "@prisma/client";
import {
  amountInWordsInr,
  type CalendarDate,
  calendarDateToDb,
  financialYear,
  formatInvoiceNumber,
  gstCodeForState,
  placeOfSupply,
  seriesKey,
  splitGst,
} from "@eigen/shared";
import type { TenantTx } from "../client.ts";
import { emitEvent, type EventActor, SYSTEM_ACTOR } from "../outbox.ts";
import { clearEntitlementCache } from "./cache.ts";
import { platformBillingConfig } from "./config.ts";

export interface InvoiceLineInput {
  description: string;
  quantity: number;
  unitMinor: bigint;
}

/** Stored line (paise as strings in JSON). */
export interface InvoiceLine {
  description: string;
  sac: string;
  quantity: number;
  unitMinor: string;
  amountMinor: string;
}

export interface Party {
  name: string;
  gstin: string | null;
  stateCode: string;
  address: string | null;
  email?: string | null;
}

/** Our details and the customer's, as they are today (copied onto each invoice). */
export async function invoiceParties(tx: TenantTx, orgId: string) {
  const [config, org, account] = await Promise.all([
    platformBillingConfig(tx),
    tx.organization.findUniqueOrThrow({ where: { id: orgId } }),
    tx.billingAccount.findUniqueOrThrow({ where: { organizationId: orgId } }),
  ]);
  const supplier: Party = {
    name: config.legalName,
    gstin: config.gstin,
    stateCode: config.stateCode,
    address: config.address,
    email: config.email,
  };
  const customerGstin = account.gstin ?? org.gstin ?? null;
  const customerState = account.stateCode ?? gstCodeForState(org.state);
  const place = placeOfSupply({
    customerGstin,
    customerStateCode: customerState,
    supplierStateCode: config.stateCode,
  });
  const customer: Party = {
    name: account.legalName ?? org.name,
    gstin: place.b2b ? customerGstin : null,
    stateCode: place.stateCode,
    address: account.address ?? null,
    email: account.billingEmail ?? null,
  };
  return { config, supplier, customer, place };
}

/**
 * Issues a GST tax invoice (or a credit note). The number comes from the gap-free series of
 * the financial year, assigned inside this transaction (a rollback gives the number back).
 * The invoice never changes afterwards (the database refuses); corrections are credit notes.
 */
export async function issueInvoice(
  tx: TenantTx,
  input: {
    orgId: string;
    kind?: "INVOICE" | "CREDIT_NOTE";
    purpose: InvoicePurpose;
    lines: InvoiceLineInput[];
    issueDate: CalendarDate;
    dueDate: CalendarDate;
    periodStart?: CalendarDate | null;
    periodEnd?: CalendarDate | null;
    planId?: string | null;
    creditNoteForId?: string | null;
    reason?: string | null;
    /** Already paid (wallet top-ups are invoiced after the verified payment). */
    paid?: boolean;
    createdByUserId?: string | null;
    actor?: EventActor;
    /** For a credit note: the original invoice's place of supply and parties. */
    sameAs?: Invoice;
  },
): Promise<Invoice> {
  const kind = input.kind ?? "INVOICE";
  if (input.lines.length === 0) throw new Error("an invoice needs at least one line");
  const parties = await invoiceParties(tx, input.orgId);
  const supplier = input.sameAs ? (input.sameAs.supplier as unknown as Party) : parties.supplier;
  const customer = input.sameAs ? (input.sameAs.customer as unknown as Party) : parties.customer;
  const placeCode = input.sameAs ? input.sameAs.placeOfSupply : parties.place.stateCode;
  const b2b = input.sameAs ? input.sameAs.b2b : parties.place.b2b;
  const lines: InvoiceLine[] = input.lines.map((l) => {
    if (l.unitMinor < 0n || l.quantity < 0) throw new RangeError("negative line");
    return {
      description: l.description.slice(0, 200),
      sac: parties.config.sac,
      quantity: l.quantity,
      unitMinor: String(l.unitMinor),
      amountMinor: String(l.unitMinor * BigInt(l.quantity)),
    };
  });
  const subtotal = lines.reduce((s, l) => s + BigInt(l.amountMinor), 0n);
  const gst = splitGst({
    taxableMinor: subtotal,
    rateBp: parties.config.gstRateBp,
    supplierStateCode: supplier.stateCode,
    placeOfSupply: placeCode,
  });
  const fy = financialYear(input.issueDate);
  const rows = await tx.$queryRaw<Array<{ n: number }>>`
    SELECT billing_next_number(${seriesKey(kind, fy)}) AS n`;
  const prefix =
    kind === "INVOICE" ? parties.config.invoicePrefix : parties.config.creditNotePrefix;
  const number = formatInvoiceNumber(prefix, fy, Number(rows[0]!.n));
  const invoice = await tx.invoice.create({
    data: {
      organizationId: input.orgId,
      kind,
      purpose: input.purpose,
      status: input.paid ? "PAID" : "ISSUED",
      number,
      financialYear: fy,
      issueDate: calendarDateToDb(input.issueDate),
      dueDate: calendarDateToDb(input.dueDate),
      periodStart: input.periodStart ? calendarDateToDb(input.periodStart) : null,
      periodEnd: input.periodEnd ? calendarDateToDb(input.periodEnd) : null,
      supplier: supplier as unknown as Prisma.InputJsonValue,
      customer: customer as unknown as Prisma.InputJsonValue,
      placeOfSupply: placeCode,
      b2b,
      lines: lines as unknown as Prisma.InputJsonValue,
      subtotalMinor: subtotal,
      cgstMinor: gst.cgstMinor,
      sgstMinor: gst.sgstMinor,
      igstMinor: gst.igstMinor,
      totalMinor: gst.totalMinor,
      amountInWords: amountInWordsInr(gst.totalMinor),
      paidMinor: input.paid ? gst.totalMinor : 0n,
      paidAt: input.paid ? new Date() : null,
      planId: input.planId ?? null,
      creditNoteForId: input.creditNoteForId ?? null,
      reason: input.reason ?? null,
      createdByUserId: input.createdByUserId ?? null,
    },
  });
  if (kind === "INVOICE") {
    await emitEvent(tx, {
      type: "invoice.issued",
      organizationId: input.orgId,
      payload: { invoiceId: invoice.id, purpose: input.purpose },
      actor: input.actor ?? SYSTEM_ACTOR,
      entity: { type: "invoice", id: invoice.id },
      metadata: { number, totalMinor: String(gst.totalMinor) },
      idempotencyKey: `invoice.issued:${invoice.id}`,
    });
  } else {
    await emitEvent(tx, {
      type: "credit_note.issued",
      organizationId: input.orgId,
      payload: { invoiceId: invoice.id, forInvoiceId: input.creditNoteForId! },
      actor: input.actor ?? SYSTEM_ACTOR,
      entity: { type: "invoice", id: invoice.id },
      metadata: { number, totalMinor: String(gst.totalMinor) },
      idempotencyKey: `credit_note.issued:${invoice.id}`,
    });
  }
  clearEntitlementCache(input.orgId);
  return invoice;
}

/** What is still to be paid on an invoice. */
export const amountDue = (i: Invoice) => i.totalMinor - i.paidMinor - i.tdsMinor - i.creditedMinor;

/**
 * A credit note against an invoice (its own number series, same parties and place of supply).
 * `taxableMinor` is the amount before GST; GST is reversed in the same way. On an unpaid invoice
 * the credit reduces what is due.
 */
export async function issueCreditNote(
  tx: TenantTx,
  input: {
    orgId: string;
    invoiceId: string;
    taxableMinor: bigint;
    reason: string;
    issueDate: CalendarDate;
    createdByUserId?: string | null;
    actor?: EventActor;
  },
): Promise<Invoice> {
  const original = await tx.invoice.findUniqueOrThrow({ where: { id: input.invoiceId } });
  if (original.kind !== "INVOICE") throw new Error("credit notes are issued against invoices");
  const credited = await tx.invoice.aggregate({
    where: { creditNoteForId: original.id },
    _sum: { subtotalMinor: true },
  });
  if (
    input.taxableMinor <= 0n ||
    input.taxableMinor + (credited._sum.subtotalMinor ?? 0n) > original.subtotalMinor
  ) {
    throw new RangeError("credit note larger than the invoice");
  }
  const note = await issueInvoice(tx, {
    orgId: input.orgId,
    kind: "CREDIT_NOTE",
    purpose: "CREDIT",
    lines: [
      {
        description: `Credit against invoice ${original.number}: ${input.reason}`,
        quantity: 1,
        unitMinor: input.taxableMinor,
      },
    ],
    issueDate: input.issueDate,
    dueDate: input.issueDate,
    creditNoteForId: original.id,
    reason: input.reason,
    createdByUserId: input.createdByUserId,
    actor: input.actor,
    sameAs: original,
  });
  if (original.status === "ISSUED") {
    const due = amountDue(original);
    const apply = note.totalMinor < due ? note.totalMinor : due;
    const settled = apply >= due;
    await tx.invoice.update({
      where: { id: original.id },
      data: {
        creditedMinor: { increment: apply },
        ...(settled ? { status: "PAID", paidAt: new Date() } : {}),
      },
    });
  }
  return note;
}

/** An invoice row as the PDF renderer reads it. */
export function formatInvoiceForPdf(invoice: Invoice) {
  const date = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  return {
    kind: invoice.kind,
    number: invoice.number,
    issueDate: date(invoice.issueDate)!,
    dueDate: date(invoice.dueDate)!,
    periodStart: date(invoice.periodStart),
    periodEnd: date(invoice.periodEnd),
    supplier: invoice.supplier as unknown as Party,
    customer: invoice.customer as unknown as Party,
    placeOfSupply: invoice.placeOfSupply,
    b2b: invoice.b2b,
    lines: invoice.lines as unknown as InvoiceLine[],
    subtotalMinor: invoice.subtotalMinor,
    cgstMinor: invoice.cgstMinor,
    sgstMinor: invoice.sgstMinor,
    igstMinor: invoice.igstMinor,
    totalMinor: invoice.totalMinor,
    amountInWords: invoice.amountInWords,
    paid: invoice.status === "PAID",
  };
}
