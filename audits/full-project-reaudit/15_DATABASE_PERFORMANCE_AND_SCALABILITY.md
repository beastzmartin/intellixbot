# 15 — Database, Performance and Scalability

> **Audit Scope**: PostgreSQL + Prisma schema (`398` models, `11,346` lines), `83` migration directories, cascade delete rules, missing indexes, float vs Decimal precision, Redis connection lifecycle, throttling configuration, single-host concurrency/IO bottlenecks, and growth-scenario estimates (`§22`–`§23`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-011`, `PHX-012`, `PHX-024`, `PHX-028`, `PHX-031`, `PHX-032`, `PHX-033`, `PHX-034`.

---

## 1. Schema & Migration Health Overview

- **Schema Validation**: `npx prisma validate` executed cleanly (`exit 0`).
- **Schema Scale**: `backend/prisma/schema.prisma` contains **`398` models** (`11,346` lines) backed by **`83` migration directories** (up from `78` documented in historical `.ai/` notes).
- **Schema Integrity Defects**: Four distinct database-level issues affect data safety, payroll execution, arithmetic precision, and query scalability under load (`PHX-024`, `PHX-028`, `PHX-031`, `PHX-033`).

---

## 2. Detailed Database Findings

### PHX-033 — Unsafe `onDelete: Cascade` on financial/audit tables & `787` foreign-key `*Id` columns lacking leading indexes
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Database Schema & Indexing (`backend/prisma/schema.prisma`)
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/prisma/schema.prisma`
- **Exact line numbers**: Across `398` model definitions (`11,346` lines verified)
- **Relevant function or component**: Foreign-key relations and `@@index` declarations
- **Root cause**:
  1. **Dangerous Cascade Deletions**: Financial ledger, payroll, loan repayment, and compliance audit tables — specifically `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`, `HrmsAuditLog`, and `ApprovalAuditLog` — use `onDelete: Cascade` from `Workspace` or `Employee`.
  2. **Missing FK Indexes**: Static schema scan reveals **`787` foreign-key `*Id` columns** without a leading `@@index` or `@@unique` index (notably high-frequency lookup keys such as `Task.{workspaceId,projectId,statusId}`, `ProjectMember.userId`, and `WorkspaceMembership.roleId`).
- **Current behavior**:
  1. Hard-deleting a parent `Workspace` or `Employee` silently cascades in PostgreSQL and destroys statutory payroll history, payslips, AI credit entries, and audit trails.
  2. Frequent JOINs, user membership lookups (`ProjectMember.userId`), role lookups (`WorkspaceMembership.roleId`), and kanban board queries (`Task(workspaceId, projectId, statusId)`) degrade toward sequential scans as tables grow into hundreds of thousands or millions of rows.
- **Expected behavior**:
  1. Financial, payroll, AI billing, and immutable audit models must enforce `onDelete: Restrict` so PostgreSQL refuses physical deletion of referenced parents, mandating soft deletion (`deletedAt`/`status`) everywhere.
  2. Add composite tenant-leading `@@index([workspaceId, ...])` and parent-delete/reverse-FK `@@index([userId])`, `@@index([roleId])` definitions via non-blocking `CREATE INDEX CONCURRENTLY` migrations.
- **Affected roles**: All tenants as row volume grows; Finance/Audit/Owners in case of accidental deletes.
- **Required conditions**: Data growth toward multi-tenant scale, or any physical delete executed against `Workspace`/`Employee`.
- **Business impact**: Severe query latency degradation on core Kanban boards and dashboards; catastrophic irrecoverable loss of financial and audit history upon accidental record deletion.
- **Security impact**: Audit-trail destruction risk & performance-degradation DoS under load.
- **Founder explanation**: First, deleting an employee or company row is wired in the database to wipe out all their historical payslips, AI billing logs, and audit logs. Second, 787 lookup columns (including core task boards and user-membership tables) lack database indexes—so searches slow down drastically as customer data grows.
- **Safe local verification procedure**: Run static inspection of `schema.prisma` for `onDelete: Cascade` on payroll/audit models and compare `*Id` fields against declared `@@index`/`@@unique`; run `EXPLAIN ANALYZE` on synthetic 100k-row `Task` and `LocationPoint` tables locally.
- **Recommended fix** *(Design guidance only — do not run now)*:
  - Replace `onDelete: Cascade` -> `onDelete: Restrict` on `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, `AiCreditEntry`, `HrmsAuditLog`, `ApprovalAuditLog`.
  - Prioritize adding composite indexes starting with hot paths (`Task(workspaceId, projectId, statusId)`, `ProjectMember(userId, projectId)`, `WorkspaceMembership(roleId)`, `LocationPoint(workspaceId, recordedAt)`) via online `CONCURRENTLY` index creation.
- **Regression tests required**: Schema integrity check script in CI verifying zero `onDelete: Cascade` on financial/audit tables and verifying presence of required composite indexes on `Task`, `ProjectMember`, `WorkspaceMembership`, `LocationPoint`.
- **Dependencies**: Must uphold `AGENTS.md` §4 rule preserving all live data (`prisma migrate deploy` only, zero data loss).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source.

---

### PHX-032 — Redis permanently gives up reconnecting after 3 retries in production (`AUD-07`)
- **Severity**: P1 (High)
- **Evidence confidence**: Confirmed in source
- **Module**: Redis Infrastructure (`RedisService`)
- **Affected platform**: Backend / Caching / Queues / Rate Limiting
- **Exact file path**: `backend/src/common/redis/redis.service.ts` (service `redis.service.ts`)
- **Exact line numbers**: `28-33`
- **Relevant function or component**: `RedisService` `retryStrategy`
- **Root cause**: `retryStrategy` returns `null` after only `3` failed reconnection attempts in production.
- **Current behavior**: During a brief Redis restart, VPS update, or network blip lasting more than a few seconds, the running NestJS server permanently drops its Redis client until an operator manually restarts the backend container, degrading permission caching, locks, rate limits, and pub/sub coordination.
- **Expected behavior**: Bounded exponential backoff (e.g., `Math.min(times * 250, 5000)` ms) that keeps retrying indefinitely (while marking `/health/ready` degraded/down cleanly until reconnected).
- **Affected roles**: All tenants platform-wide during transient Redis blips.
- **Required conditions**: Redis restarts or temporarily drops connection for >3 fast retry cycles.
- **Business impact**: Silent cache divergence across workers, failure of Redis-backed throttling/pub-sub/locks until manual service restart.
- **Security impact**: Availability degradation; stale authorization cache or weakened rate-limit coordination.
- **Founder explanation**: If the Redis cache server restarts for just a few seconds, the backend gives up trying to reconnect after 3 tries and stays disconnected until someone manually restarts the backend.
- **Safe local verification procedure**: Unit test `RedisService`'s `retryStrategy(4)` and `retryStrategy(100)` return values in Jest and assert a bounded non-null backoff delay.
- **Recommended fix**: Return `Math.min(times * 200, 5000)` from `retryStrategy` (never `null`), wire reconnection event logging, and track Redis connection readiness in `HealthController` `/health/ready`.
- **Regression tests required**: Unit test validating `retryStrategy(1..50)` returns positive bounded delays without terminating reconnection.
- **Dependencies**: Coordinates with `PHX-034` (`HealthController` readiness checks).
- **Previously reported**: Yes (`AUD-07` in Historical Audits).
- **Current verification status**: `NOT FIXED`.

---

## 3. Infrastructure & Application Bottlenecks

- **60 Millisecond Throttle Collapse (`PHX-012`, P0)**: `app.config.ts:17`, `app.module.ts:79`, `env.validation.ts:60`, and `.env.example:18` treat `@nestjs/throttler` v5 `ttl` as seconds (`60`) when `@nestjs/throttler@^5.1.2` requires **milliseconds** (`60000`). Rate-limit buckets reset every **0.06 seconds**, leaving brute-force auth, expensive analytics reports, search queries, and AI calls functionally unthrottled under concurrency.
- **Payslip `P2002` Collision (`PHX-024`, P0)**: `HrmsPayslip @@unique([workspaceId, payslipNumber])` collides on re-runs/off-cycle runs (`PS-${periodKey}-${employeeCode}`).
- **Precision Drift Columns (`PHX-028`, P2 & `PHX-031`, P2)**: `16` Attendance/HRMS `Float` columns plus `::float8` in `ai-billing.service.ts:813`.

---

## 4. Scalability Assessment Across Growth Scenarios (§23)

*Methodology Note: All throughput and saturation characteristics below are **architectural estimates** grounded in static inspection of `backend/compose.yaml`, `schema.prisma`, `redis.service.ts`, and `app.config.ts` — **no production benchmarks or synthetic load tests were executed during this read-only audit.***

| Scenario | Primary Architectural Failure Point (Estimated) | Root Evidence in Codebase |
|---|---|---|
| **100 Orgs / ~1k Users** | Unthrottled heavy report/AI bursts + occasional `LocationPoint`/payroll lock waits if Redis restarts | `PHX-012` (60ms TTL), `PHX-032` (Redis 3-retry quit), single VPS host (`backend/compose.yaml`) |
| **500 Orgs / ~10k Users** | Kanban/workload/report queries degrade as `Task`/`LocationPoint`/`ProjectMember` lack composite leading FK indexes; Socket.IO & in-process cron workers share single API process | `PHX-033` (`787` missing FK indexes), single-container deployment in `deploy-backend.sh` |
| **1,000–10,000 Orgs / 10k Concurrent / 100k Employees / Millions of Rows** | PostgreSQL CPU/IOPS exhaustion on unindexed task/attendance scans & single-instance PG bottleneck; single-node NestJS process memory/event-loop saturation across API + HTTP + WebSocket + background interval loops | `PHX-033`, `PHX-034` (API+DB+Redis+workers co-located on 1 VPS without read replicas, pgBouncer, or dedicated worker tier) |

### Required Load Tests Before High-Scale Enterprise Onboarding
1. **Indexed vs Unindexed Read Stress**: `k6`/`Artillery` read benchmark simulating 10k concurrent workspace board, global search, and workload requests against a seeded PostgreSQL instance containing 2M `Task` rows and 5M `LocationPoint` rows.
2. **Batch Write Contention**: Concurrent check-in burst (5,000 employees clocking in at 09:00 AM across shifts) validating `runWithEmployeeLock`, PostgreSQL connection pool exhaustion limits, and Redis cache failover recovery (`PHX-032`).
3. **Payroll Batch Finalization**: Timing + memory profile of `HrmsPayrollRunsService.finalizeRun` over 10,000 employees per run.
