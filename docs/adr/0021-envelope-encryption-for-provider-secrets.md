# 0021. Envelope encryption for company provider secrets

- **Status:** accepted
- **Date:** 2026-12-07

## Context

Companies give us their WhatsApp access tokens, SMS auth tokens and SMTP passwords. A leaked
database backup, a log line or a bug that shows one company's row to another must not expose
them.

## Decision

- Each company gets its own random **data key**, stored only wrapped (encrypted) by the
  **master key** (`MASTER_ENCRYPTION_KEY`; in production a KMS key, Prompt 14).
- Secrets are encrypted with AES-256-GCM using the company's data key, with the company id as
  additional data, so a value copied into another company's row cannot be decrypted.
- The data key row is read through the caller's transaction, so Row-Level Security applies even
  to decryption; unwrapped keys are cached in memory by their wrapped value only.
- The API returns only the last 4 characters of each secret; secrets are never logged or put in
  events or the audit log (tested).
- `pnpm keys:rotate` re-wraps data keys under a new master key version and can re-encrypt
  values with a new data key.

## Consequences

- Losing the master key makes stored provider secrets unreadable: companies would reconnect.
  The master key must be backed up separately from the database (see Prompt 14).
