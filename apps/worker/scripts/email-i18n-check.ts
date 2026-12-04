/**
 * Checks email texts: English and Hindi must be complete with the same placeholders;
 * other languages are listed as untranslated (they are sent in English).
 * Run: pnpm i18n:check (from the repository root).
 */
import { checkEmailCatalogs } from "../src/email/check.ts";

const { problems, untranslated } = checkEmailCatalogs();
console.log(
  `emails: complete in en, hi; shown in English for: ${untranslated.join(", ") || "none"}`,
);
if (problems.length) {
  console.error(`\nEmail translation problems:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
