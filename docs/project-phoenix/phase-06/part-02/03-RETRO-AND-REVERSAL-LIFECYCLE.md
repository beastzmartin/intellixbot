# Phase 06 Part 2 — Retro Adjustment & Payroll Reversal Lifecycle (`PHX-025`)

## 1. Persisted States & Lifecycles

No new schema tables or statuses were invented; Part 6.2 aligns strictly with existing `HrmsPayrollRetroAdjustment` and `HrmsPayrollRun` models.

### A. Retro Adjustment (`HrmsPayrollRetroAdjustment`, `reversalOfId = null`)

```text
  [Initiation: createRetroAdjustment (PREPARE)]
                      |
                      v
               PENDING_REVIEW   <--- editable via updatePendingRetroAdjustment (updates createdById)
               (no posting)     <--- cancellable via cancelPendingRetroAdjustment -> REJECTED
                 /         \
      REJECT (APPROVE,      APPROVE (APPROVE, independent actor,
      independent actor)    matching reviewPayloadHash)
               /             \
              v               v
          REJECTED         APPROVED  (eligible for next open run calculation)
          (terminal)          |
                              | [Next open run calculateRun -> finalizeRun]
                              v
                           APPLIED   (immutable; linked to appliedInRunId)
```

### B. Retro Reversal (`HrmsPayrollRetroAdjustment`, `reversalOfId = original.id`, `deltaCategory = 'REVERSAL'`)

```text
  [Initiation: reverseRetroAdjustment on APPROVED/APPLIED original]
   -> Original status UNCHANGED; creates linked counter-entry in PENDING_REVIEW
                      |
                      v
               PENDING_REVIEW (negative deltaAmount / deltaPayableDays)
                 /         \
      REJECT (APPROVE,      APPROVE (APPROVE, independent actor,
      independent actor)    atomic conditional claim on original.reversedAt IS NULL)
               /             \
              v               v
          REJECTED      original.status -> REVERSED (reversedById, reversedAt)
          (original     counter-entry.status ->
           untouched)     • APPROVED  if original was APPLIED (compensating recovery in next run)
                          • APPLIED   if original was APPROVED (settled before payout; prevents double deduction)
```

### C. Full Payroll-Run Reversal (`HrmsPayrollRun`, `runType = 'REVERSAL'`, `reversesRunId = original.id`)

```text
  [Initiation: reverseRun on FINALIZED non-REVERSAL original]
   -> Original status stays FINALIZED, reversedByRunId stays NULL, payslips/loans/expenses/arrears UNCHANGED
   -> Allocates collision-free REV-<origRunNumber>[-N] in PENDING_APPROVAL with snapshotHash
                      |
                      v
              PENDING_APPROVAL
                 /         \
      REJECT (APPROVE,      APPROVE (APPROVE, independent actor,
      independent actor)    dual sorted run locks, atomic claim original.reversedByRunId IS NULL)
               /             \
              v               v
          CANCELLED     original.status -> REVERSED (reversedByRunId = revRun.id)
          (original     revRun.status   -> FINALIZED (approvedById, finalizedById = checker)
           untouched;   compensating negative HrmsPayrollRunItem rows inserted on revRun
           new request  loans / expenses / arrears / retro / attendance snapshot restored
           permitted)   original run items & historical published payslips UNTOUCHED
```

---

## 2. Pending Financial Effect Rules

- **Zero premature posting**: Submitting a retro adjustment (`PENDING_REVIEW`), a retro reversal (`PENDING_REVIEW`), or a payroll-run reversal (`PENDING_APPROVAL`) never alters posted payroll totals, original `HrmsPayrollRun.status`, published `HrmsPayslip` rows, loan repayment schedules, expenses, or arrears.
- **Dashboard exclusion**: `getDashboard` excludes `PENDING_APPROVAL` `REVERSAL` runs when picking `latestRun` so pending reversal requests are never mistaken for finalized payroll.
- **Reviewed payload binding**: `computeRetroReviewPayloadHash` hashes `{ workspaceId, employeeId, sourcePeriodKey, targetPeriodKey, deltaCategory, deltaPayableDays, deltaAmount, reversalOfId }` using exact Decimal normalization. If a preparer mutates a pending adjustment between review and decision (e.g., `+₹2,000.25` → `+₹20,000.00`), `decideRetroAdjustment` rejects with `409 REVIEWED_PAYLOAD_MISMATCH`.
- **Attendance reconciliation protection**: [attendance-reconciliation.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-reconciliation.service.ts) filters `reversalOfId: null` when updating pending retro rows so attendance edits cannot overwrite a pending retro reversal request.

---

## 3. Original Record Preservation & Part 6.1 Replacement Compatibility

- **Original records never deleted**: Original `HrmsPayrollRun`, `HrmsPayrollRunItem`, `HrmsPayslip` (including `payslipNumber`, `netPay`, `publishedAt`, `snapshotHash`, and PDF retrieval), and `HrmsAuditLog` entries remain permanently intact after both retro reversal and full payroll-run reversal.
- **Payment recovery boundary**: Reversing a run records compensating ledger entries and marks the run `REVERSED`; it does **not** mark real bank transfers recovered, refunded, or cancelled, nor initiate disbursement.
- **Premature replacement blocked**: `createRun` rejects creating a replacement `REGULAR` run (`correctsRunId`) with `409 ORIGINAL_RUN_NOT_REVERSED` while a reversal is still `PENDING_APPROVAL`. Once an independent checker approves the reversal (`original.status === 'REVERSED' && original.reversedByRunId`), Part 6.1's `createRun` → `calculateRun` → `approveRun` → `finalizeRun` creates a distinct replacement run (`R00N`) and distinct payslip number while keeping the original published payslip unchanged and keeping unpublished replacements hidden from employee self-service.
