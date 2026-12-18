# Authoritative HR Approval Contracts & Object Mapping (`PHX-026`)

## 1. Object-by-Object Approval Matrix

| HR Object Type | Submit Entrypoint | Manual Decision Entrypoint | Withdrawal / Resubmit | Linked Workflow Source | Pending State | Terminal Approved State / Effect |
| --- | --- | --- | --- | --- | --- | --- |
| **Expense Claim** | `HrmsExpensesBenefitsService.createExpenseClaim` (`POST /hrms/payroll/expenses`, My Workplace `/me/hrms/expenses`) | `HrmsExpensesBenefitsService.decideExpenseClaim` (`POST /hrms/payroll/expenses/:claimId/decide`) | `updatePendingExpenseClaim` (`PATCH`), `withdrawExpenseClaim`, `resubmitExpenseClaim` | `ApprovalEngineService.submit` (`entityType: HRMS_EXPENSE_CLAIM`) via `submitLinkedApprovalInTx` | `PENDING_APPROVAL` (0 payout obligation) | `APPROVED` (`reimbursementStatus: REIMBURSEMENT_PENDING`, `payrollRunId: null`; paid only when consumed by payroll or marked paid) |
| **Loan / Salary Advance** | `HrmsExpensesBenefitsService.createLoanOrAdvance` (`POST /hrms/payroll/loans`) | `HrmsExpensesBenefitsService.decideLoanOrAdvance` (`POST /hrms/payroll/loans/:loanId/decide`) | `withdrawLoanOrAdvance` (`POST /loans/:loanId/withdraw`) | `ApprovalEngineService.submit` (`entityType: HRMS_LOAN_ADVANCE`) via `submitLinkedApprovalInTx` | `PENDING_APPROVAL` (0 `HrmsLoanRepayment` rows) | `ACTIVE` (atomic conditional upsert of N `HrmsLoanRepayment` rows; `disbursedAt: null` / `disbursementStatus: APPROVED_PENDING_DISBURSEMENT`) |
| **Benefit Enrollment** | `HrmsExpensesBenefitsService.enrollEmployeeBenefit` (`POST /hrms/payroll/benefits/enrollments`) | `HrmsExpensesBenefitsService.decideBenefitEnrollment` (`POST /hrms/payroll/benefits/enrollments/:enrollmentId/decide`) | Linked request cancelled on rejection/withdraw | `ApprovalEngineService.submit` (`entityType: HRMS_BENEFIT_ENROLLMENT`) via `submitLinkedApprovalInTx` | `PENDING_APPROVAL` (ignored by `calculateRun` where `status = 'ENROLLED'`) | `ENROLLED` (payroll picks up employer/employee deductions on next open run only after approval) |
| **Performance Recommendation** | `HrmsPerformanceService.submitRecommendation` (`POST /hrms/performance/reviews/:reviewId/recommendation`) | `HrmsPerformanceService.decideRecommendation` (`POST /hrms/performance/reviews/:reviewId/recommendation/decide`) | `withdrawRecommendation` (`POST .../recommendation/withdraw`) | `ApprovalEngineService.submit` (`entityType: HRMS_PERFORMANCE_RECOMMENDATION`) via `submitLinkedApprovalInTx` | `PENDING_APPROVAL` (0 employment history rows) | `APPROVED` (max 1 `HrmsEmploymentHistory` row per designation/dept transfer; `INCREMENT` never mutates `EmployeeCompensation`) |

---

## 2. Three Distinct Workflow Resolution Cases (§14)

Implemented in [`submitLinkedApprovalInTx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hr-approval-consistency.ts):

1. **Case A — Matching Workflow Required (`required: true`, `approvalRequestId` present)**: Domain record persists `approvalRequestId` and `PENDING_APPROVAL`. Manual decisions MUST route through `decideLinkedApproval` (`ApprovalEngineService.decide`) unless `NO_WORKFLOW`.
2. **Case B — Documented No-Workflow Workspace (`isDocumentedNoWorkflowError`)**: Recognized **only** for explicit `APPROVALS_DISABLED`, `APPROVAL_NO_MATCHING_WORKFLOW`, or `APPROVAL_NO_MATCHING_RULE`. Preserves documented manual review path (`approvalRequestId: null`, `PENDING_APPROVAL` requiring independent SoD approval) without auto-approving.
3. **Case C — Workflow Adapter / DB Outage / Validation Failure**: Any other error (adapter throw, timeout, DB error, invalid workflow config) rethrows inside the opening `prisma.$transaction`, rolling back the domain record (`0` orphaned pending rows, `0` unintended approvals, `0` outbox events).

---

## 3. Approval-to-Domain Binding Invariants (§13 & §19 & §20)

- **Entity Cross-Check**: [`decideLinkedApproval`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/approvals/services/linked-approval.helper.ts) validates `expectedEntityType` and `expectedEntityId`, and `assertAuthoritativeLinkedApproval` verifies `workspaceId`, `approvalRequestId`, and terminal `ApprovalRequest.status` on both manual paths and outbox callbacks (`HrmsWorkforceCoordinatorService`). Stale `v1` request callbacks after withdrawal + `v2` resubmission fail with `409 LINKED_APPROVAL_MISMATCH`.
- **IdempotencyKey Lost-Response Recovery**: Deterministic submission codes (`deterministicSubmissionCode`) and `ApprovalEngineService` workspace-scoped `idempotencyKey` (`<scope>:<domainId>:cycle<N>`) recover the single existing submission on retry while throwing `409 IDEMPOTENCY_KEY_CONFLICT` on mismatched financial payloads.
- **Reviewed Payload Integrity**: Deterministic SHA-256 payload hashes (`computeExpenseReviewPayloadHash`, `computeLoanReviewPayloadHash`, `computeRecommendationReviewPayloadHash`) prevent approving a stale reviewed amount after a concurrent edit (`409 REVIEWED_PAYLOAD_MISMATCH`).
- **Actor Independence & Scope**: Both initiation and approval re-assert live workspace authority inside PostgreSQL transactions via `HrmsAccessService.lockAndReassertAccess` / `lockAndReassertPayrollAccess` (`AuthorizationService.lockActorAuthority`), enforce person-level `User.id` Maker-Checker SoD (without any `!isOwner` bypass), and enforce affected-employee Conflict of Interest (`403 SELF_APPROVAL_DISALLOWED`) and `resolveVisibleEmployeeIds` departmental/direct-report boundaries.
