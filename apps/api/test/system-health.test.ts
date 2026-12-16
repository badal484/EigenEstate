import { describe, expect, it } from "vitest";
import {
  type HealthFacts,
  invoiceDetailsArePlaceholder,
  overallStatus,
  planHealthChecks,
} from "../src/lib/system-health.ts";

const now = new Date("2026-12-17T06:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const fine: HealthFacts = {
  now,
  backup: { ok: true, finishedAt: hoursAgo(8), offsite: "copied" },
  diskUsedPct: 30,
  outboxPending: 2,
  outboxOldestSeconds: 5,
  outboxFailedDay: 0,
  outboxLagLimitSeconds: 120,
  webhookFailedHour: 0,
  callsHour: 10,
  callsFailedHour: 1,
  callsSpeechFailedHour: 0,
  callsStuck: 0,
  dbUsedPct: 30,
  dbLimitPct: 80,
  invoiceDetailsPlaceholder: false,
};
const status = (f: Partial<HealthFacts>) =>
  Object.fromEntries(planHealthChecks({ ...fine, ...f }).map((c) => [c.key, c.status]));

describe("planHealthChecks", () => {
  it("is all green on a good day", () => {
    const checks = planHealthChecks(fine);
    expect(checks.every((c) => c.status === "ok")).toBe(true);
    expect(overallStatus(checks)).toBe("healthy");
  });

  it("flags a failed, missing or old backup, and a backup kept only on the server", () => {
    expect(
      status({ backup: { ok: false, finishedAt: hoursAgo(2), failedStep: "files archive" } })
        .backup,
    ).toBe("bad");
    expect(status({ backup: null }).backup).toBe("bad");
    expect(
      status({ backup: { ok: true, finishedAt: hoursAgo(30), offsite: "copied" } }).backup,
    ).toBe("bad");
    expect(
      status({ backup: { ok: true, finishedAt: hoursAgo(8), offsite: "not configured" } }).offsite,
    ).toBe("warn");
    expect(status({ backup: "not here" }).backup).toBe("unknown");
  });

  it("flags a full disk, waiting jobs, failing calls and stuck calls", () => {
    expect(status({ diskUsedPct: 78 }).disk).toBe("warn");
    expect(status({ diskUsedPct: 90 }).disk).toBe("bad");
    expect(status({ outboxOldestSeconds: 600 }).jobs).toBe("bad");
    expect(status({ outboxFailedDay: 3 }).jobs).toBe("warn");
    expect(status({ callsHour: 8, callsFailedHour: 6 }).calls).toBe("bad");
    // Two failures out of three calls is not yet a pattern.
    expect(status({ callsHour: 3, callsFailedHour: 2 }).calls).toBe("ok");
    expect(status({ callsStuck: 1 }).calls).toBe("warn");
    expect(status({ callsSpeechFailedHour: 2 }).calls).toBe("warn");
  });

  it("asks for real invoice details while the sample ones are set", () => {
    const checks = planHealthChecks({ ...fine, invoiceDetailsPlaceholder: true });
    expect(checks.find((c) => c.key === "invoiceDetails")!.status).toBe("warn");
    expect(overallStatus(checks)).toBe("attention");
  });
});

describe("invoiceDetailsArePlaceholder", () => {
  it("spots the sample name, address and email", () => {
    expect(
      invoiceDetailsArePlaceholder({
        legalName: "Eigen Estate (placeholder legal name)",
        address: "Placeholder address, Bengaluru",
        email: "billing@example.com",
      }),
    ).toBe(true);
    expect(
      invoiceDetailsArePlaceholder({
        legalName: "Sample Realty Private Limited",
        address: "12 Test Road, Bengaluru",
        email: "accounts@samplerealty.in",
      }),
    ).toBe(false);
  });
});
