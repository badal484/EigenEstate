# 0062. Website home page: exact design sizes as tokens, self-hosted Google font files

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The owner approved a landing page design (`brand/landing/landing-design.dc.html`) and asked for the
home page to match it exactly, with every colour and size coming from design tokens, self-hosted
fonts and almost no JavaScript. The owner then chose an English-only home page.

## Decisions

1. **Exact sizes become website tokens.** The page's styles are written once with the design's
   pixel values in `apps/site/src/styles/site.src.css`. `apps/site/scripts/build-site-styles.mjs`
   swaps every size for a token (`--site-text-*`, `--site-leading-*`, `--site-space-*`,
   `--site-size-*`, `--site-radius-*`, or an existing shared token when the value matches) and
   writes `site.css`. The website group lives in `brand/tokens.json` beside the app tokens, so
   `pnpm brand:check` covers it. A check in the site's typecheck fails when `site.css` is stale.
2. **Design defaults reproduced.** The design relies on browser defaults (content-box sizing,
   normal line height); the home page wrapper, header and footer use the `.cb` class and
   `line-height: normal` so sections land on the same pixels as the design (0.3% of pixels differ
   at 1440 px, all antialiasing).
3. **Google's own font files, self-hosted.** `@fontsource` builds render slightly differently from
   the files the design loads, so `apps/site/scripts/fonts.mjs` downloads Google's files once and
   serves them from `/fonts` (no request to Google from visitors). The eight Indian scripts shown
   only on the home page are cut to the characters it uses, keeping the page light.
4. **English-only home page.** `/hi` redirects to `/en`, the root no longer guesses by browser
   language, and the sitemap and hreflang list the home page in English only. Inner pages keep
   their Hindi versions.
5. **Voice samples are generated, not recorded.** `pnpm site:voices` uses the same Sarvam voices as
   calls; until the owner adds the key, buttons are disabled with "Sample coming soon".

## Consequences

- Changing a size means editing `site.src.css` and running the styles build (with `--sync` for new
  values), then `pnpm brand:build`.
- Changing the language names on the home page needs `pnpm --filter @eigen/site fonts` again.
