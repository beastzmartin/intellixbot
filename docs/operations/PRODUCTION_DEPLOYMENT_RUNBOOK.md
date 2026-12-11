# IntellixBot Production Deployment, Operations & Recovery Runbook

> **Scope**: Verified build, configuration, database migration, worker/scheduler operation, health monitoring, backup/restore, and rollback procedures for `backend/` and `web-frontend/`. (`mobile-frontend/` remains blocked per `ISSUE-002`.)

---

## 1. Architecture & Process Topology

- **`web-frontend/` (`Next.js 16` SSR + static client)**: Served on Cloudflare Workers via OpenNext (see `CLOUDFLARE_WORKERS_DEPLOYMENT.md`) or via `npm run start` (`next start`) behind an HTTPS terminating reverse proxy. Uses bundled local fonts (`web-frontend/src/app/fonts/`) — zero build-time Google Fonts network dependency.
- **`backend/` (`NestJS 10` REST + Socket.IO + Workers + Schedulers)**: Executed via `node dist/main` (`npm run start:prod`). Contains:
  - HTTP REST + WebSocket (`/realtime`) API under `/api/v1`
  - Integrated PostgreSQL-backed **Report Center Worker** (`REPORT_WORKER_ENABLED`, atomic `FOR UPDATE` lease fencing)
  - Background **Notification Delivery Worker**, **Approval Worker**, **Idea Conversion Scheduler**, and **SaaS Subscription Reminder Scheduler** (`SaasSchedulerService`)
- **`PostgreSQL 16+`**: Primary authoritative transactional store, approval workflows, job leases, and report snapshot metadata.
- **`Redis 7.2+`**: Cache and readiness dependency (`GET /api/v1/health/ready` returns `503` when Redis or PostgreSQL is unreachable).
- **Object / File Storage**: Persistent local upload directory (`uploads/`) on single-node deployments OR S3-compatible **Cloudflare R2** streaming driver (`CloudflareR2Driver`) configured in Platform Integrations.

---

## 2. Mandatory Environment Configuration Audit (`Phase 16.3`)

Refer to [`backend/.env.example`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/.env.example) and [`web-frontend/.env.example`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/.env.example).

### Strict Fail-Closed Rules Enforced at Backend Startup (`env.validation.ts`)
When `NODE_ENV=production` or `NODE_ENV=staging`:
1. **`OTP_HASH_SECRET` & `AUTH_ACCESS_TOKEN_SECRET`**: Required, >= 32 characters, must NOT contain `default_insecure`.
2. **`AUTH_ENCRYPTION_KEY`**: Required, >= 32 characters (encrypts MFA secrets and provider credentials).
3. **`DEFAULT_TEST_OTP` & `PLATFORM_ADMIN_MFA_OPTIONAL`**: MUST be unset/removed (startup throws `SECURITY INVARIANT VIOLATION` if `DEFAULT_TEST_OTP` is present or `PLATFORM_ADMIN_MFA_OPTIONAL=true`). Note: if deploying on a VM with a `.env` file on disk inside `backend/`, verify `DEFAULT_TEST_OTP` and `PLATFORM_ADMIN_MFA_OPTIONAL` are absent from `.env` because Nest `ConfigModule` loads `.env` before validation.
4. **`CORS_ALLOWED_ORIGINS`**: Explicit origin list required (e.g. `https://app.example.com`); wildcard `*` fails startup when credentials are enabled.
5. **Recommended Production Hardening Flags**:
   - `SWAGGER_ENABLED=false` (returns `404` on `/api/docs`)
   - `TRUST_PROXY=1` (when behind Nginx / ALB / Cloudflare proxy for accurate per-IP rate limiting)
   - `APP_HOST=0.0.0.0`, `APP_PORT=4000`
   - `DATABASE_URL` with TLS/SSL parameters (`?sslmode=require` on managed PostgreSQL)

### Frontend Public Build-Time Variables
`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_API_BASE_URL`, and `NEXT_PUBLIC_WS_URL` are inlined at **`next build`** time. Always export them before building the frontend container/bundle. Never place secrets in `NEXT_PUBLIC_*`.

---

## 3. Verified Production Build & Container Notes

### Container (`backend/Dockerfile`)
- Multi-stage Alpine build (`node:22-alpine`), non-root `appuser` (`uid 1001`).
- Copies `dist/`, `assets/` (**mandatory** for bundled Unicode PDF fonts in `assets/fonts/`), `prisma/`, `package.json`, and pruned production `node_modules/`.
- Healthcheck probes `http://127.0.0.1:4000/api/v1/health/live`.

### Exact Repository Build Commands
```bash
# 1. Backend
cd backend
npm ci
npx prisma validate
npx prisma generate
npm run typecheck
npm run build

# 2. Web Frontend (works offline without Google Fonts access)
cd ../web-frontend
npm ci
export NEXT_PUBLIC_API_URL="https://api.example.com/api/v1"
export NEXT_PUBLIC_API_BASE_URL="https://api.example.com/api/v1"
export NEXT_PUBLIC_WS_URL="https://api.example.com"
npm run typecheck
npm run build
```

---

## 4. Database Migration Procedure (`Phase 12 & 16`)

1. **Take a verified backup first** (Section 7).
2. **(Optional Zero-Lock Path for Large Tables)**: Before deploying `20261209000000_report_performance_indexes` on busy high-volume production tables, DBA operators can create the 4 additive composite indexes online using `CREATE INDEX CONCURRENTLY IF NOT EXISTS ...` and then run:
   ```bash
   cd backend && npx prisma migrate resolve --applied 20261209000000_report_performance_indexes
   ```
3. **Standard Migration Deploy**:
   ```bash
   cd backend && npx prisma migrate deploy && npx prisma migrate status
   ```
   Confirm output reports `Database schema is up to date!` across all 27 migrations.

---

## 5. Service Startup, Worker Topology & Graceful Shutdown

- **API + Workers (Single or Dedicated)**:
  ```bash
  cd backend && NODE_ENV=production node dist/main
  ```
  - For horizontal scaling behind a load balancer: run dedicated worker pod(s) with `REPORT_WORKER_ENABLED=true`, `REPORT_WORKER_CONCURRENCY=2`, and optionally set `REPORT_WORKER_ENABLED=false` on pure HTTP pods (all report workers use PostgreSQL row locking & atomic `assertAndExtendInTx` lease fencing).
- **Web Application**:
  ```bash
  cd web-frontend && NODE_ENV=production npx next start -p 3000 -H 0.0.0.0
  ```
- **Graceful Shutdown**: `app.enableShutdownHooks()` handles `SIGTERM` cleanly, closing PostgreSQL & Redis clients and releasing worker polling timers cleanly; in-flight interrupted `RUNNING` report jobs reclaim cleanly once `REPORT_JOB_LEASE_MS` (`60000` ms default) expires.

---

## 6. Post-Startup Health & Smoke Verification

Run non-destructive checks after startup before switching load balancer traffic:
1. `GET /api/v1/health` -> HTTP `200`, `data.environment === "production"`
2. `GET /api/v1/health/live` -> HTTP `200`, `data.status === "alive"`
3. `GET /api/v1/health/ready` -> HTTP `200`, `data.checks.database.status === "up"` and `data.checks.redis.status === "up"` (`503 DEPENDENCY_UNAVAILABLE` if down)
4. `GET /api/v1/public/site` -> HTTP `200`, returns persisted Website Branding (`appName`, default `IntellixBot`)
5. `GET /api/docs` -> HTTP `404` when `SWAGGER_ENABLED=false`
6. `GET /api/v1/workspaces/test/generated-reports` (unauthenticated) -> HTTP `401`
7. Open web `/login` & `/about` -> HTTP `200` and browser renders cleanly with zero console/500 errors.

---

## 7. Backup, Disaster Recovery & Rollback (`Phase 16.8`)

- **Database Backup (Staging/Prod with `postgresql-client` / Managed RDS PITR)**:
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges -f "backup_$(date +%Y%m%d_%H%M%S).dump"
  ```
  - *(Note: On bare local developer macOS without OS `pg_dump` installed, logical transactional JSON export + clean DB re-migration + restore integrity verification was validated against `task_management_backup_verify`; production hosts MUST enable managed PITR + `pg_dump`.)*
- **Object Storage & Local Attachments**: Enable Cloudflare R2 bucket versioning/lifecycle retention (or snapshot persistent `uploads/` disk volumes containing attachments & branding logos alongside PostgreSQL backups).
- **Index Rollback SQL (`20261209000000_report_performance_indexes`)**:
  ```sql
  DROP INDEX IF EXISTS "generated_report_rows_report_id_project_id_idx";
  DROP INDEX IF EXISTS "generated_report_rows_report_id_subject_user_id_idx";
  DROP INDEX IF EXISTS "generated_reports_workspace_id_deleted_at_archived_at_creat_idx";
  DROP INDEX IF EXISTS "tasks_workspace_id_deleted_at_is_archived_created_at_idx";
  ```
- **Application Rollback**: Re-point reverse proxy / orchestrator deployment to the previous immutable backend + frontend build tags and re-verify `/api/v1/health/ready`.

---

## 8. Observability, Security Precautions & Known Pre-Cutover Tasks

- **Available Signals**: Structured stdout logs (`LoggingInterceptor` latency per `[x-request-id]`, `HttpExceptionFilter` sanitized error responses without stack exposure), `DashboardTelemetryService`, Platform Super Admin `/super-admin/system-health` and `/super-admin/audit-logs`, and `ReportGenerationJob` statuses (`QUEUED` / `RUNNING` / `FAILED`). External APM / Prometheus exporters are not bundled; configure host/cloud log shipping and `/api/v1/health/ready` alerting.
- **Pre-Production Mandatory Actions**:
  1. Schedule maintenance window to triage/upgrade `npm audit --omit=dev` advisories (`17` moderate/high in `backend`, `5` high/critical in `web-frontend`, e.g., `next@14` -> patched/major release) before public internet exposure (`SEC-001`).
  2. Supply and smoke-test live credentials for Cloudflare R2 (`REPORT-005`), SMTP/IntellixAPI templates (`ISSUE-003`), and Razorpay/Stripe (`SAAS-001`).
  3. Run multi-node `500`-tenant / `100k+`-row saturation load tests in dedicated staging hardware (`REPORT-018`).
