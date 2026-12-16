import PgBoss from "pg-boss";
import type { Db } from "@eigen/db";
import type { WorkerEnv } from "@eigen/shared";
import type { Logger } from "@eigen/shared/node";
import { createEmailSender, sharedEmailAddress } from "./email/sender.ts";
import { ensureJobSchema } from "./job-schema.ts";
import { createHandlerRegistry, type HandlerRegistry } from "./handlers/index.ts";
import { processOutboxEvent } from "./outbox/process-event.ts";
import { type DispatchJobData, OUTBOX_QUEUE, relayOnce } from "./outbox/relay.ts";
import { RECONCILE_QUEUE, runReconciliation } from "./reconcile.ts";
import { CRM_TICK_CRON, CRM_TICK_QUEUE, runCrmTick } from "./crm-jobs.ts";
import { CAMPAIGN_TICK_MS, encryptionFromEnv } from "@eigen/db";
import { unsubscribeSigningKey } from "@eigen/shared/node";
import { createAdapterFactory } from "./notify/adapters/index.ts";
import { createMediaStore } from "./notify/media.ts";
import { createSendRateLimiter } from "./notify/rate-limit.ts";
import { newTickState, runNotifyTick } from "./notify/tick.ts";
import { hubOptions } from "./notify/deliver.ts";
import type { NotifyHandlerDeps } from "./handlers/notify.ts";
import {
  engineFromConfig,
  fakeVoiceRooms,
  liveKitRooms,
  type ModelAdapter,
  type VoiceRooms,
} from "@eigen/agent";
import { type AdvisorWorkerDeps, runAdvisorTick } from "./advisor.ts";
import { runVoiceTick, type VoiceWorkerDeps } from "./voice.ts";
import {
  type CampaignWorkerDeps,
  installMissingSharedEmail,
  installMissingStarters,
  newCampaignTickState,
  runCampaignTick,
} from "./campaigns.ts";
import {
  type DocumentDeps,
  documentDepsFromEnv,
  runDocumentTick,
  runRetention,
} from "@eigen/documents";
import { DEADLINE_CRON, DEADLINE_QUEUE, runDeadlineTick } from "./documents.ts";
import {
  BILLING_DAY_CRON,
  BILLING_DAY_QUEUE,
  BILLING_WEBHOOK_TICK_MS,
  type BillingWorkerDeps,
  runBillingDays,
  runBillingTick,
} from "./billing.ts";
import {
  runAttachmentScan,
  runNightlyStats,
  runSupportClock,
  runSupportHealth,
  runWeeklyReports,
  SUPPORT_CLOCK_MS,
  SUPPORT_HEALTH_MS,
  SUPPORT_NIGHTLY_CRON,
  SUPPORT_NIGHTLY_QUEUE,
  SUPPORT_SCAN_MS,
  type SupportWorkerDeps,
  WEEKLY_REPORT_CRON,
  WEEKLY_REPORT_QUEUE,
} from "./support.ts";
import { createServerHealth, SERVER_HEALTH_MS } from "./server-health.ts";
import { createPlivoTrunkRecords } from "./notify/adapters/plivo-trunk.ts";
import {
  runTelephonyCosts,
  TELEPHONY_BACKFILL_DAYS,
  TELEPHONY_COST_MS,
  TELEPHONY_LOOKBACK_HOURS,
} from "./voice-cost.ts";

/** New uploads are picked up within a few seconds. */
const DOCUMENT_TICK_MS = 3000;

export interface Worker {
  boss: PgBoss;
  /** Runs one relay pass now (used by tests; normally on a timer). */
  relayNow(): Promise<number>;
  /** Runs one notification tick now (scheduled messages, retries, summaries). */
  notifyNow(): Promise<unknown>;
  /** Runs queued AI turns and knowledge indexing now. */
  advisorNow(): Promise<{ turns: number; indexed: number }>;
  /** Ends dropped calls, runs after-call work and deletes expired recordings now. */
  voiceNow(): Promise<{ stale: number; afterCall: number; recordingsDeleted: number }>;
  /** Runs campaigns, stuck-enrollment release, due journey steps and journey triggers now. */
  campaignsNow(options?: { force?: boolean }): ReturnType<typeof runCampaignTick>;
  /** Scans, reads and extracts uploaded documents now (and retries waiting ones). */
  documentsNow(): ReturnType<typeof runDocumentTick>;
  /** Deadline statuses, team reminders and escalation now. */
  deadlinesNow(now?: Date): Promise<number>;
  /** Processes stored payment webhooks, creates waiting payment links and invoice PDFs now. */
  billingNow(): ReturnType<typeof runBillingTick>;
  /** The nightly billing look (trial end, renewals, reminders, restriction) now. */
  billingDayNow(now?: Date): Promise<number>;
  /** Ticket and service request clocks now. */
  supportClockNow(now?: Date): Promise<number>;
  /** Health alerts for every company now. */
  supportHealthNow(now?: Date): ReturnType<typeof runSupportHealth>;
  /** Scans waiting ticket attachments now. */
  attachmentScanNow(): Promise<number>;
  /** Stores yesterday's dashboard numbers now. */
  nightlyStatsNow(now?: Date): Promise<number>;
  /** Sends the Monday report now. */
  weeklyReportsNow(now?: Date): Promise<number>;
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
  /** Tests: a FAKE model instead of the one from the environment. */
  advisorModel?: ModelAdapter;
  /** Tests: FAKE LiveKit rooms. */
  voiceRooms?: VoiceRooms;
  /** Tests: FAKE scanner, reader, model or a temporary folder. */
  documents?: Partial<DocumentDeps>;
}): Promise<Worker> {
  const { env, db, logger } = deps;
  const notify = createNotifyDeps(env, db, logger);
  const advisor = createAdvisorDeps(env, db, logger, notify, deps.advisorModel);
  const voice: VoiceWorkerDeps = {
    engine: advisor.engine,
    // Development and tests: calls are "dialled" without a provider; the simulator ends them.
    rooms: deps.voiceRooms ?? (env.VOICE_SIMULATED_CALLS ? fakeVoiceRooms() : liveKitRooms(env)),
    removeFile: notify.media ? (key) => notify.media!.remove(key) : null,
    logger: logger.child({ module: "voice" }),
  };
  const campaigns: CampaignWorkerDeps = {
    db,
    hub: hubOptions(notify),
    logger: logger.child({ module: "campaigns" }),
  };
  const documents = documentDepsFromEnv(env, db, notify.encryption, {
    logger: logger.child({ module: "documents" }),
    ...deps.documents,
  });
  const billing: BillingWorkerDeps = {
    db,
    env: {
      NODE_ENV: env.NODE_ENV,
      MASTER_ENCRYPTION_KEY: env.MASTER_ENCRYPTION_KEY,
      APP_BASE_URL: env.APP_BASE_URL,
    },
    store: documents.store,
    encryption: notify.encryption,
    logger: logger.child({ module: "billing" }),
  };
  const support: SupportWorkerDeps = {
    db,
    hub: hubOptions(notify),
    appBaseUrl: env.APP_BASE_URL,
    platform: notify.platform,
    store: documents.store,
    scanner: documents.scanner,
    encryption: notify.encryption,
    logger: logger.child({ module: "support" }),
  };
  const registry =
    deps.registry ??
    createHandlerRegistry({
      email: { sender: notify.platform, appBaseUrl: env.APP_BASE_URL },
      db,
      notify,
      advisor,
      voice,
      campaigns,
      billing,
      support,
      privacy: {
        db,
        encryption: notify.encryption,
        storage: {
          async getObject(key) {
            const bytes = await documents.store.get(key).catch(() => null);
            return bytes
              ? { body: Buffer.from(bytes), contentType: "application/octet-stream" }
              : null;
          },
          async putObject(key, body) {
            await documents.store.put(key, body);
          },
          async deleteObject(key) {
            await documents.store.remove(key);
          },
        },
        email: notify.platform,
        appUrl: env.APP_BASE_URL,
      },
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
  // New starter journeys reach existing companies (OFF until a person turns them on).
  void installMissingStarters(db, logger).catch((err) =>
    logger.error({ err }, "starter install failed"),
  );
  // Companies without their own email get the shared sender (ADR 0074).
  void installMissingSharedEmail(db, logger).catch((err) =>
    logger.error({ err }, "shared email install failed"),
  );

  await boss.createQueue(OUTBOX_QUEUE);
  await boss.createQueue(RECONCILE_QUEUE);
  await boss.createQueue(CRM_TICK_QUEUE);
  await boss.createQueue(DEADLINE_QUEUE);
  await boss.createQueue(BILLING_DAY_QUEUE);
  await boss.createQueue(SUPPORT_NIGHTLY_QUEUE);
  await boss.createQueue(WEEKLY_REPORT_QUEUE);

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
  await boss.work(DEADLINE_QUEUE, async () => {
    const log = logger.child({ queue: DEADLINE_QUEUE });
    await runDeadlineTick(db, log);
    // Retention runs with the deadline pass (documents whose keep-until date has passed).
    const deleted = await runRetention(documents);
    if (deleted) log.info({ deleted }, "documents deleted for retention");
  });
  await boss.schedule(DEADLINE_QUEUE, DEADLINE_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.work(BILLING_DAY_QUEUE, async () => {
    const done = await runBillingDays(billing);
    logger.info({ companies: done }, "billing day finished");
  });
  await boss.schedule(BILLING_DAY_QUEUE, BILLING_DAY_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.work(SUPPORT_NIGHTLY_QUEUE, async () => {
    const rows = await runNightlyStats(support);
    logger.info({ rows }, "dashboard numbers stored");
  });
  await boss.schedule(SUPPORT_NIGHTLY_QUEUE, SUPPORT_NIGHTLY_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.work(WEEKLY_REPORT_QUEUE, async () => {
    const sent = await runWeeklyReports(support);
    logger.info({ sent }, "weekly reports sent");
  });
  await boss.schedule(WEEKLY_REPORT_QUEUE, WEEKLY_REPORT_CRON, {}, { tz: "Asia/Kolkata" });
  // 02:30 Asia/Kolkata by default.
  await boss.schedule(RECONCILE_QUEUE, env.RECONCILE_CRON, {}, { tz: env.RECONCILE_TZ });

  const relayNow = () => relayOnce({ db, boss, logger });
  const tickState = newTickState();
  let ticking: Promise<unknown> = Promise.resolve();
  const notifyNow = () => runNotifyTick(notify, tickState);
  const notifyTimer =
    deps.pollOutbox === false
      ? undefined
      : setInterval(() => {
          ticking = ticking
            .then(notifyNow)
            .catch((err) => logger.error({ err }, "notification tick failed"));
        }, env.NOTIFY_POLL_INTERVAL_MS);
  let advising: Promise<unknown> = Promise.resolve();
  const advisorNow = () => runAdvisorTick(advisor);
  const advisorTimer =
    deps.pollOutbox === false
      ? undefined
      : setInterval(() => {
          advising = advising
            .then(advisorNow)
            .catch((err) => logger.error({ err }, "advisor tick failed"));
        }, env.ADVISOR_POLL_INTERVAL_MS);
  let voicing: Promise<unknown> = Promise.resolve();
  const voiceNow = () => runVoiceTick(voice);
  const voiceTimer =
    deps.pollOutbox === false
      ? undefined
      : setInterval(() => {
          voicing = voicing
            .then(voiceNow)
            .catch((err) => logger.error({ err }, "voice tick failed"));
        }, env.ADVISOR_POLL_INTERVAL_MS);
  let campaigning: Promise<unknown> = Promise.resolve();
  const campaignState = newCampaignTickState();
  const campaignsNow = (options: { force?: boolean } = {}) =>
    runCampaignTick(campaigns, campaignState, options);
  const campaignTimer =
    deps.pollOutbox === false
      ? undefined
      : setInterval(() => {
          campaigning = campaigning
            .then(() => campaignsNow())
            .catch((err) => logger.error({ err }, "campaign tick failed"));
        }, CAMPAIGN_TICK_MS);
  let documenting: Promise<unknown> = Promise.resolve();
  const documentsNow = () => runDocumentTick(documents);
  const documentTimer =
    deps.pollOutbox === false
      ? undefined
      : setInterval(() => {
          documenting = documenting
            .then(documentsNow)
            .catch((err) => logger.error({ err }, "document tick failed"));
        }, DOCUMENT_TICK_MS);
  let billingWork: Promise<unknown> = Promise.resolve();
  const billingNow = () => runBillingTick(billing);
  const billingTimer =
    deps.pollOutbox === false
      ? undefined
      : setInterval(() => {
          billingWork = billingWork
            .then(billingNow)
            .catch((err) => logger.error({ err }, "billing tick failed"));
        }, BILLING_WEBHOOK_TICK_MS);
  // Support: clocks every minute, health every 10 minutes, attachment scans every few seconds.
  const supportTimers: NodeJS.Timeout[] = [];
  let supporting: Promise<unknown> = Promise.resolve();
  const every = (ms: number, label: string, fn: () => Promise<unknown>) => {
    if (deps.pollOutbox === false) return;
    supportTimers.push(
      setInterval(() => {
        supporting = supporting.then(fn).catch((err) => logger.error({ err }, `${label} failed`));
      }, ms),
    );
  };
  every(SUPPORT_CLOCK_MS, "support clock", () => runSupportClock(support));
  every(SUPPORT_HEALTH_MS, "health alerts", () => runSupportHealth(support));
  every(SUPPORT_SCAN_MS, "attachment scan", () => runAttachmentScan(support));
  if (env.OPS_STATUS_DIR) {
    const serverHealth = createServerHealth({
      db,
      platform: notify.platform,
      statusDir: env.OPS_STATUS_DIR,
      logger: logger.child({ module: "server-health" }),
    });
    every(SERVER_HEALTH_MS, "server health", () => serverHealth());
  }
  if (env.TELEPHONY_USD_INR_RATE && env.PLIVO_AUTH_ID && env.PLIVO_AUTH_TOKEN) {
    const costs = {
      db,
      records: createPlivoTrunkRecords({
        apiUrl: env.PLIVO_API_URL,
        authId: env.PLIVO_AUTH_ID,
        authToken: env.PLIVO_AUTH_TOKEN,
      }),
      inrPerUsd: env.TELEPHONY_USD_INR_RATE,
      logger: logger.child({ module: "telephony-cost" }),
    };
    // The first pass after a start looks back further, so a pause in the worker loses nothing.
    let firstCostPass = true;
    every(TELEPHONY_COST_MS, "telephony costs", () => {
      const hours = firstCostPass ? TELEPHONY_BACKFILL_DAYS * 24 : TELEPHONY_LOOKBACK_HOURS;
      firstCostPass = false;
      return runTelephonyCosts(costs, new Date(Date.now() - hours * 3_600_000));
    });
  }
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
    notifyNow,
    advisorNow,
    voiceNow,
    campaignsNow,
    documentsNow,
    deadlinesNow: (now?: Date) => runDeadlineTick(db, logger, now),
    billingNow,
    billingDayNow: (now?: Date) => runBillingDays(billing, now),
    supportClockNow: (now?: Date) => runSupportClock(support, now),
    supportHealthNow: (now?: Date) => runSupportHealth(support, now),
    attachmentScanNow: () => runAttachmentScan(support),
    nightlyStatsNow: (now?: Date) => runNightlyStats(support, now),
    weeklyReportsNow: (now?: Date) => runWeeklyReports(support, now),
    async stop() {
      if (timer) clearInterval(timer);
      if (notifyTimer) clearInterval(notifyTimer);
      if (advisorTimer) clearInterval(advisorTimer);
      if (voiceTimer) clearInterval(voiceTimer);
      if (campaignTimer) clearInterval(campaignTimer);
      if (documentTimer) clearInterval(documentTimer);
      if (billingTimer) clearInterval(billingTimer);
      for (const t of supportTimers) clearInterval(t);
      await relaying;
      await ticking;
      await advising;
      await voicing;
      await campaigning;
      await documenting;
      await billingWork;
      await supporting;
      // Lets running jobs finish (up to 30s) before closing.
      await boss.stop({ graceful: true, wait: true, timeout: 30_000 });
      logger.info("worker stopped");
    },
  };
}

/** Everything the notification hub needs in the worker (adapters, encryption, senders). */
export function createNotifyDeps(env: WorkerEnv, db: Db, logger: Logger): NotifyHandlerDeps {
  const encryption = encryptionFromEnv(env);
  const platformEmail = createEmailSender(env);
  return {
    db,
    logger: logger.child({ module: "notify" }),
    adapters: createAdapterFactory({
      db,
      fileDir: env.MESSAGE_FILE_DIR,
      graphUrl: env.WHATSAPP_GRAPH_URL,
      plivoUrl: env.PLIVO_API_URL,
      sharedEmail: { sender: platformEmail, fromAddress: sharedEmailAddress(env) },
    }),
    encryption,
    platform: platformEmail,
    appBaseUrl: env.APP_BASE_URL,
    apiPublicUrl: env.API_PUBLIC_URL,
    unsubscribeKey: unsubscribeSigningKey(env.MASTER_ENCRYPTION_KEY),
    limiter: createSendRateLimiter(),
    media: createMediaStore(env, encryption),
  };
}

/** The AI advisor in the worker: model and embeddings from the environment (FAKE without keys). */
export function createAdvisorDeps(
  env: WorkerEnv,
  db: Db,
  logger: Logger,
  notify: NotifyHandlerDeps,
  model?: ModelAdapter,
): AdvisorWorkerDeps {
  const log = logger.child({ module: "advisor" });
  return {
    engine: engineFromConfig(env, db, { log, model, encryption: notify.encryption }),
    loadFile: notify.media ? (key) => notify.media!.read(key) : null,
    logger: log,
  };
}
