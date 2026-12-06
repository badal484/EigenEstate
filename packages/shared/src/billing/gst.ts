import { INDIAN_STATES, isValidGstin, normalizeTaxId } from "../india.ts";

/**
 * GST on our own invoices (draft rules, marked for a chartered accountant's review; sources in
 * docs/legal-rules.md, "Billing and GST").
 *
 * - Place of supply (IGST Act s.12(2)): a registered customer: the state of its GSTIN; an
 *   unregistered customer: the state on record (Circular 242/36/2024-GST: the state on the
 *   invoice counts as the address on record); otherwise our own state.
 * - Same state as ours: CGST + SGST (half the rate each); another state: IGST (the full rate).
 * - Each tax is worked out on the taxable total and rounded half up to the paisa.
 */

export const GST_STATE_CODE_LIST = INDIAN_STATES.map((s) => s.gst);
const GST_STATE_CODES = new Set<string>(GST_STATE_CODE_LIST);

export function isGstStateCode(value: string): boolean {
  return GST_STATE_CODES.has(value);
}

/** The 2-digit GST state code for a state stored as a letter code ("KA" -> "29"). */
export function gstCodeForState(code: string | null | undefined): string | null {
  return INDIAN_STATES.find((s) => s.code === code)?.gst ?? null;
}

export function placeOfSupply(input: {
  customerGstin?: string | null;
  customerStateCode?: string | null;
  supplierStateCode: string;
}): { stateCode: string; b2b: boolean } {
  const gstin = input.customerGstin ? normalizeTaxId(input.customerGstin) : null;
  if (gstin && isValidGstin(gstin)) return { stateCode: gstin.slice(0, 2), b2b: true };
  if (input.customerStateCode && isGstStateCode(input.customerStateCode)) {
    return { stateCode: input.customerStateCode, b2b: false };
  }
  return { stateCode: input.supplierStateCode, b2b: false };
}

/** amount * basisPoints / 10000, rounded half up (non-negative amounts). */
export function percentOf(amountMinor: bigint, basisPoints: number): bigint {
  if (amountMinor < 0n) throw new RangeError("negative amount");
  return (amountMinor * BigInt(basisPoints) + 5_000n) / 10_000n;
}

export interface GstSplit {
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  intraState: boolean;
}

export function splitGst(input: {
  taxableMinor: bigint;
  rateBp: number;
  supplierStateCode: string;
  placeOfSupply: string;
}): GstSplit {
  const intraState = input.supplierStateCode === input.placeOfSupply;
  let cgst = 0n;
  let sgst = 0n;
  let igst = 0n;
  if (intraState) {
    cgst = percentOf(input.taxableMinor, input.rateBp / 2);
    sgst = percentOf(input.taxableMinor, input.rateBp / 2);
  } else {
    igst = percentOf(input.taxableMinor, input.rateBp);
  }
  const tax = cgst + sgst + igst;
  return {
    cgstMinor: cgst,
    sgstMinor: sgst,
    igstMinor: igst,
    taxMinor: tax,
    totalMinor: input.taxableMinor + tax,
    intraState,
  };
}

/** Taxable value inside a GST-inclusive amount (wallet top-ups priced with GST). */
export function taxableFromInclusive(totalMinor: bigint, rateBp: number): bigint {
  return (totalMinor * 10_000n + BigInt(10_000 + rateBp) / 2n) / BigInt(10_000 + rateBp);
}

/** Indian financial year of a calendar date ("2026-12-06" -> "2026-27"; April to March). */
export function financialYear(date: string): string {
  const [y, m] = date.split("-").map(Number) as [number, number];
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export const INVOICE_NUMBER_MAX = 16;

/**
 * Our invoice number: prefix, short financial year and a 6-digit serial, e.g. "EE/26-27/000123"
 * (15 characters; Rule 46 allows at most 16, unique per financial year).
 */
export function formatInvoiceNumber(prefix: string, fy: string, serial: number): string {
  if (!/^[A-Z]{1,3}$/.test(prefix)) throw new RangeError("prefix must be 1-3 capital letters");
  if (!Number.isInteger(serial) || serial < 1 || serial > 999_999) {
    throw new RangeError("serial out of range");
  }
  const short = `${fy.slice(2, 4)}-${fy.slice(5, 7)}`;
  const value = `${prefix}/${short}/${String(serial).padStart(6, "0")}`;
  if (value.length > INVOICE_NUMBER_MAX) throw new RangeError("invoice number too long");
  return value;
}

/** The series key used by the database counter ("INVOICE:2026-27"). */
export function seriesKey(kind: "INVOICE" | "CREDIT_NOTE", fy: string): string {
  return `${kind}:${fy}`;
}
