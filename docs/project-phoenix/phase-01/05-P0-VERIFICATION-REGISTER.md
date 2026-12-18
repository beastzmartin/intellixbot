# 05 — Critical P0 Findings Verification Register

> **Project**: Intellix.Bot — Project Phoenix Phase 01  
> **Revision Verified**: `fix/bugs-and-misc-improvements` @ `47d2774edf20eac70ac8e0eb294bf5f87c11ed49` (+ uncommitted Phase 02 remediation working tree)  
> **Prior Audited Commit**: `d7f9897` (`10/10` P0 open/partial at that commit)  
> **Current P0 Reality**: **`7/10` P0s remediated in `47d2774+M` (`6` verified by live PostgreSQL 16 HTTP E2E in this session, `1` verified in source/unit); `3/10` Payroll/HRMS P0s (`PHX-024`, `PHX-025`, `PHX-026`) remain OPEN & REPRODUCED LIVE on PostgreSQL 16.**

---

## Summary Table

| ID | Title | Prior (`d7f9897`) | Current (`47d2774+M`) | Live Verification Evidence | Release Blocker? |
|---|---|---|---|---|---|
| **PHX-001** | `duplicateTask` destination list/workspace/project authz | `NOT_FIXED` | **VERIFIED_FIXED** *(uncommitted in working tree; DB check needed before prod)* | `task-684` (`phoenix-tenant-isolation-postgres.e2e-spec.ts`: `6/6` copy/move tests PASS) | Yes until committed, pushed & live legacy rows checked |
| **PHX-002** | Subtask parent-project visibility inheritance (incl. partial selects) | `PARTIALLY_FIXED` | **VERIFIED_FIXED** *(in `47d2774+M`)* | `task-684` (`4/4` depth 1-4 task/comment/attachment/time/list/search tests PASS) | Yes until committed & pushed |
| **PHX-003** | Department data isolation (`taskStats`, tasks, reports) | `NOT_FIXED` | **VERIFIED_FIXED** *(in uncommitted working tree)* | `task-684` (`26/26`) + rebuilt `probe_phoenix.js` (`mgr` `1/0%` unchanged after private task edit; `owner` `2/50%`) | Yes until committed & pushed |
| **PHX-004** | Workload privacy (`PRIVATE`/`RESTRICTED` projects & time) | `NOT_FIXED` | **VERIFIED_FIXED** *(in uncommitted working tree)* | `task-684` (`120m` vs `420m` PASS) + `probe_phoenix.js` (`mgr` `120m / 2h` vs `owner` `420m / 7h`) | Yes until committed & pushed |
| **PHX-012** | Global auth/API throttler window `60` ms vs `60,000` ms | `NOT_FIXED` | **VERIFIED_FIXED** *(unit-verified in `47d2774+M`)* | `app.config.ts:17-19`, `env.validation.ts:60-64` (`1-3600`s -> `* 1000` ms), `app.module.ts:80`; `runtime-and-throttle.spec.ts` PASS (needs CF proxy 429 monitor post-deploy) | Yes until committed & pushed |
| **PHX-020** | Task creation & duplication atomic approval holds | `NOT_FIXED` | **VERIFIED_FIXED** *(with minor post-commit tail `PHX-N02`)* | `task-661` (`task-lifecycle-approvals-postgres.e2e-spec.ts` `18/18` PASS on `task_management_phx06_test`) | Yes until committed & pushed |
| **PHX-021** | Completion evidence / GPS / client approval flag tampering via `updateTask` | `NOT_FIXED` | **VERIFIED_FIXED** *(403 `COMPLETION_RULES_LOCKED`)* | `task-661` (`18/18` PASS); `PHOENIX_06_TASK_LIFECYCLE_RESULTS.md` | Yes until committed & pushed |
| **PHX-024** | Second / off-cycle / post-reversal payroll run `P2002` payslip crash | `NOT_FIXED` | **NOT_FIXED** | **Reproduced LIVE in `probe_phoenix.js`** against `47d2774+M` (`hrms-payroll-runs.service.ts:2037-2038`: Run 2 threw `P2002`) | **CRITICAL BLOCKER (Payroll)** |
| **PHX-025** | Retro payroll adjustments & reversals bypass Maker-Checker SoD | `NOT_FIXED` | **NOT_FIXED** | **Reproduced LIVE in `probe_phoenix.js`** (`PREP_ONLY` user self-approved retro adjustment: `{ status: 'APPROVED', createdById: true, approvedById: true }`) | **CRITICAL BLOCKER (Payroll/Security)** |
| **PHX-026** | Expenses, Loans & Performance bypass `decideLinkedApproval`, swallow submit errors & race | `NOT_FIXED` | **NOT_FIXED** | **Reproduced LIVE in `probe_phoenix.js` & direct read** (`hrms-expenses-benefits.service.ts:374-448, 629-714`; `hrms-performance.service.ts:646-682`) | **CRITICAL BLOCKER (Finance/HRMS)** |

---

## Detailed Forensic Dossiers

### PHX-001 — Task Duplication Destination Authorization
- **Historical Aliases**: `AUD-01`, `HIER-010`, `PHX-001`
- **Current Code Location**: `backend/src/modules/tasks/tasks.service.ts` (copy/move validation via `assertTaskReferencesInWorkspace` + project/list policy checks in uncommitted tree)
- **Verification Status**: `VERIFIED_FIXED` in local working tree (`47d2774 + M`)
- **Business Impact**: Prevents cross-workspace task injection, restricted-project leakage via list ID guessing, and cross-tenant orphan/cascade deletion.
- **Reproduction / E2E Evidence**: `task-684` ran `phoenix-tenant-isolation-postgres.e2e-spec.ts` (`6/6` `PHX-001` tests passed: refuses copy into foreign/private/archived/mismatching list with zero rows left; atomically rolls back if list archived mid-copy; moves whole subtask tree while keeping private branches private).
- **Existing Protection & Remaining Weakness**: Protected by transactionally enforced destination list/project/workspace verification. **Remaining operational risk**: Remediation lives partly in uncommitted working-tree changes; must run pre-deploy read-only SQL check for any legacy cross-workspace `task.task_list_id` rows (`PHOENIX_05` §Before deploying #4) before production rollout.
- **Remediation Owner / Phase**: Backend Core Work Team -> **Phase 0 (Commit/Push & Land Phase 02)**.
- **Release-Blocking Status**: **Blocker until committed, pushed, and deployed cleanly.**

---

### PHX-002 — Parent-Project Visibility Inheritance
- **Historical Aliases**: `HIER-001`, `PHX-002`
- **Current Code Location**: `backend/src/modules/tasks/helpers/task-read-policy.helper.ts`, `readableTaskWhere`, `resolveInheritedHiddenTaskIds`, `tasks.service.ts`
- **Verification Status**: `VERIFIED_FIXED` in local working tree (`47d2774 + M`)
- **Business Impact**: Prevents unauthorized workspace users or scoped managers from reading confidential subtasks nested beneath a private parent task across direct reads, comments, attachments, watchers, links, time entries, search, or presets.
- **Reproduction / E2E Evidence**: `task-684` (`4/4` `PHX-002` tests passed at depth 1-4 across direct reads, comments, attachments, time entries, search, lists, presets; circular/broken chains fail closed with `403`).
- **Remaining Weakness**: Uncommitted working-tree changes; must remain covered by CI PG16 E2E gate (`PHX-034`).
- **Remediation Owner / Phase**: Backend Authz/Tasks -> **Phase 0 (Commit/Push)**.

---

### PHX-003 — Department Data Isolation
- **Historical Aliases**: `HIER-016`, `DEPT-004`, `PHX-003`
- **Current Code Location**: `backend/src/modules/departments/departments.service.ts` (`readableTaskStats` using `readableTaskWhere` & `project.task.groupBy`), `departments.controller.ts`
- **Verification Status**: `VERIFIED_FIXED` in local working tree (`47d2774 + M`)
- **Note on Progression During Session**: At earlier commits, `AnalyticsService` was fixed (`PARTIALLY_FIXED`), while `listDepartments` & `getDepartment` still leaked private task counts & progress %; the uncommitted fix closes the `taskStats` channel completely.
- **Reproduction / E2E Evidence**:
  - `task-684` (`3 visible + 2 hidden` counted as `3` everywhere for restricted admin vs `5` for owner).
  - Live `probe_phoenix.js` (`§12` sibling matrix on rebuilt `dist` + PG16): `mgr` saw `1` task / `1` overdue / `0%` before AND after mutating private task to `DONE` (`420m`), while `owner` saw `2` tasks / `50%` progress.
- **Remediation Owner / Phase**: Backend Analytics/Departments -> **Phase 0 (Commit/Push)**.

---

### PHX-004 — Workload Privacy
- **Historical Aliases**: `HIER-016`, `PHX-004`
- **Current Code Location**: `backend/src/modules/workload/workload.service.ts`
- **Verification Status**: `VERIFIED_FIXED` in local working tree (`47d2774 + M`)
- **Reproduction / E2E Evidence**: `task-684` (`120 visible + 300 hidden = 120` for restricted admin vs `420` for owner) AND `probe_phoenix.js` (`mgr` observed `120m / 2h`, unchanged when private task mutated; `owner` observed `420m / 7h` -> `120m / 2h` after completion).
- **Remediation Owner / Phase**: Backend Workload -> **Phase 0 (Commit/Push)**.

---

### PHX-012 — Global Authentication & API Rate-Limit Window (`60` ms -> `60,000` ms)
- **Historical Aliases**: `AUD-04`, `PHX-012`
- **Current Code Location**: `backend/src/config/app.config.ts:16-20`, `backend/src/config/env.validation.ts:59-69`, `backend/src/app.module.ts:75-84`
- **Verification Status**: `VERIFIED_FIXED` in `47d2774` (`runtime-and-throttle.spec.ts` unit suite passed; source confirms `THROTTLE_TTL` validated `1..3600` seconds and converted via `* 1000` to `ttlMs`, passed to `@nestjs/throttler` v5 `ttl: config.get<number>('app.throttle.ttlMs', 60_000)`).
- **Remaining Weakness**: Needs post-deploy monitoring behind Cloudflare proxy (`429` telemetry on `/auth/*` per `PHOENIX_05` Note #2 — anonymous Cloudflare proxy traffic without `CF-Connecting-IP` trust could share buckets) AND production `.env` verification ensuring `THROTTLE_TTL` is not set to `60000` (which `env.validation.ts` `@Max(3600)` now blocks at startup).
- **Remediation Owner / Phase**: Backend Security / DevOps -> verify prod `.env` prior to deploy (`Phase 0`).

---

### PHX-020 — Task Creation & Duplication Approval Consistency
- **Historical Aliases**: `AUD-02`, `AUD-08`, `HIER-010`, `F1..F13`, `PHX-020`
- **Current Code Location**: `backend/src/modules/tasks/tasks.service.ts:1099-1259` (`writeNewWork`, `duplicateTask`), `backend/src/modules/approvals/services/approval-gate.service.ts`
- **Verification Status**: `VERIFIED_FIXED` for task + subtasks + hold + request + audit atomicity (`task-661`: `18/18` PG16 HTTP E2E tests passed).
- **Remaining Weakness (`PHX-N02`)**: Nested inline `checklists`, `dependencies`, and `recurrenceRule` persistence during `createTask` still run after transaction commit (`tasks.service.ts:1197-1259`). No early release occurs, but a post-commit failure leaves the parent task without those sub-records (`PHOENIX_06` Open Table). Also requires Phase 02 commit/push to land.
- **Remediation Owner / Phase**: Backend Tasks/Approvals -> Commit in **Phase 0**; post-commit sub-items cleanup in **Phase 3 (Core Integrity)**.

---

### PHX-021 — Mandatory Completion Evidence, GPS & Client Sign-Off Protection
- **Historical Aliases**: `F1..F13`, `PHX-021`
- **Current Code Location**: `backend/src/modules/tasks/tasks.service.ts` (`COMPLETION_RULES_LOCKED`), `actionCapabilities.canChangeCompletionRules`
- **Verification Status**: `VERIFIED_FIXED` (`task-661` `18/18` PG16 HTTP E2E tests passed: assignee edit removing proof/GPS/client-approval rejects `403 COMPLETION_RULES_LOCKED` leaving DB unchanged).
- **Remaining Weakness**: Minor UX follow-up to ensure Web/Mobile disable toggle controls cleanly for unauthorized assignees using `actionCapabilities.canChangeCompletionRules`.
- **Remediation Owner / Phase**: Backend Tasks -> **Phase 0 (Commit/Push)**.

---

### PHX-024 — Multiple Legitimate Payroll Runs in the Same Period (`P2002` Crash)
- **Historical Aliases**: `PHX-024`
- **Current Code Location**: `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts:2037-2038` (`finalizeRun`), `backend/prisma/schema.prisma` (`HrmsPayslip @@unique([workspaceId, payslipNumber])`)
- **Verification Status**: **`NOT_FIXED`**
- **Business Impact**: Any customer running a second payroll run within a month (bonus/off-cycle payout, split salaried vs contractor batch, or corrected re-run after reversing a flawed run) suffers an unhandled database crash (`P2002`), blocking payslip generation and disbursements.
- **Live Reproduction Evidence**: `probe_phoenix.js` finalized Run 1 (`PR-202612-001`, status `FINALIZED`) and attempted to finalize Run 2 (`PR-202612-002`, type `OFF_CYCLE`, `periodKey: '2026-12'`) on rebuilt `backend/dist/` + PG16 -> crashed with **`P2002`** inside `tx.hrmsPayslip.upsert()`.
- **Existing Protection**: None on payslip numbering format; single run in a period works.
- **Recommended Fix**: Incorporate run number/sequence (e.g., `PS-${periodKey}-R${runNumber}-${employeeCode}` or unique monotonic suffix) and ensure reversed runs cleanly preserve archived payslip history without colliding on active runs.
- **Remediation Owner / Phase**: HRMS Payroll Engineering -> **Phase 2A (Gate A — Mandatory Before Any Payroll Launch)**.
- **Release-Blocking Status**: **HARD BLOCKER for Payroll & Financial Operations (`NO_GO`).**

---

### PHX-025 — Independent Maker-Checker Approval for Retro Payroll Adjustments & Reversals
- **Historical Aliases**: `PHX-025`
- **Current Code Location**: `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts:2421-2705` (`decideRetroAdjustment`, `reverseRetroAdjustment`, `reverseRun`)
- **Verification Status**: **`NOT_FIXED`**
- **Business Impact**: Enables insider payroll fraud (single payroll clerk granting themselves or confederates retroactive pay adjustments without checker oversight) and unilateral reversal of settled company payroll runs.
- **Live Reproduction Evidence**:
  - `hrms-payroll-runs.service.ts:2434-2439` accepts `[PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_PAYROLL_PREPARE]` with zero `createdById !== actorId` or `targetEmployee.userId !== actorId` checks.
  - `probe_phoenix.js` created a custom role holding ONLY `hrms.view`, `hrms.payroll.view`, `hrms.payroll.prepare`, `hrms.employees.view` (NO `hrms.payroll.approve`), created a retro adjustment as that user, and successfully called `decideRetroAdjustment` as the same user (`{ status: 'APPROVED', createdById: true, approvedById: true }`).
- **Remaining Weakness**: `reverseRun` also finalizes reversals under a single actor without two-person approval (`DEC-FD-02` needed for 1-owner SMB rule vs strict everywhere).
- **Remediation Owner / Phase**: HRMS Payroll Engineering -> **Phase 2A (Gate A)**.
- **Release-Blocking Status**: **HARD BLOCKER for Payroll & Financial Operations (`NO_GO`).**

---

### PHX-026 — HR Financial Decisions, Linked Workflows & Concurrency Races
- **Historical Aliases**: `AUD-03`, `AUD-05`, `AUD-06`, `SEC-007` (partial — only self-approval added on some methods; workflow/concurrency/error bugs left open!), `PHX-026`
- **Current Code Location**: `backend/src/modules/hrms/services/hrms-expenses-benefits.service.ts:348-448, 606-738`; `backend/src/modules/hrms/services/hrms-performance.service.ts:646-689`
- **Verification Status**: **`NOT_FIXED`** *(historically mischaracterized as resolved by `SEC-007` self-approval guard while workflow bypass, silent catch blocks, and stale non-atomic reconciliations remained unpatched!)*
- **Business Impact**: Expense claims and employee loans/advances can skip multi-level approvals (`ApprovalRequest` stays `PENDING`), silently drop workflow submission failures during creation (`catch { // Direct approval fallback }`), and race on concurrent approve/reject calls causing inconsistent status vs generated `HrmsLoanRepayment` debt schedules.
- **Live Reproduction Evidence (`probe_phoenix.js` on rebuilt `backend/dist/` + PG16)**:
  1. Attached a `PENDING` `ApprovalRequest` (`workflow: Expense Chain`) to a created expense claim -> `decideExpenseClaim(..., { decision: 'APPROVED' })` set `expenseStatus: 'APPROVED'` while `linkedApprovalStatusAfter` stayed `'PENDING'`.
  2. Racing `Promise.all([reconcileLoanApproval(loan.id, 'APPROVED'), reconcileLoanApproval(loan.id, 'REJECTED')])`: `raceA` returned `'ACTIVE'` (creating `2` `hrms_loan_repayments` rows) while `raceB` returned `'REJECTED'`, leaving final loan `'ACTIVE'` with an unresolved `PENDING` `ApprovalRequest` (non-atomic pre-transaction read `line 696-699` + overwrite race).
  3. Direct code inspection confirms `catch {}` swallows `approvalEngine.submit` failures at `hrms-expenses-benefits.service.ts:374-376`, `:629-631`, and `hrms-performance.service.ts:646-648`.
- **Remediation Owner / Phase**: HRMS Financial & Approval Engine Team -> **Phase 2A (Gate A)**.
- **Release-Blocking Status**: **HARD BLOCKER for Payroll & Financial Operations (`NO_GO`).**
