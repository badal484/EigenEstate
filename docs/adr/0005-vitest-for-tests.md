# 0005. Vitest for all tests

- **Status:** accepted
- **Date:** 2026-12-04

## Context

We need one test runner for Node code and React code, fast, with TypeScript support built in.

## Decision

Vitest everywhere. Two kinds of tests:

- **Unit tests** (`*.test.ts`, `pnpm test`): no database, run in seconds.
- **Integration tests** (`*.int.test.ts`, `pnpm test:integration`): run against a real Postgres
  test database (`TEST_DATABASE_URL`), which is emptied and migrated first. Used for company
  isolation, the outbox and the worker.

The web app uses Testing Library in jsdom.

## Consequences

Isolation guarantees are tested against the real database rules, not mocks.
