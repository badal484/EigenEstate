import PgBoss from "pg-boss";
import type { Db } from "@eigen/db";
import type { WorkerEnv } from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import { createEmailSender } from "./email/sender.ts";
import { ensureJobSchema } from "./job-schema.ts";
import { createHandlerRegistry, type HandlerRegistry } from "./handlers/index.ts";
import { processOutboxEvent } from "./outbox/process-event.ts";
import { type DispatchJobData, OUTBOX_QUEUE, relayOnce } from "./outbox/relay.ts";
import { RECONCILE_QUEUE, runReconciliation } from "./reconcile.ts";
import { CRM_TICK_CRON, CRM_TICK_QUEUE, runCrmTick } from "./crm-jobs.ts";

export interface Worker {
  boss: PgBoss;
  /** Runs one relay pass now (used by tests; normally on a timer). */
  relayNow(): Promise<number>;
  stop(): Promise<void>;
}

/** Starts pg-boss, the outbox relay + dispatcher, and the nightly reconciliation schedule. */
export async function startWorker(deps: {
  env: WorkerEnv;
  db: Db;
  logger: Logger;
  registry?: HandlerRegistry;
  /** Set false in tests to drive the relay manually. */
  pollOutbox?: boolean;
}): Promise<Worker> {
  const { env, db, logger } = deps;
  const registry =
    deps.registry ??
    createHandlerRegistry({
      email: { sender: createEmailSender(env), appBaseUrl: env.APP_BASE_URL },
      db,
    });

  if (await ensureJobSchema(env.DATABASE_URL)) logger.info("job queue tables installed");

  const boss = new PgBoss({
    connectionString: env.DATABASE_URL,
    schema: "pgboss",
    max: 4,
    application_name: "eigen-worker",
  });
  boss.on("error", (err) => logger.error({ err }, "pg-boss error"));
  await boss.start();

  await boss.createQueue(OUTBOX_QUEUE);
  await boss.createQueue(RECONCILE_QUEUE);
  await boss.createQueue(CRM_TICK_QUEUE);

  await boss.work<DispatchJobData>(
    OUTBOX_QUEUE,
    // Up to 50 events per fetch keeps bursts (imports, bulk edits) moving quickly.
    { batchSize: 50, pollingIntervalSeconds: 0.5 },
    async (jobs) => {
      for (const job of jobs) {
        const log = logger.child({ jobId: job.id, queue: OUTBOX_QUEUE });
        await processOutboxEvent(
          { db, registry, logger: log, maxAttempts: env.OUTBOX_MAX_ATTEMPTS },
          job.data,
        );
      }
    },
  );

  await boss.work(RECONCILE_QUEUE, async (jobs) => {
    for (const job of jobs) {
      const log = logger.child({ jobId: job.id, queue: RECONCILE_QUEUE });
      await runReconciliation({
        db,
        logger: log,
        stuckAfterMinutes: env.OUTBOX_STUCK_AFTER_MINUTES,
      });
    }
  });
  await boss.work(CRM_TICK_QUEUE, async () => {
    await runCrmTick(db, logger.child({ queue: CRM_TICK_QUEUE }));
  });
  await boss.schedule(CRM_TICK_QUEUE, CRM_TICK_CRON, {}, { tz: "UTC" });
  // 02:30 Asia/Kolkata by default.
  await boss.schedule(RECONCILE_QUEUE, env.RECONCILE_CRON, {}, { tz: env.RECONCILE_TZ });

  const relayNow = () => relayOnce({ db, boss, logger });
  let relaying: Promise<unknown> = Promise.resolve();
  const timer =
    deps.pollOutbox === false
      ? undefined
      : setInterval(() => {
          relaying = relaying
            .then(relayNow)
            .catch((err) => logger.error({ err }, "outbox relay failed"));
        }, env.OUTBOX_POLL_INTERVAL_MS);

  logger.info(
    { reconcileCron: env.RECONCILE_CRON, reconcileTz: env.RECONCILE_TZ },
    "worker started",
  );

  return {
    boss,
    relayNow,
    async stop() {
      if (timer) clearInterval(timer);
      await relaying;
      // Lets running jobs finish (up to 30s) before closing.
      await boss.stop({ graceful: true, wait: true, timeout: 30_000 });
      logger.info("worker stopped");
    },
  };
}
