# 0009. Two-step login with authenticator apps (TOTP), implemented in-house

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Owners, admins and platform staff need a second factor. SMS codes cost money, need a provider
(Prompt 4) and are weaker. Authenticator apps (Google/Microsoft Authenticator) are free and work
offline.

## Decision

- TOTP per RFC 6238 (SHA-1, 6 digits, 30 s, ±1 step). The algorithm is ~40 lines on Node's
  `crypto`, tested against the RFC test vectors, so no extra library is needed.
- Secrets are encrypted at rest with AES-256-GCM (`MFA_ENCRYPTION_KEY`).
- Replay protection: the last accepted step is stored (`users.two_step_last_step`); the same
  code cannot be used twice.
- 10 recovery codes (format `K7M2-9QXA-P4TB`), stored hashed, each usable once.
- The QR code is drawn on the server as SVG (`qrcode` package), so the secret never goes to a
  third-party QR service.
- Companies may require it for owners and admins; staff always need it.

## Consequences

Losing the phone and the recovery codes locks the person out; until a support process exists,
an owner can turn it off for themselves with their password, and staff can only help through
the database (to be designed with the support process).
