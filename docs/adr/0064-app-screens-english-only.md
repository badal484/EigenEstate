# 0064. The app's screens are in English only

- **Status:** Accepted
- **Date:** 2026-12-06
- **Changes:** the "pick your screen language" part of the multi-language rule (Prompt 1)

## Context

The owner decided that the web app's own screens (menus, buttons, pages) are shown in English only,
the same as the marketing website (ADR 0062).

## Decisions

1. The web app always starts in English (`APP_UI_LOCALE` in `apps/web/src/i18n/index.ts`). The
   browser's language, an old saved choice and a person's profile language no longer change it.
2. The language menus are removed: the header switcher (sign-in pages and the app), the language box
   on sign-up and the language box on the profile page. New accounts get `en`.
3. **Customers are not affected.** A contact's language (`contacts.preferred_locale`), the company's
   customer languages, campaign audiences and the AI advisor, WhatsApp, SMS, email and voice to
   buyers keep all 11 languages.
4. The translation files, `pnpm i18n:check` and the `t("key")` rule stay, so switching languages
   back on later is a small change, and existing Hindi translations are still tested.

## Consequences

- Team members who prefer Hindi or another language see English screens.
- Emails to team members follow their stored `locale`, which is now `en` for new people.
