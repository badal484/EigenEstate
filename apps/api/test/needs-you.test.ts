import { describe, expect, it } from "vitest";
import { planNeedsYou } from "../src/lib/needs-you.ts";

const co = (over: Partial<Parameters<typeof planNeedsYou>[0]["companies"][number]>) => ({
  organizationId: "00000000-0000-4000-8000-000000000001",
  name: "Example Homes",
  billingStatus: "ACTIVE",
  walletPaise: 100_000n,
  unpaidPaise: 0n,
  calls30d: 10,
  ...over,
});

describe("planNeedsYou", () => {
  it("is empty when all is well", () => {
    expect(
      planNeedsYou({
        checks: [{ key: "backup", status: "ok", values: {} }],
        ticketsWaiting: 0,
        lowBalancePaise: 50_000n,
        companies: [co({})],
      }),
    ).toEqual([]);
  });

  it("puts placeholder invoice details and bad checks first, then today, then info", () => {
    const items = planNeedsYou({
      checks: [
        { key: "disk", status: "warn", values: {} },
        { key: "invoiceDetails", status: "warn", values: {} },
        { key: "backup", status: "bad", values: {} },
      ],
      ticketsWaiting: 2,
      lowBalancePaise: 50_000n,
      companies: [
        co({ name: "New Co", billingStatus: "AWAITING_PAYMENT" }),
        co({ name: "Low Co", walletPaise: 18_000n }),
        co({ name: "Late Co", billingStatus: "PAST_DUE", unpaidPaise: 299_900n }),
      ],
    });
    expect(items.map((i) => i.kind)).toEqual([
      "invoiceDetails",
      "health.backup",
      "health.disk",
      "ticketsWaiting",
      "lowWallet",
      "unpaid",
      "awaitingPayment",
    ]);
    expect(items.find((i) => i.kind === "lowWallet")).toMatchObject({
      companyName: "Low Co",
      amountPaise: "18000",
    });
  });

  it("does not warn about a low wallet for a company that does not call", () => {
    const items = planNeedsYou({
      checks: [],
      ticketsWaiting: 0,
      lowBalancePaise: 50_000n,
      companies: [co({ walletPaise: 0n, calls30d: 0 })],
    });
    expect(items).toEqual([]);
  });
});
