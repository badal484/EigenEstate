import { defineConfig, devices } from "@playwright/test";
import { API_PORT, serverEnv, SITE_PORT, SITE_URL, WEB_PORT, WEB_URL } from "./env.ts";

const env = (extra: Record<string, string> = {}) => ({
  ...(process.env as Record<string, string>),
  ...serverEnv,
  ...extra,
});

export default defineConfig({
  testDir: "tests",
  globalSetup: "./global-setup.ts",
  // The flows share one database and one inbox; running them one by one keeps them simple.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: WEB_URL,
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
      // --ignore-lock: Astro 7 moves `astro dev` into the background when a coding agent runs
      // it (Playwright then sees the server "exit early") and refuses a second dev server for
      // the same folder; the test server must stay in the foreground and run beside yours.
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
