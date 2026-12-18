# Concurrency, Fault-Injection, Security & End-to-End Reconciliation Evidence (`PHX-026`)

## 1. Concurrency & Fault-Injection Matrix (`CT-01..12` & `FAIL-01..08`)

Executed in [`hr-approval-consistency-part03-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/hr-approval-consistency-part03-postgres.e2e-spec.ts) against PostgreSQL 16 (`phoenix_p06_part01_test`):

| Coverage IDs | Scenario | Observed Result |
| --- | --- | --- |
| `CT-01`, `CT-02` | Parallel duplicate manual approve + dual-instance outbox callback replay (`prisma2` secondary client) on expenses and loans | Exactly 1 approval transition, 1 `HrmsAuditLog` row, 1 deterministic `OutboxEvent` row, and `5` `HrmsLoanRepayment` rows (never 10) |
| `CT-04`, `CT-05` | Parallel approve vs reject race + delayed conflicting callback | One terminal winner; loser / conflicting opposite outcome fails cleanly with `409`; no mixed schedule + rejection |
| `CT-06` | Dual-instance `HrmsPerformanceService.reconcileRecommendationApproval` replay on promotion | Exactly `1` `HrmsEmploymentHistory` row and `1` `HrmsAuditLog` row |
| `CT-07` | Concurrent withdrawal vs approval race | Serialized under `hrms_expense:` PG advisory lock: `[200, 409]` strictly mutually exclusive |
| `CT-08` | Concurrent amount edit (`1000` -> `15000`) vs approval (`expectedAmount: 1000`, `expectedReviewHash`) | Either `APPROVED` at `1000.00` or remains `PENDING_APPROVAL` (`409`); never approves `1000` and posts `15000` |
| `CT-12` | Concurrent permission revocation in `wsA2Id` before manual approve | Revoked reviewer receives `403`, claim stays `PENDING_APPROVAL` (`authorization.service` lock) |
| `FAIL-01..08` | Fault injection inside `HrmsAuditService.logInTx` during loan decision (`INJECTED_AUDIT_WRITE_FAILURE`) | Whole transaction rolls back: `0` `HrmsLoanRepayment` rows, loan remains `PENDING_APPROVAL`; subsequent clean retry succeeds with `ACTIVE` and `2` repayments |

---

## 2. Security & Multi-Stage Workflow Matrix (`SEC-01..12` & `IN_REVIEW`)

- **Tenant Isolation (`SEC-01`)**: Cross-workspace approval callback / reconcile carrying `wsB1Id` against `wsA1Id` expense fails `403`.
- **Self-Approval SoD (`SEC-03`, `SEC-09`)**: Employee E (`HRMS_EXPENSES_APPROVE` + `APPROVAL_DECIDE`), Initiator L1 VP (via role switch), and Workspace Owner self-approving their own request all fail with `403` (zero `!isOwner` bypass).
- **Employee Scope (`SEC-04`)**: Department-scoped manager (`deptSalesId`) blocked `403 OUT_OF_SCOPE` from approving `empFId` (`deptOpsId`).
- **Forged / Stale Callback Rejection**: Unknown or mismatched `approvalRequestId` callback rejected cleanly (`LINKED_APPROVAL_MISMATCH`); stale `v1` request callback after `withdraw` + `resubmit` (`v2`) rejected cleanly while claim remains `PENDING_APPROVAL`.
- **Multi-Stage `IN_REVIEW`**: Two-stage workflow Stage 1 approval advances `ApprovalRequest` to `IN_REVIEW` while loan remains `PENDING_APPROVAL` with `0` repayments; Stage 2 approval transitions loan to `ACTIVE` (`disbursedAt: null`) with `2` repayments.

---

## 3. Worked End-to-End Financial & Performance Proofs (`§61` / `§62`)

1. **Expense Worked Case (`§62` + `§61` Scenario A)**:
   - Outage on `approvalEngine.submit` rolls back claim completely (`0` rows).
   - Retry with same `idempotencyKey` (`phx26-exp-62`) creates 1 `PENDING_APPROVAL` claim (`₹10,000.25`) + 1 `ApprovalRequest`.
   - Independent approval sets `status: APPROVED`, `reimbursementStatus: REIMBURSEMENT_PENDING`, `approvedAmount: '10000.25'`.
   - `2026-11` Regular Payroll (`₹25,000.00` base) consumes expense once -> exact `netPay = 35000.25`, claim becomes `REIMBURSED`.
2. **Loan Worked Case (`§61` Scenario B)**:
   - `₹50,000` / `5` installments starting `2026-12` approved independently -> `ACTIVE`, `disbursedAt: null` (`APPROVED_PENDING_DISBURSEMENT`), `5` repayments (`₹10,000.00` each).
   - `2026-12` payroll recovers `-₹10,000.00` once -> `netPay = 15000.00` (and ignores co-existing `PENDING_APPROVAL` benefit deduction of `-₹500.00`).
3. **Benefits Worked Case (`§61` Scenario C)**:
   - Contractual employee rejected `400` on eligibility rule (`employmentTypes: ['FULL_TIME']`).
   - Pending enrollment stays `PENDING_APPROVAL` with `0` payroll impact until independent approval -> `ENROLLED`.
4. **Performance Worked Case (`§61` Scenario D & `§62`)**:
   - Promotion to Senior Engineer (`desigSeniorId`) stays `PENDING_APPROVAL` until linked approval -> `APPROVED`, creating exactly `1` `HrmsEmploymentHistory` row; `INCREMENT` recommendation creates `0` `HrmsEmploymentHistory` rows and leaves `EmployeeCompensation` immutable (`25000.00`).
