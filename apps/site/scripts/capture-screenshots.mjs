import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../../e2e/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const root = resolve(import.meta.dirname, "../../..");
const emailDir = resolve(root, ".data/emails");
const outDir = resolve(root, "apps/site/src/assets/screenshots");
mkdirSync(outDir, { recursive: true });

const BASE_URL = "http://localhost:5173";
const OWNER_EMAIL = "owner@asha-realty.example.com";
const PASSWORD = "Sunlit-Courtyard-2026";

function findLatestResetLink(sinceMs) {
  const files = readdirSync(emailDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  for (let i = files.length - 1; i >= 0; i -= 1) {
    const raw = JSON.parse(readFileSync(resolve(emailDir, files[i]), "utf8"));
    if (raw.to === OWNER_EMAIL && /reset/i.test(raw.subject)) {
      const match = String(raw.text).match(/https?:\/\/\S+/g)?.find((u) => u.includes("reset-password"));
      if (match) return match;
    }
  }
  return null;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

try {
  // Trigger password reset for the demo owner
  await page.goto(`${BASE_URL}/forgot-password`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', OWNER_EMAIL);
  await page.click('button[type="submit"]');

  let resetUrl = null;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !resetUrl) {
    resetUrl = findLatestResetLink(Date.now() - 30_000);
    if (!resetUrl) await new Promise((r) => setTimeout(r, 500));
  }
  if (!resetUrl) throw new Error("Could not find password reset link in .data/emails");

  await page.goto(resetUrl, { waitUntil: "networkidle" });
  const pwInputs = page.locator('input[type="password"]');
  await pwInputs.nth(0).fill(PASSWORD);
  if ((await pwInputs.count()) > 1) {
    await pwInputs.nth(1).fill(PASSWORD);
  }
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1000);

  // Sign in
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', OWNER_EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 15_000 });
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
