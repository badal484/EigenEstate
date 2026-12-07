import type { BillingPlan } from "@prisma/client";
import { describe, expect, it } from "vitest";
import type { CalendarDate } from "@eigen/shared";
import { upgradeLine } from "../src/billing/subscription.ts";

const day = (value: string) => value as CalendarDate;
const plan = (code: string, monthly: bigint, includedSeats: number, extraSeat: bigint) =>
  ({
    id: code,
    code,
    name: { en: code === "STARTER" ? "Starter" : "Growth" },
    monthlyPriceMinor: monthly,
    yearlyPriceMinor: monthly * 10n,
    includedSeats,
    extraSeatMinor: extraSeat,
  }) as unknown as BillingPlan;

const STARTER = plan("STARTER", 299_900n, 3, 79_900n);
const GROWTH = plan("GROWTH", 999_900n, 10, 69_900n);
const PERIOD = { start: day("2026-12-06"), end: day("2027-01-06") }; // 31 days

describe("upgradeLine (pay the rest of the period)", () => {
  it("charges the period price difference, seats included, for the days left", () => {
    // Starter with 5 seats: 2,999 + 2 × 799 = 4,597; Growth: 9,999. Difference 5,402 for 30 of 31 days.
    const line = upgradeLine({
      from: STARTER,
      to: GROWTH,
      interval: "MONTHLY",
      seats: 5,
      period: PERIOD,
      today: day("2026-12-07"),
    });
    expect(line).toEqual({
      description: "Upgrade from Starter to Growth plan, 2026-12-07 to 2027-01-05 (30 of 31 days)",
      quantity: 1,
      unitMinor: 522_774n, // 540,200 × 30 / 31 = 522,774.19
    });
  });

  it("charges the whole difference on the first day and one day's worth on the last", () => {
    const at = (today: string) =>
      upgradeLine({
        from: STARTER,
        to: GROWTH,
        interval: "MONTHLY",
        seats: 1,
        period: PERIOD,
        today: day(today),
      })?.unitMinor;
    expect(at("2026-12-06")).toBe(700_000n);
    expect(at("2027-01-05")).toBe(22_581n); // 700,000 / 31 = 22,580.65
  });

  it("rounds half a paisa up", () => {
    const a = plan("STARTER", 100n, 1, 0n);
    const b = plan("GROWTH", 162n, 1, 0n);
    const line = upgradeLine({
      from: a,
      to: b,
      interval: "MONTHLY",
      seats: 1,
      period: { start: day("2026-12-01"), end: day("2026-12-05") },
      today: day("2026-12-04"),
    });
    expect(line?.unitMinor).toBe(16n); // 62 × 1 / 4 = 15.5
  });

  it("owes nothing for a cheaper plan or the same price", () => {
    const input = {
      interval: "MONTHLY" as const,
      seats: 1,
      period: PERIOD,
      today: day("2026-12-07"),
    };
    expect(upgradeLine({ ...input, from: GROWTH, to: STARTER })).toBeNull();
    expect(upgradeLine({ ...input, from: STARTER, to: STARTER })).toBeNull();
  });
});
