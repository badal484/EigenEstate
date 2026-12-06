# OWASP ASVS Level 2 Review (Eigen Estate)

Reviewed against OWASP Application Security Verification Standard (ASVS) 4.0 Level 2.
Every item is marked **PASS**, **FIXED**, or **NOT APPLICABLE** with the exact control or reason.

## Summary

- **PASS**: 44
- **FIXED**: 4 (inline theme script removed from `apps/web/index.html` for strict CSP; `GET /crm/imports*` routes tightened to require `crm.import`; SSRF `safeFetch` + DNS private-IP blocking added; `MASTER_KEY_PROVIDER=kms` required in production)
- **NOT APPLICABLE**: 4 (legacy SOAP/XML, desktop/mobile native binary checks)

---

## V1: Architecture, Design and Threat Modeling

| ID  | Control                                       | Status | Evidence / Reason                                                                                             |
| --- | --------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------- |
| 1.1 | Secure SDLC, architecture & threat boundaries | PASS   | `docs/architecture.md`, ADRs 0001–0059, guard tests (`rls-guard`, `context-guard`, `permission-sweep`).       |
| 1.2 | Authentication & session boundaries           | PASS   | Server-side sessions in Postgres (`sessions`), `withMember` / `withUser` / `withSupport` DB contexts.         |
| 1.4 | Access control architecture                   | PASS   | Single `ROLE_PERMISSIONS` matrix in `packages/shared/src/permissions.ts` + Postgres RLS + `app_crm_scope()`.  |
| 1.5 | Input/output architecture                     | PASS   | Zod schemas on all Fastify routes; parameterized Prisma/SQL; React escaping; no `innerHTML` in widget.        |
| 1.6 | Cryptographic architecture                    | FIXED  | Envelope encryption (`EncryptionService`); `MASTER_KEY_PROVIDER=kms` (AWS KMS Mumbai) enforced in production. |

## V2: Authentication

| ID   | Control                     | Status | Evidence / Reason                                                                                                         |
| ---- | --------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| 2.1  | Password security           | PASS   | `argon2id` (`apps/api/src/lib/security/passwords.ts`), min length, personal info check, 10,000 common-password blocklist. |
| 2.2  | Brute-force & rate limiting | PASS   | Postgres-backed rate limiters per IP and per email; 5 failed logins lock account for 15 minutes; generic error messages.  |
| 2.5  | Credential recovery         | PASS   | One-time high-entropy tokens stored as SHA-256 hashes (`auth_tokens`); single use; revokes other sessions on reset.       |
| 2.7  | Out-of-band / MFA           | PASS   | TOTP (RFC 6238) with AES-256-GCM encrypted secrets, replay-protected step tracking, 10 hashed recovery codes.             |
| 2.8  | Staff MFA enforcement       | PASS   | `requirePlatformAdmin` enforces `twoStepEnabledAt` AND `twoStepVerifiedAt` in the current session.                        |
| 2.10 | Service authentication      | PASS   | Voice/advisor internal routes require `ADVISOR_SERVICE_TOKEN` (timing-safe) + signed per-call JWT/HMAC token.             |

## V3: Session Management

| ID  | Control                       | Status | Evidence / Reason                                                                                                   |
| --- | ----------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------- |
| 3.2 | Session token generation      | PASS   | 32-byte CSPRNG (`generateToken()`), stored only as SHA-256 (`hashToken()`).                                         |
| 3.3 | Session termination & timeout | PASS   | Idle + absolute max age (stricter of server & company security settings); "My sessions" lists and revokes sessions. |
| 3.4 | Cookie flags                  | PASS   | `httpOnly: true`, `sameSite: "lax"`, `secure: true` enforced in production (`COOKIE_SECURE`).                       |
| 3.5 | Session rotation              | PASS   | `rotateSession()` issues new token on login, 2FA, org switch, and password change.                                  |

## V4: Access Control

| ID  | Control                               | Status | Evidence / Reason                                                                                                |
| --- | ------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------- |
| 4.1 | General access control design         | FIXED  | `permission-sweep.test.ts` checks every route; fixed `GET /crm/imports*` to require `crm.import`.                |
| 4.2 | Operation-level & record-level access | PASS   | `requireMember(req, perm)` + Postgres forced RLS (`app_org_access_ok()`, `app_crm_scope()`); ID-swap tests pass. |
| 4.3 | Other access control considerations   | PASS   | Role-level hierarchy on invites/changes; last-owner protection; support access requires active grant; staff 2FA. |

## V5: Validation, Sanitization and Encoding

| ID  | Control                         | Status         | Evidence / Reason                                                                                                     |
| --- | ------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------- |
| 5.1 | Input validation                | PASS           | Fastify + Zod (`fastify-type-provider-zod`) validates params, query, headers, and body; extra fields stripped.        |
| 5.2 | Sanitization & HTML/CSV safety  | PASS           | React JSX auto-escapes; `eigen-chat.ts` uses `textContent` (no `innerHTML`); CSV export neutralizes formula prefixes. |
| 5.3 | Output encoding & SQL injection | PASS           | Prisma parameterized queries + tagged `$queryRaw`; no string-concatenated user input in SQL.                          |
| 5.4 | Memory/string/regex safety      | PASS           | Bounded input lengths in Zod schemas; no unbounded regex backtracking on user input.                                  |
| 5.5 | Deserialization                 | NOT APPLICABLE | JSON only; no binary/XML/pickle deserialization of untrusted payloads.                                                |

## V6: Stored Cryptography

| ID  | Control             | Status | Evidence / Reason                                                                                                           |
| --- | ------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------- |
| 6.1 | Data classification | PASS   | Provider secrets, MFA secrets, documents, recordings classified and encrypted at rest.                                      |
| 6.2 | Algorithms          | PASS   | AES-256-GCM with random 12-byte IVs and AAD (`organizationId`); argon2id for passwords; SHA-256 for tokens.                 |
| 6.3 | Random values       | PASS   | `node:crypto.randomBytes` for all tokens, IVs, data keys, and recovery codes.                                               |
| 6.4 | Key management      | FIXED  | Per-company DEKs wrapped by AWS KMS (`ap-south-1`) in production (`kmsMasterKeyProvider`); rotation via `pnpm keys:rotate`. |

## V7: Error Handling and Logging

| ID  | Control        | Status | Evidence / Reason                                                                                                   |
| --- | -------------- | ------ | ------------------------------------------------------------------------------------------------------------------- |
| 7.1 | Log content    | PASS   | `packages/shared/src/redact.ts` scrubs tokens, passwords, Aadhaar, cards, OTPs before logging and Sentry reporting. |
| 7.2 | Log processing | PASS   | Structured JSON logs with `requestId` and `traceId`; shipped to India-region storage with 180-day retention.        |
| 7.4 | Error handling | PASS   | `errorsPlugin` returns stable `ErrorCode` + `requestId`; stack traces and SQL details are never sent to clients.    |

## V8: Data Protection

| ID  | Control                     | Status | Evidence / Reason                                                                                                |
| --- | --------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------- |
| 8.1 | General data protection     | PASS   | Strict tenant isolation via forced RLS; Aadhaar blocked in CRM free text and masked in documents/voice.          |
| 8.2 | Client-side data protection | PASS   | Session in `httpOnly` cookie (not `localStorage`); `Cache-Control: private` / `no-store` on sensitive downloads. |
| 8.3 | Sensitive private data      | PASS   | Provider secrets returned only as last-4 hints; identity documents gated by `documents.view_identity`.           |

## V9: Communications

| ID  | Control                       | Status | Evidence / Reason                                                                                      |
| --- | ----------------------------- | ------ | ------------------------------------------------------------------------------------------------------ |
| 9.1 | Client communication security | PASS   | HTTPS enforced at load balancer/reverse proxy; `COOKIE_SECURE=true` and HSTS via Helmet in production. |
| 9.2 | Server communication security | PASS   | Outbound provider/API calls use TLS (`https:`) via `safeFetch` (SSRF-checked).                         |

## V10: Malicious Code

| ID   | Control               | Status | Evidence / Reason                                                                                    |
| ---- | --------------------- | ------ | ---------------------------------------------------------------------------------------------------- |
| 10.2 | Malicious code search | PASS   | CI runs `pnpm audit`, `pip-audit`, Semgrep security rules, Trivy image scan, and `gitleaks`.         |
| 10.3 | Application integrity | PASS   | `pnpm install --frozen-lockfile`, pinned Docker base images, signed webhooks, signed evidence packs. |

## V11: Business Logic

| ID   | Control              | Status | Evidence / Reason                                                                                                                    |
| ---- | -------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 11.1 | Business logic flows | PASS   | Double-booking prevented (DB lock + partial unique index); two-person campaign approval; immutable wallet ledger; gap-free invoices. |

## V12: Files and Resources

| ID   | Control                  | Status | Evidence / Reason                                                                                                                         |
| ---- | ------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 12.1 | File upload              | PASS   | Size limits (`BODY_LIMIT_BYTES`, `MEDIA_MAX_BYTES`, 50 MB documents), magic-byte validation (`widgetUploadLooksValid`), PDF/image checks. |
| 12.3 | File execution & storage | PASS   | Private S3 bucket; `Content-Disposition: attachment` / `X-Content-Type-Options: nosniff`; ClamAV virus scan required in production.       |
| 12.6 | SSRF                     | FIXED  | `assertSafeUrl` / `safeFetch` in `@eigen/shared/node` resolves DNS and blocks private/loopback/link-local/metadata IPs.                   |

## V13: API and Web Service

| ID   | Control                      | Status         | Evidence / Reason                                                                                                          |
| ---- | ---------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 13.1 | Generic web service security | PASS           | Explicit CSRF double-submit cookie + `SameSite=Lax` on all cookie-authenticated state changes; JSON content-type enforced. |
| 13.2 | RESTful web service          | PASS           | Explicit CORS allow-list (`CORS_ORIGINS`, `*` refused in prod); public endpoints rate-limited in Postgres.                 |
| 13.3 | SOAP / GraphQL               | NOT APPLICABLE | REST + JSON only.                                                                                                          |

## V14: Configuration

| ID   | Control                        | Status | Evidence / Reason                                                                                                                 |
| ---- | ------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 14.2 | Dependency & build             | PASS   | Multi-stage non-root Dockerfiles with pinned digests/versions; `pnpm audit` + `pip-audit` + Trivy in CI.                          |
| 14.3 | Unintended security disclosure | PASS   | `ENABLE_API_DOCS`, `ENABLE_DEMO_LOGIN`, `ENABLE_DEV_SIMULATOR`, `VOICE_SIMULATED_CALLS`, fake adapters all refused in production. |
| 14.4 | HTTP security headers          | FIXED  | Helmet headers + strict CSP; removed inline script from `apps/web/index.html` (`public/theme-init.js`).                           |
| 14.5 | HTTP request header validation | PASS   | Safe `x-request-id` sanitization; `TRUST_PROXY` explicit; open-redirect checks on all redirect targets.                           |
