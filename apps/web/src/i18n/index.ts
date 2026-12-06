import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { DEFAULT_LOCALE, isSupportedLocale, type Locale, LOCALE_CODES } from "@eigen/shared";
import type en from "../locales/en.json";

export type TranslationShape = typeof en;

/** All translation files, loaded at build time. Keyed by language code. */
const files = import.meta.glob<{ default: TranslationShape }>("../locales/*.json", { eager: true });
export const resources = Object.fromEntries(
  Object.entries(files).map(([path, mod]) => [
    path.replace(/^.*\/(\w+)\.json$/, "$1"),
    { translation: mod.default },
  ]),
);

export const LANGUAGE_STORAGE_KEY = "eigen.language";

/**
 * The app's own screens are English only (owner decision, ADR 0064). The translation files stay
 * (tests and a later switch-back), but nobody can pick another screen language. Customers still
 * get messages and calls in their own language (contacts.preferred_locale).
 */
export const APP_UI_LOCALE: Locale = "en";

export function currentLocale(): Locale {
  const lng = i18n.resolvedLanguage ?? i18n.language;
  return isSupportedLocale(lng) ? lng : DEFAULT_LOCALE;
}

export async function initI18n(options: { lng?: Locale } = {}) {
  if (i18n.isInitialized) {
    if (options.lng) await i18n.changeLanguage(options.lng);
    return i18n;
  }
  await i18n.use(initReactI18next).init({
    resources,
    showSupportNotice: false,
    lng: options.lng ?? APP_UI_LOCALE,
    supportedLngs: LOCALE_CODES,
    nonExplicitSupportedLngs: true,
    load: "languageOnly",
    fallbackLng: DEFAULT_LOCALE,
    interpolation: { escapeValue: false },
    returnNull: false,
  });
  // Keep <html lang> correct (screen readers, fonts) and remember the choice.
  const onLanguage = (lng: string) => {
    if (typeof document !== "undefined") document.documentElement.lang = lng;
  };
  onLanguage(currentLocale());
  i18n.on("languageChanged", (lng) => {
    onLanguage(lng);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, lng);
    } catch {
      // Storage unavailable: the choice lasts for this visit only.
    }
  });
  return i18n;
}

export { i18n };
