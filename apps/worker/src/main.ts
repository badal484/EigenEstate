import { createDb } from "@eigen/db";
import { assertNoDevFlagsInProduction, parseEnv, workerEnvSchema } from "@eigen/shared";
import { createLogger, loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { startWorker } from "./worker.ts";

loadDotEnv();
const env = loadConfigOrExit(() => {
  assertNoDevFlagsInProduction();
  return parseEnv(workerEnvSchema);
});
const logger = createLogger({ name: "worker", level: env.LOG_LEVEL });
const db = createDb({
  url: env.DATABASE_URL,
  poolSize: env.DATABASE_POOL_SIZE,
  transactionTimeoutMs: 60_000,
});
const worker = await startWorker({ env, db, logger });

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, "shutting down gracefully");
    try {
      await worker.stop();
      await db.disconnect();
      process.exit(0);
    } catch (err) {
      logger.error({ err }, "shutdown failed");
      process.exit(1);
    }
  });
}
