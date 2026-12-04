import { describe, expect, it } from "vitest";
import {
  applyRequirementChange,
  buildPaymentSchedule,
  calculateCostSheet,
  checkPaymentPlan,
  containsAadhaarLikeNumber,
  decideContact,
  DEFAULT_CONTACT_RULES,
  fieldsWithAadhaar,
  hundredthsToSqm,
  parseCsv,
  parseCsvWithHeaders,
  rankMatches,
  sqftToHundredths,
  toCsv,
  verhoeffValid,
  type ContactFacts,
  type MatchCandidate,
  type PriceListTerms,
} from "../src/crm/index.ts";
import { calendarDate } from "../src/time.ts";

/** Appends the Verhoeff check digit, giving a fictional number that passes the checksum. */
function withCheckDigit(first11: string): string {
  for (let d = 0; d <= 9; d++) if (verhoeffValid(first11 + d)) return first11 + d;
  throw new Error("unreachable");
}

describe("Aadhaar-like numbers", () => {
  const fake = withCheckDigit("23456789012");
  it("finds them with or without spaces", () => {
    expect(containsAadhaarLikeNumber(`ID ${fake}`)).toBe(true);
    expect(
      containsAadhaarLikeNumber(`${fake.slice(0, 4)} ${fake.slice(4, 8)} ${fake.slice(8)}`),
    ).toBe(true);
    expect(fieldsWithAadhaar({ name: "Asha", notes: [`no. ${fake}`] })).toEqual(["notes.0"]);
  });
  it("ignores numbers that fail the checksum, start with 0/1, are phones or are longer", () => {
    const wrong = fake.slice(0, 11) + String((Number(fake[11]) + 1) % 10);
    expect(containsAadhaarLikeNumber(wrong)).toBe(false);
    expect(containsAadhaarLikeNumber(withCheckDigit("13456789012"))).toBe(false);
    expect(containsAadhaarLikeNumber(`+${fake}`)).toBe(false);
    expect(containsAadhaarLikeNumber(`${fake}5`)).toBe(false);
    expect(containsAadhaarLikeNumber("Budget 1,20,00,000 for 2BHK in Baner")).toBe(false);
    expect(containsAadhaarLikeNumber(null)).toBe(false);
  });
});

describe("areas", () => {
  it("stores hundredths of a square foot exactly and shows square metres", () => {
    expect(sqftToHundredths("1,234.5")).toBe(123450);
    expect(sqftToHundredths(650)).toBe(65000);
    expect(() => sqftToHundredths("-3")).toThrow();
    expect(() => sqftToHundredths("12.345")).toThrow();
    expect(hundredthsToSqm(107639)).toBe(100);
  });
});

describe("price calculation", () => {
  const terms: PriceListTerms = {
    baseRateMinorPerSqft: 850_000n, // Rs 8,500 per sq ft
    floorRiseMinorPerSqftPerFloor: 5_000n, // Rs 50 per floor above the 4th
    floorRiseFromFloor: 4,
    plcMinorPerSqft: { EAST: 20_000n },
    parkingMinorEach: 50_000_000n, // Rs 5 lakh
    otherCharges: [{ label: "Club house", amountMinor: 20_000_000n }],
    gstRateBps: 500,
  };
  it("adds base, floor rise, PLC, parking, other charges and GST in paise", () => {
    const sheet = calculateCostSheet(terms, {
      carpetAreaHundredths: 65_050, // 650.50 sq ft
      floor: 10,
      facing: "EAST",
      parkingSlots: 1,
    });
    const byKind = Object.fromEntries(sheet.lines.map((l) => [l.kind, l.amountMinor]));
    expect(byKind.BASIC).toBe(552_925_000n); // 8500 x 650.5 = 55,29,250.00
    expect(byKind.FLOOR_RISE).toBe(19_515_000n); // 6 floors x 50 x 650.5
    expect(byKind.PLC).toBe(13_010_000n);
    expect(byKind.PARKING).toBe(50_000_000n);
    expect(byKind.OTHER).toBe(20_000_000n);
    expect(sheet.subtotalMinor).toBe(655_450_000n);
    expect(sheet.gstMinor).toBe(32_772_500n);
    expect(sheet.totalMinor).toBe(sheet.subtotalMinor + sheet.gstMinor);
  });
  it("leaves out lines that do not apply", () => {
    const sheet = calculateCostSheet(terms, {
      carpetAreaHundredths: 100,
      floor: 2,
      parkingSlots: 0,
    });
    expect(sheet.lines.map((l) => l.kind)).toEqual(["BASIC", "OTHER", "GST"]);
  });
});

describe("payment plans", () => {
  const m = (percentBps: number, extra: object = {}) => ({
    name: { en: "Instalment" },
    percentBps,
    dueRule: "ON_BOOKING" as const,
    ...extra,
  });
  it("percentages must add up to exactly 100", () => {
    expect(checkPaymentPlan([m(1000), m(9000)])).toEqual([]);
    expect(checkPaymentPlan([m(1000), m(8999)])).toContain("TOTAL_NOT_100");
    expect(checkPaymentPlan([m(1000), m(9001)])).toContain("TOTAL_NOT_100");
    expect(checkPaymentPlan([])).toContain("EMPTY");
    expect(checkPaymentPlan([m(0), m(10000)])).toContain("NON_POSITIVE_PERCENT");
    expect(checkPaymentPlan([m(10000, { dueRule: "DAYS_AFTER_BOOKING" })])).toContain(
      "DUE_DAYS_MISSING",
    );
    expect(checkPaymentPlan([m(10000, { name: { en: " " } })])).toContain("NAME_MISSING");
  });
  it("splits a total exactly, with dates where they are known", () => {
    const schedule = buildPaymentSchedule(
      [
        m(1000),
        m(3333, { dueRule: "DAYS_AFTER_BOOKING", dueDays: 30 }),
        m(5667, { dueRule: "ON_CONSTRUCTION_STAGE", stageName: "Slab 10" }),
      ],
      1_000_001n,
      calendarDate("2026-12-31"),
    );
    expect(schedule.map((s) => s.amountMinor)).toEqual([100_000n, 333_300n, 566_701n]);
    expect(schedule.reduce((s, i) => s + i.amountMinor, 0n)).toBe(1_000_001n);
    expect(schedule.map((s) => s.dueDate)).toEqual(["2026-12-31", "2027-01-30", null]);
  });
});

describe("canContact decision", () => {
  const facts: ContactFacts = {
    optedOutOfEverything: false,
    address: "+919876500001",
    suppressed: false,
    latestConsent: "GRANTED",
    marketingSentLast7Days: 0,
    dnd: "NOT_REGISTERED",
  };
  // 10:00 India time = 04:30 UTC
  const daytime = new Date("2026-12-07T04:30:00Z");
  const decide = (
    over: Partial<ContactFacts> = {},
    channel: "CALL" | "WHATSAPP" | "SMS" | "EMAIL" = "WHATSAPP",
    purpose: "MARKETING" | "SERVICE" = "MARKETING",
    at = daytime,
    rules = DEFAULT_CONTACT_RULES,
  ) => decideContact(channel, purpose, at, { ...facts, ...over }, rules).reason;

  it("allows when everything is in order", () => {
    expect(decide()).toBe("OK");
  });
  it("gives the first reason that blocks", () => {
    expect(decide({ optedOutOfEverything: true })).toBe("OPTED_OUT");
    expect(decide({ address: null })).toBe("INVALID_NUMBER");
    expect(decide({ address: null }, "EMAIL")).toBe("INVALID_EMAIL");
    expect(decide({ suppressed: true })).toBe("SUPPRESSED");
    expect(decide({ latestConsent: null })).toBe("NO_CONSENT");
    expect(decide({ latestConsent: "WITHDRAWN" })).toBe("WITHDRAWN");
    expect(decide({ marketingSentLast7Days: 3 })).toBe("WEEKLY_LIMIT");
    expect(decide({ marketingSentLast7Days: 3 }, "WHATSAPP", "SERVICE")).toBe("OK");
  });
  it("needs a DND check for marketing calls and SMS only", () => {
    expect(decide({ dnd: "NOT_CHECKED" }, "CALL")).toBe("DND_CHECK_NEEDED");
    expect(decide({ dnd: "NOT_CHECKED" }, "SMS")).toBe("DND_CHECK_NEEDED");
    expect(decide({ dnd: "REGISTERED" }, "SMS")).toBe("DND_REGISTERED");
    expect(decide({ dnd: "NOT_CHECKED" }, "WHATSAPP")).toBe("OK");
    expect(decide({ dnd: "NOT_CHECKED" }, "CALL", "SERVICE")).toBe("OK");
  });
  it("respects quiet hours exactly at 09:00 and 21:00 India time", () => {
    const at = (utc: string) => new Date(`2026-12-07T${utc}Z`);
    expect(decide({}, "CALL", "SERVICE", at("03:29:59"))).toBe("QUIET_HOURS"); // 08:59:59 IST
    expect(decide({}, "CALL", "SERVICE", at("03:30:00"))).toBe("OK"); // 09:00:00 IST
    expect(decide({}, "CALL", "SERVICE", at("15:29:59"))).toBe("OK"); // 20:59:59 IST
    expect(decide({}, "CALL", "SERVICE", at("15:30:00"))).toBe("QUIET_HOURS"); // 21:00 IST
    // 23:45 UTC on the 6th is 05:15 IST on the 7th: the date line in UTC does not matter.
    expect(decide({}, "WHATSAPP", "MARKETING", new Date("2026-12-06T23:45:00Z"))).toBe(
      "QUIET_HOURS",
    );
    // Service messages (not calls) may go at any time.
    expect(decide({}, "WHATSAPP", "SERVICE", at("17:00:00"))).toBe("OK");
  });
  it("uses the stricter of company and legal rules, and avoided days", () => {
    const company = {
      ...DEFAULT_CONTACT_RULES,
      quietEndsMinute: 10 * 60,
      quietStartsMinute: 23 * 60,
    };
    // 09:30 IST: legal allows, company does not.
    expect(decide({}, "CALL", "SERVICE", new Date("2026-12-07T04:00:00Z"), company)).toBe(
      "QUIET_HOURS",
    );
    // 21:30 IST: company would allow until 23:00, but the law stops at 21:00.
    expect(decide({}, "CALL", "SERVICE", new Date("2026-12-07T16:00:00Z"), company)).toBe(
      "QUIET_HOURS",
    );
    // 2026-12-06 is a Sunday.
    const noSunday = { ...DEFAULT_CONTACT_RULES, avoidDays: [0] };
    expect(decide({}, "CALL", "SERVICE", new Date("2026-12-06T06:00:00Z"), noSunday)).toBe(
      "AVOID_DAY",
    );
    expect(decide({}, "CALL", "SERVICE", new Date("2026-12-07T06:00:00Z"), noSunday)).toBe("OK");
  });
});

describe("requirement changes", () => {
  const current = {
    budgetMaxMinor: "1000000000",
    unitTypes: ["BHK2" as const],
    localities: ["Baner"],
  };
  it("a person may change and clear values", () => {
    const r = applyRequirementChange(
      current,
      { budgetMaxMinor: null, localities: ["Aundh"] },
      "USER",
    );
    expect(r.next.budgetMaxMinor).toBeNull();
    expect(r.next.localities).toEqual(["Aundh"]);
    expect(r.changedFields.sort()).toEqual(["budgetMaxMinor", "localities"]);
    expect(r.conflicts).toEqual([]);
  });
  it("the AI advisor only adds; disagreements become conflicts and nothing is erased", () => {
    const r = applyRequirementChange(
      current,
      {
        budgetMaxMinor: "800000000", // differs -> conflict
        unitTypes: [], // would erase -> ignored
        localities: ["Baner", "Wakad"], // adds Wakad
        financing: "LOAN", // empty before -> filled
      },
      "AI_ADVISOR",
    );
    expect(r.next.budgetMaxMinor).toBe("1000000000");
    expect(r.next.unitTypes).toEqual(["BHK2"]);
    expect(r.next.localities).toEqual(["Baner", "Wakad"]);
    expect(r.next.financing).toBe("LOAN");
    expect(r.conflicts).toEqual([
      { field: "budgetMaxMinor", current: "1000000000", suggested: "800000000" },
    ]);
    expect(r.changedFields.sort()).toEqual(["financing", "localities"]);
  });
});

describe("matching", () => {
  const c = (id: string, over: Partial<MatchCandidate>): MatchCandidate => ({
    kind: "UNIT",
    id,
    priceMinor: 900_000_000n,
    unitType: "BHK2",
    areaHundredths: 65_000,
    locality: "Baner",
    city: "Pune",
    ...over,
  });
  it("excludes clear mismatches and sorts by closeness", () => {
    const req = {
      budgetMaxMinor: "1000000000",
      unitTypes: ["BHK2" as const],
      cities: ["pune"],
      localities: ["Baner"],
    };
    const ranked = rankMatches(req, [
      c("perfect", {}),
      c("other-locality", { locality: "Wakad" }),
      c("half-bhk-away", { unitType: "BHK2_5" }),
      c("over-budget", { priceMinor: 1_200_000_000n }),
      c("other-city", { city: "Mumbai" }),
      c("shop", { unitType: "SHOP" }),
    ]);
    expect(ranked.map((r) => r.candidate.id)).toEqual([
      "perfect",
      "other-locality",
      "half-bhk-away",
    ]);
    expect(ranked[0]!.score).toBe(100);
    expect(ranked[0]!.reasons).toEqual(["BUDGET", "TYPE", "CITY", "LOCALITY"]);
  });
});

describe("CSV", () => {
  it("reads quotes, commas and line breaks inside fields", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"\nthere'],
    ]);
    expect(parseCsvWithHeaders("﻿Name,Phone\nAsha,98765 00001").rows).toEqual([
      { Name: "Asha", Phone: "98765 00001" },
    ]);
  });
  it("writes safe CSV (no spreadsheet formulas)", () => {
    expect(
      toCsv(
        ["n", "v"],
        [
          ["=HYPERLINK(1)", 'a "b"'],
          ["+91", null],
        ],
      ),
    ).toBe('n,v\r\n\'=HYPERLINK(1),"a ""b"""\r\n\'+91,\r\n');
  });
});
