# 0006. i18next and one shared language list

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Buyers and agents in India use many languages. Adding languages later to a product built in
English only is expensive.

## Decision

- One list of supported languages in `packages/shared/src/locales.ts` (en, hi, mr, gu, ta, te,
  kn, bn, ml, pa, or). Adding a language means adding it there plus one translation file.
- Web: i18next + react-i18next with one JSON file per language. English is the source; every
  other file has exactly the same keys. `pnpm i18n:check` fails on missing/extra keys and lists
  untranslated ones. A custom ESLint rule blocks hard-coded text in components.
- API: errors have a stable code and a message in the user's language (user locale, then
  Accept-Language, then organization default), falling back to English.
- Formatting uses `Intl` with `<language>-IN` for Indian number grouping and dates.
- Hindi is translated now; other languages show English until translated by a person
  (machine translation of UI text without review was not used).

## Consequences

No component can ship with untranslatable text, and adding a language never needs code changes.
