FROM node:22.14.0-alpine AS base
RUN npm install -g pnpm@12.4.2
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/worker/package.json apps/worker/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/agent/package.json packages/agent/
COPY packages/documents/package.json packages/documents/
COPY packages/billing/package.json packages/billing/
COPY packages/config/package.json packages/config/
COPY packages/db/prisma packages/db/prisma/
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm --filter @eigen/db exec prisma generate && pnpm --filter @eigen/worker... build

FROM node:22.14.0-alpine AS runtime
ENV NODE_ENV=production
# The commit this image was built from (infra/vultr/deploy.sh); shown by /api/v1/health.
ARG APP_RELEASE=unknown
ENV APP_RELEASE=$APP_RELEASE
WORKDIR /app
RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-hin
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/worker ./apps/worker
COPY --from=build /app/prompts ./prompts
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD pgrep -f "apps/worker/dist/main.js" || exit 1
CMD ["node", "apps/worker/dist/main.js"]
