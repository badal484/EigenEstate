import { defineConfig, devices } from "@playwright/test";
import { API_PORT, serverEnv, SITE_PORT, SITE_URL, WEB_PORT, WEB_URL } from "./env.ts";

const env = (extra: Record<string, string> = {}) => ({
  ...(process.env as Record<string, string>),
  ...serverEnv,
  GOOGLE_SIGNIN_PROVIDER: "fake",
  ENABLE_DEMO_LOGIN: "true",
  ...extra,
});

export default defineConfig({
  testDir: "journeys",
  testMatch: /.*\.spec\.ts/,
  globalSetup: "./audit/global-setup.ts",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  use: {
    baseURL: WEB_URL,
    actionTimeout: 10_000,
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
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
      timeout: 60_000,
    },
    {
      name: "worker",
      command: "pnpm --filter @eigen/worker exec tsx src/main.ts",
      cwd: "..",
      env: env({ LOG_LEVEL: "info" }),
      wait: { stdout: /worker started/ },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      name: "web",
      command: `pnpm --filter @eigen/web exec vite --port ${WEB_PORT} --strictPort`,
      cwd: "..",
      url: WEB_URL,
      env: env({ WEB_PORT: String(WEB_PORT), API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}` }),
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      name: "site",
      // --ignore-lock: see playwright.config.ts (Astro 7 backgrounds `astro dev` under agents).
      command: `pnpm --filter @eigen/site exec astro dev --port ${SITE_PORT} --ignore-lock`,
      cwd: "..",
      url: `${SITE_URL}/en`,
      env: env({
        PUBLIC_APP_URL: WEB_URL,
        API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`,
      }),
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
