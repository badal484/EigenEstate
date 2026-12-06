import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const astroRequire = createRequire(
  require.resolve("astro/package.json", {
    paths: [resolve(dirname(fileURLToPath(import.meta.url)), "../apps/site")],
  }),
);
const sharp = astroRequire("sharp");

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const logosDir = resolve(root, "brand/logos");
const webPublic = resolve(root, "apps/web/public");
const sitePublic = resolve(root, "apps/site/public");

for (const dest of [resolve(webPublic, "brand"), resolve(sitePublic, "brand")]) {
  mkdirSync(dest, { recursive: true });
  for (const f of [
    "eigen-estate-lockup-black.png",
    "eigen-estate-lockup-white.png",
    "eigen-estate-mark-black.png",
    "eigen-estate-mark-white.png",
  ]) {
    copyFileSync(resolve(logosDir, f), resolve(dest, f));
  }
}

// Create favicons & app icons from eigen-estate-mark-black.png on #fafaf8 (surface-0)
const markBuf = await sharp(resolve(logosDir, "eigen-estate-mark-black.png")).toBuffer();

async function makeSquareIcon(size, outPaths) {
  const pad = Math.round(size * 0.16);
  const inner = size - pad * 2;
  const resizedMark = await sharp(markBuf)
    .resize(inner, inner, { fit: "contain", background: { r: 250, g: 250, b: 248, alpha: 0 } })
    .toBuffer();

  const png = await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 250, g: 250, b: 248, alpha: 1 },
    },
  })
    .composite([{ input: resizedMark, gravity: "center" }])
    .png()
    .toBuffer();

  for (const p of outPaths) {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, png);
  }
  return png;
}

const icon32 = await makeSquareIcon(32, [
  resolve(webPublic, "favicon-32.png"),
  resolve(sitePublic, "favicon-32.png"),
]);
await makeSquareIcon(180, [
  resolve(webPublic, "apple-touch-icon.png"),
  resolve(sitePublic, "apple-touch-icon.png"),
]);
await makeSquareIcon(192, [
  resolve(webPublic, "icon-192.png"),
  resolve(sitePublic, "icon-192.png"),
]);
await makeSquareIcon(512, [
  resolve(webPublic, "icon-512.png"),
  resolve(sitePublic, "icon-512.png"),
]);

// Minimal ICO container wrapping the 32x32 PNG
function pngToIco(pngBuf, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size === 256 ? 0 : size, 0);
  entry.writeUInt8(size === 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, pngBuf]);
}

const ico = pngToIco(icon32, 32);
writeFileSync(resolve(webPublic, "favicon.ico"), ico);
writeFileSync(resolve(sitePublic, "favicon.ico"), ico);

// Open Graph images (1200x630) with official lockup on surface-0 (#fafaf8) + peach glow (#fdba74)
const lockupResized = await sharp(resolve(logosDir, "eigen-estate-lockup-black.png"))
  .resize({ height: 64 })
  .toBuffer();

async function makeOg(outPath, headline, subline) {
  const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    <defs>
      <radialGradient id="glow" cx="85%" cy="18%" r="70%">
        <stop offset="0%" stop-color="#fdba74" stop-opacity="0.55" />
        <stop offset="50%" stop-color="#fde9cf" stop-opacity="0.45" />
        <stop offset="100%" stop-color="#fafaf8" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="1200" height="630" fill="#fafaf8" />
    <rect width="1200" height="630" fill="url(#glow)" />
    <text x="80" y="300" font-family="Outfit, Inter, sans-serif" font-size="54" font-weight="600" fill="#0b0b0c">${headline}</text>
    <text x="80" y="368" font-family="Inter, sans-serif" font-size="26" font-weight="400" fill="#5c5a55">${subline}</text>
    <rect x="80" y="470" width="520" height="44" rx="22" fill="#ffedd5" />
    <text x="104" y="499" font-family="Inter, sans-serif" font-size="18" font-weight="600" fill="#0b0b0c">11 Indian Languages · Voice, WhatsApp &amp; CRM</text>
  </svg>`;

  mkdirSync(dirname(outPath), { recursive: true });
  await sharp(Buffer.from(bgSvg))
    .composite([{ input: lockupResized, top: 88, left: 80 }])
    .png()
    .toFile(outPath);
}

await makeOg(
  resolve(sitePublic, "og/og-en.png"),
  "Talk to every buyer in their language.",
  "AI property advisor on calls, WhatsApp and chat — with CRM &amp; documents.",
);
await makeOg(
  resolve(sitePublic, "og/og-hi.png"),
  "Eigen Estate — AI Property Advisor",
  "11 Indian languages · Voice, WhatsApp, CRM &amp; Document Intelligence.",
);

console.log("Generated brand logos, favicons, app icons, and OG images.");
