/**
 * Adds keys that are new in en.json to every other language file (with the English
 * text, so they count as untranslated) and removes keys English no longer has.
 * Existing translations are kept. Run: pnpm --filter @eigen/web i18n:sync
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LOCALE_CODES } from "@eigen/shared";

type Tree = { [key: string]: string | Tree };

const placeholders = (s: string) =>
  [...s.matchAll(/{{\s*(\w+)\s*}}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

/** Existing text is kept unless its {{placeholders}} no longer match English (stale). */
export function syncTree(en: Tree, other: Tree): Tree {
  const out: Tree = {};
  for (const [key, value] of Object.entries(en)) {
    const existing = other[key];
    if (typeof value === "string") {
      out[key] =
        typeof existing === "string" && placeholders(existing) === placeholders(value)
          ? existing
          : value;
    } else out[key] = syncTree(value, typeof existing === "object" ? existing : {});
  }
  return out;
}

const dir = fileURLToPath(new URL("../src/locales", import.meta.url));
const en = JSON.parse(readFileSync(`${dir}/en.json`, "utf8")) as Tree;
for (const code of LOCALE_CODES.filter((c) => c !== "en")) {
  const file = `${dir}/${code}.json`;
  let other: Tree = {};
  try {
    other = JSON.parse(readFileSync(file, "utf8")) as Tree;
  } catch {
    // New language: starts as a copy of English.
  }
  writeFileSync(file, `${JSON.stringify(syncTree(en, other), null, 2)}\n`);
}
console.log("Language files synced with en.json.");
