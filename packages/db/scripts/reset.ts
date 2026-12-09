/**
 * Wipes a LOCAL database and re-applies all migrations, as the owner role.
 *   pnpm db:reset            -> the dev database (MIGRATION_DATABASE_URL)
 *   pnpm db:test:prepare     -> the test database (TEST_MIGRATION_DATABASE_URL)
 *
 * Safety: refuses in production, and refuses any database whose name does not
 * contain "dev" or "test". Only the "public" schema is dropped; the "extensions"
 * schema (pgvector) is kept.
 */
import { spawnSync } from "node:child_process";
import pg from "pg";
import { dbScriptsEnvSchema, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";

loadDotEnv();
const useTest = process.argv.includes("--test");
const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));
const url = useTest ? env.TEST_MIGRATION_DATABASE_URL : env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error("TEST_MIGRATION_DATABASE_URL is not set (see .env.example).");
  process.exit(1);
}
const dbName = new URL(url).pathname.slice(1);
if (env.NODE_ENV === "production" || !/(dev|test)/.test(dbName)) {
  console.error(`Refusing to reset "${dbName}": only local *dev* / *test* databases can be reset.`);
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("DROP SCHEMA IF EXISTS public CASCADE");
  await client.query("CREATE SCHEMA public");
  console.log(`reset: emptied database ${dbName}`);
} finally {
  await client.end();
}

const result = spawnSync("prisma", ["migrate", "deploy"], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: "1" },
  shell: process.platform === "win32",
});
if (result.status !== 0 || !useTest) process.exit(result.status ?? 1);

// The test database starts new companies on the free trial, so the thousands of tests that make a
// company can use every feature at once. Paying first (the real default, ADR 0075) has its own
// tests, which switch the trial off only around creating their company (tests run one at a time).
const after = new pg.Client({ connectionString: url });
await after.connect();
try {
  await after.query("UPDATE platform_billing_config SET new_company_trial = true WHERE id = 1");
} finally {
  await after.end();
}
