/**
 * Server health (production on one server): the nightly backup writes its result to a small
 * status file on the host (`infra/vultr/backup.sh`), mounted read-only into the worker at
 * OPS_STATUS_DIR. Every few minutes the worker reads it and how full the host disk is, and emails
 * platform support once when a problem starts and once when it is fixed. The email carries
 * counts and times only, never company or personal data. Without OPS_STATUS_DIR (local
 * development) nothing runs.
 */
import { readFile, statfs } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "@eigen/db";
import type { Logger } from "@eigen/shared/node";
import type { EmailSender } from "./email/sender.ts";
import { sendStaffAlertEmail } from "./notify/staff-alert.ts";

export const SERVER_HEALTH_MS = 10 * 60_000;
/** A backup older than this (one night plus margin) counts as missing. */
export const BACKUP_MAX_AGE_HOURS = 26;
export const DISK_ALERT_PCT = 85;

export interface BackupStatus {
  ok: boolean;
  finishedAt: string;
  /** The step that failed, when ok is false. */
  failedStep?: string;
  offsite?: "copied" | "not configured" | "failed";
}

export interface ServerProblem {
  key:
    "BACKUP_MISSING" | "BACKUP_FAILED" | "BACKUP_STALE" | "BACKUP_NOT_OFFSITE" | "DISK_NEAR_LIMIT";
  line: string;
}

/** What is wrong right now. Pure: the same facts always give the same answer. */
export function planServerProblems(input: {
  backup: BackupStatus | null;
  diskUsedPct: number | null;
  now: Date;
}): ServerProblem[] {
  const problems: ServerProblem[] = [];
  const { backup, diskUsedPct, now } = input;
  if (!backup) {
    problems.push({ key: "BACKUP_MISSING", line: "No backup has finished on this server yet." });
  } else {
    const finished = Date.parse(backup.finishedAt);
    const ageHours = Number.isFinite(finished) ? (now.getTime() - finished) / 3_600_000 : Infinity;
    if (!backup.ok) {
      problems.push({
        key: "BACKUP_FAILED",
        line: `The last backup failed at step "${backup.failedStep ?? "unknown"}" (${backup.finishedAt}).`,
      });
    } else if (ageHours > BACKUP_MAX_AGE_HOURS) {
      problems.push({
        key: "BACKUP_STALE",
        line: `The last good backup is ${Number.isFinite(ageHours) ? Math.round(ageHours) : "?"} hours old.`,
      });
    }
    if (backup.ok && backup.offsite === "failed") {
      problems.push({
        key: "BACKUP_NOT_OFFSITE",
        line: "The backup was made but copying it off the server failed.",
      });
    }
  }
  if (diskUsedPct !== null && diskUsedPct >= DISK_ALERT_PCT) {
    problems.push({
      key: "DISK_NEAR_LIMIT",
      line: `The server disk is ${Math.round(diskUsedPct)}% full.`,
    });
  }
  return problems;
}

async function readBackupStatus(dir: string): Promise<BackupStatus | null> {
  try {
    const raw = JSON.parse(await readFile(join(dir, "backup.json"), "utf8")) as unknown;
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.ok !== "boolean" || typeof r.finishedAt !== "string") return null;
    return {
      ok: r.ok,
      finishedAt: r.finishedAt,
      failedStep: typeof r.failedStep === "string" ? r.failedStep : undefined,
      offsite:
        r.offsite === "copied" || r.offsite === "not configured" || r.offsite === "failed"
          ? r.offsite
          : undefined,
    };
  } catch {
    return null;
  }
}

async function diskUsedPct(dir: string): Promise<number | null> {
  try {
    const s = await statfs(dir);
    if (!s.blocks) return null;
    return ((s.blocks - s.bavail) / s.blocks) * 100;
  } catch {
    return null;
  }
}

export interface ServerHealthDeps {
  db: Db;
  platform: EmailSender;
  statusDir: string;
  logger: Logger;
}

/** Remembers which problems were already emailed, so each is sent once until it clears. */
export function createServerHealth(deps: ServerHealthDeps) {
  let known = new Set<ServerProblem["key"]>();
  return async function runServerHealth(now = new Date()) {
    const problems = planServerProblems({
      backup: await readBackupStatus(deps.statusDir),
      diskUsedPct: await diskUsedPct(deps.statusDir),
      now,
    });
    const current = new Set(problems.map((p) => p.key));
    const started = problems.filter((p) => !known.has(p.key));
    const cleared = [...known].filter((k) => !current.has(k));
    // After a restart the worker does not know what was sent before: problems still open are
    // emailed again (at most once per restart).
    known = current;
    if (!started.length && !cleared.length) return { problems: problems.length, emailed: false };
    for (const p of started) deps.logger.warn({ problem: p.key }, "server health problem");

    const settings = await deps.db.prisma.platformSupportSettings.findUnique({ where: { id: 1 } });
    if (!settings?.supportEmail) {
      deps.logger.warn("server health: no platform support email set");
      return { problems: problems.length, emailed: false };
    }
    const lines = [
      ...started.map((p) => `Problem: ${p.line}`),
      ...cleared.map((k) => `Fixed: ${k}`),
    ];
    await sendStaffAlertEmail(deps.platform, {
      to: settings.supportEmail,
      subject: started.length
        ? `Server needs attention: ${started.map((p) => p.key).join(", ")}`
        : `Server problem fixed: ${cleared.join(", ")}`,
      lines,
      hint: "See docs/runbooks/backup-restore.md (section: the Vultr server).",
    });
    return { problems: problems.length, emailed: true };
  };
}
