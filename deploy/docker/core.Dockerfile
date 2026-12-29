# syntax=docker/dockerfile:1
FROM node:22-alpine AS deps
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json ./
COPY packages ./packages
COPY apps/core ./apps/core
COPY CHANGELOG.md ./CHANGELOG.md
# Store survives across builds, so a source change that busts this layer still installs from cache.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store

FROM deps AS build
RUN pnpm --filter @yapbuddy/config build \
 && pnpm --filter @yapbuddy/protocol build \
 && pnpm --filter @yapbuddy/plugin-sdk build \
 && pnpm --filter @yapbuddy/core build

FROM node:22-alpine AS runner
RUN corepack enable
RUN apk add --no-cache wget
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/apps/core
EXPOSE 8081
CMD ["sh", "-c", "pnpm db:migrate && node dist/index.js"]
