import { describe, expect, it } from "vitest";
import { buildFacts, checkGrounding, extractMentions } from "../src/guardrails/grounding.ts";

const facts = (
  toolResults: unknown[],
  customerText = "",
  passages: string[] = [],
  context: string[] = [],
) => buildFacts({ toolResults, passages, customerText, context });

describe("grounding check", () => {
  const quote = {
    unit: "Skyline A-1203",
    totalMinor: "1253000000",
    lines: [{ label: "Basic price", amountMinor: "1193333300" }],
    carpetAreaHundredths: 125000,
    gstRateBps: 500,
    possessionDate: "2027-12-31",
    reraNumber: "P52100012345",
  };

  it("accepts crore and lakh roundings of a paise amount", () => {
    const f = facts([quote]);
    expect(checkGrounding("The total is about ₹1.25 crore.", f).ok).toBe(true);
    expect(checkGrounding("Total ₹1,25,30,000 (indicative).", f).ok).toBe(true);
    expect(checkGrounding("कुल कीमत लगभग 125.3 लाख है।", f).ok).toBe(true);
    expect(checkGrounding("Total 1.25 Cr", f).ok).toBe(true);
  });

  it("rejects an amount that is not in the facts", () => {
    const r = checkGrounding("It costs ₹1.10 crore after a special discount.", facts([quote]));
    expect(r.ok).toBe(false);
    expect(r.misses[0]?.kind).toBe("MONEY");
  });

  it("checks areas, percentages, dates, months and RERA numbers", () => {
    const f = facts([quote]);
    expect(checkGrounding("Carpet area 1,250 sq ft, GST 5%.", f).ok).toBe(true);
    expect(checkGrounding("Possession by December 2027 (31/12/2027).", f).ok).toBe(true);
    expect(checkGrounding("RERA number P52100012345.", f).ok).toBe(true);
    expect(checkGrounding("RERA number P52100099999.", f).ok).toBe(false);
    expect(checkGrounding("Possession in March 2026.", f).ok).toBe(false);
    expect(checkGrounding("Carpet area 1,400 sq ft.", f).ok).toBe(false);
  });

  it("allows the customer's own numbers and small counts", () => {
    const f = facts([], "2BHK under 80 lakh please");
    expect(checkGrounding("Here are 3 options for a 2 BHK under ₹80 lakh:", f).ok).toBe(true);
    expect(checkGrounding("Here are options from ₹70-80 lakh", f).ok).toBe(false);
  });

  it("reads Devanagari digits and Hindi scale words", () => {
    const f = facts([{ priceMinor: "785000000" }]);
    expect(checkGrounding("कीमत ₹७८.५ लाख है", f).ok).toBe(true);
    expect(checkGrounding("कीमत ८१ लाख है", f).ok).toBe(false);
  });

  it("matches visit slot times in India time", () => {
    const f = facts([{ slots: [{ start: "2026-12-12T05:30:00.000Z" }] }]);
    expect(checkGrounding("Saturday 12 Dec at 11:00 am works.", f).ok).toBe(true);
    expect(checkGrounding("Saturday 12 Dec at 4 pm works.", f).ok).toBe(false);
  });

  it("finds mentions of each kind", () => {
    const kinds = extractMentions("₹85 lakh, 1200 sq ft, 15 Mar 2027, 10:30, 2028").map(
      (m) => m.kind,
    );
    expect(kinds).toEqual(expect.arrayContaining(["MONEY", "AREA", "DATE", "TIME", "YEAR"]));
  });
});
