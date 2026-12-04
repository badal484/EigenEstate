# 0001. One monorepo with pnpm workspaces

- **Status:** accepted
- **Date:** 2026-12-04

## Context

API, worker and web app share types, validation schemas, error codes and helpers (money, time,
phone, languages). Keeping them in separate repositories would mean publishing packages and
keeping versions in step.

## Decision

One repository with pnpm workspaces: `apps/*` (api, worker, web, voice-agent placeholder) and
`packages/*` (db, shared, config). TypeScript in strict mode everywhere. Internal packages are
used directly from source (no separate build step); the API and worker are bundled with tsup and
the web app with Vite. Node 22 is pinned with `.nvmrc` and `engines`; pnpm with `packageManager`.

## Consequences

- One install, one CI run, one place to change a shared type.
- Every app's build must include the internal packages (handled by tsup `noExternal`).
- pnpm blocks package install scripts unless listed under `allowBuilds` in `pnpm-workspace.yaml`.
