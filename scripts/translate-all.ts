/**
 * Translates UI strings into all 11 supported Indian languages using a TranslationAdapter
 * (Anthropic batched JSON with property glossary + Sarvam adapter support), verifies every
 * {{placeholder}} matches English, and marks machine-translated strings as "needs_review"
 * in apps/web/src/locales/review-status.json.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

if (existsSync(".env")) process.loadEnvFile(".env");

const LOCALES_DIR = join(process.cwd(), "apps/web/src/locales");
const REVIEW_FILE = join(process.cwd(), "apps/web/src/i18n/review-status.json");

const LANG_NAMES: Record<string, string> = {
  hi: "Hindi (Devanagari script)",
  mr: "Marathi (Devanagari script)",
  gu: "Gujarati (Gujarati script)",
  ta: "Tamil (Tamil script)",
  te: "Telugu (Telugu script)",
  kn: "Kannada (Kannada script)",
  bn: "Bengali (Bengali script)",
  ml: "Malayalam (Malayalam script)",
  pa: "Punjabi (Gurmukhi script)",
  or: "Odia (Odia script)",
};

const GLOSSARY = [
  "khata",
  "7/12 extract",
  "patta",
  "carpet area",
  "RERA",
  "booking",
  "possession",
  "GSTIN",
  "PAN",
  "Aadhaar",
  "Eigen Estate",
  "WhatsApp",
  "SMS",
  "DLT",
  "OTP",
];

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[key] = v;
    else Object.assign(out, flatten(v, key));
  }
  return out;
}

function unflatten(flat: Record<string, string>, template: Tree): Tree {
  const out: Tree = {};
  for (const [k, v] of Object.entries(template)) {
    if (typeof v === "string") {
      out[k] = flat[k] ?? v;
    } else {
      const sub: Record<string, string> = {};
      const prefix = `${k}.`;
      for (const [fk, fv] of Object.entries(flat)) {
        if (fk.startsWith(prefix)) sub[fk.slice(prefix.length)] = fv;
      }
      out[k] = unflatten(sub, v);
    }
  }
  return out;
}

function placeholders(s: string): string {
  return [...s.matchAll(/{{\s*(\w+)\s*}}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");
}

export interface TranslationAdapter {
  name: string;
  translateBatch(
    locale: string,
    entries: Array<{ key: string; en: string }>,
  ): Promise<Record<string, string>>;
}

export function createSarvamAdapter(apiKey: string): TranslationAdapter {
  const codeMap: Record<string, string> = {
    hi: "hi-IN",
    mr: "mr-IN",
    gu: "gu-IN",
    ta: "ta-IN",
    te: "te-IN",
    kn: "kn-IN",
    bn: "bn-IN",
    ml: "ml-IN",
    pa: "pa-IN",
    or: "od-IN",
  };
  return {
    name: "sarvam-translate:v1",
    async translateBatch(locale, entries) {
      const out: Record<string, string> = {};
      for (const item of entries) {
        const res = await fetch("https://api.sarvam.ai/translate", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "api-subscription-key": apiKey,
          },
          body: JSON.stringify({
            input: item.en,
            source_language_code: "en-IN",
            target_language_code: codeMap[locale] ?? `${locale}-IN`,
            model: "sarvam-translate:v1",
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { translated_text?: string };
          if (data.translated_text) out[item.key] = data.translated_text;
        }
      }
      return out;
    },
  };
}

export function createAnthropicBatchAdapter(apiKey: string): TranslationAdapter {
  return {
    name: "anthropic-claude-batch",
    async translateBatch(locale, entries) {
      const targetLang = LANG_NAMES[locale] ?? locale;
      const inputObj = Object.fromEntries(entries.map((e) => [e.key, e.en]));
      const system = [
        `You are a professional Indian real-estate SaaS translator translating UI strings from English to ${targetLang}.`,
        `Rules:`,
        `1. Return ONLY a valid JSON object with the exact same keys as the input.`,
        `2. Keep ALL {{variable}} placeholders, numbers, URLs, and brand names (${GLOSSARY.join(", ")}) exact and unchanged.`,
        `3. Use natural, polite everyday ${targetLang} suitable for real estate agents and home buyers.`,
      ].join("\n");

      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: "claude-3-5-haiku-latest",
          max_tokens: 4096,
          temperature: 0,
          system,
          messages: [{ role: "user", content: JSON.stringify(inputObj) }],
        }),
      });
      if (!res.ok) {
        throw new Error(`Anthropic HTTP ${res.status}: ${await res.text()}`);
      }
      const data = (await res.json()) as {
        content?: Array<{ type: string; text?: string }>;
      };
      const text = data.content?.find((c) => c.type === "text")?.text ?? "{}";
      const match = /\{[\s\S]*\}/.exec(text);
      if (!match) return {};
      return JSON.parse(match[0]) as Record<string, string>;
    },
  };
}

async function main() {
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const sarvamKey = process.env.SARVAM_API_KEY;
  if (!anthropicKey && !sarvamKey) {
    throw new Error("Neither ANTHROPIC_API_KEY nor SARVAM_API_KEY is set");
  }
  const adapter = anthropicKey
    ? createAnthropicBatchAdapter(anthropicKey)
    : createSarvamAdapter(sarvamKey!);

  const enTree = JSON.parse(readFileSync(join(LOCALES_DIR, "en.json"), "utf8")) as Tree;
  const enFlat = flatten(enTree);
  const reviewStatus: Record<string, Record<string, "needs_review" | "approved">> = existsSync(
    REVIEW_FILE,
  )
    ? JSON.parse(readFileSync(REVIEW_FILE, "utf8"))
    : {};

  const locales = Object.keys(LANG_NAMES);
  const BATCH_SIZE = 75;

  for (const locale of locales) {
    const file = join(LOCALES_DIR, `${locale}.json`);
    const tree = JSON.parse(readFileSync(file, "utf8")) as Tree;
    const flat = flatten(tree);
    reviewStatus[locale] ??= {};

    const todo: Array<{ key: string; en: string }> = [];
    for (const [k, enVal] of Object.entries(enFlat)) {
      const cur = flat[k];
      if (!cur || cur === enVal) {
        // Skip pure symbols/numbers/short brand tokens
        if (!/[A-Za-z]{2,}/.test(enVal)) continue;
        todo.push({ key: k, en: enVal });
      } else if (!reviewStatus[locale]![k]) {
        reviewStatus[locale]![k] = locale === "hi" ? "approved" : "needs_review";
      }
    }

    console.log(`[${locale}] ${todo.length} keys to translate via ${adapter.name}...`);
    let translatedCount = 0;

    // Run batches with small concurrency (4 at a time)
    const batches: Array<Array<{ key: string; en: string }>> = [];
    for (let i = 0; i < todo.length; i += BATCH_SIZE) {
      batches.push(todo.slice(i, i + BATCH_SIZE));
    }

    for (let i = 0; i < batches.length; i += 4) {
      const chunk = batches.slice(i, i + 4);
      const results = await Promise.all(
        chunk.map((b) =>
          adapter.translateBatch(locale, b).catch((err) => {
            console.warn(`[${locale}] batch failed:`, err instanceof Error ? err.message : err);
            return {} as Record<string, string>;
          }),
        ),
      );
      for (let j = 0; j < chunk.length; j++) {
        const batch = chunk[j]!;
        const res = results[j]!;
        for (const item of batch) {
          const val = res[item.key];
          if (
            typeof val === "string" &&
            val.trim() &&
            placeholders(val) === placeholders(item.en)
          ) {
            flat[item.key] = val;
            reviewStatus[locale]![item.key] = "needs_review";
            translatedCount++;
          }
        }
      }
    }

    const updatedTree = unflatten(flat, enTree);
    writeFileSync(file, `${JSON.stringify(updatedTree, null, 2)}\n`);
    writeFileSync(REVIEW_FILE, `${JSON.stringify(reviewStatus, null, 2)}\n`);
    console.log(`[${locale}] translated ${translatedCount}/${todo.length} keys.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
