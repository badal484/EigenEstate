import { describe, expect, it } from "vitest";
import { cityKey, scoreMatch, type MatchCandidate } from "../src/index.ts";

const home = (city: string): MatchCandidate => ({
  kind: "UNIT",
  id: "u1",
  priceMinor: null,
  unitType: null,
  areaHundredths: null,
  locality: null,
  city,
});

describe("city names (10 Dec call: Bangalore asked, Bengaluru stored)", () => {
  it("treats old and new names as one city", () => {
    expect(cityKey("Bangalore")).toBe(cityKey("Bengaluru"));
    expect(cityKey(" bombay ")).toBe("mumbai");
    expect(cityKey("Gurgaon")).toBe(cityKey("Gurugram"));
  });

  it("matches a Bengaluru home for a Bangalore buyer and never a Pune one", () => {
    expect(scoreMatch({ cities: ["Bangalore"] }, home("Bengaluru"))).not.toBeNull();
    expect(scoreMatch({ cities: ["Bangalore"] }, home("Pune"))).toBeNull();
  });
});
