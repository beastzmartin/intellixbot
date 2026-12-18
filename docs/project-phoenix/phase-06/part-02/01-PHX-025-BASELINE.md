# Project Phoenix Phase 06 — Part 2 Baseline: `PHX-025` (P0)

**Date**: 2026-12-16
**Branch**: `fix/bugs-and-misc-improvements`
**Base Commit**: `2401b668e0d5ab87bdb42fe768022da41224a278` (+ preserved uncommitted Phase 02–06 Part 1 & Groq Parts 01–03 working tree)
**Canonical Finding**: `PHX-025` (**P0**, preserved severity) — *Retro payroll adjustment & full run reversal bypass maker-checker separation of duties*
**Audit Reference**: [08_HRMS_PAYROLL_AND_EMPLOYEE_SELF_SERVICE.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/08_HRMS_PAYROLL_AND_EMPLOYEE_SELF_SERVICE.md), [23_CONSOLIDATED_FINDINGS_REGISTRY.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/audits/full-project-reaudit/23_CONSOLIDATED_FINDINGS_REGISTRY.md)

---

## 1. Confirmed Root Causes

Prior to Part 6.2 remediation, five distinct maker-checker and financial lifecycle defects existed in [hrms-payroll-runs.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts):

1. **Preparer permission allowed to decide retro adjustments**: `decideRetroAdjustment` authorized `[PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_PAYROLL_PREPARE]`, letting a `HRMS_PAYROLL_PREPARE`-only user self-approve retro adjustments with zero initiator comparison (`createdById !== actorId`) and zero employee scope or affected-employee conflict-of-interest check.
2. **Retro reversal auto-finalized without independent review**: `reverseRetroAdjustment` authorized `HRMS_PAYROLL_PREPARE`, immediately set `original.status = 'REVERSED'`, and immediately created a counter-entry with `status: 'APPROVED'` and `createdById === approvedById === actorId`.
3. **Full payroll run reversal auto-finalized by a single actor**: `reverseRun` immediately created a `FINALIZED` `REVERSAL` run with `preparedById === approvedById === finalizedById === actorId`, flipped `original.status = 'REVERSED'`, posted compensating negative items, and restored loans/expenses/arrears/retro/attendance snapshots in a single step without any independent checker.
4. **Undocumented implicit owner self-approval bypass**: `approveRun` and `reconcileApprovalOutcome` exempted workspace owners via `!auth.isOwner` and `ws?.ownerId !== actorId`, silently allowing an owner to prepare and approve the same payroll run without an approved Founder exception (`FD-02`).
5. **Missing transactional locking, payload-hash binding, and queue scoping**: `decideRetroAdjustment` lacked advisory locks, live-permission re-locking (`lockActorAuthority`), reviewed-payload verification, terminal-decision conflict rejection, and `listRetroAdjustments` / `previewRetroAdjustmentValuation` omitted `resolveVisibleEmployeeIds` scope filtering.

---

## 2. Actual Affected Entrypoints

| Entrypoint | File | Previous Defect |
| --- | --- | --- |
| `HrmsPayrollRunsService.decideRetroAdjustment` | [hrms-payroll-runs.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts) | Allowed `HRMS_PAYROLL_PREPARE`, omitted `createdById !== actorId`, omitted affected-employee CoI, omitted scope & advisory locks |
| `HrmsPayrollRunsService.reverseRetroAdjustment` | [hrms-payroll-runs.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts) | Immediately flipped original to `REVERSED` and created `APPROVED` counter-entry on initiation |
| `HrmsPayrollRunsService.reverseRun` | [hrms-payroll-runs.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts) | Immediately created `FINALIZED` `REVERSAL` run and reversed original without independent checker |
| `HrmsPayrollRunsService.approveRun` & `reconcileApprovalOutcome` | [hrms-payroll-runs.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts) | Implicit `!auth.isOwner` / `ws?.ownerId !== actorId` self-approval bypass |
| `HrmsPayrollRunsService.listRetroAdjustments` & `previewRetroAdjustmentValuation` | [hrms-payroll-runs.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts) | Returned workspace-wide retro adjustments without `resolveVisibleEmployeeIds` scoping |
| `HrmsPayrollController` | [hrms-payroll.controller.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/controllers/hrms-payroll.controller.ts) | Untyped retro decide body; no create/update/cancel pending retro endpoints; no `POST runs/:runId/reversal/decide` or `cancel` endpoints |
| `AttendanceReconciliationService` | [attendance-reconciliation.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-reconciliation.service.ts) | Pending retro upsert query lacked `reversalOfId: null` guard |
| Payroll Runs Web UI | [runs/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/payroll/runs/page.tsx) | Allowed clicking self-approve controls; framed reversals as immediate execution instead of pending requests |

---

## 3. Live Pre-Fix Reproduction Evidence (PostgreSQL 16)

Executed prior to any code change against isolated PG16 database `phoenix_p06_part01_test` (`repro_phx025.ts`, exit code `0`):

- **`defect1_ownerSelfApproveRun`**: `bypassed: true` — workspace owner created, calculated, and approved the same run (`preparedById === approvedById`).
- **`defect2_prepareOnlySelfApproveRetro`**: `bypassed: true` — actor holding only `HRMS_PAYROLL_PREPARE` self-approved their own retro adjustment (`status: 'APPROVED'`).
- **`defect3_affectedEmployeeSelfApproveRetro`**: `bypassed: true` — affected employee C self-approved their own `+₹1,500` retro adjustment (`status: 'APPROVED'`).
- **`defect4_reverseRetroAutoFinalized`**: `bypassed: true` — `HRMS_PAYROLL_PREPARE`-only actor called `reverseRetroAdjustment`, which immediately mutated `original.status = 'REVERSED'` and inserted an `APPROVED` counter-entry with `createdById === approvedById`.
- **`defect5_reverseRunAutoFinalized`**: `bypassed: true` — single actor called `reverseRun`, immediately creating a `FINALIZED` `REVERSAL` run with `preparedById === approvedById` and setting `original.status = 'REVERSED'`.

---

## 4. Existing Approval Architecture & Permission Policy

- **Authoritative RBAC**: `AuthorizationService` + `HrmsAccessService` (`PermissionKey.HRMS_PAYROLL_PREPARE`, `HRMS_PAYROLL_APPROVE`, `HRMS_PAYROLL_FINALIZE`, `HRMS_PAYROLL_VIEW`).
- **Live Authority Serialization**: `AuthorizationService.lockActorAuthority(tx, actorId, { workspaceId })` (from Phase 03) acquires transaction-scoped locks on the user and membership rows so concurrent permission revocation or membership suspension serializes strictly against financial decisions.
- **Persistence**: Existing `HrmsPayrollRetroAdjustment` (`createdById`, `approvedById`, `approvedAt`, `reversedById`, `reversedAt`, `reversalOfId`, `status`, `deltaAmount`, `deltaPayableDays`) and `HrmsPayrollRun` (`runType = 'REVERSAL'`, `preparedById`, `approvedById`, `approvedAt`, `finalizedById`, `finalizedAt`, `reversesRunId`, `reversedByRunId`, `snapshotHash`, `idempotencyKey`, `status`) already store all required maker-checker fields without requiring a schema migration.
