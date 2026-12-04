# 0008. Sessions in Postgres with an httpOnly cookie, CSRF by signed double-submit

- **Status:** accepted
- **Date:** 2026-12-04

## Context

The web app and the API share one site (the web dev server and, later, the load balancer forward
`/api`). We need logins that can be listed and ended ("My sessions", "log out other devices",
"log out everyone after a password change") and that a company can limit (idle time, maximum age).

## Decision

- Server-side sessions in the `sessions` table. The browser gets a random 32-byte token in the
  cookie `eigen_session` (httpOnly, Secure, SameSite=Lax); the database stores only its SHA-256.
- A new token is issued after login, two-step, company switch, password and security changes.
- No JWTs: they cannot be ended before they expire without a server list anyway.
- CSRF: signed double-submit cookie `eigen_csrf` (value + HMAC with `SESSION_SECRET`), copied by
  the web app into `x-csrf-token` on every change. Only `GET /auth/csrf` sets it: when the session
  endpoint also set it, two parallel first requests left the browser with mismatched values
  (found by the end-to-end tests).

## Consequences

Ending a session is one row update and takes effect at once. Every request reads one session row
(cheap with the index). Safari may refuse Secure cookies on `http://localhost`; local developers
can set `COOKIE_SECURE=false` (refused in production).
