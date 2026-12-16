import { createDb } from "@eigen/db";
import { apiEnvSchema, assertNoDevFlagsInProduction, parseEnv } from "@eigen/shared";
import { createLogger, loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { buildApp } from "./app.ts";
import { createS3Storage } from "./lib/storage.ts";

loadDotEnv();
// Stops with a clear message if any setting is missing or wrong
// (including ENABLE_DEMO_LOGIN=true in production).
const env = loadConfigOrExit(() => {
  assertNoDevFlagsInProduction();
  return parseEnv(apiEnvSchema);
});
const logger = createLogger({ name: "api", level: env.LOG_LEVEL });
const db = createDb({ url: env.DATABASE_URL, poolSize: env.DATABASE_POOL_SIZE });
const app = await buildApp({
  env,
  logger,
  db,
  storage: createS3Storage(env),
  // The commit the image was built from (APP_RELEASE, set by infra/vultr/deploy.sh), else the package version.
  version: env.APP_RELEASE !== "dev" ? env.APP_RELEASE : process.env.npm_package_version,
});

let closing = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, "shutting down");
    await app.close();
    await db.disconnect();
    process.exit(0);
  });
}

await app.listen({ host: env.API_HOST, port: env.API_PORT });
if (env.ENABLE_API_DOCS) logger.info(`API docs: http://localhost:${env.API_PORT}/api/docs`);
