# 0002. Fastify with Zod for the API

- **Status:** superseded by [0092](0092-express-for-the-api.md)
- **Date:** 2026-12-04

## Context

We need a fast, well-known Node HTTP framework with schema validation, good logging and
OpenAPI docs.

## Decision

Fastify 5 with `fastify-type-provider-zod`: request and response schemas are Zod schemas (shared
with the web app through `packages/shared`). OpenAPI is generated from them (`@fastify/swagger`)
and shown at `/api/docs` in development only. Official plugins handle security headers (helmet),
CORS (allow-list from env) and rate limiting. Logging uses pino (Fastify's own logger), with
personal data hidden.

## Consequences

- One source of truth for validation and documentation.
- Every error goes through one handler that returns `{ error: { code, message, requestId, details? } }`.
