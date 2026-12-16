/**
 * Verifies the latest encrypted backup by restoring it into a temporary scratch database,
 * checking migration status, row counts, forced RLS, and decrypting a sample secret.
 * Prints PASS or FAIL.
 */
import { execFileSync } from "node:child_process";
import { createDecipheriv, createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { dbScriptsEnvSchema, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv, resolveFromRepo } from "@eigen/shared/node";
import { createDb } from "../src/client.ts";
import { encryptionFromEnv } from "../src/crypto.ts";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));
const keyMaterial = env.MASTER_ENCRYPTION_KEY ?? "local-dev-only-backup-key";
const key = createHash("sha256").update(`eigen-backup-key:${keyMaterial}`).digest();

function latestBackupPath(): string {
  const argIdx = process.argv.indexOf("--file");
  if (argIdx > 0 && process.argv[argIdx + 1]) return process.argv[argIdx + 1]!;
  const dir = resolveFromRepo(".data/backups");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql.enc"))
    .map((f) => ({ path: join(dir, f), mtime: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  if (!files.length) throw new Error(`No .sql.enc backup found in ${dir}`);
  return files[0]!.path;
}

function decryptBackup(filePath: string): Buffer {
  const raw = readFileSync(filePath);
  if (raw.subarray(0, 5).toString("ascii") !== "EEBK1") {
    throw new Error("Invalid backup header (expected EEBK1)");
  }
  const iv = raw.subarray(5, 17);
  const tag = raw.subarray(17, 33);
  const data = raw.subarray(33);
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from("eigen-backup-v1", "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

async function main() {
  const backupFile = latestBackupPath();
  const sql = decryptBackup(backupFile);

  const scratchName = `eigen_restore_check_${Date.now()}`;
  const adminUrl = new URL(env.ADMIN_DATABASE_URL ?? env.MIGRATION_DATABASE_URL);
  adminUrl.pathname = "/postgres";
  const scratchUrl = new URL(env.MIGRATION_DATABASE_URL);
  scratchUrl.pathname = `/${scratchName}`;

  const restoreUrl = new URL(env.ADMIN_DATABASE_URL ?? env.MIGRATION_DATABASE_URL);
  restoreUrl.pathname = `/${scratchName}`;

  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${scratchName}`);
  } finally {
    await admin.end();
  }

  const tmpSql = join(tmpdir(), `${scratchName}.sql`);
  writeFileSync(tmpSql, sql);
  try {
    const prep = new pg.Client({ connectionString: restoreUrl.toString() });
    await prep.connect();
    try {
      await prep.query("DROP SCHEMA IF EXISTS public CASCADE");
      await prep.query("CREATE SCHEMA IF NOT EXISTS extensions");
      await prep.query("CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions");
    } finally {
      await prep.end();
    }
    execFileSync("psql", ["--set", "ON_ERROR_STOP=1", "-f", tmpSql, restoreUrl.toString()], {
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 512 * 1024 * 1024,
    });

    const scratch = new pg.Client({ connectionString: restoreUrl.toString() });
    await scratch.connect();
    try {
      await scratch.query("GRANT USAGE ON SCHEMA public TO eigen_app");
      await scratch.query("GRANT SELECT ON ALL TABLES IN SCHEMA public TO eigen_app");
      await scratch.query("GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO eigen_app");
      const migs = await scratch.query<{ total: string; failed: string }>(
        `SELECT count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::text AS total,
                count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::text AS failed
           FROM _prisma_migrations`,
      );
      const totalMigs = Number(migs.rows[0]?.total ?? 0);
      const failedMigs = Number(migs.rows[0]?.failed ?? 0);
      if (totalMigs === 0 || failedMigs > 0) {
        throw new Error(`Migration check failed: total=${totalMigs}, failed=${failedMigs}`);
      }

      const counts = await scratch.query<{ table_name: string; rows: string }>(`
        SELECT 'organizations' AS table_name, count(*)::text AS rows FROM organizations
        UNION ALL SELECT 'users', count(*)::text FROM users
        UNION ALL SELECT 'contacts', count(*)::text FROM contacts
      `);
      const rls = await scratch.query<{ rls: boolean; forced: boolean }>(
        `SELECT relrowsecurity AS rls, relforcerowsecurity AS forced
           FROM pg_class WHERE relname = 'contacts' AND relnamespace = 'public'::regnamespace`,
      );
      if (!rls.rows[0]?.rls || !rls.rows[0]?.forced) {
        throw new Error("RLS check failed on contacts table");
      }

      // Sample secret decryption check if channel_connections has encrypted secrets
      const enc = encryptionFromEnv(env);
      const sample = await scratch.query<{ organization_id: string; encrypted_secrets: unknown }>(
        `SELECT organization_id, encrypted_secrets FROM channel_connections
          WHERE encrypted_secrets IS NOT NULL AND encrypted_secrets::text <> '{}' LIMIT 1`,
      );
      let decryptedSample = 0;
      if (sample.rows[0]) {
        const scratchDb = createDb({ url: scratchUrl.toString() });
        try {
          const obj = sample.rows[0].encrypted_secrets as Record<string, string>;
          const firstVal = Object.values(obj).find(
            (v) => typeof v === "string" && v.startsWith("enc:v1:"),
          );
          if (firstVal) {
            await scratchDb.withOrg(sample.rows[0].organization_id, (tx) =>
              enc.decrypt(tx, sample.rows[0]!.organization_id, firstVal),
            );
            decryptedSample = 1;
          }
        } finally {
          await scratchDb.disconnect();
        }
      }

      console.log(
        `PASS: restored ${backupFile} | migrations=${totalMigs} (0 failed) | RLS=forced | counts=${JSON.stringify(
          Object.fromEntries(counts.rows.map((r) => [r.table_name, Number(r.rows)])),
        )} | secretsSampled=${decryptedSample}`,
      );
    } finally {
      await scratch.end();
    }
  } finally {
    try {
      unlinkSync(tmpSql);
    } catch {
      // Temp file may already be removed.
    }
    const cleanup = new pg.Client({ connectionString: adminUrl.toString() });
    await cleanup.connect();
    try {
      await cleanup.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
    } finally {
      await cleanup.end();
    }
  }
}

main().catch((err) => {
  console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
