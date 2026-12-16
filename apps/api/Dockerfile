FROM node:22.24.0-alpine3.25 AS base
RUN npm install -g pnpm@12.4.2
WORKDIR /app

# The package lists of the API and the workspace packages it uses (no other app).
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/agent/package.json packages/agent/
COPY packages/documents/package.json packages/documents/
COPY packages/billing/package.json packages/billing/
COPY packages/config/package.json packages/config/
COPY packages/db/prisma packages/db/prisma/

FROM manifests AS deps
RUN pnpm install --frozen-lockfile --filter "@eigen/api..."

FROM deps AS build
COPY . .
RUN pnpm --filter @eigen/db exec prisma generate && pnpm --filter @eigen/api... build \
  && rm -rf node_modules apps/*/node_modules packages/*/node_modules

# Production packages only: no build or test tools, and nothing of the other apps. The Prisma
# CLI stays (a dependency of @eigen/db): `infra/vultr/deploy.sh --migrate` runs it here.
FROM manifests AS prod
RUN pnpm install --frozen-lockfile --prod --filter "@eigen/api..." \
  && packages/db/node_modules/.bin/prisma generate --schema packages/db/prisma/schema.prisma

FROM node:22.24.0-alpine3.25 AS runtime
ENV NODE_ENV=production
# The commit this image was built from (infra/vultr/deploy.sh); shown by /api/v1/health.
ARG APP_RELEASE=unknown
ENV APP_RELEASE=$APP_RELEASE
WORKDIR /app
# Security fixes released after the base image, and no package managers at run time
# (the API runs with node; npm, yarn and corepack only add code that is never used).
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
     /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/api ./apps/api
COPY --from=build /app/prompts ./prompts
COPY --from=prod /app/node_modules ./node_modules
COPY --from=prod /app/packages ./packages
COPY --from=prod /app/apps/api/node_modules ./apps/api/node_modules
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/v1/health || exit 1
CMD ["node", "apps/api/dist/server.js"]
