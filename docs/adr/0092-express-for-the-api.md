# ADR 0092: Express for the API (replaces Fastify)

Date: 2026-12-16. Status: accepted (owner: "we want the backend in Express"). Supersedes
[0002](0002-fastify-for-the-api.md).

## Context

The API was built on Fastify 5 with Zod schemas (ADR 0002). The owner asked for Express, the
more widely known framework. About 460 routes in 49 route modules, the tests and the voice text
agent depend on what Fastify did for them, and nothing a caller sees may change: answers,
status codes, error shape, cookies, headers, limits and route matching must stay the same.

## Decision

Express 5, with a thin layer of our own in `apps/api/src/http/` that gives route modules the
same shape they had, so their handlers did not change (only their type imports):

- **Routes** (`router.ts`): `app.get(url, { schema, config, bodyLimit }, handler)`. Params,
  body, query and headers are checked with the route's Zod schemas before the handler runs
  (same order and the same `details` paths as before); the answer is checked against the
  response schema for its status and unknown keys are dropped. A wrong answer is our bug (500).
- **Route order**: Fastify always prefers a fixed path segment over a parameter
  (`/documents/settings` before `/documents/:id`); Express takes the first match. Routes are
  therefore installed sorted that way. Without it three routes went to the wrong handler; a
  test (`route-order.test.ts`) checks every pair of routes that could match the same path.
- **Reply** (`reply.ts`): `status`, `header`, `setCookie`, `clearCookie`, `redirect`, `send`,
  `hijack` (server-sent events), as before.
- **Bodies** (`body.ts`, `multipart.ts`): JSON (prototype-poisoning keys refused) and text by
  default, the shared body limit (413), 415 for unknown types. A module may keep the raw bytes
  for signed webhooks; that applies to its own routes only, as Fastify's plugin scope did.
  Uploads use busboy behind `req.file()` and `req.parts()`.
- **Middleware**, in Fastify's hook order: request id and logging, trace context, helmet (the
  same headers), CORS (`cors.ts`, the same answers as `@fastify/cors`, including strict
  preflights), CSRF, session; then per route the rate limit (express-rate-limit: one shared
  count per IP, a route's own limit counted apart), body and schemas; then one 404 and one
  error handler with `{ error: { code, message, requestId, details? } }`.
- **In-memory requests** (`inject.ts`): tests and the text agent keep using `app.inject`
  (light-my-request). Express swaps the prototype of every request and response, which would
  drop light-my-request's own methods, so they are pinned onto each object first.
- **Server**: keep-alive 72 s (Fastify's default, longer than the proxy's), 503 while closing,
  close hooks (live streams end) before the server stops. OpenAPI is built from the same
  schemas (`openapi.ts`) and shown at `/api/docs` in development only (swagger-ui-express).

## Consequences

- Route modules, error codes, the web app and the voice agent are unchanged.
- New routes are written as before (`app.get(url, { schema }, handler)` in a route module).
- `@fastify/*`, `fastify` and `fastify-type-provider-zod` are removed from the API.
- Small differences callers may notice: a URL with broken `%` encoding gets the standard 404
  answer (Fastify sent its own 400 body); rate-limit headers are Express's (`X-RateLimit-*`,
  `Retry-After`).
