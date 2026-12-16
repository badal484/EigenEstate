import type { APIRoute } from "astro";
import { SITE_URL } from "../config/site";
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
  "legal/refunds",
];

export const GET: APIRoute = () => {
  const urls = SLUGS.map((slug) => {
    const loc = slug === "" ? `${SITE_URL}/` : `${SITE_URL}${localizedPath("en", slug)}`;
    return `  <url>\n    <loc>${loc}</loc>\n  </url>`;
  }).join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
    },
  });
};
