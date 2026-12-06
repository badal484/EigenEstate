import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeVoiceRooms } from "@eigen/agent";
import { MemoryRateLimiter } from "../src/lib/rate-limiter.ts";
import { Writable } from "node:stream";
import type { Db } from "@eigen/db";
import { apiEnvSchema, type ApiEnv, parseEnv } from "@eigen/shared";
import { createLogger } from "@eigen/shared/node";
import { type AppDeps, buildApp } from "../src/app.ts";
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
    MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-tests",
    ADVISOR_SERVICE_TOKEN: "local-dev-only-advisor-service-token-tests",
    ADVISOR_SECRET: "local-dev-only-advisor-secret-for-the-tests",
    EVIDENCE_SIGNING_KEY: "local-dev-only-evidence-signing-key-for-tests",
    DOCUMENT_LINK_SECRET: "local-dev-only-document-link-secret-for-tests",
    DOCUMENT_STORAGE_DIR: join(tmpdir(), "eigen-api-test-documents"),
    ADVISOR_MODEL_PROVIDER: "fake",
    EMBEDDING_PROVIDER: "fake",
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

/** In-memory file storage; `ok: false` behaves like storage being down. */
export const fakeStorage = (
  ok = true,
): Storage & { files: Map<string, { body: Buffer; contentType: string }> } => {
  const files = new Map<string, { body: Buffer; contentType: string }>();
  const check = () => {
    if (!ok) throw new Error("storage down");
  };
  return {
    files,
    checkReady: async () => check(),
    putObject: async (key, body, contentType) => {
      check();
      files.set(key, { body, contentType });
    },
    getObject: async (key) => {
      check();
      return files.get(key) ?? null;
    },
    deleteObject: async (key) => {
      check();
      files.delete(key);
    },
  };
};

/** Builds the app with fakes, capturing log lines. */
export async function testApp(
  options: {
    env?: Record<string, string>;
    db?: Db;
    storage?: Storage;
    logLevel?: string;
    limiters?: AppDeps["limiters"];
    bus?: AppDeps["bus"];
    voiceRooms?: AppDeps["voiceRooms"];
    onRoute?: AppDeps["onRoute"];
  } = {},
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
    ...(options.bus ? { bus: options.bus } : {}),
    ...(options.onRoute ? { onRoute: options.onRoute } : {}),
    voiceRooms: options.voiceRooms ?? fakeVoiceRooms(),
    limiters: options.limiters ?? {
      ip: new MemoryRateLimiter(1000, 60_000),
      email: new MemoryRateLimiter(1000, 60_000),
    },
  });
  return { app, logs };
}

/** A CSRF cookie + header pair for app.inject (changes need both). */
export async function csrf(app: { inject: (o: { url: string }) => Promise<{ json(): unknown }> }) {
  const res = await app.inject({ url: "/api/v1/auth/csrf" });
  const { csrfToken } = res.json() as { csrfToken: string };
  return { cookies: { eigen_csrf: csrfToken }, headers: { "x-csrf-token": csrfToken } };
}
