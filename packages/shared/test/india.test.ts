import { describe, expect, it } from "vitest";
import { gstinCheckChar, INDIAN_STATES, isValidGstin, isValidPan } from "../src/india.ts";

// Fictional tax ids built for tests (not real businesses).
const FICTIONAL_PAN = "AAAPZ1234C";
const fictionalGstin = (state = "27") => {
  const first14 = `${state}${FICTIONAL_PAN}1Z`;
  return first14 + gstinCheckChar(first14);
};

describe("Indian states", () => {
  it("lists 28 states and 8 union territories with unique codes", () => {
    expect(INDIAN_STATES.filter((s) => s.type === "STATE")).toHaveLength(28);
    expect(INDIAN_STATES.filter((s) => s.type === "UT")).toHaveLength(8);
    expect(new Set(INDIAN_STATES.map((s) => s.code)).size).toBe(36);
    expect(new Set(INDIAN_STATES.map((s) => s.gst)).size).toBe(36);
  });
});

describe("PAN", () => {
  it("accepts the right format and holder type", () => {
    expect(isValidPan(FICTIONAL_PAN)).toBe(true);
    expect(isValidPan("aaapz1234c")).toBe(true);
    expect(isValidPan("AAAXZ1234C")).toBe(false); // X is not a holder type
    expect(isValidPan("AAAP1234C")).toBe(false);
    expect(isValidPan("AAAPZ12345")).toBe(false);
  });
});

describe("GSTIN", () => {
  it("accepts a GSTIN with a correct check character", () => {
    expect(fictionalGstin()).toBe("27AAAPZ1234C1Z0");
    expect(isValidGstin(fictionalGstin())).toBe(true);
    expect(isValidGstin(` ${fictionalGstin("07").toLowerCase()} `)).toBe(true);
  });

  it("rejects a wrong check character, unknown state or bad PAN part", () => {
    const good = fictionalGstin();
    expect(isValidGstin(`${good.slice(0, 14)}1`)).toBe(false);
    expect(isValidGstin(`00${good.slice(2)}`)).toBe(false);
    const badPan = "27AAAXZ1234C1Z";
    expect(isValidGstin(badPan + gstinCheckChar(badPan))).toBe(false);
    expect(isValidGstin("27AAAPZ1234C1X0")).toBe(false); // 14th must be Z
    expect(isValidGstin("short")).toBe(false);
  });
});
