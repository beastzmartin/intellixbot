# Multi-Stage Production Dockerfile for Advanced Task Management Platform Backend
# ==============================================================================

# Stage 1: Build stage
FROM node:22-alpine AS builder

WORKDIR /usr/src/app

# Install build dependencies
RUN apk add --no-cache libc6-compat openssl

# Copy package descriptors
COPY package*.json ./
COPY prisma ./prisma/

# Install all dependencies (including devDependencies)
RUN npm ci

# Copy full source tree, bundled PDF font assets, and configs
COPY tsconfig*.json nest-cli.json ./
COPY src ./src/
COPY assets ./assets/

# Generate Prisma Client & compile TypeScript
RUN npx prisma generate
# Compile to JavaScript only. Declaration files are not needed at runtime and emitting them pushed the
# type-checked `nest build` past 3 GB of heap on the 5 GB production server (out of memory on 2026-12-18).
# Type-checking still gates every release: `tsc -p tsconfig.build.json --noEmit` in CI and before deploys.
# The source uses no tsconfig path aliases, so plain tsc output matches `nest build`.
RUN NODE_OPTIONS=--max-old-space-size=3072 npx tsc -p tsconfig.build.json --declaration false --incremental false

# Prune dev dependencies for lean production container
RUN npm prune --production

# ==============================================================================
# Stage 2: Production runtime stage
FROM node:22-alpine AS runner

WORKDIR /usr/src/app

# Install runtime dependencies for Prisma engine
RUN apk add --no-cache openssl

ENV NODE_ENV=production
ENV APP_PORT=4000
ENV APP_HOST=0.0.0.0

# Create dedicated non-root application user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 appuser

# Copy pruned dependencies, compiled code, bundled font assets, and Prisma generated assets
COPY --from=builder --chown=appuser:nodejs /usr/src/app/node_modules ./node_modules
COPY --from=builder --chown=appuser:nodejs /usr/src/app/dist ./dist
COPY --from=builder --chown=appuser:nodejs /usr/src/app/assets ./assets
COPY --from=builder --chown=appuser:nodejs /usr/src/app/prisma ./prisma
COPY --from=builder --chown=appuser:nodejs /usr/src/app/package.json ./package.json

USER appuser

ARG APP_VERSION=
ARG APP_COMMIT_SHA=
ARG APP_BUILD_TIME=
ARG RELEASE_STAGE=
ENV APP_VERSION=${APP_VERSION}
ENV APP_COMMIT_SHA=${APP_COMMIT_SHA}
ENV APP_BUILD_TIME=${APP_BUILD_TIME}
ENV RELEASE_STAGE=${RELEASE_STAGE}

EXPOSE 4000

# Liveness probe: verify Node HTTP server responsiveness without restarting on transient DB/Redis blips.
# Deployment cutover and load balancers gate traffic via /api/v1/health/ready separately.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.APP_PORT || 4000) + '/api/v1/health/live', { signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/main"]
