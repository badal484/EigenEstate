import { z } from "zod";

/**
 * Brokerage (commission) arithmetic in paise (Prompt 8). Terms come from confirmed document
 * fields or are entered by hand with a note. The calculation is always shown to people.
 * GST and TDS are ESTIMATES (docs/legal-rules.md): the invoice and the accountant decide.
 */

export const commissionTermsSchema = z.object({
  /** A flat rate in basis points (2% = 200), or slabs. */
  rateBps: z.number().int().min(0).max(10_000).optional(),
  slabs: z
    .array(
      z.object({
        /** Up to this base (paise, as a string); null for the last slab. */
        uptoMinor: z.string().regex(/^\d+$/).nullable(),
        rateBps: z.number().int().min(0).max(10_000),
      }),
    )
    .max(10)
    .optional(),
  /** FLAT_ON_TOTAL: the slab the whole base falls in applies to all of it. MARGINAL: each part at its rate. */
  slabMode: z.enum(["FLAT_ON_TOTAL", "MARGINAL"]).default("FLAT_ON_TOTAL"),
  /** A fixed amount instead (paise). */
  fixedMinor: z.string().regex(/^\d+$/).optional(),
  /** What the rate applies to. */
  base: z.enum(["AGREEMENT_VALUE", "BASIC_PRICE", "FIXED"]).default("AGREEMENT_VALUE"),
});
export type CommissionTerms = z.infer<typeof commissionTermsSchema>;

export interface CommissionCalculation {
  baseMinor: string;
  steps: Array<{ label: string; baseMinor: string; rateBps: number; amountMinor: string }>;
  expectedMinor: string;
  /** Estimates only. */
  gstEstimateMinor: string;
  tdsEstimateMinor: string;
  gstRateBps: number;
  tdsRateBps: number;
}

/** Rounds paise * bps / 10000 half up. */
const pct = (minor: bigint, bps: number) => (minor * BigInt(bps) + 5_000n) / 10_000n;

export const GST_ON_BROKERAGE_BPS = 1_800; // 18% (SAC 9972), estimate
export const TDS_ON_COMMISSION_BPS = 200; // 2% (194H / 393(1) Table 1(ii)), estimate

export function calculateCommission(
  terms: CommissionTerms,
  baseMinor: bigint,
): CommissionCalculation {
  const steps: CommissionCalculation["steps"] = [];
  let expected = 0n;
  if (terms.fixedMinor) {
    expected = BigInt(terms.fixedMinor);
    steps.push({ label: "FIXED", baseMinor: "0", rateBps: 0, amountMinor: expected.toString() });
  } else if (terms.slabs?.length) {
    const slabs = [...terms.slabs].sort((a, b) =>
      a.uptoMinor === null
        ? 1
        : b.uptoMinor === null
          ? -1
          : BigInt(a.uptoMinor) < BigInt(b.uptoMinor)
            ? -1
            : 1,
    );
    if (terms.slabMode === "MARGINAL") {
      let lower = 0n;
      for (const s of slabs) {
        const upper = s.uptoMinor === null ? baseMinor : BigInt(s.uptoMinor);
        if (baseMinor <= lower) break;
        const part = (baseMinor < upper ? baseMinor : upper) - lower;
        if (part > 0n) {
          const amount = pct(part, s.rateBps);
          steps.push({
            label: "SLAB",
            baseMinor: part.toString(),
            rateBps: s.rateBps,
            amountMinor: amount.toString(),
          });
          expected += amount;
        }
        lower = upper;
      }
    } else {
      const slab =
        slabs.find((s) => s.uptoMinor === null || baseMinor <= BigInt(s.uptoMinor)) ??
        slabs.at(-1)!;
      expected = pct(baseMinor, slab.rateBps);
      steps.push({
        label: "SLAB",
        baseMinor: baseMinor.toString(),
        rateBps: slab.rateBps,
        amountMinor: expected.toString(),
      });
    }
  } else {
    const rate = terms.rateBps ?? 0;
    expected = pct(baseMinor, rate);
    steps.push({
      label: "RATE",
      baseMinor: baseMinor.toString(),
      rateBps: rate,
      amountMinor: expected.toString(),
    });
  }
  return {
    baseMinor: baseMinor.toString(),
    steps,
    expectedMinor: expected.toString(),
    gstEstimateMinor: pct(expected, GST_ON_BROKERAGE_BPS).toString(),
    tdsEstimateMinor: pct(expected, TDS_ON_COMMISSION_BPS).toString(),
    gstRateBps: GST_ON_BROKERAGE_BPS,
    tdsRateBps: TDS_ON_COMMISSION_BPS,
  };
}
