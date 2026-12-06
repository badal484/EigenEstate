/**
 * Self-hosts the website's fonts: the exact Google Fonts files the approved design uses
 * (brand/landing/landing-design.dc.html), so the page renders the same, but served from our own
 * site (no request to Google from visitors). All are under the SIL Open Font License 1.1.
 *
 *   pnpm --filter @eigen/site fonts      (needs internet once, and pyftsubset: pip install fonttools brotli)
 *
 * - Outfit, Inter, JetBrains Mono: Latin and Latin Extended (the rupee sign).
 * - Noto Sans Devanagari: the Devanagari part, for the home page and the Hindi pages.
 * - The other Indian scripts (shown only on the home page): cut down to the characters the home
 *   page uses (read from src/content/home.en.ts), so the page stays light.
 * Writes public/fonts/*.woff2 and src/styles/fonts.css. Commit both.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const site = resolve(here, "..");
const outDir = resolve(site, "public/fonts");
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** Full subsets, served as Google cuts them. */
const FULL = [
  { family: "Outfit", weights: "300;400;500;600;700", subsets: ["latin", "latin-ext"] },
  { family: "Inter", weights: "400;500;600;700", subsets: ["latin", "latin-ext"] },
  { family: "JetBrains Mono", weights: "400;500", subsets: ["latin", "latin-ext"] },
  { family: "Noto Sans Devanagari", weights: "400;500;600;700", subsets: ["devanagari"] },
];

/** Scripts cut to the home page's characters. */
const CUT = [
  { family: "Noto Sans Tamil", script: "tamil", block: [0x0b80, 0x0bff], weights: "500;600" },
  { family: "Noto Sans Bengali", script: "bengali", block: [0x0980, 0x09ff], weights: "600" },
  { family: "Noto Sans Telugu", script: "telugu", block: [0x0c00, 0x0c7f], weights: "600" },
  { family: "Noto Sans Kannada", script: "kannada", block: [0x0c80, 0x0cff], weights: "600" },
  { family: "Noto Sans Gujarati", script: "gujarati", block: [0x0a80, 0x0aff], weights: "600" },
  { family: "Noto Sans Malayalam", script: "malayalam", block: [0x0d00, 0x0d7f], weights: "600" },
  { family: "Noto Sans Gurmukhi", script: "gurmukhi", block: [0x0a00, 0x0a7f], weights: "600" },
  { family: "Noto Sans Oriya", script: "oriya", block: [0x0b00, 0x0b7f], weights: "600" },
];

/**
 * Two design details:
 * - The live-call line is set in Noto Sans Tamil first, so its digits and quotes come from that
 *   font's Latin part ("lineLatin").
 * - The hero's Hindi chat shows regular text in medium Devanagari (the design loads 500 and 600
 *   only); "Eigen Chat Devanagari" serves those medium letters at the regular weight.
 */
const CHAT_ALIAS = { family: "Eigen Chat Devanagari", source: "Noto Sans Devanagari", weight: 500 };

const text = readFileSync(resolve(site, "src/content/home.en.ts"), "utf8");
const hex = (n) => n.toString(16).toUpperCase().padStart(4, "0");
const slug = (s) => s.toLowerCase().replace(/\s+/g, "-");

async function googleCss(family, weights) {
  const url = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@${weights}&display=swap`;
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`${family}: ${res.status}`);
  const css = await res.text();
  return [...css.matchAll(/\/\* ([\w-]+) \*\/\s*@font-face \{([\s\S]*?)\}/g)].map(
    ([, subset, body]) => ({
      subset,
      weight: Number(body.match(/font-weight: (\d+)/)[1]),
      url: body.match(/url\((https:[^)]+)\)/)[1],
      range: body.match(/unicode-range: ([^;]+);/)[1],
    }),
  );
}

async function download(url, to) {
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  writeFileSync(to, Buffer.from(await res.arrayBuffer()));
}

/** Google serves one variable file for all weights of a subset: group faces by file. */
function byFile(faces) {
  const groups = new Map();
  for (const f of faces) {
    const g = groups.get(f.url) ?? { ...f, min: f.weight, max: f.weight };
    g.min = Math.min(g.min, f.weight);
    g.max = Math.max(g.max, f.weight);
    groups.set(f.url, g);
  }
  return [...groups.values()];
}

const face = ({ family, min, max, file, range }) => `@font-face {
  font-family: "${family}";
  font-style: normal;
  font-weight: ${min === max ? min : `${min} ${max}`};
  font-display: swap;
  src: url("/fonts/${file}") format("woff2");
  unicode-range: ${range};
}`;

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "eigen-fonts-"));
const faces = [];

for (const spec of FULL) {
  const all = await googleCss(spec.family, spec.weights);
  for (const g of byFile(all.filter((f) => spec.subsets.includes(f.subset)))) {
    const file = `${slug(spec.family)}-${g.subset}.woff2`;
    await download(g.url, resolve(outDir, file));
    faces.push(face({ family: spec.family, min: g.min, max: g.max, file, range: g.range }));
  }
}

function cut(source, chars, to) {
  execFileSync("pyftsubset", [
    source,
    `--text=${chars}‌‍`,
    "--layout-features=*",
    "--flavor=woff2",
    `--output-file=${to}`,
  ]);
}
const inBlock = (block) => (c) => c.codePointAt(0) >= block[0] && c.codePointAt(0) <= block[1];

for (const spec of CUT) {
  const isScript = inBlock(spec.block);
  const chars = [...new Set([...text].filter(isScript))].join("");
  if (!chars) throw new Error(`No ${spec.family} characters in the home page text.`);
  const all = await googleCss(spec.family, spec.weights);
  for (const g of byFile(all.filter((f) => f.subset === spec.script))) {
    const raw = join(tmp, `${spec.script}.woff2`);
    await download(g.url, raw);
    const file = `${slug(spec.family)}.woff2`;
    cut(raw, chars, resolve(outDir, file));
    const range = `U+${hex(spec.block[0])}-${hex(spec.block[1])}, U+200C-200D`;
    faces.push(face({ family: spec.family, min: g.min, max: g.max, file, range }));
  }
  if (spec.script === "tamil") {
    // Digits, quotes and punctuation on text lines that contain Tamil (the live-call line).
    const lines = (text.match(/"[^"\n]*"|'[^'\n]*'/g) ?? []).filter((q) => [...q].some(isScript));
    const latin = [...new Set(lines.flatMap((q) => [...q.slice(1, -1)]))]
      .filter((c) => c.codePointAt(0) < 0x100 && c !== " ")
      .join("");
    for (const g of byFile(all.filter((f) => f.subset === "latin"))) {
      const raw = join(tmp, "tamil-latin.woff2");
      await download(g.url, raw);
      const file = "noto-sans-tamil-latin.woff2";
      cut(raw, latin, resolve(outDir, file));
      const range = [...latin].map((c) => `U+${hex(c.codePointAt(0))}`).join(", ");
      faces.push(face({ family: spec.family, min: g.min, max: g.max, file, range }));
    }
  }
}

{
  const isDev = inBlock([0x0900, 0x097f]);
  const chat = [...text.matchAll(/text: "([^"]*)"/g)].map((m) => m[1]).join("");
  const chars = [...new Set([...chat].filter(isDev))].join("");
  const all = await googleCss(CHAT_ALIAS.source, String(CHAT_ALIAS.weight));
  const g = all.find((f) => f.subset === "devanagari");
  const raw = join(tmp, "chat.woff2");
  await download(g.url, raw);
  // Google serves a single weight as a fixed (medium) font, declared here as regular.
  const file = "eigen-chat-devanagari.woff2";
  cut(raw, chars, resolve(outDir, file));
  faces.push(
    face({
      family: CHAT_ALIAS.family,
      min: 400,
      max: 400,
      file,
      range: "U+0900-097F, U+200C-200D",
    }),
  );
}

rmSync(tmp, { recursive: true, force: true });
writeFileSync(
  resolve(outDir, "LICENSE.txt"),
  "These font files are from Google Fonts (Outfit, Inter, JetBrains Mono and the Noto Sans family)\nand are licensed under the SIL Open Font License 1.1: https://openfontlicense.org\n",
);
writeFileSync(
  resolve(site, "src/styles/fonts.css"),
  `/* GENERATED BY scripts/fonts.mjs — DO NOT EDIT BY HAND. Self-hosted fonts (SIL Open Font License 1.1). */\n\n${faces.join("\n\n")}\n`,
);
console.log(`Wrote ${faces.length} font faces to public/fonts/.`);
