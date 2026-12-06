# 0013. Smaller account decisions

> **Note (2026-12-06):** passwords, reset links and email confirmation were removed; sign-in is
> with Google only. See [ADR 0063](0063-google-sign-in-only.md).

- **Status:** accepted
- **Date:** 2026-12-04

## Decisions

- **Sign-up says when an email is already registered** (`EMAIL_IN_USE`). This reveals that an
  account exists, but hiding it makes sign-up confusing for real people. Login and password reset
  give the same answer whether or not the email exists, and sign-up is rate-limited.
- **Invitations confirm the email.** Accepting an invitation with the link from the email proves
  the person controls that address, so a new account created from an invitation is verified.
  An existing account must log in with the invited email to accept.
- **Email must be confirmed before creating a company.** Accepting an invitation confirms it.
- **Demo owners from `pnpm db:seed` have no password.** To use them, run "Forgot password" and open
  the link in Mailpit. No fixed demo password exists anywhere; demo login stays off by default.
- **Terms and Privacy links point to the draft files on GitHub** (`docs/legal/`). Real texts need a
  lawyer before launch; the accepted version is stored per person (`LEGAL_VERSIONS` in
  `packages/shared/src/legal.ts`).
- **Google sign-in** is prepared as a disabled setting only (`GOOGLE_SIGNIN_ENABLED` must stay
  false); the login page shows nothing for it yet.
- **End-to-end tests use Playwright** (well known, runs headless in CI). They start their own API,
  worker and web app on separate ports against the test database, and read emails from files
  locally or from Mailpit in CI.
