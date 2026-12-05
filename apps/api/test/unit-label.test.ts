import { describe, expect, it } from "vitest";
import { unitLabel } from "../src/routes/crm/properties.ts";

describe("unitLabel", () => {
  it("joins tower and unit number", () => {
    expect(unitLabel({ unitNumber: "101", tower: { name: "A" } })).toBe("A-101");
  });

  it("does not repeat a tower name the unit number already has", () => {
    expect(unitLabel({ unitNumber: "A-101", tower: { name: "A" } })).toBe("A-101");
    expect(unitLabel({ unitNumber: "Wing B 204", tower: { name: "Wing B" } })).toBe("Wing B 204");
  });

  it("uses the unit number alone without a tower", () => {
    expect(unitLabel({ unitNumber: "Shop 3", tower: null })).toBe("Shop 3");
  });
});
