/* global document, window -- used inside page.evaluate / waitForFunction, which run in the browser */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
const require = createRequire(new URL("../../../e2e/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const root = resolve(import.meta.dirname, "../../..");
const outDir = resolve(root, "apps/site/src/assets/screenshots");
mkdirSync(outDir, { recursive: true });

// The Eigen web app (pnpm dev). Override when another project already uses port 5173.
const BASE_URL = process.env.SCREENSHOT_BASE_URL ?? "http://localhost:5173";
const OWNER_EMAIL = "owner@asha-realty.example.com";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

try {
  // Sign in as the demo owner: the "Try the demo" button when demo login is on
  // (ENABLE_DEMO_LOGIN=true), otherwise the FAKE Google page (GOOGLE_SIGNIN_PROVIDER=fake).
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  const demo = page.locator('[data-testid="demo-login"]');
  if (
    await demo.waitFor({ timeout: 5_000 }).then(
      () => true,
      () => false,
    )
  ) {
    await demo.click();
  } else {
    await page.click('[data-testid="google-sign-in"]');
    await page.waitForURL((u) => u.pathname === "/fake-google", { timeout: 15_000 });
    await page.fill('input[type="email"]', OWNER_EMAIL);
    await page.click('button[type="submit"]');
  }
  await page.waitForURL((u) => !/\/(login|fake-google)/.test(u.pathname), { timeout: 15_000 });
  await page.waitForLoadState("networkidle");

  const targets = [
    { path: "/deals", file: "crm-pipeline.png" },
    { path: "/projects", file: "properties-grid.png" },
    {
      // One test-mode chat (nothing saved or sent; it uses the configured model once).
      path: "/advisor/playground",
      file: "ai-advisor.png",
      height: 830,
      prepare: async () => {
        await page.getByRole("button", { name: "Start" }).click();
        await page.locator('[data-testid="playground-chat"]').waitFor({ timeout: 20_000 });
        await page
          .getByLabel("Message")
          .fill("Hi, do you have a 2 BHK at Riverside Greens under 90 lakh? When is possession?");
        await page.getByRole("button", { name: "Send" }).click();
        await page.waitForFunction(
          // The reply is done when its line shows the cost (₹...).
          () => {
            const lines = document.querySelectorAll('[data-testid="playground-chat"] > li');
            return lines.length >= 2 && lines[lines.length - 1].textContent.includes("₹");
          },
          null,
          { timeout: 90_000 },
        );
        await page.waitForLoadState("networkidle");
      },
    },
    {
      // Only the fictional sample documents from the seed (names end in "-en.pdf"),
      // never files someone uploaded while testing.
      path: "/documents",
      file: "documents-intel.png",
      prepare: async () => {
        await page.getByLabel("Search by file name").fill("-en.pdf");
        await page.keyboard.press("Enter");
        await page.waitForLoadState("networkidle");
        await page.locator("body").click({ position: { x: 1200, y: 120 } });
      },
    },
  ];

  for (const t of targets) {
    await page.setViewportSize({ width: 1280, height: t.height ?? 800 });
    await page.goto(`${BASE_URL}${t.path}`, { waitUntil: "networkidle" });
    if (t.prepare) await t.prepare();
    await page.waitForTimeout(800);
    await page.evaluate(() => window.scrollTo(0, 0));
    const outPath = resolve(outDir, t.file);
    await page.screenshot({ path: outPath, fullPage: false });
    console.log(`Captured ${outPath}`);
  }
} finally {
  await browser.close();
}
