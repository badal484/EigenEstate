# ADR 0093: Lean, patched container images

Date: 2026-12-16. Status: accepted.

## Context

CI scans every image (api, worker, web, voice-agent) with Trivy and fails on any HIGH or
CRITICAL finding that has a fix. All four scans were failing. Most findings came from two places:

- **Old base images** (`node:22.14.0-alpine`, `nginx-unprivileged:1.27.4`,
  `python:3.12.9-slim`), each with dozens of fixed operating-system and runtime issues.
- **Packages the image never uses.** The api and worker images copied the whole workspace's
  `node_modules`, including the website (Astro), build tools (esbuild, tsup), test tools and
  npm itself.

The dependency audit was failing too, on the website's Astro 5, sharp 0.34 and Zod 3.

## Decision

- **Node images (api, worker)**: `node:22.24.0-alpine3.25`. The app is built in one stage;
  the run stage gets only production packages, installed from the package lists alone
  (`pnpm install --prod --filter "@eigen/<app>..."`). Copying the whole source lets pnpm
  install every app's packages, so the source is never copied into the stage that installs
  them. `apk upgrade` picks up fixes released after the base image. npm, yarn and corepack
  are removed (the apps run with `node`).
- **Prisma CLI at run time.** `prisma` is now a dependency of `@eigen/db` (it was a
  development dependency), because `infra/vultr/deploy.sh --migrate` runs
  `prisma migrate deploy` inside the api container. Its config package's `deepmerge-ts` and
  `effect` are raised to fixed versions with pnpm `overrides` (`pnpm-workspace.yaml`).
- **Web**: built on the same Node image, served by `nginx-unprivileged:1.31.7-alpine3.24`
  (mainline: nginx's own fixes land there first) with `apk upgrade`, still running as the
  unprivileged user 101.
- **Voice agent**: `python:3.12.16-slim-bookworm` with `apt-get upgrade`.
- **Website**: Astro 7 (with sharp 0.35 and Zod 4). It builds the same 15 pages.
- `.dockerignore` skips every `node_modules` folder, not only the top one.

Checked locally on 16 December 2026: all four images have 0 HIGH/CRITICAL fixable findings;
migrations run from the api image; the api and worker start against a fresh database; the
worker still has tesseract (English, Hindi), sharp and canvas; the web serves `/app/`.

## Consequences

- New security fixes in the operating system arrive on every rebuild (every deploy), not only
  when someone bumps the base image. A rebuild can therefore change OS packages without a code
  change; the image scan in CI checks each one.
- Base image versions still need a bump now and then (the scan tells when). Bump them in all
  four Dockerfiles together.
