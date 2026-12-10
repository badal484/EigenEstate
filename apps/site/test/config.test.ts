import { describe, expect, it } from "vitest";
import { CONSENT_TEXT, CONSENT_VERSION, LANGUAGE_LIST, PRICING_CONFIG } from "../src/config/site";

describe("site configuration", () => {
  it("exposes all 11 supported languages with en and hi active", () => {
    expect(LANGUAGE_LIST).toHaveLength(11);
    expect(LANGUAGE_LIST.filter((l) => l.siteAvailable).map((l) => l.code)).toEqual(["en", "hi"]);
  });

  it("shows the approved prices of billing plan version 2", () => {
    expect(PRICING_CONFIG.isPlaceholder).toBe(false);
    expect(PRICING_CONFIG.plans.map((p) => p.monthlyInr)).toEqual([2999, 9999, null]);
    expect(PRICING_CONFIG.gstRatePercent).toBe(18);
    expect(PRICING_CONFIG.plans.map((p) => p.code)).toEqual(["STARTER", "GROWTH", "ENTERPRISE"]);
  });

  it("provides exact consent text in English and Hindi with a version", () => {
    expect(CONSENT_VERSION).toBe("2026-12-06-v1");
    expect(CONSENT_TEXT.en.length).toBeGreaterThan(20);
    expect(CONSENT_TEXT.hi.length).toBeGreaterThan(20);
  });
});
