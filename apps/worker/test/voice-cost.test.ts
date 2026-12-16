import { describe, expect, it } from "vitest";
import { matchTrunkRecords, usdToPaise, type CallForCost } from "../src/voice-cost.ts";

describe("usdToPaise", () => {
  it("converts exactly and rounds half up", () => {
    expect(usdToPaise("0.00238", "96.50")).toBe(23n); // 0.22967 rupees
    expect(usdToPaise("1", "96.50")).toBe(9650n);
    expect(usdToPaise("0.00000", "96.50")).toBe(0n);
    expect(usdToPaise("0.005", "1")).toBe(1n); // half a paisa rounds up
    expect(usdToPaise("0.0049", "1")).toBe(0n);
    expect(usdToPaise("0.1", "0.1")).toBe(1n);
  });

  it("refuses anything that is not a plain decimal", () => {
    expect(() => usdToPaise("-1", "96")).toThrow();
    expect(() => usdToPaise("1e3", "96")).toThrow();
    expect(() => usdToPaise("0.1", "")).toThrow();
  });
});

describe("matchTrunkRecords", () => {
  const t0 = new Date("2026-12-14T13:12:00Z");
  const at = (s: number) => new Date(t0.getTime() + s * 1000);
  const call = (id: string, to: string | null, startS: number): CallForCost => ({
    id,
    toNumber: to,
    startedAt: at(startS),
    telephonyMinor: 0n,
  });
  const rec = (to: string, initS: number, usd = "0.00238") => ({
    toNumber: to,
    initiatedAt: at(initS),
    totalUsd: usd,
  });

  it("pairs a record with the call to the same number that started just before it", () => {
    const calls = [call("a", "+919990000001", 0), call("b", "+919990000002", 0)];
    const pairs = matchTrunkRecords([rec("919990000001", 4)], calls);
    expect(pairs.map((p) => p.call.id)).toEqual(["a"]);
  });

  it("skips records outside the window, for unknown numbers, or that fit two calls", () => {
    const calls = [
      call("a", "+919990000001", 0),
      call("b", "+919990000003", 0),
      call("c", "+919990000003", 20),
    ];
    expect(matchTrunkRecords([rec("919990000001", 90)], calls)).toEqual([]);
    expect(matchTrunkRecords([rec("919990000001", -30)], calls)).toEqual([]);
    expect(matchTrunkRecords([rec("919990000009", 4)], calls)).toEqual([]);
    expect(matchTrunkRecords([rec("919990000003", 25)], calls)).toEqual([]);
  });

  it("skips a call that two records fit", () => {
    const calls = [call("a", "+919990000001", 0)];
    expect(matchTrunkRecords([rec("919990000001", 3), rec("919990000001", 8)], calls)).toEqual(
      [],
    );
  });
});
