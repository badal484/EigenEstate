import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@eigen/db";
import type { Logger } from "@eigen/shared/node";
import type { EmailMessage, EmailSender } from "../src/email/sender.ts";
import { createServerHealth, planServerProblems } from "../src/server-health.ts";

const now = new Date("2026-12-17T06:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

describe("planServerProblems", () => {
  it("is quiet when last night's backup worked, was copied off the server and the disk has room", () => {
    expect(
      planServerProblems({
        backup: { ok: true, finishedAt: hoursAgo(8), offsite: "copied" },
        diskUsedPct: 25,
        now,
      }),
    ).toEqual([]);
  });

  it("reports a missing, failed or old backup", () => {
    expect(planServerProblems({ backup: null, diskUsedPct: 25, now }).map((p) => p.key)).toEqual([
      "BACKUP_MISSING",
    ]);
    const failed = planServerProblems({
      backup: { ok: false, finishedAt: hoursAgo(2), failedStep: "restore check" },
      diskUsedPct: 25,
      now,
    });
    expect(failed.map((p) => p.key)).toEqual(["BACKUP_FAILED"]);
    expect(failed[0]!.line).toContain("restore check");
    expect(
      planServerProblems({
        backup: { ok: true, finishedAt: hoursAgo(30), offsite: "copied" },
        diskUsedPct: 25,
        now,
      }).map((p) => p.key),
    ).toEqual(["BACKUP_STALE"]);
  });

  it("reports a failed off-server copy, but not an off-server copy that is not set up yet", () => {
    const at = { ok: true, finishedAt: hoursAgo(8) } as const;
    expect(
      planServerProblems({ backup: { ...at, offsite: "failed" }, diskUsedPct: 25, now }).map(
        (p) => p.key,
      ),
    ).toEqual(["BACKUP_NOT_OFFSITE"]);
    expect(
      planServerProblems({ backup: { ...at, offsite: "not configured" }, diskUsedPct: 25, now }),
    ).toEqual([]);
  });

  it("reports a disk at 85% or more", () => {
    const backup = { ok: true, finishedAt: hoursAgo(8), offsite: "copied" } as const;
    expect(planServerProblems({ backup, diskUsedPct: 84.9, now })).toEqual([]);
    expect(planServerProblems({ backup, diskUsedPct: 91, now }).map((p) => p.key)).toEqual([
      "DISK_NEAR_LIMIT",
    ]);
  });
});

describe("server health emails", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("emails a problem once, stays quiet while it lasts, and emails again when it is fixed", async () => {
    dir = mkdtempSync(join(tmpdir(), "eigen-ops-"));
    const sent: EmailMessage[] = [];
    const platform: EmailSender = {
      send: vi.fn(async (m: EmailMessage) => {
        sent.push(m);
      }),
    } as unknown as EmailSender;
    const db = {
      prisma: {
        platformSupportSettings: {
          findUnique: async () => ({ supportEmail: "support@example.com" }),
        },
      },
    } as unknown as Db;
    const logger = { warn: () => {}, info: () => {}, error: () => {} } as unknown as Logger;
    const run = createServerHealth({ db, platform, statusDir: dir, logger });

    await run(now); // no backup yet
    await run(now); // still none: no second email
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toContain("BACKUP_MISSING");
    expect(sent[0]!.to).toBe("support@example.com");

    writeFileSync(
      join(dir, "backup.json"),
      JSON.stringify({ ok: true, finishedAt: hoursAgo(1), offsite: "copied" }),
    );
    await run(now);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.subject).toContain("fixed");
    await run(now);
    expect(sent).toHaveLength(2);
  });
});
