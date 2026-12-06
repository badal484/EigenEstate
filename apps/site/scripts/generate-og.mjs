/**
 * Builds the Open Graph images (1200 x 630) from the home page hero: the lockup, the headline and
 * the peach glow, in the site's own fonts and design tokens. Renders with Playwright (from e2e).
 *
 *   node apps/site/scripts/generate-og.mjs
 *
 * og-en.png: English (home and English pages). og-hi.png: the Hindi pages.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const site = resolve(here, "..");
const root = resolve(site, "../..");
const require = createRequire(resolve(root, "e2e/package.json"));
const { chromium } = require("@playwright/test");

const outDir = resolve(site, "public/og");
mkdirSync(outDir, { recursive: true });
const tokens = readFileSync(resolve(root, "packages/ui/src/tokens.css"), "utf8");
const fonts = readFileSync(resolve(site, "src/styles/fonts.css"), "utf8").replaceAll(
  'url("/fonts/',
  `url("${pathToFileURL(resolve(site, "public/fonts")).href}/`,
);
const logo = pathToFileURL(resolve(site, "public/brand/eigen-estate-lockup-black.png")).href;

const CARDS = [
  {
    file: "og-en.png",
    lang: "en",
    line1: "Your sales team,",
    line2: "now fluent in",
    word: "11 Indian languages",
    sub: "The AI property advisor for Indian real estate",
  },
  {
    file: "og-hi.png",
    lang: "hi",
    line1: "आपकी सेल्स टीम,",
    line2: "अब बोले",
    word: "11 भारतीय भाषाएँ",
    sub: "भारतीय रियल एस्टेट के लिए AI प्रॉपर्टी एडवाइज़र",
  },
];

const html = (c) => `<!doctype html><html lang="${c.lang}"><head><meta charset="utf-8"><style>
${tokens}
${fonts}
html, body { margin: 0; }
body {
  width: 1200px; height: 630px; box-sizing: border-box; padding: var(--space-16) var(--space-20, 80px);
  background: radial-gradient(var(--site-size-900) var(--site-size-520) at 85% 15%, var(--brand-peach) 0%,
    color-mix(in srgb, var(--brand-peach) 45%, transparent) 34%,
    color-mix(in srgb, var(--brand-sand) 35%, transparent) 58%, transparent 78%), var(--surface-0);
  color: var(--ink); font-family: var(--font-site-sans);
  display: flex; flex-direction: column; justify-content: space-between;
}
img { height: var(--site-size-44); width: auto; align-self: flex-start; }
h1 { margin: 0; font-family: var(--font-site-display); font-weight: 600;
  font-size: var(--site-text-68); line-height: var(--site-leading-70); letter-spacing: -0.03em; }
h1 span { color: var(--brand-marigold); display: block; }
p { margin: 0; font-size: var(--site-text-24); color: var(--ink-muted); }
</style></head><body>
<img src="${logo}" alt="">
<h1>${c.line1}<br>${c.line2}<span>${c.word}</span></h1>
<p>${c.sub}</p>
</body></html>`;

// Opened as a file page (not setContent), so the file:// fonts and logo are allowed to load.
const tmp = mkdtempSync(join(tmpdir(), "eigen-og-"));
const browser = await chromium.launch();
try {
  for (const c of CARDS) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    const file = join(tmp, `${c.lang}.html`);
    writeFileSync(file, html(c));
    await page.goto(pathToFileURL(file).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(outDir, c.file) });
    await page.close();
  }
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`Generated OG images in ${outDir}`);
