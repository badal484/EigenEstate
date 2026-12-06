import { describe, expect, it } from "vitest";
import {
  amountInWordsInr,
  BILLABLE_ROLES,
  billingDetailsBodySchema,
  decideEntitlement,
  type EntitlementInput,
  extraSeatsMinor,
  financialYear,
  formatInvoiceNumber,
  gstinCheckChar,
  indianNumberWords,
  INVOICE_NUMBER_MAX,
  isValidGstin,
  overageMinor,
  percentOf,
  placeOfSupply,
  splitGst,
  taxableFromInclusive,
  usageLevel,
} from "../src/index.ts";

/** A valid, fictional Karnataka GSTIN (correct check character). */
const KA_GSTIN = (() => {
  const first14 = "29ABCCE1234F1Z";
  return first14 + gstinCheckChar(first14);
})();
const MH_GSTIN = (() => {
  const first14 = "27ABCCE1234F1Z";
  return first14 + gstinCheckChar(first14);
})();

describe("GST", () => {
  it("splits CGST and SGST within the state, IGST across states, each rounded half up", () => {
    const intra = splitGst({
      taxableMinor: 299_900n,
      rateBp: 1800,
      supplierStateCode: "29",
      placeOfSupply: "29",
    });
    expect(intra).toMatchObject({
      cgstMinor: 26_991n,
      sgstMinor: 26_991n,
      igstMinor: 0n,
      intraState: true,
    });
    expect(intra.totalMinor).toBe(299_900n + 53_982n);
    const inter = splitGst({
      taxableMinor: 299_900n,
      rateBp: 1800,
      supplierStateCode: "29",
      placeOfSupply: "27",
    });
    expect(inter).toMatchObject({
      cgstMinor: 0n,
      sgstMinor: 0n,
      igstMinor: 53_982n,
      intraState: false,
    });
    // 9% of 1 paisa is 0.09 -> 0; 9% of 6 paise is 0.54 -> 1 (half up).
    expect(percentOf(1n, 900)).toBe(0n);
    expect(percentOf(6n, 900)).toBe(1n);
    expect(percentOf(50n, 100)).toBe(1n);
  });

  it("takes the place of supply from a valid GSTIN (B2B), else the state on record, else ours", () => {
    expect(
      placeOfSupply({ customerGstin: MH_GSTIN, customerStateCode: "29", supplierStateCode: "29" }),
    ).toEqual({
      stateCode: "27",
      b2b: true,
    });
    expect(
      placeOfSupply({ customerGstin: null, customerStateCode: "33", supplierStateCode: "29" }),
    ).toEqual({
      stateCode: "33",
      b2b: false,
    });
    expect(placeOfSupply({ customerGstin: "29BADGSTIN00000", supplierStateCode: "29" })).toEqual({
      stateCode: "29",
      b2b: false,
    });
  });

  it("finds the taxable value inside a GST-inclusive amount", () => {
    expect(taxableFromInclusive(118_000n, 1800)).toBe(100_000n);
    expect(taxableFromInclusive(100n, 1800)).toBe(85n);
  });

  it("checks GSTINs with the check character, and billing details must match the state", () => {
    expect(isValidGstin(KA_GSTIN)).toBe(true);
    expect(isValidGstin(`${KA_GSTIN.slice(0, 14)}${KA_GSTIN[14] === "A" ? "B" : "A"}`)).toBe(false);
    const ok = billingDetailsBodySchema.safeParse({
      legalName: "Fictional Realty Pvt Ltd",
      gstin: KA_GSTIN.toLowerCase(),
      stateCode: "29",
      address: "1 Test Road, Bengaluru",
      billingEmail: "billing@example.com",
    });
    expect(ok.success).toBe(true);
    const mismatch = billingDetailsBodySchema.safeParse({
      legalName: "Fictional Realty Pvt Ltd",
      gstin: KA_GSTIN,
      stateCode: "27",
      address: "1 Test Road, Mumbai",
      billingEmail: "billing@example.com",
    });
    expect(mismatch.success).toBe(false);
  });
});

describe("invoice numbers", () => {
  it("uses the April-March financial year", () => {
    expect(financialYear("2026-04-01")).toBe("2026-27");
    expect(financialYear("2027-03-31")).toBe("2026-27");
    expect(financialYear("2026-12-06")).toBe("2026-27");
    expect(financialYear("2099-04-01")).toBe("2099-00");
  });

  it("is at most 16 characters, unique per year and series", () => {
    const n = formatInvoiceNumber("EE", "2026-27", 1);
    expect(n).toBe("EE/26-27/000001");
    expect(formatInvoiceNumber("CN", "2026-27", 999_999)).toBe("CN/26-27/999999");
    expect(formatInvoiceNumber("ABC", "2026-27", 999_999).length).toBeLessThanOrEqual(
      INVOICE_NUMBER_MAX,
    );
    expect(() => formatInvoiceNumber("EE", "2026-27", 0)).toThrow();
    expect(() => formatInvoiceNumber("EE", "2026-27", 1_000_000)).toThrow();
    expect(() => formatInvoiceNumber("ee", "2026-27", 1)).toThrow();
    expect(() => formatInvoiceNumber("ABCD", "2026-27", 1)).toThrow();
  });
});

describe("amount in words", () => {
  it("uses the Indian system (lakh, crore) and paise", () => {
    expect(indianNumberWords(0n)).toMatch(/zero/i);
    expect(amountInWordsInr(1_25_00_000_00n)).toMatch(/one crore twenty[- ]five lakh/i);
    expect(amountInWordsInr(353_882n)).toMatch(
      /three thousand five hundred thirty[- ]eight.*eighty[- ]two paise/i,
    );
  });
});

describe("plans", () => {
  it("never counts viewers as seats and bills extra seats and overage in paise", () => {
    expect(BILLABLE_ROLES).not.toContain("VIEWER");
    expect(extraSeatsMinor(7, 5, 49_900n)).toBe(99_800n);
    expect(extraSeatsMinor(3, 5, 49_900n)).toBe(0n);
    expect(overageMinor(1_250, 1_000, 200)).toBe(50_000n);
    expect(usageLevel(79, 100)).toBe(0);
    expect(usageLevel(80, 100)).toBe(80);
    expect(usageLevel(100, 100)).toBe(100);
    expect(usageLevel(1, 0)).toBe(100);
  });
});

describe("entitlements (the one gate for paid actions)", () => {
  const base: EntitlementInput = {
    action: "MESSAGE_SERVICE",
    status: "ACTIVE",
    trialEnded: false,
    trialEndsInDays: null,
    features: { voice: true, campaigns: true, documents: true, brokerage: true, serviceDesk: true },
    allowances: { AI_TURNS: 100, VOICE_MINUTES: 100, DOCUMENT_PAGES: 100, CAMPAIGN_SENDS: 100 },
    overageRates: { AI_TURNS: 0, VOICE_MINUTES: 0, DOCUMENT_PAGES: 0, CAMPAIGN_SENDS: 0 },
    used: { AI_TURNS: 0, VOICE_MINUTES: 0, DOCUMENT_PAGES: 0, CAMPAIGN_SENDS: 0 },
    walletMinor: 100_000n,
    graceCreditMinor: 20_000n,
    lowBalanceMinor: 50_000n,
  };
  const d = (over: Partial<EntitlementInput>) => decideEntitlement({ ...base, ...over });

  it("never blocks one-to-one service messages or human replies during the payment grace period", () => {
    for (const action of ["MESSAGE_SERVICE", "HUMAN_REPLY"] as const) {
      const r = d({ action, status: "PAST_DUE" });
      expect(r.allowed).toBe(true);
      expect(r.warnings).toContain("PAYMENT_OVERDUE");
    }
    // Paid actions only warn during grace.
    expect(d({ action: "CAMPAIGN_RUN", status: "PAST_DUE" }).allowed).toBe(true);
  });

  it("keeps service messages and replies working when restricted; stops paid actions", () => {
    expect(d({ action: "MESSAGE_SERVICE", status: "RESTRICTED" }).allowed).toBe(true);
    expect(d({ action: "HUMAN_REPLY", status: "RESTRICTED" }).allowed).toBe(true);
    for (const action of [
      "MESSAGE_MARKETING",
      "MESSAGE_BULK",
      "AI_REPLY",
      "AI_OUTBOUND_CALL",
      "DOCUMENT_PROCESS",
      "CAMPAIGN_RUN",
    ] as const) {
      expect(d({ action, status: "RESTRICTED" })).toMatchObject({
        allowed: false,
        reason: "RESTRICTED",
      });
    }
    expect(d({ action: "AI_REPLY", status: "RESTRICTED", trialEnded: true })).toMatchObject({
      allowed: false,
      reason: "TRIAL_ENDED",
    });
  });

  it("suspension stops everything except a person's own replies", () => {
    expect(d({ action: "HUMAN_REPLY", status: "SUSPENDED" }).allowed).toBe(true);
    expect(d({ action: "MESSAGE_SERVICE", status: "SUSPENDED" })).toMatchObject({
      allowed: false,
      reason: "SUSPENDED",
    });
  });

  it("checks plan features and allowances (overage plans warn instead)", () => {
    expect(
      d({ action: "AI_OUTBOUND_CALL", features: { ...base.features, voice: false } }),
    ).toMatchObject({
      allowed: false,
      reason: "FEATURE_NOT_IN_PLAN",
    });
    expect(d({ action: "AI_REPLY", used: { ...base.used, AI_TURNS: 100 } })).toMatchObject({
      allowed: false,
      reason: "ALLOWANCE_USED_UP",
    });
    const over = d({
      action: "AI_REPLY",
      used: { ...base.used, AI_TURNS: 100 },
      overageRates: { ...base.overageRates, AI_TURNS: 150 },
    });
    expect(over).toMatchObject({ allowed: true });
    expect(over.warnings).toContain("OVERAGE");
    expect(d({ action: "AI_REPLY", used: { ...base.used, AI_TURNS: 85 } }).warnings).toContain(
      "ALLOWANCE_80",
    );
  });

  it("pauses marketing and campaigns at zero; service messages use the grace credit and never cross the floor", () => {
    expect(d({ action: "MESSAGE_MARKETING", walletMinor: 0n })).toMatchObject({
      allowed: false,
      reason: "WALLET_EMPTY",
    });
    expect(d({ action: "MESSAGE_BULK", walletMinor: 50n, costMinor: 80n })).toMatchObject({
      allowed: false,
      reason: "WALLET_EMPTY",
    });
    const grace = d({ action: "MESSAGE_SERVICE", walletMinor: 0n, costMinor: 80n });
    expect(grace.allowed).toBe(true);
    expect(grace.warnings).toContain("WALLET_GRACE");
    expect(d({ action: "MESSAGE_SERVICE", walletMinor: -19_950n, costMinor: 80n })).toMatchObject({
      allowed: false,
      reason: "WALLET_EMPTY",
    });
    expect(d({ action: "MESSAGE_SERVICE", walletMinor: -19_920n, costMinor: 80n }).allowed).toBe(
      true,
    );
    // Already debited at queue time: the check right before sending does not charge twice.
    expect(d({ action: "MESSAGE_MARKETING", walletMinor: 0n, alreadyPaid: true }).allowed).toBe(
      true,
    );
    expect(d({ walletMinor: 10_000n }).warnings).toContain("WALLET_LOW");
  });
});
