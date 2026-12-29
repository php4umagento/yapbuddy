# syntax=docker/dockerfile:1
FROM node:22-alpine AS deps
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
# Store survives across builds, so a source change that busts this layer still installs from cache.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store

FROM deps AS build
COPY integrations/hermes-yapbuddy ./integrations/hermes-yapbuddy
COPY integrations/openclaw-yapbuddy ./integrations/openclaw-yapbuddy
ARG CORE_HTTP_URL=http://core:8081
ENV CORE_HTTP_URL=$CORE_HTTP_URL
RUN --mount=type=cache,id=next-cache,target=/app/apps/web/.next/cache \
    pnpm --filter @yapbuddy/i18n build \
 && pnpm --filter @yapbuddy/protocol build \
 && pnpm --filter @yapbuddy/web build

FROM node:22-alpine AS runner
RUN apk add --no-cache wget
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
# Server rendering reads public settings from Core at run time, not only at build.
ARG CORE_HTTP_URL=http://core:8081
ENV CORE_HTTP_URL=$CORE_HTTP_URL
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
