import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  apiEnvSchema,
  dbScriptsEnvSchema,
  OTHER_DOCUMENTED_ENV_KEYS,
  workerEnvSchema,
} from "../src/config.ts";
import { parseEnv } from "../src/env.ts";

const examplePath = fileURLToPath(new URL("../../../.env.example", import.meta.url));
const exampleKeys = readFileSync(examplePath, "utf8")
  .split("\n")
  .map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1])
  .filter((k): k is string => !!k);

const keysOf = (schema: z.ZodType): string[] => {
  // Walk through transform/pipe wrappers to the object shape.
  let s: unknown = schema;
  for (let i = 0; i < 5; i++) {
    const def = (s as { def?: { shape?: object; in?: unknown; schema?: unknown } }).def;
    if (def?.shape) return Object.keys(def.shape);
    s = def?.in ?? def?.schema;
  }
  throw new Error("could not find schema shape");
};

const base = {
  DATABASE_URL: "postgresql://a:b@localhost:5432/x",
  S3_BUCKET: "bucket",
  S3_ACCESS_KEY_ID: "id",
  S3_SECRET_ACCESS_KEY: "secret",
  SESSION_SECRET: "local-dev-only-session-secret-change-me",
  MFA_ENCRYPTION_KEY: "local-dev-only-two-step-key-change-me",
  MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-change-me",
  ADVISOR_SERVICE_TOKEN: "local-dev-only-advisor-service-token-change-me",
  ADVISOR_SECRET: "local-dev-only-advisor-secret-change-me-please",
};
const prodSecrets = {
  SESSION_SECRET: "a-real-production-session-secret-0123456789",
  MFA_ENCRYPTION_KEY: "a-real-production-encryption-key-0123456789",
  MASTER_ENCRYPTION_KEY: "a-real-production-master-key-0123456789abc",
  ADVISOR_SERVICE_TOKEN: "a-real-production-advisor-token-0123456789",
  ADVISOR_SECRET: "a-real-production-advisor-secret-0123456789",
  ANTHROPIC_API_KEY: "placeholder-not-a-real-key",
  EVIDENCE_SIGNING_KEY: "a-real-production-evidence-key-0123456789",
  DOCUMENT_LINK_SECRET: "a-real-production-link-secret-0123456789",
  // Production documents: S3 and ClamAV (the fake scanner and local folder are refused).
  DOCUMENT_STORAGE: "s3",
  DOCUMENT_SCANNER: "clamav",
  DOCUMENT_LOCAL_OCR: "tesseract",
  // Production sign-in: real Google (the FAKE page is refused).
  GOOGLE_SIGNIN_PROVIDER: "google",
  GOOGLE_CLIENT_ID: "placeholder-client.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "placeholder-not-a-real-secret",
};

describe(".env.example", () => {
  it("documents every variable the apps read, and nothing unknown", () => {
    const schemaKeys = new Set([
      ...keysOf(apiEnvSchema),
      ...keysOf(workerEnvSchema),
      ...keysOf(dbScriptsEnvSchema),
      ...OTHER_DOCUMENTED_ENV_KEYS,
    ]);
    expect([...schemaKeys].filter((k) => !exampleKeys.includes(k))).toEqual([]);
    expect(exampleKeys.filter((k) => !schemaKeys.has(k))).toEqual([]);
  });

  it("has demo login off", () => {
    expect(readFileSync(examplePath, "utf8")).toMatch(/^ENABLE_DEMO_LOGIN=false$/m);
  });
});

describe("api config per environment", () => {
  it("development: debug logs, docs on", () => {
    const env = parseEnv(apiEnvSchema, { ...base });
    expect(env.LOG_LEVEL).toBe("debug");
    expect(env.ENABLE_API_DOCS).toBe(true);
    expect(env.ENABLE_DEMO_LOGIN).toBe(false);
  });

  it("test: silent logs", () => {
    expect(parseEnv(apiEnvSchema, { ...base, NODE_ENV: "test" }).LOG_LEVEL).toBe("silent");
    // Local testing with one phone: no wait between AI calls.
    expect(
      parseEnv(apiEnvSchema, { ...base, VOICE_CALL_COOLDOWN_MINUTES: "0" })
        .VOICE_CALL_COOLDOWN_MINUTES,
    ).toBe(0);
  });

  it("production: docs forced off, CORS required, demo login refused", () => {
    const prod = {
      ...base,
      ...prodSecrets,
      NODE_ENV: "production",
      CORS_ORIGINS: "https://app.example.com",
      MASTER_KEY_PROVIDER: "kms",
      KMS_KEY_ID: "arn:aws:kms:ap-south-1:111122223333:key/prod-test",
    };
    const env = parseEnv(apiEnvSchema, { ...prod, ENABLE_API_DOCS: "true" });
    expect(env.ENABLE_API_DOCS).toBe(false);
    expect(env.LOG_LEVEL).toBe("info");
    expect(() => parseEnv(apiEnvSchema, { ...prod, MASTER_KEY_PROVIDER: "env" })).toThrow(
      /MASTER_KEY_PROVIDER/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, VOICE_SPEECH_PROVIDER: "fake" })).toThrow(
      /VOICE_SPEECH_PROVIDER/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, VOICE_CALL_COOLDOWN_MINUTES: "0" })).toThrow(
      /VOICE_CALL_COOLDOWN_MINUTES/,
    );
    expect(env.VOICE_CALL_COOLDOWN_MINUTES).toBe(10);
    expect(() => parseEnv(apiEnvSchema, { ...prod, CORS_ORIGINS: "" })).toThrow(/CORS_ORIGINS/);
    expect(() => parseEnv(apiEnvSchema, { ...prod, CORS_ORIGINS: "*" })).toThrow(/CORS_ORIGINS/);
    expect(() => parseEnv(apiEnvSchema, { ...prod, ENABLE_DEMO_LOGIN: "true" })).toThrow(
      /ENABLE_DEMO_LOGIN/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, GOOGLE_SIGNIN_PROVIDER: "fake" })).toThrow(
      /GOOGLE_SIGNIN_PROVIDER/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, SESSION_SECRET: base.SESSION_SECRET })).toThrow(
      /SESSION_SECRET: Replace the local placeholder/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, COOKIE_SECURE: "false" })).toThrow(
      /COOKIE_SECURE/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, ANTHROPIC_API_KEY: "" })).toThrow(
      /ADVISOR_MODEL_PROVIDER/,
    );
    expect(() =>
      parseEnv(apiEnvSchema, { ...prod, ANTHROPIC_API_KEY: "", GEMINI_API_KEY: "test-gemini-key" }),
    ).not.toThrow();
    expect(() =>
      parseEnv(apiEnvSchema, {
        ...prod,
        ANTHROPIC_API_KEY: "",
        ADVISOR_MODEL_PROVIDER: "gemini",
      }),
    ).toThrow(/GEMINI_API_KEY/);
    expect(() =>
      parseEnv(apiEnvSchema, {
        ...prod,
        ANTHROPIC_API_KEY: "",
        GEMINI_API_KEY: "test-gemini-key",
        ADVISOR_MODEL_PROVIDER: "gemini",
      }),
    ).not.toThrow();
    expect(() => parseEnv(apiEnvSchema, { ...prod, ADVISOR_MODEL_PROVIDER: "fake" })).toThrow(
      /FAKE model/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, DOCUMENT_SCANNER: "fake" })).toThrow(
      /DOCUMENT_SCANNER/,
    );
    expect(() => parseEnv(apiEnvSchema, { ...prod, DOCUMENT_STORAGE: "local" })).toThrow(
      /DOCUMENT_STORAGE/,
    );
    // Scans are never sent out without the local Aadhaar pass.
    expect(() => parseEnv(apiEnvSchema, { ...prod, DOCUMENT_LOCAL_OCR: "auto" })).toThrow(
      /DOCUMENT_LOCAL_OCR/,
    );
    expect(() =>
      parseEnv(apiEnvSchema, {
        ...prod,
        EVIDENCE_SIGNING_KEY: "local-dev-only-evidence-key-012345",
      }),
    ).toThrow(/EVIDENCE_SIGNING_KEY/);
  });

  it("stops with a clear message when required values are missing", () => {
    expect(() => parseEnv(apiEnvSchema, {})).toThrow(/DATABASE_URL[\s\S]*S3_BUCKET/);
    expect(() => parseEnv(apiEnvSchema, { ...base, DATABASE_URL: "mysql://x" })).toThrow(
      /postgres:\/\//,
    );
  });
});

describe("sign-in settings", () => {
  it("has safe defaults and uses the FAKE Google sign-in outside production", () => {
    const env = parseEnv(apiEnvSchema, base);
    expect(env.SESSION_IDLE_HOURS).toBe(12);
    expect(env.SESSION_MAX_DAYS).toBe(30);
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.GOOGLE_SIGNIN_PROVIDER).toBe("fake");
    expect(() => parseEnv(apiEnvSchema, { ...base, GOOGLE_SIGNIN_PROVIDER: "google" })).toThrow(
      /GOOGLE_CLIENT_ID/,
    );
    const google = parseEnv(apiEnvSchema, {
      ...base,
      GOOGLE_SIGNIN_PROVIDER: "google",
      GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
    });
    expect(google.GOOGLE_SIGNIN_PROVIDER).toBe("google");
    expect(() => parseEnv(apiEnvSchema, { ...base, SESSION_SECRET: "short" })).toThrow(
      /SESSION_SECRET/,
    );
  });
});

describe("worker config", () => {
  it("refuses demo login in production too", () => {
    expect(() =>
      parseEnv(workerEnvSchema, { ...base, NODE_ENV: "production", ENABLE_DEMO_LOGIN: "1" }),
    ).toThrow(/ENABLE_DEMO_LOGIN/);
    expect(parseEnv(workerEnvSchema, base).RECONCILE_TZ).toBe("Asia/Kolkata");
  });
});

describe("ADVISOR_PROMPT_VERSION", () => {
  const version = (v: string) => parseEnv(apiEnvSchema, { ...base, ADVISOR_PROMPT_VERSION: v });
  it("is the live version when left empty, and must look like a version", () => {
    expect(version("").ADVISOR_PROMPT_VERSION).toBeUndefined();
    expect(version("v25").ADVISOR_PROMPT_VERSION).toBe("v25");
    expect(() => version("latest")).toThrow();
  });
});

describe("VOICE_OPENING_TEST_ORGS", () => {
  const orgs = (v?: string) =>
    parseEnv(apiEnvSchema, { ...base, ...(v === undefined ? {} : { VOICE_OPENING_TEST_ORGS: v }) })
      .VOICE_OPENING_TEST_ORGS;
  it("is off unless companies are listed, and takes only ids", () => {
    const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
    expect(orgs()).toEqual([]);
    expect(orgs("")).toEqual([]);
    expect(orgs(` ${id}, `)).toEqual([id]);
    expect(() => orgs("all")).toThrow();
  });
});
