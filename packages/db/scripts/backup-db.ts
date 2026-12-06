/**
 * Encrypted logical database backup for local and staging:
 *   pnpm backup:db
 * Produces `.data/backups/eigen-backup-<timestamp>.sql.enc` (AES-256-GCM).
 */
import { execFileSync } from "node:child_process";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dbScriptsEnvSchema, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv, resolveFromRepo } from "@eigen/shared/node";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));
const keyMaterial = env.MASTER_ENCRYPTION_KEY ?? "local-dev-only-backup-key";
const key = createHash("sha256").update(`eigen-backup-key:${keyMaterial}`).digest();

const dir = resolveFromRepo(".data/backups");
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outFile = join(dir, `eigen-backup-${stamp}.sql.enc`);

const targetDb = new URL(env.MIGRATION_DATABASE_URL).pathname.slice(1);
let dumpUrl = env.MIGRATION_DATABASE_URL;
const extraArgs: string[] = [];
if (env.ADMIN_DATABASE_URL) {
  const admin = new URL(env.ADMIN_DATABASE_URL);
  admin.pathname = `/${targetDb}`;
  dumpUrl = admin.toString();
} else {
  extraArgs.push("--enable-row-security");
}

const dump = execFileSync(
  "pg_dump",
  ["--no-owner", "--no-privileges", "--schema=public", "--format=plain", ...extraArgs, dumpUrl],
  { maxBuffer: 512 * 1024 * 1024 },
);

const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", key, iv);
cipher.setAAD(Buffer.from("eigen-backup-v1", "utf8"));
const encrypted = Buffer.concat([cipher.update(dump), cipher.final()]);
const payload = Buffer.concat([Buffer.from("EEBK1", "ascii"), iv, cipher.getAuthTag(), encrypted]);

writeFileSync(outFile, payload);
console.log(`backup:db wrote ${outFile} (${payload.length} bytes encrypted)`);
