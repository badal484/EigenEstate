/**
 * Server health (production on one server): the nightly backup writes its result to a small
 * status file on the host (`infra/vultr/backup.sh`), mounted read-only into the worker at
 * OPS_STATUS_DIR. Every few minutes the worker reads it and how full the host disk is, and emails
 * platform support once when a problem starts and once when it is fixed. The email carries
 * counts and times only, never company or personal data. Without OPS_STATUS_DIR (local
 * development) nothing runs.
 */
import type { Db } from "@eigen/db";
import {
  diskUsedPct,
  type Logger,
  planServerProblems,
  readBackupStatus,
  type ServerProblem,
} from "@eigen/shared/node";
import type { EmailSender } from "./email/sender.ts";
import { sendStaffAlertEmail } from "./notify/staff-alert.ts";

export const SERVER_HEALTH_MS = 10 * 60_000;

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
