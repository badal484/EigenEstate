/**
 * The app audit (`pnpm audit:app`): every screen, every role, three sizes, both themes.
 * Same servers and TEST database as the browser tests; the report goes to docs/qa/.
 */
import { defineConfig, devices } from "@playwright/test";
import { API_PORT, serverEnv, WEB_PORT, WEB_URL } from "./env.ts";

const env = (extra: Record<string, string> = {}) => ({
  ...(process.env as Record<string, string>),
  ...serverEnv,
  // The audit signs in with the FAKE Google page; demo login is checked too (test only).
  GOOGLE_SIGNIN_PROVIDER: "fake",
  ENABLE_DEMO_LOGIN: "true",
  ...extra,
});

export default defineConfig({
  testDir: "audit",
  testMatch: /.*\.spec\.ts/,
  globalSetup: "./audit/global-setup.ts",
  globalTeardown: "./audit/global-teardown.ts",
  workers: Number(process.env.AUDIT_WORKERS || 4),
  fullyParallel: true,
  retries: 0,
  timeout: 45 * 60_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: {
    baseURL: WEB_URL,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    trace: "off",
    screenshot: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      name: "api",
      command: "pnpm --filter @eigen/api exec tsx src/server.ts",
      cwd: "..",
      url: `http://127.0.0.1:${API_PORT}/api/v1/health`,
      env: env({ LOG_LEVEL: "warn" }),
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      name: "worker",
      command: "pnpm --filter @eigen/worker exec tsx src/main.ts",
      cwd: "..",
      env: env({ LOG_LEVEL: "info" }),
      wait: { stdout: /worker started/ },
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      name: "web",
      command: `pnpm --filter @eigen/web exec vite --port ${WEB_PORT} --strictPort`,
      cwd: "..",
      url: WEB_URL,
      env: env({ WEB_PORT: String(WEB_PORT), API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}` }),
      reuseExistingServer: false,
      timeout: 90_000,
    },
  ],
});
