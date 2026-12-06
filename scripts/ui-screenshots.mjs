/* global document */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(new URL("../e2e/package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;

const root = resolve(import.meta.dirname, "..");
const outDir = resolve(root, "docs/ui-screenshots");
mkdirSync(outDir, { recursive: true });

const BASE_URL = "http://localhost:5173";
const OWNER_EMAIL = "owner@asha-realty.example.com";
const SCREENS = [
  { slug: "home", path: "/" },
  { slug: "inbox", path: "/inbox" },
  { slug: "contacts", path: "/contacts" },
  { slug: "deals", path: "/deals" },
  { slug: "projects", path: "/projects" },
  { slug: "advisor", path: "/advisor" },
  { slug: "calls", path: "/voice/calls" },
  { slug: "campaigns", path: "/campaigns" },
  { slug: "documents", path: "/documents" },
  { slug: "billing", path: "/billing" },
  { slug: "reports", path: "/reports" },
  { slug: "settings", path: "/settings/company" },
  { slug: "dev-ui", path: "/dev/ui" },
];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

const captured = [];
const axeFailures = [];

try {
  // Capture login screen before signing in
  for (const theme of ["light", "dark"]) {
    await page.addInitScript((t) => localStorage.setItem("eigen.theme", t), theme);
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    const file = `login-en-${theme}-desktop.png`;
    await page.screenshot({ path: resolve(outDir, file) });
    captured.push({ slug: "login", locale: "en", theme, viewport: "desktop", file });
  }

  // Sign in as the demo owner on the FAKE Google page (GOOGLE_SIGNIN_PROVIDER=fake).
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.click('[data-testid="google-sign-in"]');
  await page.waitForURL((u) => u.pathname === "/fake-google", { timeout: 15_000 });
  await page.fill('input[type="email"]', OWNER_EMAIL);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !/\/(login|fake-google)/.test(u.pathname), { timeout: 15_000 });
  await page.waitForLoadState("networkidle");

  // Capture desktop EN light + dark
  for (const theme of ["light", "dark"]) {
    await page.addInitScript((t) => localStorage.setItem("eigen.theme", t), theme);
    for (const screen of SCREENS) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${BASE_URL}${screen.path}`, { waitUntil: "networkidle" });
      await page.evaluate((t) => {
        localStorage.setItem("eigen.theme", t);
        document.documentElement.dataset.theme = t;
        document.documentElement.classList.toggle("dark", t === "dark");
      }, theme);
      await page.waitForTimeout(300);
      const file = `${screen.slug}-en-${theme}-desktop.png`;
      await page.screenshot({ path: resolve(outDir, file) });
      captured.push({ slug: screen.slug, locale: "en", theme, viewport: "desktop", file });

      if (["home", "contacts", "deals", "documents", "dev-ui"].includes(screen.slug)) {
        const res = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
        const serious = res.violations.filter(
          (v) => v.impact === "serious" || v.impact === "critical",
        );
        if (serious.length > 0) {
          axeFailures.push({ screen: screen.slug, theme, serious: serious.map((s) => s.id) });
        }
      }
    }
  }

  // Hindi + mobile 375px on representative screens
  await page.evaluate(() => {
    localStorage.setItem("eigen.theme", "light");
    localStorage.setItem("eigen.locale", "hi");
    document.documentElement.dataset.theme = "light";
    document.documentElement.classList.remove("dark");
  });
  for (const screen of SCREENS.slice(0, 6)) {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${BASE_URL}${screen.path}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    const file = `${screen.slug}-hi-light-mobile.png`;
    await page.screenshot({ path: resolve(outDir, file) });
    captured.push({ slug: screen.slug, locale: "hi", theme: "light", viewport: "mobile", file });
  }
} finally {
  await browser.close();
}

const galleryHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Eigen Estate UI Refresh Screenshots</title>
  <style>
    body { font-family: Inter, system-ui, sans-serif; background: #fafaf8; color: #0b0b0c; margin: 0; padding: 24px; }
    h1 { font-size: 24px; margin: 0 0 8px; }
    p { color: #5c5a55; margin: 0 0 24px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 20px; }
    figure { margin: 0; background: #ffffff; border: 1px solid #e4e2dd; border-radius: 16px; padding: 12px; }
    img { width: 100%; height: auto; border-radius: 10px; border: 1px solid #e4e2dd; }
    figcaption { font-size: 13px; color: #5c5a55; margin-top: 8px; }
  </style>
</head>
<body>
  <h1>Eigen Estate — UI Refresh Gallery</h1>
  <p>Captured ${captured.length} screenshots (light &amp; dark, EN &amp; HI, desktop 1440px &amp; mobile 375px, fake demo data only).</p>
  <div class="grid">
    ${captured
      .map(
        (c) =>
          `<figure><img src="./${c.file}" alt="${c.slug} ${c.locale} ${c.theme} ${c.viewport}" loading="lazy" /><figcaption>${c.slug} · ${c.locale.toUpperCase()} · ${c.theme} · ${c.viewport}</figcaption></figure>`,
      )
      .join("\n    ")}
  </div>
</body>
</html>
`;
writeFileSync(resolve(outDir, "index.html"), galleryHtml, "utf8");
console.log(`Saved ${captured.length} screenshots + index.html in ${outDir}`);
console.log("Axe serious/critical failures:", JSON.stringify(axeFailures));
if (axeFailures.length > 0) process.exit(1);
