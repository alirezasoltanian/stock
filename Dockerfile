# syntax=docker/dockerfile:1
# Docker Hub is often unreachable from Iran; point NODE_IMAGE at a mirror when building there,
# e.g. --build-arg NODE_IMAGE=docker.arvancloud.ir/node:24-slim
ARG NODE_IMAGE=node:24-slim

FROM ${NODE_IMAGE} AS base
ARG NPM_REGISTRY=https://registry.npmjs.org/
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_NPM_REGISTRY=${NPM_REGISTRY} \
    npm_config_registry=${NPM_REGISTRY} \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# Modules that open the database are imported while pages are collected; the build never connects.
ENV DATABASE_URL=postgres://build:build@127.0.0.1:5432/build
RUN pnpm build

# Next.js server (standalone output).
FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN groupadd --system app && useradd --system --gid app app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 3000
CMD ["node", "server.js"]

# Background jobs and, from phase 3, the Bale bot.
FROM deps AS worker
ENV NODE_ENV=production
RUN groupadd --system app && useradd --system --gid app app
COPY --chown=app:app tsconfig.json ./
COPY --chown=app:app src ./src
USER app
CMD ["node_modules/.bin/tsx", "src/worker/index.ts"]
