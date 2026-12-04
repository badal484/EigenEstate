/**
 * Runs a Prisma CLI command as the migration owner (eigen_owner), never as the app role.
 *   tsx scripts/prisma-as-owner.ts migrate deploy
 *   tsx scripts/prisma-as-owner.ts --test migrate reset --force   (uses the test database)
 */
import { spawnSync } from "node:child_process";
import { dbScriptsEnvSchema, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";

loadDotEnv();
const args = process.argv.slice(2);
const useTest = args[0] === "--test";
if (useTest) args.shift();

const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));
const url = useTest ? env.TEST_MIGRATION_DATABASE_URL : env.MIGRATION_DATABASE_URL;
if (!url) {
  console.error("TEST_MIGRATION_DATABASE_URL is not set (see .env.example).");
  process.exit(1);
}
const target = new URL(url);
console.log(`prisma ${args.join(" ")}  ->  ${target.pathname.slice(1)} as ${target.username}`);

const result = spawnSync("prisma", args, {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: "1" },
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
