import { describe, expect, it } from "vitest";
import { NAV_GROUPS, navGroupsFor, openBeforePayment } from "./Sidebar.tsx";

describe("menu before the first payment (ADR 0075)", () => {
  it("opens only billing and the person's own account", () => {
    expect(openBeforePayment("/billing")).toBe(true);
    expect(openBeforePayment("/billing/plans")).toBe(true);
    expect(openBeforePayment("/account/sessions")).toBe(true);
    expect(openBeforePayment("/billingx")).toBe(false);
    expect(openBeforePayment("/contacts")).toBe(false);
    expect(openBeforePayment("/")).toBe(false);
    expect(openBeforePayment(undefined)).toBe(false);
  });

  it("shows a short menu of billing and account pages, plus the staff menu", () => {
    const groups = navGroupsFor(true);
    const companyItems = groups.flatMap((g) => g.items).filter((i) => !i.platform);
    expect(companyItems.map((i) => i.key)).toEqual(["billing", "profile", "sessions", "twoStep"]);
    expect(companyItems.every((i) => openBeforePayment(i.to))).toBe(true);
    expect(groups[0]!.heading).toBeUndefined();
    expect(groups.some((g) => g.heading === "platform")).toBe(true);
  });

  it("keeps the full menu once a plan is paid", () => {
    expect(navGroupsFor(false)).toBe(NAV_GROUPS);
  });
});
