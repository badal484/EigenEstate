# 0003. Prisma for data access, Postgres Row-Level Security for isolation

- **Status:** accepted
- **Date:** 2026-12-04

## Context

The most important promise is that one customer company never sees another's data, even if our
code has a bug. Application-level filters (`where organizationId = ...`) fail silently if someone
forgets one.

## Decision

- **Prisma 6** (stable, widely used) for schema, migrations and typed queries. Newer Prisma
  majors were available but less proven; upgrading later is a separate decision.
- **Postgres Row-Level Security** on every company-owned table, **enabled and forced**, with
  policies comparing `organization_id` to `current_setting('app.org_id', true)`.
- **Two database roles:** `eigen_app` (used by the apps; no BYPASSRLS, owns nothing,
  least-privilege grants) and `eigen_owner` (owns tables; used only for migrations).
- `withOrg(orgId, fn)` opens a transaction, runs `set_config('app.org_id', orgId, true)` (same as
  `SET LOCAL`) and runs `fn`. The setting disappears at the end of the transaction, so pooled
  connections never carry it over.
- RLS policies are written as hand-written SQL in migrations (Prisma cannot express them).
- Cross-company access (the outbox relay) goes only through narrow `SECURITY DEFINER` functions,
  allowed by a policy for the owner role on `outbox_events` only. This avoids `BYPASSRLS`, which
  managed databases (such as AWS RDS) may not allow.
- `db:reset` is a small project script (drop and recreate the `public` schema, then
  `prisma migrate deploy`) that refuses anything except local `*dev*`/`*test*` databases and
  production. It replaces `prisma migrate reset`.
- pgvector is installed in a separate `extensions` schema by the database setup (it needs a
  superuser), so resets do not remove it.

## Consequences

- Isolation is proven by integration tests against a real Postgres. A guard test fails if any
  table the app can reach lacks forced RLS.
- Every query on company data must run inside `withOrg`; outside it, results are empty, which
  makes mistakes visible quickly.
- Prisma's `@updatedAt` is backed by a database trigger, so raw SQL updates are also correct.
