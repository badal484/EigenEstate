import { Writable } from "node:stream";
import type { Db } from "@eigen/db";
import { apiEnvSchema, type ApiEnv, parseEnv } from "@eigen/shared";
import { createLogger } from "@eigen/shared/node";
import { buildApp } from "../src/app.ts";
import type { Storage } from "../src/lib/storage.ts";

export function testEnv(overrides: Record<string, string> = {}): ApiEnv {
  return parseEnv(apiEnvSchema, {
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://eigen_app:x@localhost:5432/unused_test",
    S3_BUCKET: "test-bucket",
    S3_ACCESS_KEY_ID: "test",
    S3_SECRET_ACCESS_KEY: "test",
    CORS_ORIGINS: "http://localhost:5173",
    SESSION_SECRET: "local-dev-only-session-secret-for-tests",
    MFA_ENCRYPTION_KEY: "local-dev-only-two-step-key-for-tests",
    ...overrides,
  });
}

export const fakeDb = (ok = true) =>
  ({
    prisma: {
      $queryRaw: async () => {
        if (!ok) throw new Error("db down");
        return [{ "?column?": 1 }];
      },
    },
  }) as unknown as Db;

export const fakeStorage = (ok = true): Storage => ({
  checkReady: async () => {
    if (!ok) throw new Error("storage down");
  },
});

/** Builds the app with fakes, capturing log lines. */
export async function testApp(
  options: { env?: Record<string, string>; db?: Db; storage?: Storage; logLevel?: string } = {},
) {
  const logs: string[] = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      logs.push(chunk.toString());
      cb();
    },
  });
  const app = await buildApp({
    env: testEnv(options.env),
    logger: createLogger({ name: "api-test", level: options.logLevel ?? "info" }, sink),
    db: options.db ?? fakeDb(),
    storage: options.storage ?? fakeStorage(),
    version: "test",
  });
  return { app, logs };
}
