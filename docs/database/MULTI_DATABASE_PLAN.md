# Multi-PostgreSQL Database Management: Compatibility Report and Plan

Status as of 2026-12-08: **Phase 1 implemented** (registry, credentials, testing, monitoring and the
Super Admin page). Phases 2 to 6 are planned and not started. Workspace routing is **not** active.

## 1. Audit of the current application

| Area | What exists | Effect on multi-database work |
|---|---|---|
| ORM | Prisma 5.22 (`@prisma/client` ^5.14), one `schema.prisma`, ~390 models, 68 migrations | One schema for every database; migration history must stay identical on every server |
| Database access | One global `PrismaService` (a `PrismaClient` subclass) injected in **215** files | Routing needs a per-request client instead of the global one in every service |
| Raw SQL | `$queryRaw` / `$executeRaw` in **58** files, all tagged templates (parameterised) | Safe for SQL injection; each needs the routed client |
| Locks | `pg_advisory_xact_lock` in **18** files (29 uses), all transaction-scoped | Compatible with transaction poolers. No session advisory locks, `LISTEN/NOTIFY` or temporary tables were found |
| Tenancy | Row-level: ~970 `workspaceId` columns in one database | Tenant data can be moved per workspace, but many tables are global |
| Global tables | Users, auth sessions, OTP, MFA, platform admins and audit, plans, subscriptions, wallets, invoices, AI ledger, notifications outbox, system settings | These must stay on the control plane; tenant tables reference them by foreign key today |
| Background work | In-process `setInterval` schedulers with database leases in `system_settings` (19 files); Redis is a cache, there is no job queue library | Every scheduler loops over workspaces and would need to resolve each workspace's database |
| Realtime | Socket handlers use the same `PrismaService` | Same routing change |
| Admin | `/platform/*` with `PlatformAdminGuard` (active admin + MFA + permission), `@Sensitive()` step-up, hash-chained `PlatformAuditLog` | Reused as-is for the database pages |
| Secrets | `SecretBoxService` (AES-256-GCM, key from `auth.encryptionKey`) | Pattern reused with a **separate** key for database credentials |
| Deploy | Docker Compose on the VPS, Postgres 16 in volume `intellixbot_pg_data`, `prisma migrate deploy`, backup before migrate | Unchanged; the new migration is additive |

### Main incompatibility

The application is a single-database, row-tenant system. Global tables (users, billing, audit) and
tenant tables (tasks, attendance, projects, …) are linked by foreign keys and joined in queries.
Moving a workspace to another server means splitting the schema into a **control plane** (global
tables) and a **tenant plane** (workspace tables), removing cross-plane foreign keys and joins, and
changing every service to use a routed client. That is a large, staged change; doing part of it
would leave unfinished routing, which the brief forbids. Phase 1 therefore ships everything that does
not depend on that split, and routing waits for its own phases.

## 2. What Phase 1 delivers

Backend module `backend/src/modules/infrastructure/databases/`:

- **Registry** (`database_servers`, `database_health_samples`, migration `20270113000000_database_registry`,
  additive only). Holds provider, purpose, region, host, direct and pooled ports, pooler mode, database,
  username, TLS mode, pool settings, capacity, status (active / maintenance / disabled), health, schema
  version and status, size, credential version and key id.
- **Credentials**: AES-256-GCM, keys only in `DB_REGISTRY_ENCRYPTION_KEYS` (separate from the database
  and from the auth key). Each ciphertext is bound to its server id and credential version. Key rotation:
  put a new key first, run *Re-encrypt secrets*, then remove the old key. Credential rotation tests the
  new credentials before replacing the old ones; the server id never changes.
- **SSRF protection**: host name syntax, ports 1024–65535, every resolved address must be public
  (unless `DB_REGISTRY_ALLOW_PRIVATE_HOSTS=true`), optional suffix allow-list `DB_REGISTRY_ALLOWED_HOSTS`.
  Link-local/cloud metadata (169.254.0.0/16, fe80::/10), unspecified, multicast and reserved addresses
  are refused even when private hosts are allowed. IPv4 addresses are preferred when pinning.
  The connection goes to the checked address (closing the DNS-rebinding window) except with
  certificate verification, where the certificate check itself protects the hostname.
- **Connection manager** (`DatabaseConnectionManager`): lazy clients cached per server, endpoint and
  credential version; cap on cached clients with LRU eviction of idle ones; idle cleanup; per-client
  in-flight limit (backpressure); per-server circuit breaker with jittered cooldown; bounded retry with
  exponential backoff and jitter for read-only work only, never for authentication errors; time limits
  with leak warnings; all clients closed on shutdown. Transaction-pooled endpoints get `pgbouncer=true`.
- **Read-only inspection**: a `READ ONLY` transaction reads version, current role and superuser flag,
  privileges, size, recovery state and replication lag, connections, waiting locks, TLS use and the
  Prisma migration history, compared with the control plane's applied migrations
  (MATCHING / BEHIND / AHEAD / DIVERGED / EMPTY / UNMANAGED). Testing never writes and never migrates.
- **Monitoring**: every `DB_HEALTH_CHECK_INTERVAL_MS` (default 60 s), one instance at a time (lease).
  HEALTHY / DEGRADED (≥80% connections, ≥20 waiting locks, ≥500 ms query, ≥60 s replica lag) / OFFLINE.
  Samples kept 14 days. Health changes are written to the platform audit log and the server log.
- **API** (`/platform/databases`, permissions `databases.read` / `databases.manage`; changes need
  step-up and a reason; rate-limited tests): list and totals, providers, detail, test, register, edit,
  check now, rotate credentials, status, re-encrypt. No route returns a password or full connection
  string, and there is no SQL console.

Web: **Super Admin → Infrastructure → Databases** (`web-frontend/src/components/admin/pages/databases.tsx`):
totals, control-plane status, region distribution, table of databases, detail drawer (connection,
health, latency trend, provider notes, history, actions) and the seven-step *Add database* wizard.

## 3. Voroa

The Voroa endpoint (Mumbai; direct port 20535, pooled port 10535, TLS required) can be registered
from the wizard once a password is available. **No password was supplied**, so nothing was connected.
It has not been made the application's own database: that would move production data and needs the
owner's go-ahead (see §6).

Before relying on the pooled port, confirm with Voroa which pooler runs there and in which mode. If it
is transaction pooling, Prisma needs `pgbouncer=true` on that URL (the registry adds it when the pooler
mode is *Transaction*), and migrations must use the direct port.

Use a least-privilege role, not `postgres`, for application traffic, for example:

```sql
CREATE ROLE intellix_app LOGIN PASSWORD '<generated>';
GRANT CONNECT ON DATABASE "<db>" TO intellix_app;
GRANT USAGE ON SCHEMA public TO intellix_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO intellix_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO intellix_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO intellix_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO intellix_app;
-- A separate migration role owns the schema and is used only by `prisma migrate deploy` on the direct port.
```

## 4. Environment

Added to `backend/.env.example`:

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_PROVIDER` | unset | Label for the control-plane database on the dashboard |
| `DB_REGISTRY_ENCRYPTION_KEYS` | unset (adding databases refused) | `id:base64(32 bytes)`, comma-separated, first is active. Generate: `openssl rand -base64 32` |
| `DB_REGISTRY_ALLOWED_HOSTS` | unset | Optional host-suffix allow-list, e.g. `getvoroa.com,neon.tech` |
| `DB_REGISTRY_ALLOW_PRIVATE_HOSTS` | `false` | Allow private/loopback addresses (self-hosted on the same network) |
| `DB_REGISTRY_ALLOW_INSECURE_TLS` | `false` | Allow `DISABLE` TLS mode |
| `DB_REGISTRY_MAX_CLIENTS` | `8` | Cached clients per API instance |
| `DB_REGISTRY_MAX_INFLIGHT` | `4` | Concurrent operations per cached client |
| `DB_REGISTRY_BREAKER_THRESHOLD` / `_COOLDOWN_MS` | `3` / `120000` | Circuit breaker |
| `DB_HEALTH_CHECK_INTERVAL_MS` | `60000` (min 15000) | Monitor interval |
| `DB_HEALTH_MONITOR_ENABLED` | `true` | Set `false` to stop the monitor |
| `DB_IDLE_TIMEOUT_MS` | `30000` | Default idle close for cached clients |

Pool sizes are starting values, not verified provider limits. Keep the global budget in mind:
instances × `DB_REGISTRY_MAX_CLIENTS` × 1 connection for monitoring clients.

## 5. Deploying Phase 1

1. Commit and push, then `infrastructure/deploy/deploy-backend.sh` (it backs up, then runs
   `prisma migrate deploy`; the migration only creates two tables).
2. On the server, add `DB_REGISTRY_ENCRYPTION_KEYS=k1:<openssl rand -base64 32>` to `backend.env`
   and recreate the backend container. Keep a copy of the key outside the server: losing it means
   re-entering every database password.
3. Platform roles are re-synced at start-up; Owner, Super Admin and Auditor get `databases.read`,
   Technical Admin gets `databases.read`, Owner and Super Admin get `databases.manage`.
4. Open Super Admin → Infrastructure → Databases and confirm the control-plane panel is healthy.

Rollback: redeploy the previous commit. The two new tables can stay; nothing else reads them.
To remove them (owner approval only): `backend/prisma/rollbacks/20270113000000_database_registry.down.sql`.
Disable monitoring without a deploy by setting `DB_HEALTH_MONITOR_ENABLED=false`.

## 6. Remaining phases (not started)

| Phase | Scope | Needs |
|---|---|---|
| 2. Alerts | Health-change alerts through email, WhatsApp, webhook and in-app, with thresholds and cooldowns | A platform-admin alert channel (none exists yet) |
| 3. Control/tenant split | Classify every model as global or tenant; remove cross-plane FKs and joins; `TenantPrisma` request-scoped client resolved from the authenticated workspace; `workspace_database_assignments`; workers and schedulers resolve per workspace at run time; maintenance mode per workspace | Largest change; touches ~215 services. Owner approval of the schema split |
| 4. Placement and capacity | Capacity-based placement of new workspaces, manual dedicated assignment, region routing, read-replica and analytics routing | Phase 3 |
| 5. Workspace migration | Manifest, maintenance window, copy, row-count and checksum validation, atomic mapping switch, rollback, history; source never deleted | Phase 3; tested on copies first |
| 6. Multi-database schema rollout | Dry run, canary database, batches, migration lock, failure reports; backups and restore testing through provider APIs | Phase 3 and provider API access |

Switching the application's own database to Voroa is a separate operation: `pg_dump` from the VPS,
restore into Voroa, verify, then change `DATABASE_URL`/`DIRECT_URL` (`directUrl` in `schema.prisma`).
It moves production data, so it is done only with the owner's explicit approval and a tested restore.

## 7. Security notes

- Passwords are write-only in the API, sealed before storage, masked in views and redacted from
  driver errors and audit entries (`sealedSecret` is never logged).
- All administrator changes need MFA, the permission, a recent step-up and a reason, and are written
  to the hash-chained platform audit log.
- Testing and monitoring run inside `READ ONLY` transactions.
- Known limit: Prisma resolves the host again when certificate verification is on; the certificate
  check is the protection in that mode.
- Known limit: `pg_stat_ssl` is hidden by some providers; TLS use is then shown as "not reported".

## 8. Tests

`backend/test/unit/database-registry.spec.ts` (36 tests): URL parsing and building, error scrubbing, SSRF guard
(private ranges, metadata address, DNS rebinding, allow-list, ports), vault (round trip, binding to
server and version, tampering, key rotation, missing and malformed keys), schema comparison, and the
connection manager (client reuse, throwaway clients, no retry on auth errors, retry on unreachable,
circuit breaker, backpressure, LRU eviction). Live tests against real servers, load tests, failover,
migration and restore tests belong to the later phases and are not done.

Also verified on 2026-12-08: a live read-only probe against local PostgreSQL 16 (schema MATCHING,
`CREATE TABLE` rejected inside the probe transaction, no rows written), and the Super Admin page in a
browser against a test database: control-plane panel, wizard, wrong-password message, and refusal of
169.254.169.254. Registering a database end to end through the UI was not done (no usable test
credentials were available to the session).
