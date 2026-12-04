# Translations

One file per language, named by its code from `SUPPORTED_LOCALES` in
`packages/shared/src/locales.ts`.

- `en.json` is the source and is always complete.
- Every other file must have exactly the same keys (a test enforces this).
- A value identical to English counts as **untranslated**. `pnpm i18n:check`
  lists them per language. Today only Hindi (`hi`) is translated; the others
  show English until a translator fills them in.
- Brand names and `{{placeholders}}` must be kept as they are.

To add a language: add it to `SUPPORTED_LOCALES`, copy `en.json` to `<code>.json`,
translate, and run `pnpm i18n:check`.
