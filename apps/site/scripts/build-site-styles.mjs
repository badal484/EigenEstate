/**
 * Turns the website stylesheet source (src/styles/site.src.css, written with the approved
 * design's exact pixel values) into src/styles/site.css, where every size is a design token.
 *
 *   node scripts/build-site-styles.mjs          write site.css (fails if a size has no token)
 *   node scripts/build-site-styles.mjs --sync   also add missing sizes to brand/tokens.json
 *   node scripts/build-site-styles.mjs --check  fail if site.css is out of date (CI)
 *
 * Sizes that already have a shared token (space-*, radius-*, control-*, content-max) use it.
 * Hairline widths (1px and 2px borders, outlines) stay as they are. Run `pnpm brand:build`
 * after --sync so packages/ui/src/tokens.css gets the new --site-* variables.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const srcPath = resolve(here, "../src/styles/site.src.css");
const outPath = resolve(here, "../src/styles/site.css");
const tokensPath = resolve(root, "brand/tokens.json");

const mode = process.argv.includes("--check")
  ? "check"
  : process.argv.includes("--sync")
    ? "sync"
    : "write";

const tokens = JSON.parse(readFileSync(tokensPath, "utf8"));
tokens.site ??= {
  usage:
    "Website-only sizes from the approved landing design (brand/landing/landing-design.dc.html). Used by apps/site through src/styles/site.css.",
  tokens: [],
};

/** Shared tokens a website size may reuse, by category. */
const shared = { space: new Map(), radius: new Map(), size: new Map() };
for (const t of tokens.spacing.tokens) shared.space.set(t.value, t.name);
for (const t of tokens.radius.tokens) shared.radius.set(t.value, t.name);
for (const t of tokens.control.tokens) shared.size.set(t.value, t.name);
for (const t of tokens.layout.tokens)
  if (t.name === "content-max") shared.size.set(t.value, t.name);

const siteByName = new Map(tokens.site.tokens.map((t) => [t.name, t.value]));
const missing = new Map();

const CATEGORY = [
  [/^font-size$/, "text"],
  [/^line-height$/, "leading"],
  [/^border-radius$/, "radius"],
  [/^(padding|margin|gap|row-gap|column-gap|scroll-margin)(-|$)/, "space"],
  [/^(width|height|min-height|max-width|min-width|max-height|top|left|right|bottom|flex)$/, "size"],
  [/^(background|backdrop-filter|-webkit-backdrop-filter|grid-template-columns)$/, "size"],
];
const KEEP =
  /^(text-underline-offset|border|border-top|border-bottom|border-left|border-right|outline|outline-offset)$/;

function tokenFor(category, value) {
  const px = `${value}px`;
  if (category === "space" && shared.space.has(px)) return shared.space.get(px);
  if (category === "radius" && shared.radius.has(px)) return shared.radius.get(px);
  if (category === "size" && shared.size.has(px)) return shared.size.get(px);
  const name = `site-${category}-${value}`;
  if (!siteByName.has(name)) missing.set(name, px);
  return name;
}

const src = readFileSync(srcPath, "utf8");
let unmatched = 0;
const out = src.replace(/^(\s*)([-a-z]+):([^;{}]*);/gm, (whole, indent, prop, value) => {
  if (KEEP.test(prop) || !/\d+px/.test(value)) return whole;
  const cat = CATEGORY.find(([re]) => re.test(prop))?.[1];
  if (!cat) {
    unmatched += 1;
    console.error(`No size category for "${prop}" in: ${whole.trim()}`);
    return whole;
  }
  const replaced = value.replace(/(?<![-\w.])(\d+)px/g, (_, n) =>
    n === "0" ? "0" : `var(--${tokenFor(cat, n)})`,
  );
  return `${indent}${prop}:${replaced};`;
});
if (unmatched) process.exit(1);

const header =
  "/* GENERATED FROM src/styles/site.src.css BY scripts/build-site-styles.mjs — DO NOT EDIT BY HAND. */\n";
const generated = header + out.replace(/^\/\*[\s\S]*?\*\/\n/, "");

if (missing.size) {
  if (mode !== "sync") {
    console.error(
      `Sizes without a token: ${[...missing.keys()].join(", ")}.\nRun: node apps/site/scripts/build-site-styles.mjs --sync && pnpm brand:build`,
    );
    process.exit(1);
  }
  for (const [name, value] of missing) {
    const [, category] = name.split("-");
    tokens.site.tokens.push({
      name,
      value,
      usage: `Website ${category} of ${value} from the landing design.`,
    });
  }
  const order = (n) => {
    const [, c, v] = n.split("-");
    return `${c}-${String(v).padStart(5, "0")}`;
  };
  tokens.site.tokens.sort((a, b) => order(a.name).localeCompare(order(b.name)));
  writeFileSync(tokensPath, `${JSON.stringify(tokens, null, 2)}\n`);
  console.log(`Added ${missing.size} website size tokens to brand/tokens.json.`);
}

if (mode === "check") {
  const existing = readFileSync(outPath, "utf8");
  if (existing !== generated) {
    console.error(
      "apps/site/src/styles/site.css is out of date. Run: pnpm --filter @eigen/site styles:build",
    );
    process.exit(1);
  }
  console.log("site.css is up to date.");
} else {
  writeFileSync(outPath, generated);
  console.log(`Generated ${outPath}`);
}
