import type { APIRoute } from "astro";
import { SITE_LOCALES, SITE_URL } from "../config/site";
import { localizedPath } from "../i18n";

const SLUGS = [
  "",
  "channel-partners",
  "developers",
  "features",
  "pricing",
  "demo",
  "security",
  "about",
  "contact",
  "legal/privacy",
  "legal/terms",
  "legal/grievance-officer",
  "legal/cookies",
];

/** Pages that exist in English only (owner's choice: the home page). */
const ENGLISH_ONLY = new Set([""]);

export const GET: APIRoute = () => {
  const urls = SLUGS.flatMap((slug) => {
    const locales = ENGLISH_ONLY.has(slug) ? (["en"] as const) : SITE_LOCALES;
    return locales.map((locale) => {
      const loc = `${SITE_URL}${localizedPath(locale, slug)}`;
      const enHref = `${SITE_URL}${localizedPath("en", slug)}`;
      const hiHref = `${SITE_URL}${localizedPath("hi", slug)}`;
      const hiLink = ENGLISH_ONLY.has(slug)
        ? ""
        : `\n    <xhtml:link rel="alternate" hreflang="hi" href="${hiHref}" />`;
      return `  <url>
    <loc>${loc}</loc>
    <xhtml:link rel="alternate" hreflang="en" href="${enHref}" />${hiLink}
    <xhtml:link rel="alternate" hreflang="x-default" href="${enHref}" />
  </url>`;
    });
  }).join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
    },
  });
};
