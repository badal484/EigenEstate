# ADR 0060: Translation Adapter, Glossary, and Native Review Workflow

## Context

Eigen Estate supports 11 Indian languages (`en`, `hi`, `mr`, `gu`, `ta`, `te`, `kn`, `bn`, `ml`, `pa`, `or`).
Over 3,400 UI keys, email templates, help articles, voice fillers/phrases, and draft legal notices must be
translated accurately without breaking `{{variable}}` placeholders or domain terms.

## Decision

1. **Translation Adapter (`scripts/translate-all.ts`):**
   - Supports **Anthropic Claude batched JSON** (75 keys per call with real-estate glossary and placeholder
     preservation) for bulk UI/email/help catalogs, and **Sarvam Translate (`sarvam-translate:v1`)** for
     short/single-string translation.
   - Every translated string is verified for exact placeholder parity (`{{var}}`) before saving.
2. **Review Tracking & Native Reviewer UI:**
   - Machine-translated strings are marked `needs_review` in `apps/web/src/i18n/review-status.json`.
   - A platform-admin screen (`/platform/translations`) shows English and the target translation side by
     side, tracks progress per language, and lets a native reviewer edit and mark strings `approved`.
3. **Fonts:**
   - Noto Sans + script-specific Noto Sans families (Devanagari, Gujarati, Tamil, Telugu, Kannada, Bengali,
     Malayalam, Gurmukhi, Oriya) are loaded in `apps/web/index.html` and allowed in CSP.
