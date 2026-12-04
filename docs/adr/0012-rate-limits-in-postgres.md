# 0012. Sign-in rate limits shared through Postgres

- **Status:** accepted (revised 2026-12-06; first version kept the counters in memory)
- **Date:** 2026-12-04

## Context

Sign-in, sign-up, password-reset and similar requests must be limited per IP address and per
email to slow down password guessing and email flooding. The limits must hold when several API
processes run side by side.

## Decision

- Counters live in the Postgres table `rate_limit_counters`, behind the `AttemptLimiter`
  interface (`PostgresRateLimiter` in the API; `MemoryRateLimiter` only for unit tests).
- One atomic function `rate_limit_take(key_hash, limit, window_ms)` counts an attempt (fixed
  window), so parallel requests from several processes are counted exactly. Keys are SHA-256
  hashes: no emails or IP addresses are stored. The app login has no rights on the table itself.
- The account lock after `LOGIN_MAX_FAILURES` (5) wrong passwords was already in the database
  (`users.locked_until`).
- The nightly job removes counters older than a day.
- No Redis: one fewer service to run; Postgres handles this load easily.

## Consequences

Each limited request costs one small database round trip. Tests prove two API instances share
one limit and that 12 parallel attempts with a limit of 5 let exactly 5 through.
