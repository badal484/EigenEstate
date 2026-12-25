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
  /** CERT-In directions require retaining ICT logs in India for at least 180 days. */
  LOG_RETENTION_DAYS: z.coerce.number().int().min(180).default(180),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  SENTRY_DSN: z.string().optional(),
  APP_RELEASE: z.string().default("dev"),
  ALERT_OUTBOX_LAG_SECONDS: z.coerce.number().int().min(10).default(120),
  ALERT_QUEUE_BACKLOG: z.coerce.number().int().min(10).default(500),
  ALERT_DB_CONN_PCT: z.coerce.number().int().min(50).max(99).default(80),
  ALERT_ERROR_RATE_PCT: z.coerce.number().min(0.1).max(100).default(5),
  ALERT_P95_MS: z.coerce.number().int().min(50).default(1000),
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

/** Long random strings used to sign and encrypt. Placeholders from .env.example are refused in production. */
const secret = z.string().min(32, "Must be at least 32 characters");
const LOCAL_SECRET_MARKER = "local-dev-only";

/** Public address of the API (webhook and unsubscribe links). */
const apiPublicUrl = z
  .url()
  .default("http://localhost:4000")
  .transform((v) => v.replace(/\/+$/, ""));

/** Web address of the app, used in email links (e.g. http://localhost:5173). */
const appBaseUrl = z
  .url()
  .default("http://localhost:5173")
  .transform((v) => v.replace(/\/+$/, ""));

const email = {
  APP_BASE_URL: appBaseUrl,
  /** smtp: send through SMTP (Mailpit locally). file: write each email to EMAIL_FILE_DIR (tests). */
  EMAIL_TRANSPORT: z.enum(["smtp", "file"]).default("smtp"),
  EMAIL_FILE_DIR: z.string().default(".data/emails"),
  SMTP_HOST: z.string().default("localhost"),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  /** true for port 465 (TLS from the start, e.g. Gmail); false for 587 (STARTTLS) or Mailpit. */
  SMTP_SECURE: booleanFlag(false),
  /** Login for a real mail server (e.g. a Gmail address); empty for Mailpit. */
  SMTP_USER: z.string().optional(),
  /** Password for SMTP_USER (for Gmail an "app password"). Never commit it. */
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default("Eigen Estate (local) <no-reply@eigen.local>"),
  /**
   * Address of the shared sender for companies without their own email (ADR 0074), e.g.
   * notifications@mail.eigenestate.com. Empty = the address in MAIL_FROM.
   */
  SHARED_EMAIL_FROM: z.string().optional(),
};

/**
 * Envelope encryption of company secrets (provider tokens and keys). The master key
 * wraps each company's data key; in production AWS KMS (Mumbai) replaces the local env key.
 */
const masterKey = {
  MASTER_KEY_PROVIDER: z.enum(["env", "kms"]).default("env"),
  KMS_KEY_ID: z.string().optional(),
  KMS_REGION: z.string().default("ap-south-1"),
  MASTER_ENCRYPTION_KEY: secret,
  /** Version number of MASTER_ENCRYPTION_KEY; raise it when the master key changes. */
  MASTER_ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  /** Older master keys still needed until `pnpm keys:rotate --master`: "1:old,2:older". */
  MASTER_ENCRYPTION_KEYS_PREVIOUS: z.string().optional(),
};

function refineMasterKey(
  env: { NODE_ENV: string; MASTER_KEY_PROVIDER: "env" | "kms"; KMS_KEY_ID?: string },
  ctx: z.RefinementCtx,
) {
  if (env.NODE_ENV === "production" && env.MASTER_KEY_PROVIDER !== "kms") {
    ctx.addIssue({
      code: "custom",
      path: ["MASTER_KEY_PROVIDER"],
      message: "Production requires MASTER_KEY_PROVIDER=kms (local env master key is refused).",
    });
  }
  if (env.MASTER_KEY_PROVIDER === "kms" && !env.KMS_KEY_ID?.trim()) {
    ctx.addIssue({
      code: "custom",
      path: ["KMS_KEY_ID"],
      message: "KMS_KEY_ID is required when MASTER_KEY_PROVIDER=kms.",
    });
  }
}

/** Notification hub settings shared by the API and the worker. */
const messaging = {
  /** Fake message providers write every message here as JSON (local use and tests). */
  MESSAGE_FILE_DIR: z.string().default(".data/messages"),
  /** Meta WhatsApp Cloud API base address (with version). */
  WHATSAPP_GRAPH_URL: z
    .url()
    .default("https://graph.facebook.com/v21.0")
    .transform((v) => v.replace(/\/+$/, "")),
  /** Plivo REST API base address. */
  PLIVO_API_URL: z
    .url()
    .default("https://api.plivo.com")
    .transform((v) => v.replace(/\/+$/, "")),
};

/**
 * AI advisor (Prompt 5). Without ANTHROPIC_API_KEY or GEMINI_API_KEY the advisor runs on the
 * FAKE rule-based model (demos, tests); without VOYAGE_API_KEY knowledge search uses FAKE embeddings.
 */
const advisor = {
  ANTHROPIC_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  /** "anthropic" or "gemini" when a key is set, otherwise "fake". Force "fake" in tests. */
  ADVISOR_MODEL_PROVIDER: z.enum(["auto", "anthropic", "gemini", "fake"]).default("auto"),
  ADVISOR_MODEL: z.string().default("claude-opus-5-5"),
  /** Local only: run another prompt version to compare it (ADR 0096). Production ignores it:
   * a version goes live only through CURRENT_PROMPT_VERSION and its replay (ADR 0089). */
  ADVISOR_PROMPT_VERSION: z
    .string()
    .regex(/^(v\d+)?$/)
    .transform((v) => v || undefined)
    .optional(),
  /** Companies (ids, comma separated) whose outgoing lead calls try two openings, half and half
   * (ADR 0097). Empty, the default: off for everyone. */
  VOICE_OPENING_TEST_ORGS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.uuid())),
  /** low | medium | high: how much the model thinks before replying (chat: low). */
  ADVISOR_EFFORT: z.enum(["low", "medium", "high"]).default("low"),
  ADVISOR_MAX_TOKENS: z.coerce.number().int().min(256).max(64000).default(4096),
  /** Dollar rate for cost estimates (paise). */
  ADVISOR_USD_INR_RATE: z.coerce.number().positive().default(85),
  VOYAGE_API_KEY: z.string().optional(),
  EMBEDDING_PROVIDER: z.enum(["auto", "voyage", "fake"]).default("auto"),
  /** Secret the Python voice agent sends to the internal tool gateway. */
  ADVISOR_SERVICE_TOKEN: secret,
  /** Pepper for web chat one-time code hashes and signed widget tokens. */
  ADVISOR_SECRET: secret,
  /** Folder with prompts/advisor/<version>; found automatically when empty. */
  ADVISOR_PROMPTS_DIR: z.string().optional(),
};

/**
 * Voice advisor (Prompt 6). Without LIVEKIT_URL the API cannot start real rooms (tests use a
 * FAKE LiveKit); without SARVAM_API_KEY the voice agent uses FAKE speech (text mode).
 */
const voice = {
  LIVEKIT_URL: z.string().default(""),
  LIVEKIT_API_KEY: z.string().default(""),
  LIVEKIT_API_SECRET: z.string().default(""),
  /** LiveKit SIP outbound trunk (to Plivo) used for "Call with AI" and callbacks. */
  LIVEKIT_SIP_OUTBOUND_TRUNK_ID: z.string().default(""),
  /** Name the voice worker registers with (explicit dispatch). */
  LIVEKIT_AGENT_NAME: z.string().default("eigen-voice"),
  /**
   * Development and tests only: AI calls are "dialled" without LiveKit or Plivo and the
   * message simulator reports how they ended (answered, no answer, voicemail). The API reads it
   * too: on the real phone network, test (FAKE) numbers are never used as caller ID.
   */
  VOICE_SIMULATED_CALLS: booleanFlag(false),
  /**
   * Minutes between two AI calls to the same person (so nobody is rung again and again).
   * Local testing with one phone can set 0; production refuses less than the default 10.
   */
  VOICE_CALL_COOLDOWN_MINUTES: z.coerce.number().int().min(0).max(1440).default(10),
  /** Platform Plivo account (numbers we assign to companies); companies may bring their own. */
  PLIVO_AUTH_ID: z.string().default(""),
  PLIVO_AUTH_TOKEN: z.string().default(""),
  SARVAM_API_KEY: z.string().optional(),
  /** "sarvam" when a key is set, otherwise "fake" (type instead of speaking). */
  VOICE_SPEECH_PROVIDER: z.enum(["auto", "sarvam", "fake"]).default("auto"),
};

/**
 * Documents (Prompt 8). Files are encrypted with the company key before they are stored.
 * Locally: a folder and the FAKE scanner and reader; production: S3 and ClamAV (required).
 */
const documents = {
  DOCUMENT_STORAGE: z.enum(["local", "s3"]).default("local"),
  DOCUMENT_STORAGE_DIR: z.string().default(".data/documents"),
  /** "clamav" scans every file; "fake" (tests and development only) treats EICAR as infected. */
  DOCUMENT_SCANNER: z.enum(["clamav", "fake"]).default("fake"),
  CLAMAV_HOST: z.string().default("127.0.0.1"),
  CLAMAV_PORT: portSchema(3310),
  /** "sarvam" reads scans with Sarvam Document AI (needs SARVAM_API_KEY); "fake" for tests. */
  DOCUMENT_READER: z.enum(["auto", "sarvam", "fake", "none"]).default("auto"),
  /**
   * The local first pass on our own server that finds Aadhaar numbers and QR codes BEFORE any
   * outside reader sees a scanned page. "tesseract" (English + Hindi) is required in production;
   * "auto" uses Tesseract when it is installed and FAKE (tests and development) otherwise.
   * Without one, scanned pages wait: nothing unmasked is sent.
   */
  DOCUMENT_LOCAL_OCR: z.enum(["auto", "tesseract", "fake", "none"]).default("auto"),
  TESSERACT_PATH: z.string().default("tesseract"),
  /** Signs evidence-pack manifests (HMAC-SHA256). */
  EVIDENCE_SIGNING_KEY: secret.default("local-dev-only-evidence-signing-key-0123456789"),
  /** Signs short-lived document download links. */
  DOCUMENT_LINK_SECRET: secret.default("local-dev-only-document-link-secret-0123456789"),
};

function refineDocuments(
  env: {
    NODE_ENV: string;
    DOCUMENT_STORAGE: string;
    DOCUMENT_SCANNER: string;
    DOCUMENT_READER: string;
    DOCUMENT_LOCAL_OCR: string;
  },
  ctx: z.RefinementCtx,
) {
  if (env.NODE_ENV !== "production") return;
  if (env.DOCUMENT_LOCAL_OCR !== "tesseract")
    ctx.addIssue({
      code: "custom",
      path: ["DOCUMENT_LOCAL_OCR"],
      message: "Production needs the local Tesseract pass (DOCUMENT_LOCAL_OCR=tesseract)",
    });
  if (env.DOCUMENT_SCANNER !== "clamav")
    ctx.addIssue({
      code: "custom",
      path: ["DOCUMENT_SCANNER"],
      message: "Production needs ClamAV",
    });
  if (env.DOCUMENT_STORAGE !== "s3")
    ctx.addIssue({ code: "custom", path: ["DOCUMENT_STORAGE"], message: "Production needs S3" });
  if (env.DOCUMENT_READER === "fake")
    ctx.addIssue({
      code: "custom",
      path: ["DOCUMENT_READER"],
      message: "The FAKE reader is for tests",
    });
}

/** Production never answers customers with the FAKE model (tests and demos only). */
function refineAdvisorModel(
  env: {
    NODE_ENV: string;
    ADVISOR_MODEL_PROVIDER: string;
    ANTHROPIC_API_KEY?: string;
    GEMINI_API_KEY?: string;
    VOICE_SPEECH_PROVIDER?: string;
  },
  ctx: z.RefinementCtx,
) {
  if (env.NODE_ENV !== "production") return;
  const hasAnthropic = Boolean(env.ANTHROPIC_API_KEY?.trim());
  const hasGemini = Boolean(env.GEMINI_API_KEY?.trim());
  if (
    env.ADVISOR_MODEL_PROVIDER === "fake" ||
    (env.ADVISOR_MODEL_PROVIDER === "auto" && !hasAnthropic && !hasGemini)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["ADVISOR_MODEL_PROVIDER"],
      message:
        "The FAKE model is for tests and demos; set ANTHROPIC_API_KEY or GEMINI_API_KEY in production",
    });
  } else if (env.ADVISOR_MODEL_PROVIDER === "anthropic" && !hasAnthropic) {
    ctx.addIssue({
      code: "custom",
      path: ["ANTHROPIC_API_KEY"],
      message: "ADVISOR_MODEL_PROVIDER=anthropic requires ANTHROPIC_API_KEY",
    });
  } else if (env.ADVISOR_MODEL_PROVIDER === "gemini" && !hasGemini) {
    ctx.addIssue({
      code: "custom",
      path: ["GEMINI_API_KEY"],
      message: "ADVISOR_MODEL_PROVIDER=gemini requires GEMINI_API_KEY",
    });
  }
  if (env.VOICE_SPEECH_PROVIDER === "fake") {
    ctx.addIssue({
      code: "custom",
      path: ["VOICE_SPEECH_PROVIDER"],
      message: "The FAKE speech provider is for tests and demos only.",
    });
  }
}

const withLogLevel = <T extends { NODE_ENV: z.infer<typeof nodeEnvSchema>; LOG_LEVEL?: string }>(
  env: T,
) => ({ ...env, LOG_LEVEL: env.LOG_LEVEL ?? defaultLogLevel(env.NODE_ENV) });

export const apiEnvSchema = z
  .object({
    ...common,
    ...storage,
    ...documents,
    API_HOST: z.string().default("127.0.0.1"),
    /** Server health: the nightly backup's result folder (see the worker setting of the same name). */
    OPS_STATUS_DIR: z.string().optional(),
    API_PORT: portSchema(4000),
    /** Comma-separated list of web origins allowed to call the API. */
    CORS_ORIGINS: commaList,
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(1_048_576),
    TRUST_PROXY: booleanFlag(false),
    ENABLE_API_DOCS: booleanFlag(true),
    ENABLE_DEMO_LOGIN: booleanFlag(false),
    APP_BASE_URL: appBaseUrl,
    POST_LOGIN_PATH: z.string().default("/"),
    /** Public address of the API, used in the website enquiry form snippet and webhook links. */
    API_PUBLIC_URL: apiPublicUrl,
    /** Website enquiry form submissions allowed per minute per IP address. */
    LEAD_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
    /** Signs CSRF tokens. */
    SESSION_SECRET: secret,
    /** Encrypts two-step (TOTP) secrets at rest. */
    MFA_ENCRYPTION_KEY: secret,
    /** Session cookie has the Secure flag (HTTPS only; browsers allow it on localhost). */
    COOKIE_SECURE: booleanFlag(true),
    /** Log out after this many hours without activity (companies may choose less). */
    SESSION_IDLE_HOURS: z.coerce.number().int().min(1).max(168).default(12),
    /** Log out after this many days in any case (companies may choose less). */
    SESSION_MAX_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    /** Failed sign-ins in a row before the account is paused. */
    LOGIN_MAX_FAILURES: z.coerce.number().int().min(3).max(20).default(5),
    LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    /** Sign-in/sign-up/reset requests allowed per minute per IP address and per email. */
    AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
    /**
     * Sign-in is with Google only (ADR 0063). "fake" is a local stand-in page for development and
     * tests; production needs "google" with the OAuth client id and secret.
     */
    GOOGLE_SIGNIN_PROVIDER: z.enum(["google", "fake"]).default("fake"),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    ...masterKey,
    ...messaging,
    ...advisor,
    ...voice,
    /** WhatsApp Embedded Signup: keep false until Eigen Estate is an approved Meta Tech Provider. */
    WHATSAPP_EMBEDDED_SIGNUP_ENABLED: booleanFlag(false),
    /** Meta app id and Embedded Signup configuration id (only with Embedded Signup). */
    META_APP_ID: z.string().optional(),
    META_SIGNUP_CONFIG_ID: z.string().optional(),
    /**
     * Local testing only: an owner can delete a contact and all its history from the contact
     * page, so one test number starts again as a new lead. Needs ADMIN_DATABASE_URL (the app
     * role may never delete people). Production refuses it.
     */
    ENABLE_TEST_CONTACT_DELETE: booleanFlag(false),
    /** Local superuser login, used only by ENABLE_TEST_CONTACT_DELETE. */
    ADMIN_DATABASE_URL: postgresUrl.optional(),
  })
  .superRefine((env, ctx) => {
    refineDemoLogin(env, ctx);
    if (env.ENABLE_TEST_CONTACT_DELETE && env.NODE_ENV === "production") {
      ctx.addIssue({
        code: "custom",
        path: ["ENABLE_TEST_CONTACT_DELETE"],
        message:
          "Must be false when NODE_ENV=production. Deleting contacts is for local testing only.",
      });
    }
    if (env.ENABLE_TEST_CONTACT_DELETE && !env.ADMIN_DATABASE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["ADMIN_DATABASE_URL"],
        message: "ENABLE_TEST_CONTACT_DELETE needs ADMIN_DATABASE_URL (the local superuser login).",
      });
    }
    refineMasterKey(env, ctx);
    refineAdvisorModel(env, ctx);
    refineDocuments(env, ctx);
    if (env.NODE_ENV === "production" && env.VOICE_CALL_COOLDOWN_MINUTES < 10) {
      ctx.addIssue({
        code: "custom",
        path: ["VOICE_CALL_COOLDOWN_MINUTES"],
        message:
          "Must be at least 10 when NODE_ENV=production (callers are not rung again and again).",
      });
    }
    if (env.GOOGLE_SIGNIN_PROVIDER === "fake" && env.NODE_ENV === "production") {
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_SIGNIN_PROVIDER"],
        message: "The FAKE Google sign-in is for development and tests; use google in production",
      });
    }
    if (env.GOOGLE_SIGNIN_PROVIDER === "google") {
      for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const) {
        if (!env[key]?.trim()) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "Required when GOOGLE_SIGNIN_PROVIDER=google",
          });
        }
      }
    }
    if (env.NODE_ENV === "production") {
      if (env.CORS_ORIGINS.length === 0) {
        ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: "Required in production" });
      }
      if (env.CORS_ORIGINS.includes("*")) {
        ctx.addIssue({ code: "custom", path: ["CORS_ORIGINS"], message: '"*" is not allowed' });
      }
      for (const key of [
        "SESSION_SECRET",
        "MFA_ENCRYPTION_KEY",
        "MASTER_ENCRYPTION_KEY",
        "ADVISOR_SERVICE_TOKEN",
        "ADVISOR_SECRET",
        "EVIDENCE_SIGNING_KEY",
        "DOCUMENT_LINK_SECRET",
      ] as const) {
        if (env[key].includes(LOCAL_SECRET_MARKER)) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "Replace the local placeholder value",
          });
        }
      }
      if (!env.COOKIE_SECURE) {
        ctx.addIssue({
          code: "custom",
          path: ["COOKIE_SECURE"],
          message: "Must be true in production",
        });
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
    /** How often (ms) the worker sends scheduled messages and retries. */
    NOTIFY_POLL_INTERVAL_MS: z.coerce.number().int().min(250).default(15_000),
    /** Public address of the API: provider status callbacks and one-click unsubscribe. */
    API_PUBLIC_URL: apiPublicUrl,
    /** File storage for incoming WhatsApp media (optional locally; media is skipped without it). */
    S3_ENDPOINT: z.url().optional(),
    S3_REGION: z.string().min(1).default("ap-south-1"),
    S3_BUCKET: z.string().min(3).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    S3_FORCE_PATH_STYLE: booleanFlag(false),
    ...email,
    ...masterKey,
    ...messaging,
    ...advisor,
    ...voice,
    ...documents,
    /** How often (ms) the worker runs queued AI turns (WhatsApp). */
    ADVISOR_POLL_INTERVAL_MS: z.coerce.number().int().min(250).default(2000),
    /**
     * Server health (one-server production): the folder where the nightly backup writes its
     * result, mounted read-only from the host. Unset = no server health emails.
     */
    OPS_STATUS_DIR: z.string().optional(),
    /**
     * Rupees per US dollar for the Plivo SIP trunk's call costs (Plivo bills in dollars): take it
     * from the Plivo invoice. Unset = telephone costs are not read.
     */
    TELEPHONY_USD_INR_RATE: z
      .string()
      .regex(/^(\d+(\.\d+)?)?$/, "a number such as 96.50")
      .optional(),
  })
  .superRefine((env, ctx) => {
    refineDemoLogin(env, ctx);
    refineMasterKey(env, ctx);
    refineAdvisorModel(env, ctx);
    refineDocuments(env, ctx);
    if (env.NODE_ENV === "production" && env.VOICE_SIMULATED_CALLS) {
      ctx.addIssue({
        code: "custom",
        path: ["VOICE_SIMULATED_CALLS"],
        message:
          "Must be false when NODE_ENV=production. Simulated calls are for development only.",
      });
    }
    for (const key of [
      "MASTER_ENCRYPTION_KEY",
      "ADVISOR_SERVICE_TOKEN",
      "ADVISOR_SECRET",
      "EVIDENCE_SIGNING_KEY",
      "DOCUMENT_LINK_SECRET",
    ] as const) {
      if (env.NODE_ENV === "production" && env[key].includes(LOCAL_SECRET_MARKER)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Replace the local placeholder value",
        });
      }
    }
  })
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
  /** Needed by the seed (fake provider connections) and `pnpm keys:rotate`. */
  MASTER_KEY_PROVIDER: z.enum(["env", "kms"]).default("env"),
  KMS_KEY_ID: z.string().optional(),
  KMS_REGION: z.string().default("ap-south-1"),
  MASTER_ENCRYPTION_KEY: z.string().optional(),
  MASTER_ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).default(1),
  MASTER_ENCRYPTION_KEYS_PREVIOUS: z.string().optional(),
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
  "CLAMAV_HOST_PORT",
  "E2E_MAILPIT_URL",
  "WEB_PORT",
  "API_PROXY_TARGET",
  "WEBSITE_URL",
  // Read by the Python voice agent (apps/voice-agent).
  "VOICE_API_URL",
  "VOICE_FAKE_LIVEKIT",
  "VOICE_GEMINI_MODEL",
  "VOICE_NOISE_FILTER",
  "VOICE_HEARING_CHECK",
  "VOICE_ENDPOINTING",
  "VOICE_INTERRUPTION",
  // Read directly from process.env by dev-flags.ts (local testing only, refused in production).
  "DEV_CALLS_ANY_HOUR",
] as const;
