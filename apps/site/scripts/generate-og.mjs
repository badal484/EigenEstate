import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const astroRequire = createRequire(require.resolve("astro/package.json"));
const sharp = astroRequire("sharp");

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, "../public/og");
mkdirSync(outDir, { recursive: true });

function svgCard({ title, subtitle, badge }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f0fdfa" />
      <stop offset="100%" stop-color="#ffffff" />
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)" />
  <rect x="0" y="0" width="1200" height="10" fill="#0d9488" />
  <rect x="80" y="80" width="64" height="64" rx="14" fill="#0d9488" />
  <text x="112" y="124" font-family="Inter, sans-serif" font-size="36" font-weight="700" fill="#ffffff" text-anchor="middle">E</text>
  <text x="164" y="124" font-family="Inter, sans-serif" font-size="32" font-weight="700" fill="#0f172a">Eigen Estate</text>
  <rect x="80" y="185" width="440" height="38" rx="19" fill="#ccfbf1" />
  <text x="102" y="210" font-family="Inter, sans-serif" font-size="18" font-weight="600" fill="#115e59">${badge}</text>
  <text x="80" y="300" font-family="Inter, sans-serif" font-size="52" font-weight="700" fill="#0f172a">${title}</text>
  <text x="80" y="370" font-family="Inter, sans-serif" font-size="28" font-weight="400" fill="#334155">${subtitle}</text>
  <text x="80" y="545" font-family="Inter, sans-serif" font-size="22" font-weight="600" fill="#0f766e">11 Indian Languages · Voice, WhatsApp &amp; Web Chat · Data in India</text>
</svg>`;
}

await sharp(
  Buffer.from(
    svgCard({
      badge: "AI Property Advisor &amp; Real Estate CRM",
      title: "Talk to every buyer in their language.",
      subtitle: "Voice calls, WhatsApp, CRM, and Document Intelligence in one workspace.",
    }),
  ),
)
  .png()
  .toFile(resolve(outDir, "og-en.png"));

await sharp(
  Buffer.from(
    svgCard({
      badge: "Eigen Estate — Indian Real Estate SaaS",
      title: "Eigen Estate (Hindi &amp; 11 Languages)",
      subtitle: "AI Property Advisor on Calls &amp; WhatsApp + CRM + Document Intelligence.",
    }),
  ),
)
  .png()
  .toFile(resolve(outDir, "og-hi.png"));

console.log(`Generated OG images in ${outDir}`);
