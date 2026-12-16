/**
 * Staff System health (ADR 0092): one list of plain checks, each ok, needs attention (warn),
 * problem (bad) or not known here (unknown), built from totals only. Pure, so the same facts
 * always give the same page. The page shows each check's sentence from its key and values.
 */
import { BACKUP_MAX_AGE_HOURS, type BackupStatus, DISK_ALERT_PCT } from "@eigen/shared/node";

export type CheckStatus = "ok" | "warn" | "bad" | "unknown";

export interface HealthCheck {
  key:
    "backup" | "offsite" | "disk" | "jobs" | "calls" | "webhooks" | "database" | "invoiceDetails";
  status: CheckStatus;
  /** Values for the sentence (counts, percentages, hours, times). */
  values: Record<string, string | number>;
}

export interface HealthFacts {
  now: Date;
  /** Null when this server has no backup status folder (local development). */
  backup: BackupStatus | null | "not here";
  diskUsedPct: number | null;
  outboxPending: number;
  outboxOldestSeconds: number;
  outboxFailedDay: number;
  outboxLagLimitSeconds: number;
  webhookFailedHour: number;
  callsHour: number;
  callsFailedHour: number;
  callsSpeechFailedHour: number;
  callsStuck: number;
  dbUsedPct: number;
  dbLimitPct: number;
  /** Our own invoice details still hold the sample values. */
  invoiceDetailsPlaceholder: boolean;
}

const DISK_WARN_PCT = 75;
/** With at least this many calls in the hour, more than half failing is a problem. */
const CALLS_FOR_RATE = 4;

export function planHealthChecks(f: HealthFacts): HealthCheck[] {
  const checks: HealthCheck[] = [];

  if (f.backup === "not here") {
    checks.push({ key: "backup", status: "unknown", values: {} });
  } else if (!f.backup) {
    checks.push({ key: "backup", status: "bad", values: { state: "missing" } });
  } else {
    const hours = Math.round((f.now.getTime() - Date.parse(f.backup.finishedAt)) / 3_600_000);
    const status: CheckStatus = !f.backup.ok
      ? "bad"
      : !Number.isFinite(hours) || hours > BACKUP_MAX_AGE_HOURS
        ? "bad"
        : "ok";
    checks.push({
      key: "backup",
      status,
      values: {
        state: !f.backup.ok ? "failed" : status === "bad" ? "old" : "fine",
        hours: Number.isFinite(hours) ? hours : "?",
        step: f.backup.failedStep ?? "",
      },
    });
    if (f.backup.ok) {
      checks.push({
        key: "offsite",
        status:
          f.backup.offsite === "copied" ? "ok" : f.backup.offsite === "failed" ? "bad" : "warn",
        values: {
          state: f.backup.offsite === "copied" ? "copied" : (f.backup.offsite ?? "not configured"),
        },
      });
    }
  }

  if (f.diskUsedPct === null) {
    checks.push({ key: "disk", status: "unknown", values: {} });
  } else {
    const pct = Math.round(f.diskUsedPct);
    checks.push({
      key: "disk",
      status: pct >= DISK_ALERT_PCT ? "bad" : pct >= DISK_WARN_PCT ? "warn" : "ok",
      values: { pct },
    });
  }

  checks.push({
    key: "jobs",
    status:
      f.outboxOldestSeconds > f.outboxLagLimitSeconds
        ? "bad"
        : f.outboxFailedDay > 0
          ? "warn"
          : "ok",
    values: {
      pending: f.outboxPending,
      minutes: Math.round(f.outboxOldestSeconds / 60),
      failed: f.outboxFailedDay,
    },
  });

  const failedShare = f.callsHour ? f.callsFailedHour / f.callsHour : 0;
  checks.push({
    key: "calls",
    status:
      f.callsHour >= CALLS_FOR_RATE && failedShare > 0.5
        ? "bad"
        : f.callsStuck > 0 || f.callsSpeechFailedHour > 0
          ? "warn"
          : "ok",
    values: {
      calls: f.callsHour,
      failed: f.callsFailedHour,
      speech: f.callsSpeechFailedHour,
      stuck: f.callsStuck,
    },
  });

  checks.push({
    key: "webhooks",
    status: f.webhookFailedHour > 0 ? "warn" : "ok",
    values: { failed: f.webhookFailedHour },
  });
  checks.push({
    key: "database",
    status: f.dbUsedPct > f.dbLimitPct ? "bad" : "ok",
    values: { pct: f.dbUsedPct },
  });
  checks.push({
    key: "invoiceDetails",
    status: f.invoiceDetailsPlaceholder ? "warn" : "ok",
    values: {},
  });
  return checks;
}

/** The page's headline: the worst check. Unknown checks do not count. */
export function overallStatus(checks: HealthCheck[]): "healthy" | "attention" | "problem" {
  if (checks.some((c) => c.status === "bad")) return "problem";
  if (checks.some((c) => c.status === "warn")) return "attention";
  return "healthy";
}

/** True while our invoice details still hold the sample values from the seed. */
export function invoiceDetailsArePlaceholder(c: {
  legalName: string;
  address: string;
  email: string;
}): boolean {
  return (
    /placeholder/i.test(c.legalName) ||
    /placeholder/i.test(c.address) ||
    /@example\.(com|org|net)$/i.test(c.email)
  );
}
