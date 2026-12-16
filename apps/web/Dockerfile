FROM node:22.24.0-alpine3.25 AS base
RUN npm install -g pnpm@12.4.2
WORKDIR /app

# The package lists of the web app and the workspace packages it uses (no other app).
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY packages/config/package.json packages/config/
RUN pnpm install --frozen-lockfile --filter "@eigen/web..."

FROM deps AS build
COPY . .
ENV VITE_BASE_PATH=/app/
RUN pnpm --filter @eigen/web... build

# nginx mainline: its security fixes arrive there first (the stable line lagged behind).
FROM nginxinc/nginx-unprivileged:1.31.7-alpine3.24 AS runtime
# Security fixes released after the base image; then back to the image's unprivileged user.
USER root
RUN apk upgrade --no-cache
USER 101
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ || exit 1
