# 21 — Infrastructure, Deployment and Reliability

> **Audit Scope**: CI/CD pipelines (`.github/workflows/backend-ci.yml`), Container & Compose topology (`backend/Dockerfile`, `backend/compose.yaml`), Production VPS deployment (`infrastructure/deploy/deploy-backend.sh`), Database backup script (`infrastructure/backup/backup-db.sh`), Health/Readiness probes (`health.controller.ts`), Prisma & Redis resilience (`prisma.service.ts`, `redis.service.ts`), Environment & Secret defaults (`env.validation.ts`, `secret-box.service.ts`), Cloudflare/OpenNext Web deploy (`open-next.config.ts`, `wrangler.jsonc`), and Disaster/Failure-mode analysis (`§24`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-012`, `PHX-018`, `PHX-032`, `PHX-034`, `PHX-037`.

---

## 1. Infrastructure Inventory & Controls Verified

Inspected files:
- `.github/workflows/backend-ci.yml` (`1-56`)
- `backend/Dockerfile` (`1-64`)
- `backend/compose.yaml` (`1-70`)
- `infrastructure/deploy/deploy-backend.sh` (`1-77`)
- `infrastructure/backup/backup-db.sh` (`1-63`)
- `backend/src/modules/health/health.controller.ts` (`1-113`)
- `backend/src/common/prisma/prisma.service.ts` (`1-47`)
- `backend/src/common/redis/redis.service.ts` (`28-33`)
- `backend/src/config/env.validation.ts` (`25,60,428-470`)
- `web-frontend/open-next.config.ts`, `web-frontend/wrangler.jsonc`, `web-frontend/next.config.js`

Verified good practices:
- **Pre-migration Backup Gate (`deploy-backend.sh`)**: Runs `pg_dump` backup to `/opt/intellixbot/backups/` before executing `prisma migrate deploy` and aborts if the backup fails (preserving live data per `AGENTS.md` §4).
- **Non-Destructive Production Migrations**: Uses `prisma migrate deploy` strictly (no reset/force flags).
- **Split Liveness vs Readiness Endpoints (`health.controller.ts:1-113`)**: Separate `/health/live` and `/health/ready` handlers exist.

Critical Infrastructure & Reliability Defects (`PHX-012`, `PHX-018`, `PHX-032`, `PHX-034`):

---

## 2. Detailed Infrastructure Findings

### PHX-034 — Docker healthcheck probes `/live` instead of `/ready`, deploy script lacks automated rollback, single-VPS SPOF, and CI omits Web/Mobile/PG/Redis (`AUD-09`)
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: DevOps, Docker, CI/CD & VPS Deployment
- **Affected platform**: Infrastructure / Backend / Web / Mobile CI
- **Exact file path**: `backend/Dockerfile`, `backend/compose.yaml`, `infrastructure/deploy/deploy-backend.sh`, `.github/workflows/backend-ci.yml`
- **Exact line numbers**: `Dockerfile:62`; `compose.yaml:1-70`; `deploy-backend.sh:65-72`; `backend-ci.yml:1-56`
- **Relevant function or component**: Container `HEALTHCHECK`, VPS deploy script, GitHub Actions workflow
- **Root cause**:
  1. `Dockerfile:62` executes `HEALTHCHECK` against `/api/v1/health/live` (process alive) instead of `/api/v1/health/ready` (DB/Redis reachable).
  2. `deploy-backend.sh:65-72` rebuilds containers and runs migrations without recording a rollback image tag or automating previous-container restoration if post-deploy health/migration verification fails.
  3. `compose.yaml` co-locates the NestJS API, PostgreSQL, Redis, and background interval jobs on a **single VPS host** (Single Point of Failure).
  4. `.github/workflows/backend-ci.yml:1-56` lacks live PostgreSQL/Redis service containers, does not test `prisma migrate deploy` against a real DB, and omits `web-frontend` (`tsc` fails with `10` errors!) and `mobile-frontend` (`eslint` fails with `2` errors!) CI workflows (`AUD-09`).
- **Current behavior**:
  - Containers report "healthy" in Docker even when PostgreSQL or Redis connectivity is dead.
  - A failed migration or crash-looping build leaves production half-deployed requiring manual SSH rescue.
  - Entire platform depends on one VPS hardware/OS instance.
  - Broken Web TypeScript and Mobile ESLint errors pass silently into the repository without CI blockage.
- **Expected behavior**:
  1. Switch `HEALTHCHECK` (and deploy readiness wait) to `/api/v1/health/ready`.
  2. Capture previous image digest before deploying (`docker tag` previous stable), keep pre-migration DB dump, and automatically restore previous API image if `/health/ready` fails.
  3. Add CI pipelines for `web-frontend` (`tsc` + `npm test` + `next build`), `mobile-frontend` (`eslint` + `typecheck` + `npm test` without silent skipped suites), and `backend` backed by ephemeral Postgres + Redis service containers.
  4. Plan horizontal/managed DB & Redis separation before enterprise customer scale.
- **Affected roles**: All enterprise customers (SLA availability) & DevOps/Engineering team.
- **Required conditions**: Broken migration, container crash, Web/Mobile PRs with type/lint errors, or single-VPS host maintenance/outage.
- **Business impact**: Extended customer downtime during bad deploys or VPS failure; broken frontend builds pushed to main branch undetected.
- **Security impact**: Availability SLA failure & degraded patch-velocity under incident.
- **Founder explanation**: Our automated tests on GitHub skip the Web app, the Mobile app, and real database migrations; Docker says the backend is "healthy" even if the database is down; and if an update breaks mid-deploy, there is no automatic rollback—everything runs on one single server.
- **Safe local verification procedure**: Inspect `Dockerfile:62`, `deploy-backend.sh:65-72`, `compose.yaml`, and `.github/workflows/backend-ci.yml:1-56`; verify absence of web/mobile workflow YAMLs under `.github/workflows/`.
- **Recommended fix**: Update `Dockerfile:62` -> `/api/v1/health/ready`; add image-tag rollback trap in `deploy-backend.sh`; add `.github/workflows/ci.yml` covering Backend (with Postgres 16 + Redis 7 containers & `prisma migrate deploy`), Web (`tsc` + tests), and Mobile (`eslint` + `typecheck` + tests).
- **Regression tests required**: CI dry-run verification + staging chaos drill killing DB/Redis to confirm Docker flips `unhealthy`.
- **Dependencies**: Resolve `PHX-037` (`10` Web TS errors) and `PHX-038` (`2` Mobile ESLint errors) so newly enabled CI checks pass immediately.
- **Previously reported**: Yes (`AUD-09` CI/CD gap in Historical Audits).
- **Current verification status**: `NOT FIXED`.

---

### Linked Cross-Cutting Infrastructure Findings
- **`PHX-012` (P0)**: Global 60 ms `@nestjs/throttler` TTL (`app.config.ts:17`, `env.validation.ts:60`, `.env.example:18`) disables API rate limiting across all endpoints.
- **`PHX-018` (P1)**: `env.validation.ts:25,428-470`, `secret-box.service.ts:11-16`, `net-guard.ts:18-20`, `platform-admin.guard.ts:36-37` default `NODE_ENV` to `'development'` if unset, silently relaxing secret strength, SSRF guards, and fallback guards! Fail-closed startup (`NODE_ENV` required explicitly) is essential.
- **`PHX-032` (P1)**: `redis.service.ts:28-33` permanently abandons Redis reconnection after 3 retries in production (`AUD-07`).
- **`PHX-037` (P2)**: Web `open-next.config.ts` / `wrangler.jsonc` Cloudflare setup cannot compile locally because `@opennextjs/cloudflare` is absent from `web-frontend/node_modules`.

---

## 3. Operational Failure Mode Analysis (§24)

| Failure Scenario | Current Observable / Estimated Behavior | Evidence / Gap |
|---|---|---|
| **1. PostgreSQL Unavailable** | `Docker HEALTHCHECK` on `/health/live` still reports container **HEALTHY** (`Dockerfile:62`); unit suite contains `DevFallbackStore` warnings when offline, while prod queries fail with Prisma errors (`http-exception.filter.ts` lacks full RFC 7807 standardization `PHX-038`) | `Dockerfile:62`, `PHX-034` |
| **2. Redis Disconnects** | After `3` fast retries (`redis.service.ts:28-33`), Redis stays **permanently disconnected** until manual backend container restart (`PHX-032`), breaking shared cache invalidation, throttles, locks, and Socket.IO pub/sub | `PHX-032` (`AUD-07`) |
| **3. AI Provider Fails / Slow** | Outbound provider errors propagate cleanly per request, **HOWEVER** 60 ms throttle (`PHX-012`) fails to shield upstream retries/abuse from exhausting concurrency or spend | `PHX-012` |
| **4. WhatsApp API Unavailable** | `OutboxService` (`168-270`) provides durable async retry semantics for outbox-queued events; direct synchronous calls rely on request-time error handling | `outbox.service.ts:168-270` |
| **5. Background Worker Crashes** | Workers run inside the same NestJS deployment topology on one VPS (`compose.yaml`); a crash restarts the entire API+Worker process, dropping active WebSocket/HTTP connections simultaneously | `PHX-034` |
| **6. Deployment Fails Halfway** | `deploy-backend.sh` creates a pre-migration `pg_dump` backup cleanly (good!), **BUT** has zero automated container image rollback if health fails (`PHX-034`) | `deploy-backend.sh:65-72` |
| **7. Migration Fails** | `prisma migrate deploy` aborts; operator must manually restore from `/opt/intellixbot/backups/` because `deploy-backend.sh` lacks automated recovery scripts | `deploy-backend.sh` |
| **8. Server Restarts During Active Ops** | In-flight non-atomic task holds (`PHX-020`) risk partial task creation state; WebSocket clients must reconnect cleanly; `runWithEmployeeLock` in-memory/Redis locks reset safely after restart unless Redis stayed disconnected (`PHX-032`) | `PHX-020`, `PHX-032` |
