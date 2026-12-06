import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const widgetSource = resolve(root, "apps/web/widget/eigen-chat.ts");
const localesDir = resolve(root, "apps/web/src/locales");
const outDir = resolve(here, "../public/widget");
const outFile = resolve(outDir, "eigen-chat.js");

const texts = {};
for (const file of readdirSync(localesDir).filter((f) => f.endsWith(".json"))) {
  const tree = JSON.parse(readFileSync(resolve(localesDir, file), "utf8"));
  if (tree.widget) {
    texts[file.replace(/\.json$/, "")] = tree.widget;
  }
}

const source = readFileSync(widgetSource, "utf8");
const result = await transform(source, {
  loader: "ts",
  format: "iife",
  target: "es2020",
  minify: true,
  legalComments: "none",
  define: {
    __EIGEN_WIDGET_TEXTS__: JSON.stringify(texts),
  },
});

mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, result.code, "utf8");
console.log(`Built ${outFile} (${result.code.length} bytes)`);
