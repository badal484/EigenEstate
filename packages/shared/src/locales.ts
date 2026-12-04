/**
 * Supported languages. This list is the single place to add a language:
 * add the code here, then add a translation file for it in apps/web/src/locales/.
 */
export const SUPPORTED_LOCALES = [
  { code: "en", englishName: "English", nativeName: "English" },
  { code: "hi", englishName: "Hindi", nativeName: "हिन्दी" },
  { code: "mr", englishName: "Marathi", nativeName: "मराठी" },
  { code: "gu", englishName: "Gujarati", nativeName: "ગુજરાતી" },
  { code: "ta", englishName: "Tamil", nativeName: "தமிழ்" },
  { code: "te", englishName: "Telugu", nativeName: "తెలుగు" },
  { code: "kn", englishName: "Kannada", nativeName: "ಕನ್ನಡ" },
  { code: "bn", englishName: "Bengali", nativeName: "বাংলা" },
  { code: "ml", englishName: "Malayalam", nativeName: "മലയാളം" },
  { code: "pa", englishName: "Punjabi", nativeName: "ਪੰਜਾਬੀ" },
  { code: "or", englishName: "Odia", nativeName: "ଓଡ଼ିଆ" },
] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number]["code"];

export const LOCALE_CODES = SUPPORTED_LOCALES.map((l) => l.code) as [Locale, ...Locale[]];
export const DEFAULT_LOCALE: Locale = "en";
export const DEFAULT_TIMEZONE = "Asia/Kolkata";

export function isSupportedLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALE_CODES as readonly string[]).includes(value);
}

/**
 * Intl locale tag with Indian conventions (lakh/crore grouping, Indian dates),
 * e.g. "hi" -> "hi-IN", "en" -> "en-IN".
 */
export function intlLocale(locale: Locale): string {
  return `${locale}-IN`;
}

/** Turns a tag such as "hi-IN" or "HI" into a supported locale, if any. */
export function normalizeLocale(tag: string | null | undefined): Locale | undefined {
  if (!tag) return undefined;
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
  return isSupportedLocale(primary) ? primary : undefined;
}

/** Parses an Accept-Language header into supported locales, best first. */
export function parseAcceptLanguage(header: string | null | undefined): Locale[] {
  if (!header) return [];
  const entries = header
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const qParam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const q = qParam ? Number(qParam.slice(2)) : 1;
      return { locale: normalizeLocale(tag), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((e): e is { locale: Locale; q: number; index: number } => !!e.locale && e.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  return [...new Set(entries.map((e) => e.locale))];
}

/**
 * Picks the language for a response. Order: the user's own setting,
 * then the browser's Accept-Language, then the organization default, then English.
 */
export function resolveLocale(input: {
  userLocale?: string | null;
  acceptLanguage?: string | null;
  orgDefaultLocale?: string | null;
}): Locale {
  return (
    normalizeLocale(input.userLocale) ??
    parseAcceptLanguage(input.acceptLanguage)[0] ??
    normalizeLocale(input.orgDefaultLocale) ??
    DEFAULT_LOCALE
  );
}
