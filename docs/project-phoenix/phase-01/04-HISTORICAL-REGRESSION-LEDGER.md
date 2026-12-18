# 04 — Historical Audit Regression Verification Ledger & Sibling-Path Analysis

> **Project**: Intellix.Bot — Project Phoenix Phase 01  
> **Revision Verified**: `fix/bugs-and-misc-improvements` @ `47d2774edf20eac70ac8e0eb294bf5f87c11ed49` (+ uncommitted Phase 02 working tree)  
> **Strict Status Vocabulary**: `VERIFIED_FIXED`, `PARTIALLY_FIXED`, `NOT_FIXED`, `REGRESSED`, `SUPERSEDED`, `SOURCE_ONLY_VERIFIED`, `NOT_REPRODUCIBLE`, `BLOCKED`, `ORIGINAL_SOURCE_UNAVAILABLE`  
> *(Note: Source inspection alone NEVER receives `VERIFIED_FIXED`; only executable runtime tests in this session earn `VERIFIED_FIXED`.)*

---

## 1. Sibling-Path Regression Analysis (§12)

### A. Analytics vs Departments vs Workload (`HIER-016`, `PHX-003`, `PHX-004`)

Constructed synthetic workspace (`probe_phoenix.js` executed live on rebuilt `backend/dist/` + PG16 `task_management_phx06_test`) with: scoped manager `mgr` + employee `emp` + visible `PUBLIC` project (`2h` = `120m` task + `2h` time entry, overdue) + private `PRIVATE` project (`emp` assigned, `mgr` excluded; `5h` = `300m` task + `5h` time entry, overdue).

| Surface / Endpoint | `mgr` Before Private Mutation | `mgr` After Mutating Private Task (`DONE`, `420m`) | `owner` Before -> After | Status |
|---|---|---|---|---|
| `GET /departments/:id/analytics` | `total=1, completed=0, overdue=1` | **`total=1, completed=0, overdue=1`** (0 change) | `2, 0, 2` -> `2, 1, 1` | **`VERIFIED_FIXED`** |
| `GET /workspaces/:wsId/workload` | `taskCount=1, allocatedMinutes=120 (2h)` | **`taskCount=1, allocatedMinutes=120 (2h)`** (0 change) | `2, 420m (7h)` -> `1, 120m (2h)` | **`VERIFIED_FIXED`** |
| `GET /departments/:id/tasks` | `1` task | **`1`** task | `2` -> `2` | **`VERIFIED_FIXED`** |
| `GET /departments/:id/reports` | `total=1, pending=1, overdue=1, rate=0%` | **`total=1, pending=1, overdue=1, rate=0%`** | `2, 0%` -> `2, 50%` | **`VERIFIED_FIXED`** |
| `GET /workspaces/:wsId/departments` (`taskStats`) | `total=1, pending=1, overdue=1, progress=0%` | **`total=1, pending=1, overdue=1, progress=0%`** | `2, 0%` -> `2, 50%` | **`VERIFIED_FIXED`** |
| `GET /departments/:id` (`taskStats`) | `total=1, pending=1, overdue=1, progress=0%` | **`total=1, pending=1, overdue=1, progress=0%`** | `2, 0%` -> `2, 50%` | **`VERIFIED_FIXED`** |

*Plus*: `phoenix-tenant-isolation-postgres.e2e-spec.ts` (`task-684` `26/26` PASS) independently verified `3 visible + 2 hidden = 3` and `120m vs 420m` across all department & workload endpoints.

### B. Task Creation vs Task Duplication

| Control / Gate | Ordinary `createTask` | `duplicateTask` | Observed Evidence (`47d2774+M`) | Status |
|---|---|---|---|---|
| Workspace / project / destination list check | Enforced via `writeNewWork` | Enforced before copy write (`PHX-001`) | `task-684` (`6/6` copy/move PG16 tests PASS) | **`VERIFIED_FIXED`** |
| Completion evidence / GPS / client sign-off lock | Copied / protected | Copied (rules kept, old proof never copied) (`PHX-020`/`021`) | `task-661` (`18/18` PG16 tests PASS) | **`VERIFIED_FIXED`** |
| Creation & Assignment `ApprovalGate` holds | Atomic inside `$transaction` | Atomic inside `$transaction` | `task-661` (`18/18` PASS); post-commit checklists/deps tracked in `PHX-N02` | **`VERIFIED_FIXED`** *(tail `PHX-N02`)* |

---

## 2. Targeted 2026-12-14 Audit (`AUD-01` – `AUD-10`)

Source: `docs/audits/PROJECT_ISSUE_AUDIT_2026_12_14.md` (baseline `d7f9897`).

| ID | Orig Sev | Original Problem | Prior Fix Claim | Current Location | Current Status (`47d2774+M`) | Linked Phoenix ID | Next Action |
|---|---|---|---|---|---|---|---|
| `AUD-01` | HIGH | `duplicateTask` accepted `targetTaskListId` without tenant/project lookup | Unremediated at `d7f9897` | `tasks.service.ts` (duplication validation) | **`VERIFIED_FIXED`** *(uncommitted)* | `PHX-001` | Commit & run prod SQL check |
| `AUD-02` | HIGH | `duplicateTask` bypassed `approvalGate.created`/`assign` | Unremediated at `d7f9897` | `tasks.service.ts` (`writeNewWork`) | **`VERIFIED_FIXED`** *(uncommitted)* | `PHX-020` | Commit `47d2774+M` |
| `AUD-03` | HIGH | HRMS direct expense/loan decisions bypassed linked `ApprovalEngine` request | Mis-marked under `SEC-007` earlier | `hrms-expenses-benefits.service.ts:393-448, 662-714` | **`NOT_FIXED`** *(Reproduced live)* | `PHX-026` | Phase 2A `decideLinkedApproval` |
| `AUD-04` | HIGH | Global throttler `ttl` defaulted to `60` (`60` ms in throttler v5) | Open at `d7f9897` | `app.config.ts:17-19`, `env.validation.ts:60-64`, `app.module.ts:80` | **`VERIFIED_FIXED`** *(unit `runtime-and-throttle` PASS)* | `PHX-012` | Verify prod `.env` + CF IP headers |
| `AUD-05` | HIGH | Expense/loan decision updates non-atomic read-then-update | Open at `d7f9897` | `hrms-expenses-benefits.service.ts:436-448, 696-714` | **`NOT_FIXED`** *(Loan race reproduced live)* | `PHX-026` | Phase 2A conditional CAS write |
| `AUD-06` | MED | Approval submit errors swallowed via `catch {}` fallback | Open at `d7f9897` | `hrms-expenses-benefits.service.ts:374, 629`; `hrms-performance.service.ts:646` | **`NOT_FIXED`** | `PHX-026` | Remove swallowed catches (Phase 2A) |
| `AUD-07` | MED | `RedisService` permanently stops retrying after 3 attempts | Open at `d7f9897` | `core/cache/redis.service.ts:28-33` | **`NOT_FIXED`** | `PHX-032` | Bounded backoff + live Redis test |
| `AUD-08` | MED | `createTask` persisted task/assignments before `approvalGate.created` hold | Open at `d7f9897` | `tasks.service.ts:1099-1237` | **`VERIFIED_FIXED`** *(checklists/deps tail `PHX-N02`)* | `PHX-020` | Commit `47d2774+M`; tx-wrap checklists (`PHX-N02`) |
| `AUD-09` | MED | CI only checked backend unit/build on `backend/**` | Open at `d7f9897` | `.github/workflows/backend-ci.yml:1-56` | **`NOT_FIXED`** | `PHX-034` | Unified PG16/Redis/Web/Mobile CI |
| `AUD-10` | LOW | Stale `PROJECT.md` Phase 0 docs; custom JSON error vs RFC 7807 | Open at `d7f9897` | `http-exception.filter.ts:121-136`, `PROJECT.md` | **`NOT_FIXED`** | `PHX-038` | Reconcile error contract + docs (`FD-08`) |

---

## 3. Organizational Hierarchy & RBAC Audit (`HIER-001` – `HIER-030`)

Source: `docs/audits/organizational-hierarchy/PROMPT0_BASELINE_AND_LEDGER.md`. Verified via `task-684` (`26/26`), `task-685` (`73/73`), `task-661` (`18/18`), `task-697` (`319/319`), `task-698` (`119/119`), and `517e9e4` baseline PG16 suites.

| ID | Summary of Finding | Current Status | Linked PHX ID | Verification Evidence |
|---|---|---|---|---|
| `HIER-001` | Direct-ID task reads & checklist queue bypassed scope/privacy | **`VERIFIED_FIXED`** | `PHX-002`, `023` | `task-684` (`4/4` subtask chain) + `task-661` (`18/18`) |
| `HIER-002` | Activity feed/export leaked private projects & PII / lacked formula guard | **`VERIFIED_FIXED`** | `PHX-008` | `task-684` (`201ms`: reading != export, cells stay text) |
| `HIER-003` | HR document writes & attendance approvals omitted reporting scope | **`VERIFIED_FIXED`** | `PHX-005` | `task-684` (`2/2` HR doc scope + rollback) |
| `HIER-004` | `getModuleDisableImpact` & asset presigned download unrestricted | **`SOURCE_ONLY_VERIFIED`** *(baseline PG passed)* | `—` | `workspaces.controller`, `files.controller` (`hierarchy-baseline` on prior commits) |
| `HIER-005` | Reporting hierarchy strictly 1-hop vs transitive graph | **`VERIFIED_FIXED`** | `—` | `task-685` (`prompt5-hierarchy-graph-transitive.spec.ts` PASS) |
| `HIER-006` | Notification `eventKey` dot/underscore mismatch | **`SOURCE_ONLY_VERIFIED`** | `—` | `notification-engine.service.ts` + prior `prompt3` suites |
| `HIER-007` | Org suspension left active memberships & lacked org cache invalidation | **`VERIFIED_FIXED`** | `PHX-016` | `auth-membership-permissions-postgres` (`22/22`) + `PHX-016` fixes in `47d2774` |
| `HIER-008` | `ORG_INHERITED` granted owner perms / delegation ceiling `actorRank=0` | **`VERIFIED_FIXED`** | `PHX-013` | `task-685` (`module-switch-rbac-hardening` PASS) + `auth-membership` (`22/22`) |
| `HIER-009` | Orphaned Org `Team` vs `PermissionScope.TEAM` | **`SOURCE_ONLY_VERIFIED`** | `—` | `TeamsController` + `AuthorizationService` (covered in `prompt6` prior) |
| `HIER-010` | Task/subtask creation/duplication bypassed `TASK_ASSIGN` & holds | **`VERIFIED_FIXED`** | `PHX-001`, `020` | `task-661` (`18/18`) + `task-684` (`26/26`) |
| `HIER-011`, `HIER-012` | Multi-edge cycle detection & ancestor/org cache eviction | **`VERIFIED_FIXED`** | `PHX-016` | `task-685` (`prompt5-hierarchy-graph-transitive`) + `auth-membership` (`22/22`) |
| `HIER-013` | Socket.IO `SubscriptionService` skipped task/dept scopes | **`SOURCE_ONLY_VERIFIED`** | `—` | Live Redis pub/sub node-to-node unverified without live Redis (`PHX-032`) |
| `HIER-014` | `PRIVATE` project creator discrepancy & `RESTRICTED` asymmetry | **`VERIFIED_FIXED`** | `PHX-019` | `phoenix-scope-postgres` + `task-685` (`phoenix-authz-policy` PASS) |
| `HIER-015` | Automations `ASSIGN_USER`/`ROUND_ROBIN` bypassed project scope | **`PARTIALLY_FIXED`** | `PHX-031` | Runs as rule owner, **but** `PHX-031` active rules still fire when module disabled |
| `HIER-016` | `AnalyticsService`, `DepartmentsService` & `WorkloadService` leaks | **`VERIFIED_FIXED`** | `PHX-003`, `004` | `task-684` + rebuilt `probe_phoenix.js` (`0` leaks across all 6 endpoints) |
| `HIER-017` | Project `customPermissions` bypassed workspace RBAC ceiling | **`SOURCE_ONLY_VERIFIED`** | `—` | `ProjectAccessService` ceiling intersection |
| `HIER-018`–`HIER-022` | Manager cycles, depth `<=64`, private WS listing, People dual-perms, outbox | **`VERIFIED_FIXED`** | `—` | `task-685` + `auth-membership` + `task-684` |
| `HIER-023` | Inbound WhatsApp assistant missing; mobile parity | **`PARTIALLY_FIXED`** | `PHX-029`, `036` | WA assistant implemented (`whatsapp-*` `57/57` on `517e9e4`); WA consent `.slice(-10)` & mobile native remain broken |
| `HIER-024` | Web `route-access.ts` missing route gates | **`PARTIALLY_FIXED`** | `PHX-N03` | Core `route-access` tests PASS (`319/319`), **but** `11` workspace sub-pages still omit explicit prefix |
| `HIER-025` | `TEAM_LEADER` role parity without duplication | **`SOURCE_ONLY_VERIFIED`** | `—` | Covered in prior `prompt6` |
| `HIER-026` | Bulk assign/unassign dedup & primary dept consistency | **`VERIFIED_FIXED`** | `—` | `task-685` (`prompt5` PASS) |
| `HIER-027` | Notification deep links, cache wipe & offline replay reauth | **`VERIFIED_FIXED`** *(unit)* | `—` | Web `319/319`, Mobile `part13`+`more-hub` (`119/119` PASS) |
| `HIER-028`–`HIER-029` | `DevFallbackStore` parity & legacy approval rule inventory | **`SOURCE_ONLY_VERIFIED`** | `—` | `approvals.e2e-spec` (`part08a/08b` stale offline mock failures noted in `PHOENIX_06`) |
| `HIER-030` | Mobile `tsc --noEmit` 6 TS errors | **`VERIFIED_FIXED`** *(Lint FAILS)* | `PHX-038` | `mobile-frontend` `npm run typecheck` **0 errors** (`task-698`), though ESLint fails `4` `import/order` errors |

---

## 4. Module Switch, Security (`SEC-001`–`010`, `MSW-001`–`009`), Attendance (`BUG-01`–`19`), Completion (`F1`–`F13`), Notifications (`N1`–`N15`), Member Lifecycle & NCC

| Historical Group | Original IDs | Reconciliation Summary Against `47d2774+M` | Current Group Verdict | Linked Phoenix IDs |
|---|---|---|---|---|
| **Module Switch & RBAC** (`RBAC_AND_MODULE_SWITCH_AUDIT_REPORT.md`) | `SEC-001`..`SEC-010`, `MSW-001`..`MSW-009` | **`SEC-001..005, 008, 009`** + **`MSW-001..009`** verified in `47d2774+M` (`task-685` `module-switch-rbac-hardening` PASS, `task-684` `26/26`, `320` mobile keys synced). **`SEC-006` / `SEC-007` PARTIAL**: Expense/Loan/Performance self-approval checks exist, **but** `PHX-026` (`decideLinkedApproval` bypass, swallowed errors, concurrent race) remains `NOT_FIXED`. **`SEC-010` (`hrms-recruitment.decideRequisition`)** still lacks state/SoD/linked approval (`PHX-027`). | **`PARTIALLY_FIXED`** | `PHX-026`, `PHX-027` |
| **Attendance Module** (`ATTENDANCE_MODULE_AUDIT.md`) | `BUG-01`..`BUG-19` | **Verified Fixed**: `BUG-01` (`evaluateCoordinates`), `BUG-02` (absent unlogged workday + LOP & payroll period close), `BUG-03` (`runWithEmployeeLock`), `BUG-04` (`/attendance/employees` React hooks), `BUG-05` (`LEAVE_IMPERSONATION_FORBIDDEN`), `BUG-06` (`overtimeRequiresApproval`), `BUG-12` (mobile `hooks.test.ts` PASS in `88/88` Jest), `BUG-16` (QR SVG renderer). **Residual/Partial across `BUG-07..11, 13..15, 17..19`**: grouped in prior report `03` with `PHX-028` (`16` float cols migrated by `20270124000000`, orphan `LocationPoint` sweep open), `PHX-035` (CSV download auth now fixed in Web source), `PHX-036` (Android QR `MISSING_PROPOSED_SDK`). *(Non-enumerated individual `BUG-07..11, 13..15, 17..19` rows require re-reading truncated lines if individual attribution is desired; left grouped to avoid unverified claims.)* | **`PARTIALLY_FIXED`** | `PHX-028`, `PHX-035`, `PHX-036` |
| **Completion Engine 2.0** (`COMPLETION_ENGINE_2_REMEDIATION_REPORT.md`) | `F1`..`F13` | `task-661` (`18/18` PG16 HTTP E2E) + `47d2774+M` close the remaining loopholes (`PHX-020`, `PHX-021`, `PHX-022`, `PHX-023` checklist assignee/team scope). Remaining minor tail: post-commit checklist/dep/recurrence save (`PHX-N02`). | **`VERIFIED_FIXED`** | `PHX-020`..`023`, `N02` |
| **Notifications & Member Lifecycle** (`N1`..`N15`, `P0-1..4`, `P1-1..7`, `P2-1..3`, `NCC P0..P2, X1..X8`) | Notification Engine V2, Member Lifecycle (`DEC-350`), Command Center (`DEC-353`) | **Verified Fixed in DB/Source**: Outbox subscriber coverage (`N1..N14`), TEST-002 real PG (`N15`), seat transactions (`P0-4`), activation phone gate (`P0-1`), consent on existing accounts (`P0-2`), departure cleanup (`P0-3`), wallet pre-hold & `hmacSha256Matches`/`secretsMatch` (`NCC P0-1..4, X1..X8`). **Still Unfixed/Blocked**: Mobile native push (`PHX-036`), universal-link hosting (`BLOCKED`), live WA Meta Cloud delivery (`FD-07`), multi-country `NotificationWebhookService.slice(-8)` (`PHX-029`), `P1-5` (`FD-09`). | **`PARTIALLY_FIXED`** | `PHX-029`, `PHX-036` |
| **Recorded Governance Decisions** | `DEC-132`, `DEC-273`, `DEC-277..369`, Owner Dec 14 | Honored in codebase: `DEC-132` (no unapproved camera native lib -> honest web handoff), `DEC-273` (`20270110000000_remove_automations` blocking careless `migrate deploy` on `task_management_dev`), `DEC-337` (Mobile HRMS self-service held), `DEC-350`/`353`/`367`/`368`/`369` active in source, `DEC-351` (Owner self-proof review allowed), Owner Dec 14 (Client portal per-client approvals + HR onboarding/recurrence/leaver exempt from task approval rules). | **ACTIVE / ENFORCED** | `FD-03`, `FD-04`, `FD-09` |
