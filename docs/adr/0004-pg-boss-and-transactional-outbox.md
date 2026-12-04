# 0004. Transactional outbox with pg-boss

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Modules must react to each other's changes (sync rule 2) without losing events and without
another piece of infrastructure to run (such as Redis or Kafka).

## Decision

- Every change writes an `outbox_events` row **in the same transaction** (`emitEvent`).
- The worker claims ready rows every `OUTBOX_POLL_INTERVAL_MS` and sends them to **pg-boss**
  (a job queue that lives in the same Postgres, schema `pgboss`).
- The dispatcher runs the registered handlers inside the event's company context and marks the
  event PROCESSED in the same transaction. Failures roll back, retry with exponential backoff and
  become FAILED after `OUTBOX_MAX_ATTEMPTS`. The outbox row, not pg-boss, is the source of truth.
- Handlers must be idempotent (unique keys, skip duplicates).
- pg-boss runs scheduled jobs too: the nightly reconciliation at 02:30 Asia/Kolkata.
- The `pgboss` schema is created by the database setup and owned by `eigen_app`. The worker
  installs pg-boss's tables itself, without the `CREATE SCHEMA` statement, so the app role never
  needs CREATE rights on the database.

## Consequences

- One database to operate and back up.
- Delivery is "at least once"; duplicates are absorbed by idempotent handlers.
- Throughput is fine for our scale (thousands of events per minute). Revisit if that changes.
