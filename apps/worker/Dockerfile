FROM node:22.24.0-alpine3.25 AS base
RUN npm install -g pnpm@12.4.2
WORKDIR /app

# The package lists of the worker and the workspace packages it uses (no other app).
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/worker/package.json apps/worker/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/agent/package.json packages/agent/
COPY packages/documents/package.json packages/documents/
COPY packages/billing/package.json packages/billing/
COPY packages/config/package.json packages/config/
COPY packages/db/prisma packages/db/prisma/

FROM manifests AS deps
RUN pnpm install --frozen-lockfile --filter "@eigen/worker..."

FROM deps AS build
COPY . .
RUN pnpm --filter @eigen/db exec prisma generate && pnpm --filter @eigen/worker... build \
  && rm -rf node_modules apps/*/node_modules packages/*/node_modules

# Production packages only: no build or test tools, and nothing of the other apps.
FROM manifests AS prod
RUN pnpm install --frozen-lockfile --prod --filter "@eigen/worker..." \
  && packages/db/node_modules/.bin/prisma generate --schema packages/db/prisma/schema.prisma

FROM node:22.24.0-alpine3.25 AS runtime
ENV NODE_ENV=production
# The commit this image was built from (infra/vultr/deploy.sh); shown by /api/v1/health.
ARG APP_RELEASE=unknown
ENV APP_RELEASE=$APP_RELEASE
WORKDIR /app
# Security fixes released after the base image, the OCR reader for scanned documents, and no
# package managers at run time (the worker runs with node).
RUN apk upgrade --no-cache \
  && apk add --no-cache tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-hin \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
     /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/worker ./apps/worker
COPY --from=build /app/prompts ./prompts
COPY --from=prod /app/node_modules ./node_modules
COPY --from=prod /app/packages ./packages
COPY --from=prod /app/apps/worker/node_modules ./apps/worker/node_modules
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD pgrep -f "apps/worker/dist/main.js" || exit 1
CMD ["node", "apps/worker/dist/main.js"]
