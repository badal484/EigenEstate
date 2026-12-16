import { describe, expect, it } from "vitest";
import {
  CONSENT_TEXT,
  CONSENT_VERSION,
  LANGUAGE_LIST,
  PRICING_CONFIG,
  type PriceDisplayMode,
} from "../src/config/site";

describe("site configuration", () => {
  it("exposes all 11 supported languages with en and hi active", () => {
    expect(LANGUAGE_LIST).toHaveLength(11);
    expect(LANGUAGE_LIST.filter((l) => l.siteAvailable).map((l) => l.code)).toEqual(["en", "hi"]);
  });

  it("shows the approved prices of billing plan version 3 in demo-led 'from' mode", () => {
    expect(PRICING_CONFIG.isPlaceholder).toBe(false);
    expect(PRICING_CONFIG.priceDisplay).toBe("from");
    const allowedModes: PriceDisplayMode[] = ["from", "hidden"];
    expect(allowedModes).toContain(PRICING_CONFIG.priceDisplay);
    expect(PRICING_CONFIG.plans.map((p) => p.monthlyInr)).toEqual([3999, 14999, 44999]);
    expect(PRICING_CONFIG.gstRatePercent).toBe(18);
    expect(PRICING_CONFIG.plans.map((p) => p.code)).toEqual(["STARTER", "GROWTH", "ENTERPRISE"]);
  });

  it("includes pay-as-you-go AI calls on Starter and no unbacked claims", () => {
    const starter = PRICING_CONFIG.plans.find((p) => p.code === "STARTER");
    const enterprise = PRICING_CONFIG.plans.find((p) => p.code === "ENTERPRISE");
    expect(starter?.allowances.voiceMinutes).toContain("₹11/min");
    expect(starter?.features.en.join(" ")).not.toContain("English and Hindi to start");
    expect(enterprise?.features.en.join(" ")).not.toContain("account manager");
  });

  it("provides exact consent text in English and Hindi with a version", () => {
    expect(CONSENT_VERSION).toBe("2026-12-06-v1");
    expect(CONSENT_TEXT.en.length).toBeGreaterThan(20);
    expect(CONSENT_TEXT.hi.length).toBeGreaterThan(20);
  });
});
