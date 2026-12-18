# Phase 06 · Part 01 — 03: Finalization Transaction & Concurrency Evidence

## 1. Authoritative Payroll Run Lifecycle & Locking Model

All state-mutating operations on a payroll run share a PostgreSQL dual-key transactional advisory lock:
```sql
SELECT pg_advisory_xact_lock(hashtext('hrms_payroll_run:' || workspaceId), hashtext(runId));
```
Run creation uses a workspace+period lock (`hrms_payroll_period:<workspaceId>`, `periodKey`), and loan balance adjustments serialize under (`hrms_loan:<workspaceId>`, `loanId`).

| Current State | Operation | Required Permission | Resulting State | Atomic DB & Side Effects | Retry / Concurrency Behavior |
|---|---|---|---|---|---|
| `DRAFT`/`CALCULATED` | `calculateRun` / `addAdjustment` / `resolveItemException` | `hrms.payroll.prepare` | `CALCULATED` | Updates run items & totals under run lock; rejects `APPROVED`/`LOCKED`/`FINALIZED`/`REVERSED`/`CANCELLED` (`409`) | Serializes against `finalizeRun` (`CT-08`) |
| `DRAFT`/`CALCULATED` | `submitForApproval` | `hrms.payroll.prepare` | `PENDING_APPROVAL` | Statutory readiness + zero hard `ERROR` check + status transition under run lock | Rejects invalid states (`409`) |
| `CALCULATED`/`PENDING_APPROVAL` | `approveRun` | `hrms.payroll.approve` | `APPROVED` | Maker-checker check (`requireSeparateApprover`) + transition under run lock | Idempotent if already `APPROVED` (no extra audit) |
| `APPROVED` | `lockRun` | `hrms.payroll.approve` | `LOCKED` | Transition under run lock | Idempotent if already `LOCKED` |
| `APPROVED`/`LOCKED` | `finalizeRun` | `hrms.payroll.approve` | `FINALIZED` | In one TX: run lock, statutory + locked attendance check, immutable items, savepoint-safe payslip creation, atomic claim of expenses/arrears/retro/loan repayments, attendance payroll lock, run hash, in-TX `HrmsAuditLog` + deterministic-ID `OutboxEvent` | Idempotent replay returns committed run with 0 duplicate payslips, 0 duplicate financial settlements, 0 duplicate audit/outbox rows |
| `FINALIZED` (non-`REVERSAL`) | `publishRunPayslips` | `hrms.payroll.prepare` or `approve` | `FINALIZED` (`isPublished=true`) | Under run lock: queries only `isPublished=false`, marks published, logs in-TX audit if count > 0; dispatches `hrms.payslip.published` post-commit only for newly published rows | Idempotent replay returns `publishedCount: 0`, preserves `publishedAt`, emits 0 duplicate notifications/audits |
| `FINALIZED` (non-`REVERSAL`) | `reverseRun` | `hrms.payroll.approve` | Original `REVERSED` + new `REVERSAL` run | Under run lock + loan locks: compensating negative run, restores expenses/arrears/retro/loan repayments/attendance locks; original payslips untouched | Rejects already-reversed (`409 ALREADY_REVERSED`); SoD hardening deferred to Part 6.2 (`PHX-025`) |

---

## 2. Atomic Financial Effect Consumption

Inside `finalizeRun`:
- **Expense Claims**: `updateMany(status='APPROVED', payrollRunId=null -> status='REIMBURSED', payrollRunId=run.id)` followed by ownership count verification (`ownedCount === expIds.length`).
- **Salary Arrears**: `updateMany(status='PENDING_PAYOUT', appliedPayrollRunId=null -> status='APPLIED', appliedPayrollRunId=run.id)` + count check.
- **Retro Adjustments**: `updateMany(status='APPROVED', appliedRunId=null -> status='APPLIED', appliedRunId=run.id)` + count check.
- **Loan Repayments**: Sorted by `id`, conditional claim `updateMany(id, workspaceId, status='SCHEDULED', payrollRunId=null -> status='DEDUCTED', payrollRunId=run.id)`. Only when `claimed.count === 1` does it acquire `acquireLoanLock` and decrement `HrmsLoanAdvance.outstandingBalance`. If another concurrent run already settled any referenced item, the transaction throws `409 PAYROLL_FINANCIAL_ITEMS_ALREADY_CONSUMED` and rolls back atomically.

---

## 3. PostgreSQL 16 Concurrency & Transaction Evidence (`payroll-payslip-identity-part01-postgres.e2e-spec.ts`)

Database: `phoenix_p06_part01_test` (PostgreSQL 16, 88 migrations).

| Test ID | Scenario | Concurrent Operations / Mechanism | Committed Run State | Final Payslips | Financial Effects | Audit / Outbox | Result |
|---|---|---|---|---|---|---|---|
| `CT-01` | Same-run concurrent finalization (`2026-07`, EMP-002) | `Promise.all` of 2 HTTP `POST /finalize` with ₹2,000 loan repayment + ₹1,500 expense claim | `FINALIZED` (identical `snapshotHash`) | `1` | Loan recovered `2000.00` (balance `10000.00`), expense `REIMBURSED` once | `1` audit / `1` outbox | **PASS** |
| `CT-02` | Independent service instances (`2026-06`, EMP-002) | 2 independent `HrmsPayrollRunsService` + 2 separate `PrismaClient` pools calling `finalizeRun` concurrently | `FINALIZED` (identical `snapshotHash`) | `1` | Loan recovered `+2000.00` once (`4000.00` cumulative) | `1` audit / `1` outbox | **PASS** |
| `CT-03A` | Regular + Off-cycle concurrent finalization (`2026-05`, EMP-002) | `Promise.all` finalizing `REGULAR` (₹30,000) & `OFF_CYCLE` (₹4,000) concurrently | Both `FINALIZED` | `2` distinct numbers & run IDs | Independent amounts intact, 0 cross-run overwrite | `1` each | **PASS** |
| `CT-03B` | Shared loan repayment race across 2 concurrent runs (`2026-04`) | Both runs calculated with same ₹2,000 repayment, finalized concurrently | 1 `FINALIZED` (`200`), 1 rolled back (`409`) | `1` | Loan recovered `+2000.00` once (`6000.00` cumulative), 0 double-deduction | `1` / `0` | **PASS** |
| `CT-04` | Finalization & publication response-loss retry (`2026-11`) | Sequential retry of `finalizeRun` & `publishRunPayslips` | `FINALIZED` (unchanged) | `1` (unchanged ID, number, `publishedAt`, hash) | No duplicate settlement | `1` finalize / `1` publish / `1` outbox | **PASS** |
| `CT-05` | Same-issuance collision (`2026-08` PG16 + unit P2002) | Pre-seeded committed payslip on `(runId, empId, runItemId)` + unit forced `P2002(run_item_id)` + `SAVEPOINT` rollback | `FINALIZED` | `1` (original pre-seeded row preserved) | Preserved | `1` | **PASS** |
| `CT-06` | Different-issuance visible-number collision (`2026-08` PG16 + unit P2002) | Unrelated run occupies exact candidate `PS-<runNumber>-EMP-002`; target run finalizes | `FINALIZED` | `2` (unrelated untouched; target got `-<runToken>` suffix) | Unrelated ₹999 & target ₹3,500 both intact | `1` | **PASS** |
| `CT-07` | Concurrent finalization vs publication (`2026-08`, 2 employees) | `Promise.all([finalizeRun, publishRunPayslips])` serialized by run lock | `FINALIZED` | `2` (`0/2` or `2/2` published; never partial `1/2`) | Atomic | Consistent | **PASS** |
| `CT-08` | Concurrent finalization vs input/adjustment mutation (`2026-08`) | `Promise.all([finalizeRun, addAdjustment, calculateRun])` | `FINALIZED` (`1800.00`); mutations `409 PAYROLL_RUN_IMMUTABLE` | `1` (`1800.00`) | Approved total preserved | `1` | **PASS** |
| `CT-09` | Controlled persistence failure mid-finalization + retry (`2026-08`, 2 employees) | Fault injected on item 2 inside PG16 tx -> rollback -> retry | After fault: `APPROVED` (`0` slips, `0` audit/outbox); after retry: `FINALIZED` (`2` slips) | `0` -> `2` | Atomic rollback + clean single commit on retry | `0` -> `1` / `1` | **PASS** |
