# 0012. Sign-in rate limits kept in memory (for now)

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Sign-in, sign-up and password-reset requests must be limited per IP address and per email to slow
down password guessing and email flooding.

## Decision

- A small fixed-window counter in the API process (`AUTH_RATE_LIMIT_PER_MINUTE`, default 10 per
  minute per IP and per email), plus a lock stored in the database: after
  `LOGIN_MAX_FAILURES` (5) wrong passwords in a row the account pauses for `LOGIN_LOCK_MINUTES`
  (15). The lock is in the database, so it works across processes already.

## Consequences

With several API processes (Prompt 14) each has its own counters, so the effective limit is
multiplied. Before running more than one process, move the counters to Postgres or Redis. This
is listed for Prompt 14.
