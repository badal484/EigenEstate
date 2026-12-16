import { describe, expect, it } from "vitest";
import { billableMinutes } from "../src/voice/after-call.ts";

const at = new Date("2026-12-16T10:00:00Z");

describe("billableMinutes", () => {
  it("never charges a call nobody answered, however long it rang", () => {
    expect(billableMinutes({ answeredAt: null, durationSeconds: 121 })).toBe(0);
    expect(billableMinutes({ answeredAt: null, durationSeconds: null })).toBe(0);
  });

  it("rounds an answered call up to whole minutes", () => {
    expect(billableMinutes({ answeredAt: at, durationSeconds: 27 })).toBe(1);
    expect(billableMinutes({ answeredAt: at, durationSeconds: 60 })).toBe(1);
    expect(billableMinutes({ answeredAt: at, durationSeconds: 61 })).toBe(2);
  });

  it("charges nothing for an answered call with no recorded duration", () => {
    expect(billableMinutes({ answeredAt: at, durationSeconds: null })).toBe(0);
    expect(billableMinutes({ answeredAt: at, durationSeconds: -5 })).toBe(0);
  });
});
