/**
 * Settings shared by the Playwright config and the tests. The end-to-end run uses the
 * TEST database (wiped by `pnpm test:e2e` before it starts) and its own ports, so it never
 * touches your development data or a running `pnpm dev`.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(REPO_ROOT, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set for end-to-end tests (see .env.example)`);
  return value;
}

/** Override with E2E_API_PORT / E2E_WEB_PORT when another program already uses these ports. */
export const API_PORT = Number(process.env.E2E_API_PORT || 4100);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5180);
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const SITE_PORT = Number(process.env.E2E_SITE_PORT || 4322);
export const SITE_URL = `http://localhost:${SITE_PORT}`;
/** Emails are saved here as JSON files unless E2E_MAILPIT_URL is set. */
export const EMAIL_DIR = join(REPO_ROOT, ".data", "e2e-emails");
export const MAILPIT_URL = process.env.E2E_MAILPIT_URL || "";

export const TEST_DATABASE_URL = required("TEST_DATABASE_URL");
export const TEST_MIGRATION_DATABASE_URL = required("TEST_MIGRATION_DATABASE_URL");
if (!/test/.test(new URL(TEST_DATABASE_URL).pathname)) {
  throw new Error("TEST_DATABASE_URL must point at a database whose name contains 'test'");
}

/** Environment for the API and worker started by Playwright. */
export const serverEnv: Record<string, string> = {
  NODE_ENV: "test",
  // A developer's DEV_CALLS_ANY_HOUR=true would hide calling-window failures.
  DEV_CALLS_ANY_HOUR: "false",
  DATABASE_URL: TEST_DATABASE_URL,
  MIGRATION_DATABASE_URL: TEST_MIGRATION_DATABASE_URL,
  API_HOST: "127.0.0.1",
  API_PORT: String(API_PORT),
  APP_BASE_URL: WEB_URL,
  API_PUBLIC_URL: `http://127.0.0.1:${API_PORT}`,
  CORS_ORIGINS: `${WEB_URL},${SITE_URL}`,
  ENABLE_DEMO_LOGIN: "false",
  AUTH_RATE_LIMIT_PER_MINUTE: "500",
  RATE_LIMIT_MAX: "5000",
  EMAIL_TRANSPORT: MAILPIT_URL ? "smtp" : "file",
  EMAIL_FILE_DIR: EMAIL_DIR,
  OUTBOX_POLL_INTERVAL_MS: "250",
  NOTIFY_POLL_INTERVAL_MS: "1000",
  MASTER_ENCRYPTION_KEY: "local-dev-only-master-key-for-e2e-tests",
  ADVISOR_SERVICE_TOKEN: "local-dev-only-advisor-service-token-e2e",
  ADVISOR_SECRET: "local-dev-only-advisor-secret-for-e2e-tests",
  EVIDENCE_SIGNING_KEY: "local-dev-only-evidence-signing-key-for-e2e",
  DOCUMENT_LINK_SECRET: "local-dev-only-document-link-secret-for-e2e",
  DOCUMENT_STORAGE_DIR: join(REPO_ROOT, ".data", "e2e-documents"),
  ADVISOR_MODEL_PROVIDER: "fake",
  EMBEDDING_PROVIDER: "fake",
  GOOGLE_SIGNIN_PROVIDER: "fake",
  VOICE_SIMULATED_CALLS: "true",
  MESSAGE_FILE_DIR: join(REPO_ROOT, ".data", "e2e-messages"),
};
