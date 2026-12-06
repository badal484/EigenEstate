/* global document */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(new URL("../e2e/package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;

const root = resolve(import.meta.dirname, "..");
const emailDir = resolve(root, ".data/emails");
const outDir = resolve(root, "docs/ui-screenshots");
mkdirSync(outDir, { recursive: true });

const BASE_URL = "http://localhost:5173";
const OWNER_EMAIL = "owner@asha-realty.example.com";
const PASSWORD = "Sunlit-Courtyard-2026";

function findLatestResetLink() {
  const files = readdirSync(emailDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  for (let i = files.length - 1; i >= 0; i -= 1) {
    const raw = JSON.parse(readFileSync(resolve(emailDir, files[i]), "utf8"));
    if (raw.to === OWNER_EMAIL && /reset/i.test(raw.subject)) {
      const match = String(raw.text)
        .match(/https?:\/\/\S+/g)
        ?.find((u) => u.includes("reset-password"));
      if (match) return match;
    }
  }
  return null;
}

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

  // Sign in via demo owner reset flow
  await page.addInitScript(() => localStorage.setItem("eigen.theme", "light"));
  await page.goto(`${BASE_URL}/forgot-password`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', OWNER_EMAIL);
  await page.click('button[type="submit"]');

  let resetUrl = null;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !resetUrl) {
    resetUrl = findLatestResetLink();
    if (!resetUrl) await new Promise((r) => setTimeout(r, 400));
  }
  if (!resetUrl) throw new Error("No reset link found");

  await page.goto(resetUrl, { waitUntil: "networkidle" });
  const pwInputs = page.locator('input[type="password"]');
  await pwInputs.nth(0).fill(PASSWORD);
  if ((await pwInputs.count()) > 1) await pwInputs.nth(1).fill(PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(800);

  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
  await page.fill('input[type="email"]', OWNER_EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes("/login"), { timeout: 15_000 });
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
