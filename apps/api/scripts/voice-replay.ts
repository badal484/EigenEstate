/**
 * LOCAL ONLY: `pnpm voice:replay [version]` replays every saved replay test (ADR 0089) against
 * an advisor prompt version (default: the newest folder in prompts/advisor) with the real model
 * from .env, saves each result on its case (shown on the Call quality page), prints them, and
 * writes the release record evals/replays/<version>.json. From v21 on a version goes live only
 * with a passing record for exactly its prompt files (packages/agent/test/voice-replay-gate).
 *
 * The record holds case ids, problems and counts only: never words from a call (the repository
 * is public). It reads every company's cases, so it lists them with the admin login like
 * `pnpm voice:flag-past-calls`, and refuses production and any database without "dev" in its
 * name. It never runs in CI (it costs money).
 */
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import {
  engineFromConfig,
  promptFolderHash,
  promptsRoot,
  type ReplayRecord,
  replayRecordPath,
  runReplayCase,
} from "@eigen/agent";
import { createDb } from "@eigen/db";
import { apiEnvSchema, parseEnv } from "@eigen/shared";
import { loadDotEnv } from "@eigen/shared/node";

loadDotEnv();
if (process.env.CI) {
  console.error("Replays never run in CI (they cost money).");
  process.exit(1);
}
const env = parseEnv(apiEnvSchema);
const adminBase = process.env.ADMIN_DATABASE_URL;
const dbName = new URL(env.DATABASE_URL).pathname;
if (!adminBase || env.NODE_ENV === "production" || !/dev/.test(dbName)) {
  console.error("Refusing: this only runs on a local dev database with ADMIN_DATABASE_URL set.");
  process.exit(1);
}

const versions = readdirSync(promptsRoot())
  .filter((v) => /^v\d+$/.test(v))
  .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
const version = process.argv.slice(2).find((a) => !a.startsWith("-")) ?? versions.at(-1)!;
if (!versions.includes(version)) {
  console.error(`No prompt version ${version} in prompts/advisor.`);
  process.exit(1);
}

const adminUrl = new URL(adminBase);
adminUrl.pathname = dbName;
const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
const { rows: cases } = await admin
  .query<{ id: string; organization_id: string; tag: string }>(
    "SELECT id, organization_id, tag FROM voice_replay_cases ORDER BY created_at",
  )
  .finally(() => admin.end());

const db = createDb({ url: env.DATABASE_URL });
const engine = engineFromConfig(env, db);
if (engine.model.name.startsWith("fake")) {
  console.error("Set a real advisor model in .env (ADVISOR_PROVIDER and its key) to replay.");
  process.exit(1);
}
console.log(`Replaying ${cases.length} cases against ${version} with ${engine.model.name}.`);

const failures: ReplayRecord["failures"] = [];
let passed = 0;
try {
  for (const c of cases) {
    let ok = false;
    let why: string;
    try {
      const r = await runReplayCase(engine, c.organization_id, c.id, version);
      ok = r.passed;
      why = r.why;
    } catch (error) {
      why = `Not replayed: ${(error as Error).message}`;
    }
    if (ok) passed += 1;
    else failures.push({ caseId: c.id, tag: c.tag });
    console.log(`${ok ? "pass" : "FAIL"}  ${c.id.slice(0, 8)}  ${c.tag}  ${why}`);
  }
} finally {
  await db.disconnect();
}

const record: ReplayRecord = {
  version,
  promptHash: promptFolderHash(version),
  ranAt: new Date().toISOString(),
  model: engine.model.name,
  cases: cases.length,
  passed,
  failures,
};
const root = fileURLToPath(new URL("../../../", import.meta.url));
const file = replayRecordPath(root, version);
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
console.log(
  `\n${passed} of ${cases.length} passed. Record: ${path.relative(root, file)}` +
    (failures.length ? ` — ${version} may not go live until these pass.` : ""),
);
if (failures.length) process.exitCode = 1;
