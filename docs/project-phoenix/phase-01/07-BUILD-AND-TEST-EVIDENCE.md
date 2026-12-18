# 07 — Build, Test, Verification Environment & Evidence Reuse Matrix

> **Project**: Intellix.Bot — Project Phoenix Phase 01  
> **Active Revision Verified**: `fix/bugs-and-misc-improvements` @ `47d2774edf20eac70ac8e0eb294bf5f87c11ed49` (+ uncommitted Phase 02 remediation files across `49` modified + `4` untracked paths)  
> **PostgreSQL Test Instance**: Embedded PostgreSQL `16.16` on `127.0.0.1:5432` (disposable `*_test` DBs only; `task_management_dev` completely untouched)  
> **Redis Test Status**: Local Redis server NOT running on `127.0.0.1:6379` (cache/pub-sub doubles used; multi-node live Redis invalidation unverified at runtime).

---

## 1. Safety Guardrails Enforced

1. Zero production databases or credentials touched. Every PG16 run targeted disposable `*_test` DBs (`task_management_hierarchy_test`, `task_management_phx05_test`, `task_management_whatsapp_test`, `task_management_phx06_test`).
2. Zero live external notifications, SMS/OTP messages, Google Maps production quotas, or payment webhooks fired (`test` stubs/doubles for external providers).
3. `task_management_dev` kept untouched per `AGENTS.md` §4 & safety rule (contains earlier `DEC-273` automation tables).

---

## 2. Executed Commands — Current Revision (`47d2774 + uncommitted Phase 02 tree`)

These commands ran AFTER concurrent developer commits `c3d0bc7`, `b9b48d1`, `47d2774` and uncommitted working-tree Phase 02 changes:

| Surface | Task / Command | Cwd | Exit | Exact Counts / Outcome | Notes / Failures / Limitations |
|---|---|---|---|---|---|
| **Prisma Schema** | `npx prisma validate` (`task-684`) | `backend/` | `0` | Valid schema (`399` models, `84` migrations) | Applied cleanly to fresh `task_management_phx06_test` via `prisma migrate deploy` |
| **Backend TSC + Nest Build (no exported heap)** | `NODE_OPTIONS="--max-old-space-size=6144" npx tsc --noEmit && npm run build` (`task-696`) | `backend/` | `134` | `tsc --noEmit` **PASS (0 errors)**; `npm run build` (`nest build` child) **OOM (`exit 134` at `2043.8 MB`)** | Unexported `NODE_OPTIONS` did not propagate into `npm run build` child process on 8 GB Mac |
| **Backend Nest Build (exported heap)** | `export NODE_OPTIONS="--max-old-space-size=6144" && npm run build` (`task-800`) | `backend/` | `0` | **PASS** (`nest build`, `1m 32s`) | Fresh `backend/dist/` compiled for `47d2774+M` |
| **Backend PG16 E2E — Tenant Isolation (Phoenix P0/P1)** | `TEST_DATABASE_URL=...task_management_phx06_test npx jest --config ./test/jest-e2e.json test/e2e/phoenix-tenant-isolation-postgres.e2e-spec.ts` (`task-684`) | `backend/` | `0` | **`1/1` suite, `26/26` PASS (`53.969 s`)** | Covers `PHX-001` (6), `PHX-002` (4), `PHX-003` & `PHX-004` (2), `PHX-005` (2), `PHX-006..011`, `PHX-039`, `sections 20 & 22` |
| **Backend PG16 E2E — Task Lifecycle & Approvals** | `task-lifecycle-approvals-postgres.e2e-spec.ts` on `task_management_phx06_test` (`task-661`) | `backend/` | `0` | **`1/1` suite, `18/18` PASS (`60.1 s`)** | Covers `PHX-006`, `PHX-009`, `PHX-020`, `PHX-021`, `PHX-022`, `PHX-023` |
| **Backend PG16 E2E — HRMS Ecosystem** | `hrms-ecosystem-postgres.e2e-spec.ts` isolated on `task_management_phx06_test` (`task-845`) | `backend/` | `0` | **`1/1` suite, `4/4` PASS (`29.249 s`)** | Earlier shared-DB run timed out (`120s`) due to lock contention; isolated run passed cleanly |
| **Backend Modified Unit Specs** | `jest` matching `phoenix-authz-policy`, `location-intelligence-google`, `hrms`, `module-switch-rbac-hardening`, `prompt5-hierarchy-graph-transitive` (`task-685`) | `backend/` | `0` | **`5/5` suites, `73/73` PASS (`17.757 s`)** | Mocked Prisma/Redis unit verification |
| **Backend Live Diagnostic Probe** | `NODE_PATH=./node_modules NODE_OPTIONS="--max-old-space-size=6144" node .../scratch/probe_phoenix.js` (against rebuilt `dist` & `task_management_phx06_test`) | `backend/` | `0` | **Sibling matrix PASS (0 leaks); P0s `PHX-024`, `PHX-025`, `PHX-026` CONFIRMED OPEN** | `mgr` saw `1/120m/0%` unchanged across Analytics/Workload/Departments; Run 2 `P2002`; retro self-approve `APPROVED`; expense bypassed pending req; loan race `ACTIVE`+2 repayments vs `REJECTED` |
| **Web TSC (`node_modules` directly)** | `./node_modules/.bin/tsc --noEmit` (`task-697`) | `web-frontend/` | `2` | **FAIL: `8` errors across `4` files** | `6` errors in stale `.next-location-qa/types`, `.next-notif-qa/types`, `private/tmp/...`; `2` errors in `open-next.config.ts` (missing `@opennextjs/cloudflare`); **`0` errors in `src/`** |
| **Web Unit Suite** | `npm test` (`task-697`) | `web-frontend/` | `0` | **`71/71` suites, `319/319` PASS (`0` skipped, `5.719 s`)** | Node `--experimental-strip-types --test` |
| **Mobile Drift, TSC & Targeted Jest** | `npm run check:permissions-drift && npm run typecheck && npx jest tests/unit/part13-attendance tests/unit/more-hub tests/unit/capabilities.test.ts --maxWorkers=2` (`task-698`) | `mobile-frontend/` | `0` | **`320/320` permissions OK; `tsc` 0 errors; `8/8` suites, `119/119` PASS (`6.762 s`)** | Covers edited capability & activity modules cleanly |

---

## 3. Earlier Session Runs (Executed on `517e9e4` Before `47d2774+M` Edits)

Retained for completeness with explicit staleness markers per §19 Evidence Reuse Rules:

| Surface | Command | Outcome | Superseding / Applicability Note |
|---|---|---|---|
| **Backend Integration** | `npm run test:integration` | `7/7` suites (`33/33` PASS) | **Needs re-run** on `47d2774+M` before release (`services` changed) |
| **Backend PG16 E2E (`517e9e4`)** | `phoenix-scope-postgres` (`4/4`), `auth-membership-permissions-postgres` (`22/22`), `whatsapp-inbound-worker-postgres` (`29/29`), `whatsapp-workspace-postgres` (`28/28`) | ALL PASS on `517e9e4` | Shared authz/task/whatsapp-free files touched in `47d2774+M`; re-run recommended in unified Phase 2 PG gate |
| **Web Next Script Commands** | `npm run typecheck`, `npm run build:next` | **FAIL (`exit 1`)** | Installed `node_modules` has `next 14.2.35` vs `package.json` `^16.5.1` (`next typegen` missing; `build:next` compiles Next bundle then fails typegen/stale `.next-*` dirs) — **STILL UNRESOLVED** |
| **Mobile Full Unit, Lint, Build, Native Parse** | `check:api-drift` (PASS); `npx jest tests/unit --maxWorkers=2` (`88/88`, `1,361/1,361` PASS, `12` skipped env-gated); `npm run lint` (**FAIL**: `892` problems — `4` `import/order` errors in `TaskDetailScreen.tsx:14-15` & `attendance-security.test.ts:4`, `888` warnings); `swiftc -parse` (PASS); `node -c plugins/withAtmpNative.js` (PASS); `vite build` (PASS `2,604` modules) | Mixed (`eslint` failed) | `eslint` errors remain **UNRESOLVED** (`TaskDetailScreen.tsx`, `attendance-security.test.ts`) unless touched post-`task-349`; zero Android APK / iOS IPA / physical device verification executed (**BLOCKED `PHX-036`**) |

---

## 4. Infrastructure & Verification Prerequisites Unavailable Here

- **Redis Server**: Not running locally; pub/sub cross-process invalidation & Redis reconnection recovery (`PHX-032`) could only be verified via unit mocks and source inspection.
- **Mobile Native Toolchains / Devices**: `ios/` lacks generated `Podfile` / `.xcodeproj` (`expo prebuild` not run), no physical Android/iOS device tests executed, `@react-native-firebase/messaging` & ML Kit barcode dependencies remain `PROPOSED` (`AGENTS.md` §3).
- **OTP SMS Provider**: Official vendor documentation `STATUS: BLOCKED` (`AGENTS.md` §1.4).
- **Live Browser Playwright Run on `47d2774+M`**: Historical Playwright walkthroughs ran on `DEC-353`/`MSW`; no signed-in browser run executed on `47d2774+M` during Phase 01.

---

## 5. Evidence Reuse Rules & Mandatory Payroll-Change Scenario (§19)

### Core Reuse Invariant
A prior passing test result is **INVALIDATED** if ANY of the following changed since the test commit:
1. The service/controller/helper directly under test;
2. A shared upstream guard, scope resolver, DB migration, DTO pipe, or error filter imported by that flow;
3. `prisma/schema.prisma`, environment schema (`env.validation.ts`), or notification/outbox dispatcher;
4. Frontend `api/client.ts` or permission constants (`permissions.constant.ts`) if client tests depend on them.

### Mandatory Scenario: Candidate B Modifies Only Payroll (`hrms-payroll-runs` / `payroll-calculator`) vs Candidate A

If Candidate B edits **only** HRMS Payroll implementation (`hrms-payroll-runs.service.ts`, `payroll-calculator.ts`, `hrms-payroll.dto.ts`, or a payroll migration fixing `PHX-024`/`PHX-025`/`PHX-026`):

| Evidence Category from Candidate A | Re-execution Required? | Rationale |
|---|---|---|
| **`hrms-payroll.spec.ts`, `hrms-ecosystem-postgres.e2e-spec.ts`, payroll unit/E2E suites** | **MUST RE-RUN (Invalidated)** | Directly affected payroll services/migrations modified |
| **`Attendance` -> Payroll ingestion (`attendance-hrms-security-postgres`, `HrmsAttendancePeriodService`) & `MyWorkplace` payslip reads** | **MUST RE-RUN (Invalidated)** | Consume finalized `HrmsPayrollRun` / `HrmsPayslip` contracts & period locking directly |
| **`Approvals` (`ApprovalEngineService` / `decideLinkedApproval`) & `HrmsAccessService` tests** | **MUST RE-RUN IF SHARED GUARDS OR `ApprovalRequest` HOOKS CHANGE** | Payroll expenses/loans/retro integration touches linked approval transitions & SoD rules; even unchanged helpers need contract tests verifying payroll invokes them correctly |
| **Notification Outbox / Dispatch tests (`hrms.payslip.published`, `payroll.*`)** | **MUST RE-RUN TARGETED PAYROLL EVENT TESTS** | Ensures payslip publication still emits `hrms.payslip.published` after `PHX-024` numbering fix |
| **Core Web Work Management (`tasks`, `projects`, `departments`, `workload`, `phoenix-tenant-isolation-postgres`)** | **APPLICABLE / SAFE TO REUSE** *(provided no shared schema, `AuthorizationService`, `AppModule`, or `TasksService` edits occurred)* | Strictly isolated domain with zero dependency on `hrms-payroll-runs.service.ts` |
| **Mobile Navigation / Offline Queue / Attendance GPS Unit Tests** | **APPLICABLE / SAFE TO REUSE** *(provided `openapi.json` / `HrmsPayslip` DTO didn't break mobile generated types)* | Run `check:api-drift` if payroll response/DTO schema changed; otherwise unaffected |

> **Golden Rule**: NEVER reuse passing `phoenix-tenant-isolation` or `hrms-ecosystem` results across unpushed dirty-tree edits — run full backend PG16 E2E on the exact pushed release commit SHA before `deploy-backend.sh` runs.
