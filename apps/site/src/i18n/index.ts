import { SITE_LOCALES, type SiteLocale } from "../config/site";
export type { SiteLocale };
import { en, type SiteCopy } from "./en";

export function isSiteLocale(value: string | undefined): value is SiteLocale {
  return value === "en";
}

export function getCopy(_locale?: SiteLocale): SiteCopy {
  return en;
}

export function localeStaticPaths() {
  return SITE_LOCALES.map((locale) => ({ params: { locale } }));
}

export function localizedPath(locale: SiteLocale, slug = ""): string {
  const clean = slug.replace(/^\/+|\/+$/g, "");
  return clean ? `/${locale}/${clean}` : `/${locale}`;
}
