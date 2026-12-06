# 0063. Google sign-in is the only way to sign in

- **Status:** Accepted
- **Date:** 2026-12-06
- **Replaces:** the password parts of ADR 0010 and 0013

## Context

The owner decided that people sign in to the app with their Google account only: no passwords to
choose, forget or leak, and the email address is already confirmed by Google.

## Decisions

1. **OpenID Connect "authorization code" flow with PKCE, state and nonce.** The start step
   (`/api/v1/auth/google/start`) stores a random state, nonce and PKCE verifier in a short-lived,
   signed, httpOnly cookie (`eigen_oauth`, 10 minutes, SameSite=Lax) and sends the browser to
   Google. `GET /api/v1/auth/google/callback` checks the state against that cookie, exchanges the
   code (with the PKCE verifier) for an ID token, and verifies the token's signature with Google's
   published keys, the issuer, the audience (our client id), the expiry, the nonce and that Google
   has verified the email. All calls to Google go through `safeFetch`.
2. **The callback goes through the web app's address** (`APP_BASE_URL/api/v1/auth/google/callback`)
   so the session cookie belongs to the web app, exactly as before.
3. **Accounts are matched by Google's account id**, stored in `users.google_subject` (unique).
   The first Google sign-in of an existing account (for example a demo owner, an invited person or
   staff created with `pnpm platform:create-admin`) links it by its verified email. A different
   Google account with the same email is refused (`GOOGLE_ACCOUNT_MISMATCH`), so nobody can take
   over an account by re-using an address.
4. **New accounts only from the sign-up page.** Sign-up still needs the Terms and Privacy tick
   (recorded with versions, DPDP). "Log in" with an unknown Google account does not create one; it
   sends the person to sign-up. Invitations: the invite page signs the person in with Google (with
   the tick for a new person) and then accepts with the existing `POST /invitations/accept`, which
   requires the Google email to equal the invited email.
5. **Two-step login stays** as an extra layer after Google: platform staff must use it, companies
   can require it for owners and admins, anyone can turn it on.
6. **Removed:** sign-up and log-in with a password, forgot/reset password, change password, email
   confirmation links and resend, and "accept invitation with a new password". The `password_hash`
   column stays (unused, always null for new people) so no data migration is needed; old reset and
   verification events still in the outbox are handled harmlessly by the existing worker handlers.
7. **A FAKE twin for local work and tests** (`GOOGLE_SIGNIN_PROVIDER=fake`, the default outside
   production): the start step sends the browser to a small page of the web app (`/fake-google`) where you
   type an email and name; the API (`POST /auth/google/fake-code`) returns a code signed with
   `SESSION_SECRET`. The callback treats it like Google's
   answer. Production refuses the FAKE provider and needs `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`.

## Consequences

- Everyone needs a Google account (Gmail or Google Workspace). People whose company email is not a
  Google account must use a Google account with that address or be invited at their Gmail address.
- The owner must create a Google Cloud OAuth client and enter its keys (launch checklist).
- Brute-force lockouts and password rules no longer apply; sign-in is rate-limited per IP.
