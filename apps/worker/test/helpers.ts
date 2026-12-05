import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { parseEnv, workerEnvSchema } from "@eigen/shared";
import { createLogger } from "@eigen/shared/node";
import pg from "pg";
import { testDatabaseUrls } from "@eigen/db/testing";
import type { Db } from "@eigen/db";
import type { EmailSender } from "../src/email/sender.ts";
import type { NotifyHandlerDeps } from "../src/handlers/notify.ts";
import { createNotifyDeps } from "../src/worker.ts";

/** Runs one SQL statement as the owner role (test setup only). */
export async function ownerQuery(sql: string, params: unknown[] = []) {
  const client = new pg.Client({ connectionString: testDatabaseUrls().owner });
  await client.connect();
  try {
    return await client.query(sql, params);
  } finally {
    await client.end();
  }
}

export function testLogger() {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { logger: createLogger({ name: "worker-test", level: "debug" }, sink), lines };
}

export function testWorkerEnv(overrides: Record<string, string> = {}) {
  return parseEnv(workerEnvSchema, {
    NODE_ENV: "test",
    DATABASE_URL: testDatabaseUrls().app,
    // Tests never send real email: messages are written to a temporary folder.
    EMAIL_TRANSPORT: "file",
    EMAIL_FILE_DIR: join(tmpdir(), "eigen-worker-test-emails"),
    MESSAGE_FILE_DIR: join(tmpdir(), "eigen-worker-test-messages"),
    MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-tests",
    ADVISOR_SERVICE_TOKEN: "local-dev-only-advisor-service-token-tests",
    ADVISOR_SECRET: "local-dev-only-advisor-secret-for-the-tests",
    EVIDENCE_SIGNING_KEY: "local-dev-only-evidence-signing-key-for-tests",
    DOCUMENT_LINK_SECRET: "local-dev-only-document-link-secret-for-tests",
    ADVISOR_MODEL_PROVIDER: "fake",
    EMBEDDING_PROVIDER: "fake",
    ...overrides,
  });
}

/** Hub dependencies for tests: fake providers, a recording platform sender, fixed keys. */
export function testNotifyDeps(
  db: Db,
  platform: EmailSender,
  overrides: Partial<NotifyHandlerDeps> = {},
): NotifyHandlerDeps {
  const deps = createNotifyDeps(testWorkerEnv(), db, testLogger().logger);
  return { ...deps, platform, media: null, ...overrides };
}
