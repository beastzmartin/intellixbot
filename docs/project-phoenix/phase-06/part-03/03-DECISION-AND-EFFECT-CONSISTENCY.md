# Transactional Decision & Financial Effect Consistency (`PHX-026`)

## 1. Authoritative Transaction Boundaries

All 4 HR approval surfaces execute state claims, side effects, `HrmsAuditLog`, and `OutboxEvent` persistence inside a **single ACID PostgreSQL transaction** (`this.prisma.$transaction`):

1. **Expense Claims (`HrmsExpensesBenefitsService`)**
   - `createExpenseClaim`, `updatePendingExpenseClaim`, `withdrawExpenseClaim`, `resubmitExpenseClaim`, and `reconcileExpenseApproval` serialize under `pg_advisory_xact_lock(hashtext('hrms_expense:' || workspaceId), hashtext(claimId))`.
   - `reconcileExpenseApproval` claims `status = 'PENDING_APPROVAL'` conditionally via `updateMany`, writing `HrmsAuditService.logInTx` and JSON-stringified deterministic-ID `OutboxEvent` (`deterministicHrEventId`) strictly on the first `count === 1` transition.
   - Approval leaves `payrollRunId = null` (`reimbursementStatus = 'REIMBURSEMENT_PENDING'`). Only `HrmsPayrollRunsService.finalizeRun` transitions consumed `PAYROLL` expenses to `REIMBURSED`.

2. **Loans & Salary Advances (`HrmsExpensesBenefitsService`)**
   - `createLoanOrAdvance`, `withdrawLoanOrAdvance`, and `reconcileLoanApproval` serialize under `pg_advisory_xact_lock(hashtext('hrms_loan:' || workspaceId), hashtext(loanId))`.
   - Approval atomically claims `status = 'PENDING_APPROVAL'` -> `'ACTIVE'` with **`disbursedAt: null`** (`disbursementStatus: 'APPROVED_PENDING_DISBURSEMENT'`) and upserts `N` exact Decimal `HrmsLoanRepayment` rows via `buildLoanSchedule` inside the same transaction.
   - Replay or concurrent callbacks see `loan.status !== 'PENDING_APPROVAL'` and return idempotently with zero duplicate `HrmsLoanRepayment`, `HrmsAuditLog`, or `OutboxEvent` rows; conflicting opposite outcomes fail `409`.

3. **Employee Benefits (`HrmsExpensesBenefitsService`)**
   - `enrollEmployeeBenefit` validates eligibility (`employmentTypes`) before opening TX, creates `PENDING_APPROVAL` enrollment when workflow-governed (or `PENDING_APPROVAL` manual-review queue on `NO_WORKFLOW`), and submits linked approval inside TX (`hrms_benefit:` advisory lock).
   - `reconcileBenefitApproval` transitions `PENDING_APPROVAL` -> `ENROLLED` or `REJECTED` conditionally once; `calculateRun` queries `status: 'ENROLLED'`, guaranteeing unapproved benefit requests never affect payroll deductions or employer costs.

4. **Performance Recommendations (`HrmsPerformanceService`)**
   - `submitRecommendation`, `withdrawRecommendation`, and `reconcileRecommendationApproval` serialize under `pg_advisory_xact_lock(hashtext('hrms_perf_review:' || workspaceId), hashtext(reviewId))`, binding `cycleVersion` and `reviewPayloadHash`.
   - Conditional `updateMany` claims `recommendationStatus = 'PENDING_APPROVAL'` -> `'APPROVED' | 'REJECTED'` once.
   - `PROMOTION`, `TRANSFER`, and `ROLE_CHANGE` with a target designation/department atomically create at most **one** `HrmsEmploymentHistory` record inside the decision TX; `INCREMENT` recommendations record approved metadata (`recommendedIncrementPct`, `recommendedNewCtc`) without mutating `EmployeeCompensation` directly (respecting separate compensation/payroll approval boundaries).

---

## 2. Multi-Stage Workflow Coordination (`IN_REVIEW`)

When a workflow has >1 approval stage:
- Stage 1 approval via `decideLinkedApproval` advances `ApprovalRequest.status` from `PENDING` to **`IN_REVIEW`** (with `finalOutcome: null`).
- Manual `decide*` wrappers return `{ decisionOutcome: 'IN_REVIEW', ... }` while preserving the HR domain entity in `PENDING_APPROVAL` with **zero** repayment schedules, **zero** employment history rows, and **zero** payroll effects until the final stage resolves `APPROVED`.

---

## 3. Schema & Migration Disposition (`§49–§51`)

- **No schema migration required (`NOT_APPLICABLE` for Part 6.3)**: `HrmsExpenseClaim`, `HrmsLoanAdvance`, `HrmsLoanRepayment` (`@@unique([loanId, installmentNumber])`), `HrmsBenefitPlan`, `HrmsEmployeeBenefitEnrollment` (`@@unique([benefitPlanId, employeeId])` with free-string `status`), `HrmsPerformanceReview` (cycle/recommendation columns from existing migrations), `ApprovalRequest` (`@@unique([workspaceId, idempotencyKey])`, `pendingChange`), `HrmsAuditLog`, and `OutboxEvent` already satisfy every transactional and uniqueness constraint required for `PHX-026`.
- `npx prisma validate` exits `0`. Existing records and historical financial ledgers remain untouched.
