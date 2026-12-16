# 0092: Staff System health reads one narrow cross-company function

Date: 2026-12-16 · Status: accepted

## Context

The staff System health page counted outbox events, webhooks, calls and AI cost as the app
role (`eigen_app`) outside any company. Row-level security hides every company row there, so
the page always showed 0 and "All systems healthy" (on 16 Dec production had 26,110 outbox
events; the page saw 0). It also knew nothing about backups, disk space or the placeholder
invoice details.

## Decision

- One `SECURITY DEFINER` SQL function, `platform_health_snapshot()`, returns totals and times
  only (no company ids, names or payloads; test calls left out). Only `eigen_app` may run it;
  policies are not loosened. This joins the outbox relay and the reconciliation report as the
  allowed cross-company reads.
- The API turns the totals into plain checks (backup, off-server copy, disk, background jobs,
  calls, webhooks, database, invoice details), each ok / attention / problem / not known, in
  `apps/api/src/lib/system-health.ts` (unit tested). Backup and disk come from the status
  folder the nightly backup writes (ADR 0091), mounted read-only into the API as
  `OPS_STATUS_DIR`; without it the backup check says "not known" instead of "fine".
- The backup and disk helpers moved to `@eigen/shared/node` so the worker's alert emails and
  the page use the same limits.

## Consequences

The page can now show a problem. Integration test: `packages/db/test/platform-health.int.test.ts`.
