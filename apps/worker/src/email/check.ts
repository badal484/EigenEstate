import { EMAIL_CATALOGS, EMAIL_TEMPLATES, untranslatedEmailLocales } from "./templates.ts";

const placeholders = (texts: Array<string | undefined>) =>
  [...new Set(texts.flatMap((t) => [...(t ?? "").matchAll(/\{(\w+)\}/g)].map((m) => m[1])))]
    .sort()
    .join(",");

/** Every catalog must have every template with the same placeholders as English. */
export function checkEmailCatalogs() {
  const problems: string[] = [];
  const en = EMAIL_CATALOGS.en!;
  for (const [code, catalog] of Object.entries(EMAIL_CATALOGS)) {
    if (!catalog || code === "en") continue;
    for (const id of EMAIL_TEMPLATES) {
      const a = en[id];
      const b = catalog[id];
      if (!b) {
        problems.push(`${code}: missing email "${id}"`);
        continue;
      }
      const flat = (t: typeof a) => [t.subject, t.heading, ...t.body, t.button, t.note];
      if (placeholders(flat(a)) !== placeholders(flat(b)))
        problems.push(`${code}: placeholders differ in email "${id}"`);
      if (Boolean(a.button) !== Boolean(b.button))
        problems.push(`${code}: button differs in "${id}"`);
    }
    if (placeholders([en.greeting]) !== placeholders([catalog.greeting]))
      problems.push(`${code}: placeholders differ in greeting`);
  }
  return { problems, untranslated: untranslatedEmailLocales() };
}
