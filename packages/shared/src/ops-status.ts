/**
 * Server status on the one-server production (ADR 0091): the nightly backup's result file and how
 * full the disk is, both read from OPS_STATUS_DIR (mounted read-only from the host). Used by the
 * worker's alert emails and the staff System health page, so both judge the same facts.
 */
import { readFile, statfs } from "node:fs/promises";
import { join } from "node:path";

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

export async function readBackupStatus(dir: string): Promise<BackupStatus | null> {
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

export async function diskUsedPct(dir: string): Promise<number | null> {
  try {
    const s = await statfs(dir);
    if (!s.blocks) return null;
    return ((s.blocks - s.bavail) / s.blocks) * 100;
  } catch {
    return null;
  }
}
