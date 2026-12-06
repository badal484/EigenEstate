import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const tokensPath = resolve(root, "brand/tokens.json");
const outPath = resolve(root, "packages/ui/src/tokens.css");

const raw = JSON.parse(readFileSync(tokensPath, "utf8"));

const colorByName = new Map(raw.color.tokens.map((t) => [t.name, t.value]));

function resolveColor(val, mode) {
  if (typeof val !== "string") return "";
  const match = val.match(/^\{(.+)\}$/);
  if (!match) return val;
  const target = colorByName.get(match[1]);
  if (!target) throw new Error(`Unknown color alias ${val}`);
  return resolveColor(target[mode], mode);
}

const lightLines = [];
const darkLines = [];

for (const token of raw.color.tokens) {
  lightLines.push(`  --${token.name}: ${resolveColor(token.value.light, "light")};`);
  darkLines.push(`  --${token.name}: ${resolveColor(token.value.dark, "dark")};`);
}

for (const [k, v] of Object.entries(raw.type.families)) {
  lightLines.push(`  --font-${k}: ${v};`);
}

for (const group of [raw.spacing, raw.radius, raw.control, raw.layout]) {
  for (const token of group.tokens) {
    lightLines.push(`  --${token.name}: ${token.value};`);
  }
}

// Website-only sizes from the landing design (apps/site/src/styles/site.css uses them).
for (const token of raw.site?.tokens ?? []) {
  lightLines.push(`  --${token.name}: ${token.value};`);
}

for (const token of raw.shadow.tokens) {
  lightLines.push(`  --${token.name}: ${token.value.light};`);
  darkLines.push(`  --${token.name}: ${token.value.dark};`);
}

const typeClasses = [];
for (const group of raw.type.groups) {
  const familyVar = `var(--font-${group.family})`;
  for (const style of group.styles) {
    const props = [
      `  font-family: ${familyVar};`,
      `  font-size: ${style.fontSize};`,
      `  line-height: ${style.lineHeight};`,
      `  font-weight: ${style.fontWeight};`,
    ];
    if (style.letterSpacing) {
      props.push(`  letter-spacing: ${style.letterSpacing};`);
    }
    if (style.name === "overline") {
      props.push("  text-transform: uppercase;");
      props.push("  text-decoration: none;");
    }
    if (style.name === "data") {
      props.push("  font-variant-numeric: tabular-nums;");
    }
    typeClasses.push(`.${style.name} {\n${props.join("\n")}\n}`);
  }
}

const generated = `/* GENERATED FROM brand/tokens.json BY scripts/brand-build.mjs — DO NOT EDIT BY HAND. */

:root {
  color-scheme: light;
${lightLines.join("\n")}
}

[data-theme="dark"] {
  color-scheme: dark;
${darkLines.join("\n")}
}

${typeClasses.join("\n\n")}

/* Indian scripts need ~15% extra room and never uppercase or letter-spacing. */
:lang(hi) .overline,
:lang(mr) .overline,
:lang(gu) .overline,
:lang(ta) .overline,
:lang(te) .overline,
:lang(kn) .overline,
:lang(bn) .overline,
:lang(ml) .overline,
:lang(pa) .overline,
:lang(or) .overline {
  text-transform: none;
  letter-spacing: 0;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
`;

if (process.argv.includes("--check")) {
  let existing = "";
  try {
    existing = readFileSync(outPath, "utf8");
  } catch {
    console.error(`Missing ${outPath}. Run: pnpm brand:build`);
    process.exit(1);
  }
  if (existing !== generated) {
    console.error(`${outPath} is out of date with brand/tokens.json. Run: pnpm brand:build`);
    process.exit(1);
  }
  console.log("brand/tokens.json -> packages/ui/src/tokens.css is up to date.");
} else {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, generated, "utf8");
  console.log(`Generated ${outPath}`);
}
