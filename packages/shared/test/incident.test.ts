import { describe, expect, it } from "vitest";
import { incidentBodySchema } from "../src/support/api.ts";

describe("incident banner input", () => {
  it("accepts English and Hindi only (other languages fall back to English)", () => {
    const r = incidentBodySchema.safeParse({
      message: { en: "WhatsApp messages are delayed.", hi: "WhatsApp संदेशों में देरी है।" },
      severity: "WARNING",
    });
    expect(r.success).toBe(true);
  });

  it("needs both English and Hindi", () => {
    expect(incidentBodySchema.safeParse({ message: { en: "Delayed." } }).success).toBe(false);
  });

  it("refuses a message longer than 500 characters", () => {
    const long = "a".repeat(501);
    expect(incidentBodySchema.safeParse({ message: { en: long, hi: "ठीक" } }).success).toBe(false);
  });
});
