import { SITE_LOCALES, type SiteLocale } from "../config/site";
export type { SiteLocale };
import { en, type SiteCopy } from "./en";
import { hi } from "./hi";

const DICTIONARIES: Record<SiteLocale, SiteCopy> = { en, hi };

export function isSiteLocale(value: string | undefined): value is SiteLocale {
  return value === "en" || value === "hi";
}

export function getCopy(locale: SiteLocale): SiteCopy {
  return DICTIONARIES[locale] ?? en;
}

export function alternateLocale(locale: SiteLocale): SiteLocale {
  return locale === "en" ? "hi" : "en";
}

export function localeStaticPaths() {
  return SITE_LOCALES.map((locale) => ({ params: { locale } }));
}

export function localizedPath(locale: SiteLocale, slug = ""): string {
  const clean = slug.replace(/^\/+|\/+$/g, "");
  return clean ? `/${locale}/${clean}` : `/${locale}`;
}
