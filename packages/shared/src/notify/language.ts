import { DEFAULT_LOCALE, isSupportedLocale, type Locale } from "../locales.ts";

/**
 * The order of languages to try for a message: the contact's preferred language, then the
 * company's default language, then English. Duplicates and unsupported codes are removed.
 */
export function languageChain(
  recipientLocale: string | null | undefined,
  companyLocale: string | null | undefined,
): Locale[] {
  const chain: Locale[] = [];
  for (const l of [recipientLocale, companyLocale, DEFAULT_LOCALE]) {
    if (isSupportedLocale(l) && !chain.includes(l)) chain.push(l);
  }
  return chain;
}

/**
 * The first language in the chain that has an approved version. `fallbackFrom` is the
 * language that was wanted when a later one had to be used (recorded on the message).
 */
export function pickLanguage(
  chain: readonly Locale[],
  available: ReadonlySet<string>,
): { locale: Locale; fallbackFrom: Locale | null } | null {
  for (const [i, locale] of chain.entries()) {
    if (available.has(locale)) return { locale, fallbackFrom: i === 0 ? null : chain[0]! };
  }
  return null;
}
