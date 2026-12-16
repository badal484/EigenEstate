FROM node:22.14.0-alpine AS base
RUN npm install -g pnpm@12.4.2
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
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
RUN pnpm --filter @eigen/db exec prisma generate && pnpm --filter @eigen/api... build

FROM node:22.14.0-alpine AS runtime
ENV NODE_ENV=production
# The commit this image was built from (infra/vultr/deploy.sh); shown by /api/v1/health.
ARG APP_RELEASE=unknown
ENV APP_RELEASE=$APP_RELEASE
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/api ./apps/api
COPY --from=build /app/prompts ./prompts
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/v1/health || exit 1
CMD ["node", "apps/api/dist/server.js"]
