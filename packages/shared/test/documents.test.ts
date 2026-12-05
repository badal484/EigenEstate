import { describe, expect, it } from "vitest";
import {
  addMonthsClamped,
  calculateCommission,
  deadlineStatusOn,
  findAadhaar,
  figuresToPaise,
  maskAadhaar,
  maskFinancial,
  namesOn,
  overAdvanceLimit,
  parseAmount,
  parseIndianDate,
  parsePercentBps,
  possessionPassed,
  quoteOnPage,
  quoteRange,
  registrationDueDate,
  reminderDueToday,
  ruleVersionOn,
  sniffContentType,
  standardDigits,
  tdsApplies,
  tdsCertificateDueDate,
  tdsDepositDueDate,
  verhoeffCheckDigit,
  verhoeffValid,
  wordsToRupees,
} from "../src/index.ts";

/** A fake Aadhaar-format number that passes Verhoeff (fake data, made for tests). */
const fakeAadhaar = (first11: string) => `${first11}${verhoeffCheckDigit(first11)}`;

describe("Verhoeff and Aadhaar detection", () => {
  it("makes and checks Verhoeff numbers", () => {
    const n = fakeAadhaar("23456789012");
    expect(verhoeffValid(n)).toBe(true);
    // One wrong digit or two swapped neighbours always fail.
    expect(verhoeffValid(`${n.slice(0, 11)}${(Number(n[11]) + 1) % 10}`)).toBe(false);
    expect(verhoeffValid(`${n[1]}${n[0]}${n.slice(2)}`)).toBe(false);
  });

  it("needs a keyword nearby, unless the document is an identity card", () => {
    const n = fakeAadhaar("34567890123");
    const grouped = `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
    expect(findAadhaar(`Aadhaar No: ${grouped}`)).toHaveLength(1);
    expect(findAadhaar(`आधार संख्या ${grouped}`)).toHaveLength(1);
    expect(findAadhaar(`UID ${n}`)).toHaveLength(1);
    // A price or phone-like number without a keyword is left alone.
    expect(findAadhaar(`Consideration ${n} paid`)).toHaveLength(0);
    expect(findAadhaar(`${grouped}`, { identityDocument: true })).toHaveLength(1);
    // Fails Verhoeff: never treated as Aadhaar.
    expect(findAadhaar(`Aadhaar ${n.slice(0, 11)}${(Number(n[11]) + 3) % 10}`)).toHaveLength(0);
  });

  it("works with Devanagari digits and masks the first 8 digits", () => {
    const n = fakeAadhaar("45678901234");
    const deva = [...n].map((d) => String.fromCharCode(0x0966 + Number(d))).join("");
    const out = maskAadhaar(`आधार: ${deva.slice(0, 4)} ${deva.slice(4, 8)} ${deva.slice(8)}`);
    expect(out.count).toBe(1);
    expect(out.text).toBe(`आधार: XXXX-XXXX-${n.slice(8)}`);
    expect(maskAadhaar(`Aadhaar ${n}-x`).text).toBe(`Aadhaar XXXX-XXXX-${n.slice(8)}-x`);
  });

  it("masks PAN, card and account numbers for the model and partly for display", () => {
    const text = "PAN ABCPE1234F, card 4111 1111 1111 1111, A/c No 123456789012";
    expect(maskFinancial(text, "model")).toBe("PAN [PAN], card [CARD], A/c No [ACCOUNT]");
    expect(maskFinancial(text, "display")).toBe(
      "PAN XXXXXX234F, card XXXXXXXXXXXX1111, A/c No XXXXXXXX9012",
    );
    // A 12-digit price without an account keyword stays.
    expect(maskFinancial("Price 125000000000", "model")).toBe("Price 125000000000");
  });
});

describe("dates and Indian month names", () => {
  it("reads day-first dates and flags ambiguous ones", () => {
    expect(parseIndianDate("31/12/2027")).toEqual({ date: "2027-12-31", ambiguous: false });
    expect(parseIndianDate("05/04/2027")).toEqual({ date: "2027-04-05", ambiguous: true });
    expect(parseIndianDate("5.4.27")).toEqual({ date: "2027-04-05", ambiguous: true });
    expect(parseIndianDate("07/07/2027")).toEqual({ date: "2027-07-07", ambiguous: false });
  });
  it("reads month names in English, Hindi and Marathi", () => {
    expect(parseIndianDate("5th April 2027")?.date).toBe("2027-04-05");
    expect(parseIndianDate("05-Apr-27")?.date).toBe("2027-04-05");
    expect(parseIndianDate("April 5, 2027")?.date).toBe("2027-04-05");
    expect(parseIndianDate("31 दिसंबर 2027")?.date).toBe("2027-12-31");
    expect(parseIndianDate("15 सप्टेंबर 2026")?.date).toBe("2026-09-15");
    expect(parseIndianDate("१५ जानेवारी २०२८")?.date).toBe("2028-01-15");
  });
  it("refuses impossible dates instead of guessing", () => {
    expect(parseIndianDate("31/02/2027")).toBeNull();
    expect(parseIndianDate("29/02/2027")).toBeNull();
    expect(parseIndianDate("29/02/2028")?.date).toBe("2028-02-29");
    expect(parseIndianDate("on possession")).toBeNull();
  });
});

describe("amounts in figures and words", () => {
  it("reads figures with Indian grouping and lakh/crore", () => {
    expect(figuresToPaise("₹ 1,25,00,000/-")).toBe(1_25_00_000_00n);
    expect(figuresToPaise("Rs. 85 lakh")).toBe(85_00_000_00n);
    expect(figuresToPaise("1.25 Cr")).toBe(1_25_00_000_00n);
    expect(figuresToPaise("₹ 85 लाख")).toBe(85_00_000_00n);
    expect(figuresToPaise("₹ 10,000.50")).toBe(10_000_50n);
  });
  it("reads words in English and Hindi", () => {
    expect(wordsToRupees("Rupees One Crore Twenty Five Lakh only")).toBe(1_25_00_000n);
    expect(wordsToRupees("Eighty Five Lakh Fifty Thousand")).toBe(85_50_000n);
    expect(wordsToRupees("एक करोड़ पच्चीस लाख रुपये")).toBe(1_25_00_000n);
    expect(wordsToRupees("not a number")).toBeNull();
  });
  it("cross-checks figures against words", () => {
    expect(parseAmount("₹ 1,25,00,000 (Rupees One Crore Twenty Five Lakh only)")).toEqual({
      paise: 1_25_00_000_00n,
      wordsMismatch: false,
      fromWords: false,
    });
    expect(
      parseAmount("₹ 1,52,00,000 (Rupees One Crore Twenty Five Lakh only)")?.wordsMismatch,
    ).toBe(true);
    expect(parseAmount("पच्चीस लाख रुपये")?.paise).toBe(25_00_000_00n);
  });
  it("reads percentages as basis points", () => {
    expect(parsePercentBps("10%")).toBe(1000);
    expect(parsePercentBps("12.5 %")).toBe(1250);
    expect(parsePercentBps("२ प्रतिशत")).toBe(200);
  });
});

describe("the quote rule", () => {
  const page = "The Possession Date shall be  31/12/2027,\nwith a grace period of six (6) months.";
  it("allows whitespace, case and digit-form differences only", () => {
    expect(quoteOnPage("possession date shall be 31/12/2027", page)).toBe(true);
    expect(quoteOnPage("POSSESSION DATE SHALL BE ३१/१२/२०२७", page)).toBe(true);
    expect(quoteOnPage("possession date shall be 30/12/2027", page)).toBe(false);
    expect(quoteOnPage("possession on 31/12/2027", page)).toBe(false);
    expect(quoteOnPage("x", page)).toBe(false);
  });
  it("finds where a quote is on the page", () => {
    const r = quoteRange("grace period of six", page)!;
    expect(page.slice(r.start, r.end)).toBe("grace period of six");
    expect(standardDigits("१२३")).toBe("123");
  });
});

describe("legal clocks", () => {
  it("registration: 4 months from execution, month end kept (31 October, leap year)", () => {
    expect(registrationDueDate("2027-10-31")).toBe("2028-02-29");
    expect(registrationDueDate("2026-10-31")).toBe("2027-02-28");
    expect(registrationDueDate("2027-01-15")).toBe("2027-05-15");
    expect(addMonthsClamped("2027-08-31", 1)).toBe("2027-09-30");
  });
  it("TDS on property: 30 days from month end, certificate 15 days later, ₹50 lakh threshold", () => {
    expect(tdsDepositDueDate("2027-01-05")).toBe("2027-03-02");
    expect(tdsDepositDueDate("2028-01-31")).toBe("2028-03-01");
    expect(tdsDepositDueDate("2026-03-31")).toBe("2026-04-30");
    expect(tdsCertificateDueDate("2027-03-02")).toBe("2027-03-17");
    expect(tdsApplies(50_00_000_00n)).toBe(true);
    expect(tdsApplies(49_99_999_99n)).toBe(false);
  });
  it("picks the rule version and the form names in force on the event date", () => {
    const versions = [
      {
        code: "TDS_PROPERTY_1PCT",
        version: 1,
        effectiveFrom: "2013-06-01",
        effectiveTo: "2026-03-31",
        parameters: {},
        names: [],
      },
      {
        code: "TDS_PROPERTY_1PCT",
        version: 2,
        effectiveFrom: "2026-04-01",
        effectiveTo: null,
        parameters: {},
        names: [
          { until: "2026-03-31", depositForm: "Form 26QB" },
          { from: "2026-04-01", depositForm: "Form 141" },
        ],
      },
    ];
    expect(ruleVersionOn(versions, "TDS_PROPERTY_1PCT", "2026-03-31")?.version).toBe(1);
    expect(ruleVersionOn(versions, "TDS_PROPERTY_1PCT", "2026-04-01")?.version).toBe(2);
    expect(ruleVersionOn(versions, "TDS_PROPERTY_1PCT", "2010-01-01")).toBeNull();
    expect(namesOn(versions[1]!, "2026-03-31")?.depositForm).toBe("Form 26QB");
    expect(namesOn(versions[1]!, "2026-04-01")?.depositForm).toBe("Form 141");
  });
  it("RERA checks: over 10% without an agreement, possession passed with grace", () => {
    expect(overAdvanceLimit(10_00_000_00n, 1_00_00_000_00n)).toBe(false);
    expect(overAdvanceLimit(10_00_000_01n, 1_00_00_000_00n)).toBe(true);
    expect(possessionPassed("2027-12-31", 6, "2028-06-30")).toBe(false);
    expect(possessionPassed("2027-12-31", 6, "2028-07-01")).toBe(true);
  });
  it("deadline status and which reminder is due today", () => {
    expect(deadlineStatusOn("2027-03-10", "2027-03-11")).toBe("OVERDUE");
    expect(deadlineStatusOn("2027-03-10", "2027-03-05")).toBe("DUE_SOON");
    expect(deadlineStatusOn("2027-03-30", "2027-03-05")).toBe("UPCOMING");
    expect(reminderDueToday("2027-03-10", "2027-03-03", [7, 3, 1, 0])).toBe(7);
    expect(reminderDueToday("2027-03-10", "2027-03-10", [7, 3, 1, 0])).toBe(0);
    expect(reminderDueToday("2027-03-10", "2027-03-05", [7, 3, 1, 0])).toBeNull();
  });
});

describe("commission", () => {
  it("flat rate, slabs on the total, marginal slabs and fixed, with estimates", () => {
    const base = 1_00_00_000_00n; // ₹1 crore
    expect(
      calculateCommission(
        { rateBps: 200, slabMode: "FLAT_ON_TOTAL", base: "AGREEMENT_VALUE" },
        base,
      ).expectedMinor,
    ).toBe(
      "20000000", // 2% of ₹1 crore = ₹2 lakh
    );
    const slabs = [
      { uptoMinor: "500000000", rateBps: 100 },
      { uptoMinor: null, rateBps: 200 },
    ];
    expect(
      calculateCommission({ slabs, slabMode: "FLAT_ON_TOTAL", base: "AGREEMENT_VALUE" }, base)
        .expectedMinor,
    ).toBe("20000000");
    const marginal = calculateCommission(
      { slabs, slabMode: "MARGINAL", base: "AGREEMENT_VALUE" },
      base,
    );
    expect(marginal.expectedMinor).toBe("15000000"); // 1% of ₹50 lakh + 2% of ₹50 lakh
    expect(marginal.steps).toHaveLength(2);
    const fixed = calculateCommission(
      { fixedMinor: "5000000", slabMode: "FLAT_ON_TOTAL", base: "FIXED" },
      base,
    );
    expect(fixed.expectedMinor).toBe("5000000");
    expect(fixed.gstEstimateMinor).toBe("900000");
    expect(fixed.tdsEstimateMinor).toBe("100000");
  });
});

describe("file types by content", () => {
  it("checks the first bytes, never the name", () => {
    expect(sniffContentType(new TextEncoder().encode("%PDF-1.7 ..."))).toBe("application/pdf");
    expect(sniffContentType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffContentType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("image/png");
    expect(sniffContentType(new TextEncoder().encode("MZ executable"))).toBeNull();
  });
});
