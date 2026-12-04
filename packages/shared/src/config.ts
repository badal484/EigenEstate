import { z } from "zod";
import {
  booleanFlag,
  commaList,
  defaultLogLevel,
  logLevelSchema,
  nodeEnvSchema,
  portSchema,
  postgresUrl,
  refineDemoLogin,
} from "./env.ts";

/**
 * Every environment variable the apps read, with its rules.
 * Documented, with examples, in .env.example (a test keeps the two in sync).
 *
 * Settings differ by NODE_ENV:
 *  - development: debug logs, API docs on, demo login allowed if switched on
 *  - test:        silent logs, separate test database
 *  - production:  info logs, API docs forced off, demo login refused,
 *                 CORS allow-list required, no "*"
 */

const common = {
  NODE_ENV: nodeEnvSchema,
  LOG_LEVEL: logLevelSchema,
  /** App database login (role eigen_app: no BYPASSRLS, owns no tables). */
  DATABASE_URL: postgresUrl,
  /** Size of the database connection pool per process. */
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
};

const storage = {
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default("ap-south-1"),
  S3_BUCKET: z.string().min(3),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: booleanFlag(false),
};

const withLogLevel = <T extends { NODE_ENV: z.infer<typeof nodeEnvSchema>; LOG_LEVEL?: string }>(
  env: T,
) => ({ ...env, LOG_LEVEL: env.LOG_LEVEL ?? defaultLogLevel(env.NODE_ENV) });

export const apiEnvSchema = z
  .object({
    ...common,
    ...storage,
    API_HOST: z.string().default("127.0.0.1"),
    API_PORT: portSchema(4000),
    /** Comma-separated list of web origins allowed to call the API. */
    CORS_ORIGINS: commaList,
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(1_048_576),
    TRUST_PROXY: booleanFlag(false),
    ENABLE_API_DOCS: booleanFlag(true),
    ENABLE_DEMO_LOGIN: booleanFlag(false),
  })
  .superRefine((env, ctx) => {
    refineDemoLogin(env, ctx);
    if (env.NODE_ENV === "production") {
      if (env.CORS_ORIGINS.length === 0) {
        ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "Required in production" });
      }
      if (env.CORS_ORIGINS.includes("*")) {
        ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: '"*" is not allowed' });
      }
    }
  })
  .transform((env) => ({
    ...withLogLevel(env),
    // API docs are a development tool; never exposed in production.
    ENABLE_API_DOCS: env.NODE_ENV !== "production" && env.ENABLE_API_DOCS,
  }));
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const workerEnvSchema = z
  .object({
    ...common,
    ENABLE_DEMO_LOGIN: booleanFlag(false),
    /** How often (ms) the outbox relay looks for new events. */
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(2000),
    /** Attempts before an event is marked FAILED. */
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(8),
    /** Events waiting longer than this (minutes) are reported as stuck. */
    OUTBOX_STUCK_AFTER_MINUTES: z.coerce.number().int().min(1).default(30),
    /** Nightly reconciliation: cron expression and time zone. */
    RECONCILE_CRON: z.string().default("30 2 * * *"),
    RECONCILE_TZ: z.string().default("Asia/Kolkata"),
  })
  .superRefine(refineDemoLogin)
  .transform(withLogLevel);
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/** Used by database scripts (migrate, reset, seed, setup-roles). */
export const dbScriptsEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  DATABASE_URL: postgresUrl,
  /** Owner login (role eigen_owner), used only to run migrations. */
  MIGRATION_DATABASE_URL: postgresUrl,
  /** Superuser login, used only by `pnpm db:setup` to create roles and databases. */
  ADMIN_DATABASE_URL: postgresUrl.optional(),
  TEST_DATABASE_URL: postgresUrl.optional(),
  TEST_MIGRATION_DATABASE_URL: postgresUrl.optional(),
});
export type DbScriptsEnv = z.infer<typeof dbScriptsEnvSchema>;

/** Variables read outside these schemas (Docker Compose, Vite dev server, mail later). */
export const OTHER_DOCUMENTED_ENV_KEYS = [
  "POSTGRES_SUPERUSER_PASSWORD",
  "EIGEN_OWNER_PASSWORD",
  "EIGEN_APP_PASSWORD",
  "POSTGRES_HOST_PORT",
  "MINIO_HOST_PORT",
  "MINIO_CONSOLE_HOST_PORT",
  "SMTP_HOST_PORT",
  "MAILPIT_UI_HOST_PORT",
  "SMTP_HOST",
  "SMTP_PORT",
  "MAIL_FROM",
  "WEB_PORT",
  "API_PROXY_TARGET",
] as const;
