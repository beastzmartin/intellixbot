# 04 — Onboarding, Offboarding Exit Approvals & Historical Record Preservation (`ONBOARD-01..06`, `EXIT-01..13`, `§70`)

**Date**: 2026-12-16  
**Modules**: [`hrms-employees.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-employees.service.ts), [`hrms-access.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-access.service.ts), [`hrms-recruitment.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-recruitment.service.ts), [`hrms-onboarding.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-onboarding.service.ts), [`hrms-offboarding.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-offboarding.service.ts)

---

## 1. Atomic Onboarding & Probation Maker-Checker

- **Offer Prerequisite & Direct Hire Compatibility**: [`convertCandidateToEmployee`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-recruitment.service.ts) rejects conversion with `409 OFFER_NOT_ACCEPTED` whenever a candidate has issued offer(s) none of which are `ACCEPTED`, while preserving direct conversion when zero offer records were issued (maintaining Part 05 `hrms-ecosystem` parity).
- **Single-Transaction Conversion + In-TX Seat Limit Lock**: `createEmployeeInTx` and `startOnboardingPlanInTx` execute inside the conversion `$transaction` locked with `hrms_app_conv`, `hrms_open`, and `acquireHierarchyLock(tx, workspaceId)`. `HrmsAccessService.assertEmployeeSeatCapacity(workspaceId, 1, tx)` counts live seat-holding employees inside the transaction so seat overruns or onboarding failures roll back the entire hire atomically.
- **Duplicate Plan & Owner Self-Probation Prevention**: `startOnboardingPlanCoreInTx` locks `('hrms_onboard', ws:empId)` and blocks duplicate active/completed onboarding plans (`409 ONBOARDING_PLAN_ALREADY_EXISTS`). `HrmsOnboardingService.submitProbationReview` removes the legacy `!auth.isOwner` bypass (`403 SELF_PROBATION_REVIEW_FORBIDDEN` for any actor reviewing their own probation), replaces swallowed `catch {}` submission with transactional `submitLinkedApprovalInTx`, and validates `assertAuthoritativeLinkedApproval` during `reconcileProbationApproval`.

---

## 2. Offboarding Authorization, Exit Approval & Completion Gating

1. **Scoped Initiation (`initiateCase`)**: Self-resignation (`employeeId === actorEmp.id`) remains accessible with `HRMS_OFFBOARDING_VIEW`; initiating an exit case for another employee requires `HRMS_OFFBOARDING_MANAGE` + `resolveVisibleEmployeeIds` scope check (`403 EMPLOYEE_SCOPE_FORBIDDEN`), runs under `pg_advisory_xact_lock('hrms_offboard_emp', ws:empId)`, and removes the swallowed approval `catch {}`.
2. **Independent Exit Decisions (`decideExit` & `reconcileOffboardingApproval`)**: `APPROVE` and `REJECT` require `HRMS_OFFBOARDING_MANAGE`, employee scope, valid state transition (`SUBMITTED` / `PENDING_APPROVAL`), optional `expectedReviewHash`, person-level SoD (`initiatorIds: [initiatedById]`) + subject CoI (`employee.userId`, no owner bypass), `decideLinkedApproval` coordination (`IN_REVIEW` honored), atomic conditional `updateMany`, in-TX audit, and deterministic `OutboxEvent`. `WITHDRAW` is cleanly permitted pre-completion and synchronizes open linked approvals.
3. **Revocation & F&F Gating (`revokeAccessAndCompleteExit`, `initiateFullAndFinalPayroll`)**: Both operations block `PENDING_APPROVAL`, `SUBMITTED`, `REJECTED`, `WITHDRAWN` cases with `409 OFFBOARDING_NOT_APPROVED_FOR_EXIT`, preserve `PENDING_ASSET_RECOVERY` and `SOLE_OWNER_TRANSFER_REQUIRED` protections, and serialize concurrent completions via advisory lock + conditional `updateMany` so `WorkspaceMembership` deactivation, `Employee.status`, and `HrmsEmploymentHistory` commit at most once.

---

## 3. Historical Financial Record Preservation & `PHX-033` Boundary (`§70`)

- **Runtime Behavior Verified**: Completing an offboarding exit (`revokeAccessAndCompleteExit`) and explicitly archiving an employee (`archiveEmployee`) transition `Employee.status` to `RESIGNED`/`TERMINATED` while preserving finalized `HrmsPayrollRun`, published `HrmsPayslip` (`payslipNumber` unchanged), `HrmsLoanAccount` & repayment rows, `HrmsExpenseClaim`, `HrmsAuditLog`, and `HrmsEmploymentHistory` intact and queryable.
- **Explicit Schema Boundary (`PHX-033` Preserved Open)**: No schema cascade refactor was executed in Phase 06 Part 4. Schema-level `onDelete: Cascade` definitions on `HrmsPayrollRun`, `HrmsPayslip`, `HrmsLoanRepayment`, and `HrmsAuditLog` remain tracked under `PHX-033` (**P1**) for its dedicated hard-delete prevention & composite index migration phase.
