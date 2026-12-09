/**
 * Checks the translation files:
 *  - every supported language has a file, and every file is a supported language
 *  - every file has exactly the same keys as en.json (fails if not)
 *  - lists untranslated keys (value identical to English) per language
 * Run: pnpm i18n:check
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { LOCALE_CODES } from "@eigen/shared";

/** Keys that are meant to be the same in every language (brand names). */
export const SAME_IN_ALL_LANGUAGES = new Set([
  "billing.invoices.gstin",
  "billing.invoices.sac",
  "billing.invoices.cgst",
  "billing.invoices.sgst",
  "billing.invoices.igst",
  "platformBilling.providerRazorpay",
  "app.name",
  "company.fields.gstin",
  "company.fields.pan",
  // Written the same way in Indian languages (units, brands, tax names, layout-only strings).
  "crm.enquiries.detailTitle",
  "crm.prices.gst",
  "crm.media.kb",
  "crm.enums.unitType.BHK1",
  "crm.enums.unitType.BHK1_5",
  "crm.enums.unitType.BHK2",
  "crm.enums.unitType.BHK2_5",
  "crm.enums.unitType.BHK3",
  "crm.enums.unitType.BHK3_5",
  "crm.enums.unitType.BHK4",
  "crm.enums.unitType.BHK4_5",
  "crm.enums.unitType.BHK5_PLUS",
  "crm.enums.source.WHATSAPP",
  "crm.enums.channel.WHATSAPP",
  "crm.enums.channel.SMS",
  "crm.enums.costLine.GST",
  "crm.enums.advisorChannel.WHATSAPP",
  "crm.enums.knowledgeKind.FAQ",
  "advisor.turn.ms",
  "advisor.settings.whatsappMode",
  "documents.enums.source.WHATSAPP",
]);

type Tree = { [key: string]: string | Tree };

export function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[key] = v;
    else Object.assign(out, flatten(v, key));
  }
  return out;
}

const placeholders = (s: string) =>
  [...s.matchAll(/{{\s*(\w+)\s*}}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

export interface I18nReport {
  problems: string[];
  untranslated: Record<string, string[]>;
}

export function checkTranslations(dir: string): I18nReport {
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const load = (code: string) =>
    flatten(JSON.parse(readFileSync(`${dir}/${code}.json`, "utf8")) as Tree);
  const problems: string[] = [];
  const untranslated: Record<string, string[]> = {};
  const codes = files.map((f) => f.replace(/\.json$/, ""));
  for (const code of LOCALE_CODES)
    if (!codes.includes(code)) problems.push(`${code}: translation file missing`);
  for (const code of codes) {
    if (!(LOCALE_CODES as readonly string[]).includes(code))
      problems.push(`${code}.json: not a supported language`);
  }
  const en = load("en");
  for (const code of codes.filter((c) => c !== "en")) {
    const other = load(code);
    for (const key of Object.keys(en)) {
      if (!(key in other)) problems.push(`${code}: missing key "${key}"`);
      else if (placeholders(en[key]!) !== placeholders(other[key]!)) {
        problems.push(`${code}: placeholders differ in "${key}"`);
      }
    }
    for (const key of Object.keys(other))
      if (!(key in en)) problems.push(`${code}: extra key "${key}"`);
    untranslated[code] = Object.keys(en).filter(
      (key) => !SAME_IN_ALL_LANGUAGES.has(key) && other[key] === en[key],
    );
  }
  return { problems, untranslated };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = fileURLToPath(new URL("../src/locales", import.meta.url));
  const { problems, untranslated } = checkTranslations(dir);
  const total = Object.keys(
    flatten(JSON.parse(readFileSync(`${dir}/en.json`, "utf8")) as Tree),
  ).length;
  for (const [code, keys] of Object.entries(untranslated)) {
    const status =
      keys.length === 0 ? "complete" : `${keys.length}/${total} untranslated (shown in English)`;
    console.log(`${code.padEnd(3)} ${status}`);
  }
  if (problems.length) {
    console.error(`\nProblems:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log("\nAll translation files have the same keys as English.");
}
