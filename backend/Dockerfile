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
# The TypeScript build needs more than the default Node heap; without this it runs out of memory
RUN NODE_OPTIONS=--max-old-space-size=3072 npm run build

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

EXPOSE 4000

# Health check against liveness endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:4000/api/v1/health/live || exit 1

CMD ["node", "dist/main"]
