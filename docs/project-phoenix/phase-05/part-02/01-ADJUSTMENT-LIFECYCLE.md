# Phase 05 · Part 02 — 01: Attendance Adjustment Lifecycle, Missing Punch Validation & Closed-Period Protection

**Date:** 2026-12-15  
**Scope:** Project Phoenix — Master Execution Prompt 05 · Part 2 of 4 (*Attendance Adjustments, Missing Punch Management, Approval Integrity*)

---

## 1. Authoritative Correction Domain & Persisted Models

The core attendance remediation platform uses the unified **`HrmsWorkforceRequest`** workflow record (linked optionally to a central **`ApprovalRequest`** stage chain) paired with an append-oriented audit ledger **`AttendanceAdjustmentEntry`** that snapshots effective attendance before and after an approved change on **`AttendanceRecord`** and **`AttendanceSession`**.

| Entity | Role | Key Fields & Provenance |
|---|---|---|
| `AttendanceRecord` | Authoritative daily effective summary | `(workspaceId, employeeId, date)`, `checkInAt`, `checkOutAt`, `status`, `workMode`, `workMinutes`, `overtimeMinutes`, `payableUnits`, `source`, `discrepancyStatus`, `approvedById`, `approvedAt`, `payrollLockedAt` |
| `AttendanceSession` | Intraday session intervals (`WORK` / `BREAK` / `REGULARIZATION`) | `attendanceRecordId`, `startedAt`, `endedAt`, `durationMinutes` *(authoritative schema field — not `durationSeconds`)* |
| `HrmsWorkforceRequest` | Correction / regularization / manual entry / missing-punch request | `requestType` (`ATTENDANCE_REGULARIZATION`, etc.), `status` (`PENDING`, `IN_REVIEW`, `CHANGES_REQUESTED`, `APPROVED`, `REJECTED`, `CANCELLED`), `targetDate`, `payload` (incl. `idempotencyKey`, `decisionIdempotencyKey`, `submittedByUserId`, requested timestamps), `snapshotHash`, `reviewedById`, `reviewedAt`, `approvalRequestId` |
| `AttendanceAdjustmentEntry` | Immutable before/after correction ledger | `workspaceId`, `employeeId`, `attendanceRecordId`, `dateKey`, `source`, `category`, `beforeSnapshot`, `afterSnapshot`, `deltaSummary`, `workforceRequestId`, `approvalRequestId`, `actorId` *(requester provenance)*, `approvedById` *(final approver)*, `approvedAt` |
| `HrmsAttendancePeriod` & `HrmsPayrollRun` | Closed-period & finalized payroll lock boundaries | Enforced uniformly through `AttendanceReconciliationService.isDatePeriodLocked(workspaceId, dateKey, tx?, { employeeId })` and `HrmsPayrollRetroAdjustment` (`sourcePeriodKey`, `sourceAttendanceRecordId`) |

---

## 2. Attendance Adjustment State Machine & Allowed Transitions

| Current State | Actor & Authority | Operation | Guards & Concurrency Boundary | Resulting State | Persisted Side Effects |
|---|---|---|---|---|---|
| None / Closed or Missing Attendance | Employee (`OWN`, active member) or authorized Supervisor/HR | Submit regularization / manual request / missing punch resolution (`AttendanceService.submitCorrection`, `AttendanceOperationsService.submitManualAttendanceV3`, `resolveMissingPunch`, `HrmsShiftsHolidaysService.createWorkforceRequest`) | Inside `runWithEmployeeLock` (or dual-key `pg_advisory_xact_lock`): future punch check, `requestedCheckOutAt > day.checkInAt`, `requestedCheckInAt < day.checkOutAt`, `effOut > effIn`, closed-period check `{ employeeId }`, active duplicate check (`PENDING`, `IN_REVIEW`, `CHANGES_REQUESTED`), payload-bound `idempotencyKey` replay/conflict (`409 IDEMPOTENCY_KEY_CONFLICT`) | `PENDING` (or `IN_REVIEW` when routed to multi-stage workflow) | `HrmsWorkforceRequest` + optional `ApprovalRequest` (`snapshotHash` pinned to current attendance state); effective `AttendanceRecord` unchanged |
| `PENDING` / `IN_REVIEW` | Non-maker approver in `ATTENDANCE_APPROVE` scope (`decideLinkedApproval` / `ApprovalEngineService`) | Stage 1 Approval (`REPORTING_MANAGER` when conditional 2-stage chain applies) | Maker-checker (`assertNotRequestMaker`); `lockActorAuthority(txClient, actorId, { workspaceId })`; live scope verification | `IN_REVIEW` (awaiting Stage 2 `HR_MANAGER` / `HR_ADMIN` / `ADMIN`) | `ApprovalDecision` recorded for Stage 1; `AttendanceRecord` and `AttendanceAdjustmentEntry` remain untouched |
| `PENDING` / `IN_REVIEW` | Final-stage non-maker approver (`ATTENDANCE_APPROVE` / `ATTENDANCE_MANAGE` covering target employee) | Final Approval (`decideCorrection`, `decideUnifiedApproval`, `decideWorkforceRequest` / `reconcileWorkforceRequest`) | Wrapped in `synchronousLinkedDecide` (`AsyncLocalStorage`) + `runWithEmployeeLock`; `lockActorAuthority` + `ATTENDANCE_APPROVE` scope re-check inside tx; `snapshotHash` staleness check (`409 APPROVAL_STALE`); `{ employeeId }` period-lock guard | `APPROVED` (terminal) | Atomically updates `HrmsWorkforceRequest`, closes eligible open `AttendanceSession`s using `durationMinutes`, runs `recalculateEmployeeDay(..., { prismaTx: tx })`, writes `AttendanceAdjustmentEntry` with requester `actorId` & final `approvedById` |
| `PENDING` / `IN_REVIEW` | Eligible non-maker reviewer | `REJECT` / `REQUEST_CHANGES` (`decideCorrection`, `finalizeNonApprovedRequest`) | Inside `runWithEmployeeLock`: checks `isDatePeriodLocked(..., { employeeId }, { throwIfClosed: true })`; terminal claim prevents overwriting already-decided state | `REJECTED` or `CHANGES_REQUESTED` | Preserves original `AttendanceRecord` & `AttendanceSession`s untouched; writes `0` ledger changes; emits `CHANGES_REQUESTED` / `REJECTED` outbox event |
| `CHANGES_REQUESTED` | Original requester | `resubmitUnifiedApproval` | Inside `runWithEmployeeLock`: `isDatePeriodLocked(..., { employeeId })`; `idempotencyKey` replay check; re-computes fresh `snapshotHash` | `PENDING` / `IN_REVIEW` | Resets active review cycle cleanly (`CT-03`) |
| `PENDING` / `IN_REVIEW` / `CHANGES_REQUESTED` | Requester or authorized admin | `withdrawUnifiedApproval` | Inside `runWithEmployeeLock`: `isDatePeriodLocked(..., { employeeId })` | `CANCELLED` | Zero effective attendance change |
| `APPROVED` | Authorized HR/Admin (`reverseAdjustment`) | Reverse applied adjustment | Inside `runWithEmployeeLock`: rejects if target date is period/payroll locked (`{ employeeId }`); restores `beforeSnapshot` / recalculates day | Reversed + audit entry | Reconciles day inside tx + reversal audit record |

---

## 3. Confirmed Adjustment Defects Repaired in Part 5.2

1. **Missing-punch & single-punch ordering holes**:
   - `AttendanceService.submitCorrection` previously lacked validation when only `requestedCheckInAt` or only `requestedCheckOutAt` was supplied against an existing `day.checkOutAt` / `day.checkInAt` and did not check future timestamps inside the lock boundary. Added explicit checks (`requestedCheckOutAt <= day.checkInAt`, `day.checkOutAt <= requestedCheckInAt`, future punch guard) across `submitCorrection` and `HrmsShiftsHolidaysService.createWorkforceRequest` (`ATTENDANCE_REGULARIZATION`).
2. **Swallowed ledger errors & `AttendanceSession.durationSeconds` schema bug**:
   - `AttendanceService.decideCorrection` updated open sessions with non-existent field `durationSeconds` instead of schema field `durationMinutes` (caught on live PostgreSQL 16!) and wrapped `AttendanceAdjustmentEntry.create` in `.catch(() => null)` while writing `actorId` as the approver rather than preserving requester provenance (`payload.submittedByUserId || req.userId`).
   - Fixed schema field to `durationMinutes`, propagated errors inside the locked transaction so failed ledger writes roll back cleanly (`CT-08`), and preserved requester provenance (`actorId`) separately from approver provenance (`approvedById`).
3. **Premature synchronous outbox reconciliation & lost approver identity**:
   - `ApprovalEngineService.finishApproved` queued `001:apply` (`APPLY_CHANGE`) with `request.requestedById` even when `pendingChange.type === 'HRMS_WORKFORCE'`, `ApprovalActionsService` omitted `actorId` in `hrms.approval.apply` `data`, and `OutboxService.recordEvent` synchronously invoked `HrmsWorkforceCoordinatorService.handleOutcome` during `decideLinkedApproval` — **before** `AttendanceService.decideCorrection` acquired `runWithEmployeeLock`, dropping `actorId` (`approvedById: null`) and swallowing thrown exceptions (`CT-08`).
   - Fixed `approval-engine.service.ts` (`run.actorId` for `HRMS_WORKFORCE`), added `synchronousLinkedDecide` (`AsyncLocalStorage`) in `approval-support.ts` + `linked-approval.helper.ts`, skipped inline subscriber execution in `HrmsWorkforceCoordinatorService` and `AttendanceOperationsService` when `synchronousLinkedDecide.getStore()` is active, propagated `event.actorId` + `throwOnError` on `hrms.approval.apply`, and added `tx.approvalDecision.findFirst` fallback in `HrmsShiftsHolidaysService.reconcileWorkforceRequest`.
4. **HrmsShiftsHolidaysService non-atomic recalculation & hardcoded `480` fallback**:
   - Moved `recalculateEmployeeDay(..., { prismaTx: tx })`, open-session closing (`durationMinutes`), and `AttendanceAdjustmentEntry.create` inside the dual-key advisory-locked `$transaction` in `reconcileWorkforceRequest`, removing the hardcoded `480`-minute fallback when `!this.attendanceReconciliation`.
5. **Unscoped review queues & badge counts**:
   - Added `tryApproverScope` & `isEmployeeInScope` in `AttendanceOperationsService`; intersected `ATTENDANCE_APPROVE` / `ATTENDANCE_MANAGE` employee scope across `getOperationsOverview` (`pendingApprovalsCount`), `getMissingPunchQueue` (with workspace TZ via `formatDateKeyInTz`), `listUnifiedApprovals` (before counting/pagination), and `getUnifiedApprovalDetail` (`actionsAllowed`).
6. **Duplicate request/decision race & closed-period gaps**:
   - Added optional `idempotencyKey` (`@MaxLength(120)`) on `CreateAttendanceCorrectionDto`, `SubmitManualAttendanceV3Dto`, `ResolveMissingPunchDto`, and `CreateAttendanceDisputeDto`, guarded inside `runWithEmployeeLock` alongside unresolved status checks (`['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED']`), `lockActorAuthority` (`CT-06`), `CT-08` recovery guard when linked `ApprovalRequest` settled ahead of failure, and `{ employeeId }` `isDatePeriodLocked` coverage across all correction entrypoints (including `finalizeNonApprovedRequest` with `throwIfClosed: true`).

---

## 4. Closed-Period & Overnight Behavior

- **Overnight shifts**: Adjustment submission and reconciliation preserve the Part 5.1 pinned `targetDate` (shift-start business date in workspace timezone) rather than shifting a post-midnight missing clock-out adjustment to the next day (`ADJ-03` verified).
- **Finalized payroll protection (`PERIOD-01`, `CT-07`)**: Any ordinary adjustment, missing-punch resolution, resubmission, reversal, or rejection targeting a date covered by a `LOCKED` `HrmsAttendancePeriod`, row `payrollLockedAt`, or finalized non-reversed `HrmsPayrollRun` (global or employee item) is blocked with `409` without modifying finalized attendance or `HrmsPayrollRunItem` snapshots.
- **Minimal Web UX (`UnifiedApprovalCenterPanel.tsx`)**: Clears stale workspace queues/detail on `workspaceId` change or queue fetch error, and refreshes queue + detail after decision/resubmit errors so UI never shows stale pending state after a race or rejection.
