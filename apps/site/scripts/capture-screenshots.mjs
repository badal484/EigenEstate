import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../../e2e/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const root = resolve(import.meta.dirname, "../../..");
const outDir = resolve(root, "apps/site/src/assets/screenshots");
mkdirSync(outDir, { recursive: true });

const BASE_URL = "http://localhost:5173";
const OWNER_EMAIL = "owner@asha-realty.example.com";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

try {
  // Sign in as the demo owner on the FAKE Google page (GOOGLE_SIGNIN_PROVIDER=fake).
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.click('[data-testid="google-sign-in"]');
  await page.waitForURL((u) => u.pathname === "/fake-google", { timeout: 15_000 });
  await page.fill('input[type="email"]', OWNER_EMAIL);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !/\/(login|fake-google)/.test(u.pathname), { timeout: 15_000 });
  await page.waitForLoadState("networkidle");

  const targets = [
    { path: "/deals", file: "crm-pipeline.png" },
    { path: "/projects", file: "properties-grid.png" },
    { path: "/advisor", file: "ai-advisor.png" },
    { path: "/documents", file: "documents-intel.png" },
  ];

  for (const t of targets) {
    await page.goto(`${BASE_URL}${t.path}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const outPath = resolve(outDir, t.file);
    await page.screenshot({ path: outPath, fullPage: false });
    console.log(`Captured ${outPath}`);
  }
} finally {
  await browser.close();
}
