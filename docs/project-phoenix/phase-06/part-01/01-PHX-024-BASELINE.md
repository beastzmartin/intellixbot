# Phase 06 · Part 01 — 01: `PHX-024` Baseline & Confirmed Reproduction

**Date:** 2026-12-16  
**Branch:** `fix/bugs-and-misc-improvements`  
**Base Commit:** `2401b668e0d5ab87bdb42fe768022da41224a278` (+ preserved uncommitted Phase 02–05 & Groq Parts 01–02 working tree)  
**Canonical Finding:** `PHX-024` (`P0`, HRMS Payroll — Backend / PostgreSQL)  
**Origin:** Original Prompt 08 (payroll reruns) & Original Prompt 51 (distinct payslips for legitimate runs in same month)

---

## 1. Confirmed Root Cause

1. **Primary Defect (`hrms-payroll-runs.service.ts:2046`):**
   `HrmsPayrollRunsService.finalizeRun` previously constructed the visible payslip number using only the business period and mutable employee code:
   ```ts
   const payslipNumber = `PS-${run.periodKey.replace('-', '')}-${item.employee.employeeCode}`;
   ```
   Because `HrmsPayslip` enforces `@@unique([workspaceId, payslipNumber])`, finalizing any second legitimate run for the same employee in the same month (e.g., an `OFF_CYCLE` bonus run or a post-reversal replacement run) executed `tx.hrmsPayslip.upsert({ where: { runItemId: item.id }, create: { payslipNumber, ... }, update: {} })` and crashed with PostgreSQL `23505` / Prisma `P2002` on `(workspace_id, payslip_number)`.
2. **Missing Issuance Uniqueness Constraint on `HrmsPayslip` (`backend/prisma/schema.prisma`):**
   `hrms_payslips` had `UNIQUE(run_item_id)` and `UNIQUE(workspace_id, payslip_number)`, plus a non-unique index `(workspace_id, employee_id, period_key)`, but lacked a direct database unique constraint enforcing the canonical issuance identity `(workspace_id, payroll_run_id, employee_id)`.
3. **Duplicate Finalization & Publication Side Effects on Retry:**
   - `finalizeRun` returned early inside `$transaction` when `run.status === 'FINALIZED'`, but still unconditionally executed `this.audit.log({ action: 'PAYROLL_RUN_FINALIZED' })` and `this.outbox.recordEvent({ eventType: 'hrms.payroll.finalized' })` post-transaction on every retry.
   - `publishRunPayslips` fetched all payslips for `run.id` (including already-published rows) after `updateMany({ isPublished: false })` and re-dispatched `hrms.payslip.published` notifications and `PAYSLIPS_PUBLISHED` audit rows on every retry, with no run lock against `finalizeRun` / `reverseRun`.
4. **Concurrency & Financial Consumption Gaps:**
   - `createRun` locked on `workspaceId:periodKey:legalEntityId`, allowing concurrent cross-entity creations in the same period to race on workspace-wide `seqCount` / `runNumber`.
   - `calculateRun`, `addAdjustment`, `resolveItemException`, `submitForApproval`, `approveRun`, `lockRun`, and `publishRunPayslips` did not share the run-level lock with `finalizeRun`, permitting mutation/publication races.
   - `finalizeRun` settled `HrmsLoanRepayment` with a non-conditional `update({ where: { id } })` without locking `HrmsLoanAdvance`, and marked `HrmsExpenseClaim` / `HrmsPayrollArrear` / `HrmsPayrollRetroAdjustment` via `updateMany` without verifying full ownership count, permitting double financial effects across concurrent runs.
5. **Reversed-Run Aggregation & Export Scope Defects:**
   - `HrmsPayrollPdfService.generateSalaryStatementPdf` summed face values of all payslips including reversed runs.
   - `HrmsPayrollRunsService.calculateRun` (`ytdPriorItems`), `HrmsWorkforceIntegrationService` (`priorYtd`), and `HrmsAnalyticsService.getDashboard` filtered `status: 'FINALIZED', reversedByRunId: null` without excluding `runType: 'REVERSAL'`, double-negating reversed runs (`-25,000` included while `+25,000` `REVERSED` run excluded).
   - `HrmsPayrollRunsService.getRunReport` and `exportBankTransferAdvice` omitted `resolveVisibleEmployeeIds` scope filtering for non-`ALL` payroll scopes.

---

## 2. Live Pre-Fix Reproduction Evidence (Isolated PG16 `phoenix_p06_part01_test`)

Executed against the unmodified `HrmsPayrollRunsService` on `2026-12-16` using synthetic Workspace A, Employee `EMP-001`, Period `2026-11`:

| Step | Operation | Observed Baseline Result (Pre-Fix) |
|---|---|---|
| 1 | Regular Run `PR-202611-01` (net `₹25,000.00`) -> Finalize | `FINALIZED`; issued `PS-202611-EMP-001` |
| 2 | Retry `finalizeRun(PR-202611-01)` | `finalizeAudits = 2`, `finalizeOutbox = 2` (**DUPLICATE SIDE EFFECTS**) |
| 3 | `publishRunPayslips(PR-202611-01)` called twice | `pub1 = 1`, `pub2 = 0`, `notificationCount = 2` (**DUPLICATE NOTIFICATION**) |
| 4 | Off-Cycle Run `OC-202611-02` (net `₹5,000.00`) -> Finalize | **CRASHED**: `PrismaClientKnownRequestError P2002` on `HrmsPayslip(workspace_id, payslip_number)`; run stuck `APPROVED` |
| 5 | Reversal `REV-PR-202611-01` (`-₹25,000.00`) + Replacement `PR-202611-04` (`₹26,000.00`) -> Finalize | **CRASHED**: `PrismaClientKnownRequestError P2002` on `HrmsPayslip(workspace_id, payslip_number)`; run stuck `APPROVED` |

---

## 3. Existing Payroll Entity Ownership & Constraints Inventory

| Model | Primary ID | Workspace Ownership | Run / Employee Relationship | Existing Unique Constraints |
|---|---|---|---|---|
| `HrmsPayrollRun` | `id` (UUID) | `workspaceId` | `items[]`, `payslips[]`, `reversesRunId`, `correctsRunId`, `reversedByRunId` | `@@unique([workspaceId, runNumber])`, `@@unique([workspaceId, idempotencyKey])` |
| `HrmsPayrollRunItem` | `id` (UUID) | `workspaceId` | `payrollRunId`, `employeeId`, `payslip?` | `@@unique([payrollRunId, employeeId])` |
| `HrmsPayslip` | `id` (UUID) | `workspaceId` | `payrollRunId`, `runItemId` (`@unique`), `employeeId` | `runItemId @unique`, `@@unique([workspaceId, payslipNumber])` (+ added `@@unique([workspaceId, payrollRunId, employeeId])`) |
| `HrmsPayslipAccessLog` | `id` (UUID) | `workspaceId` | `payslipId?` (`SetNull`), `employeeId`, `actorId` | Index on `(workspaceId, employeeId, createdAt)` & `(payslipId, createdAt)` |
| `HrmsAttendancePeriod` / `HrmsAttendancePeriodSnapshot` | `id` (UUID) | `workspaceId` | `periodId`, `version`, `employeeId` | `@@unique([workspaceId, periodKey])`, `@@unique([periodId, version, employeeId])` |
| `HrmsExpenseClaim` / `HrmsPayrollArrear` / `HrmsPayrollRetroAdjustment` / `HrmsLoanRepayment` | `id` (UUID) | `workspaceId` | `payrollRunId` / `appliedPayrollRunId` / `appliedRunId`, `employeeId` | `claimNumber`, `(revisionId, periodKey)`, `(workspaceId, idempotencyKey)`, `(loanId, installmentNumber)` |

---

## 4. Actual Affected Source Files

- `backend/prisma/schema.prisma`
- `backend/prisma/migrations/20270129000000_phx024_payslip_issuance_identity/migration.sql`
- `backend/prisma/rollbacks/20270129000000_phx024_payslip_issuance_identity.down.sql`
- `backend/src/modules/hrms/domain/payroll-payslip-identity.ts` (new pure helper)
- `backend/src/modules/hrms/services/hrms-payroll-runs.service.ts`
- `backend/src/modules/hrms/services/hrms-audit.service.ts`
- `backend/src/modules/hrms/services/hrms-payroll-pdf.service.ts`
- `backend/src/modules/hrms/services/my-workplace.service.ts`
- `backend/src/modules/hrms/services/hrms-self-service.service.ts`
- `backend/src/modules/hrms/services/hrms-workforce-integration.service.ts`
- `backend/src/modules/hrms/services/hrms-analytics.service.ts`
- `backend/src/modules/hrms/controllers/hrms-payroll.controller.ts`
- `web-frontend/src/lib/api/hrms-payroll.api.ts`
- `web-frontend/src/app/hrms/payroll/payslips/page.tsx`
- `web-frontend/src/app/hrms/payroll/runs/page.tsx`
- `web-frontend/src/components/workplace/MyWorkplacePayBenefitsPanel.tsx`
- `web-frontend/src/app/hrms/me/page.tsx`
