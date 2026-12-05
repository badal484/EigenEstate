import { describe, expect, it } from "vitest";
import { guessSeries, phoneNumberBodySchema, purposeForCall, seriesFits } from "../src/index.ts";

describe("calling number series", () => {
  it("promotional calls only from the 140 series", () => {
    expect(seriesFits("OUTBOUND_PROMOTIONAL", "SERIES_140")).toBe(true);
    for (const s of ["SERIES_1600", "MOBILE", "LANDLINE", "TOLL_FREE"] as const)
      expect(seriesFits("OUTBOUND_PROMOTIONAL", s)).toBe(false);
  });
  it("service calls never from the 140 series or toll free", () => {
    expect(seriesFits("OUTBOUND_SERVICE", "SERIES_140")).toBe(false);
    expect(seriesFits("OUTBOUND_SERVICE", "TOLL_FREE")).toBe(false);
    expect(seriesFits("OUTBOUND_SERVICE", "SERIES_1600")).toBe(true);
    expect(seriesFits("OUTBOUND_SERVICE", "SERIES_1601")).toBe(true);
    expect(seriesFits("OUTBOUND_PROMOTIONAL", "SERIES_1601")).toBe(false);
    expect(seriesFits("OUTBOUND_SERVICE", "MOBILE")).toBe(true);
  });
  it("140 numbers cannot receive the advisor's calls", () => {
    expect(seriesFits("INBOUND_ADVISOR", "SERIES_140")).toBe(false);
  });
  it("guesses the series from the number", () => {
    expect(guessSeries("+911401234567")).toBe("SERIES_140");
    expect(guessSeries("+91160012345")).toBe("SERIES_1600");
    expect(guessSeries("+91160112345")).toBe("SERIES_1601");
    expect(guessSeries("+9118001234567")).toBe("TOLL_FREE");
    expect(guessSeries("+919000000001")).toBe("MOBILE");
    expect(guessSeries("+912212345678")).toBe("LANDLINE");
    expect(guessSeries("+14155550100")).toBeNull();
  });
  it("marketing calls need a promotional number", () => {
    expect(purposeForCall("MARKETING")).toBe("OUTBOUND_PROMOTIONAL");
    expect(purposeForCall("SERVICE")).toBe("OUTBOUND_SERVICE");
  });
  it("the number form refuses a series that does not fit the purpose", () => {
    const r = phoneNumberBodySchema.safeParse({
      e164: "+919000000001",
      purpose: "OUTBOUND_PROMOTIONAL",
      series: "MOBILE",
      provider: "FAKE",
    });
    expect(r.success).toBe(false);
  });
});
