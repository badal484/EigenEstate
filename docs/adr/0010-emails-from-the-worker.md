# 0010. Account emails are sent by the worker; one-time links carry the token after "#"

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Sync rule 3 says messages go through one place, and rule 2 says every change is announced. The
notification hub arrives in Prompt 4, but sign-up, invitations and password reset need emails now.

## Decision

- The API never sends email. It writes an outbox event (`user.signed_up`,
  `user.password_reset_requested`, `member.invited`, ...) in the same transaction as the change.
- A worker handler creates the one-time token at send time (only its hash is stored), renders the
  email in the person's language (English and Hindi complete; other languages fall back to
  English and are listed by `pnpm i18n:check`), and sends it.
- `email_deliveries` has a unique key per event, template and recipient, so a retried handler
  never sends twice.
- Links look like `/verify-email#token=...`. The part after `#` is not sent to servers, so tokens
  do not end up in logs or `Referer` headers. The web app reads it and removes it from the address
  bar at once.
- Locally emails go to Mailpit (SMTP), or to JSON files with `EMAIL_TRANSPORT=file` (used by the
  tests and on computers without Docker).

## Consequences

Emails arrive a second or two after the action (the worker polls every 2 s). Prompt 4 replaces
the sender with the notification hub; the events and templates stay.
