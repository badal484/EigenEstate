import { describe, expect, it } from "vitest";
import { formatPhoneInternational, isE164, normalizePhone, phoneSchema } from "../src/phone.ts";

// Fictional test numbers only. Never put real phone numbers in this repo.
describe("phone", () => {
  it("normalizes common Indian input forms to E.164", () => {
    expect(normalizePhone("98765 00001")).toBe("+919876500001");
    expect(normalizePhone("+91-98765-00001")).toBe("+919876500001");
    expect(normalizePhone("098765 00001")).toBe("+919876500001");
    expect(normalizePhone("+1 202 555 0143", "IN")).toBe("+12025550143");
  });

  it("rejects invalid numbers", () => {
    expect(normalizePhone("12345")).toBeUndefined();
    expect(normalizePhone("not a phone")).toBeUndefined();
    expect(phoneSchema.safeParse("123").success).toBe(false);
  });

  it("checks and displays E.164", () => {
    expect(isE164("+919876500001")).toBe(true);
    expect(isE164("9876500001")).toBe(false);
    expect(phoneSchema.parse("98765 00001")).toBe("+919876500001");
    expect(formatPhoneInternational(phoneSchema.parse("9876500001"))).toBe("+91 98765 00001");
  });
});
