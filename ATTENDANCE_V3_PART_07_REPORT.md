# Intellix.Bot — Attendance 3.0 Part 07: Advanced Workforce Operations, Attendance Corrections & Approval Center Report

- **Date**: 2026-12-07
- **Branch**: `feat/mobile-app` (uncommitted local implementation; not pushed/deployed)
- **Status**: Implemented and verified across Prisma PostgreSQL schema & additive migration (`20270108000000_attendance_workforce_ops_approval_center`), Backend Domain/DTO/Services/Controllers/Automation/Navigation, OpenAPI Contract (`contracts/api/openapi.json`), Web Frontend (`/attendance/operations`, `/attendance/corrections`, `/attendance`, `PolicyRuleEditor` Maker-Checker & SLA tab), React Native Mobile Frontend (`AttendanceHistoryScreen`, `TeamAttendanceScreen`, `MobileOperationsInboxPanel`, `MobileSupervisorCrewPanel`), unit tests, and sequential PostgreSQL 16 E2E suites.

---

## 1. Existing Working Features Skipped & Reused

Per governance rules ("Skip everything already complete, secure and working; reuse existing `AttendanceService`, `AttendanceReconciliationService`, `ApprovalEngineService`, `HrmsWorkforceRequest`, attendance corrections, discrepancy management and bulk correction APIs; never create a parallel approval engine or attendance ledger"):
- **Attendance Calculation, Policy & Scheduling Engines (`Parts 01–06`)**: Reused `AttendanceReconciliationService` (refactored cleanly around `computeDayCalculation` + side-effect-free `previewEmployeeDay`), `AttendancePoliciesService`, `AttendanceCalculator`, `AttendanceRecord`, `AttendanceSession`, `AttendancePunchEvent`, `AttendanceVerificationReview`, `HrmsWorkforceRequest`, `HrmsAttendancePeriod`, and `HrmsPayrollRetroAdjustment`.
- **Centralized Approval Engine & Outbox**: Reused existing `ApprovalEngineService`, `ApprovalRulesService`, `ApprovalsService`, `ApprovalRequest` / `ApprovalComment` / delegation / escalation infrastructure, and `OutboxService` (`hrms.approval.apply`, `approval.rejected`, `approval.changes_requested`, `approval.withdrawn`) instead of inventing a separate approval state machine.
- **ExcelJS Spreadsheet Tooling**: Reused existing backend `exceljs` dependency (`generateImportTemplateXlsx`, `generateImportErrorsXlsx`, `parseXlsxBuffer`) with zero new npm packages added.
- **Standalone Attendance vs HRMS & Financial Constraints (`DEC-215`)**: Preserved standalone Attendance workspace operation alongside HRMS workspaces, and maintained `DEC-215` (no unapproved paid Central Wallet chargeability).

---

## 2. Bugs Fixed & Security Hardening Added

1. **Self-Approval Bypass & Stale Approval Application (`AttendanceService` + `AttendanceOperationsService`)**: Legacy correction approvals lacked an `afterSnapshot`/`snapshotHash` integrity check and relied solely on generic workflow settings. Added authoritative self-approval blocking (`SELF_APPROVAL_DISALLOWED`, `403`) whenever `employee.userId === approverId` (even across `ADMIN`/`OWNER` roles when `blockSelfApproval` is active) and `APPROVAL_STALE` (`409 Conflict`) via `computeAttendanceStateHash` whenever the underlying `AttendanceRecord` changes between submission and approval.
2. **Double Reconciliation Conflict in `HrmsWorkforceCoordinatorService`**: `HrmsWorkforceCoordinatorService` previously attempted to process all `hrms.approval.apply` / `approval.rejected` / `approval.withdrawn` events indiscriminately. Scoped `HrmsWorkforceCoordinatorService` to skip `ATTENDANCE_*` operations entities while adding `approval.changes_requested` handling cleanly alongside `AttendanceOperationsService`.
3. **Locked & Closing Attendance Period Mutation Leakage**: Hardened manual entry v3, bulk operations, import execution, missing-punch resolution, approval decisions, and adjustment reversals to inspect `HrmsAttendancePeriod` (`LOCKED`/`CLOSING`) and `AttendanceRecord.payrollLockedAt`, rejecting direct edits on locked periods (`ATTENDANCE_PERIOD_LOCKED`), forcing maker-checker routing on closing/retro paths, or explicitly reporting skipped locked rows (`lockedByPeriod` / `skippedLockedItems`).
4. **Spreadsheet CSV/XLSX Formula Injection**: Neutralized cells starting with `[=+\-@\t\r]` via `sanitizeSpreadsheetCell` / `toCsvCell` across all import templates, import error exports (`.csv` and `.xlsx`), and adjustment ledger exports, while stripping dangerous leading prefixes (`[=@\t\r]`) on import ingestion (`sanitizeImportedText`) without corrupting valid ISO timestamps or negative numeric deltas.
5. **Accountless Worker & Supervisor Scope Enforcement**: Enforced `ATTENDANCE_EDIT | ATTENDANCE_MANAGE | ATTENDANCE_APPROVE` scoped via `resolveScopeOrFallback` so workspace `MANAGER` actors can mark supervised accountless (`userId: null`) crew attendance without being blocked for lacking global `ATTENDANCE_EDIT`, while strictly rejecting out-of-scope employees (`403`).

---

## 3. Centralized Workforce Operations Center Architecture

- **Route Registration & RBAC**: Added `AttendanceOperationsController` (`@Controller('workspaces/:workspaceId/attendance')`, registered ahead of `HrController` in `HrModule`) and Web route `/attendance/operations` (`attendance-operations` nav entry at order `242` in `navigation-registry.constant.ts`, `navigation-fallback.ts`, and `route-access.ts`).
- **Operations Overview (`GET .../attendance/operations/overview`)**: Aggregates workspace-scoped live counts (`pendingWorkforceRequests`, `verificationExceptions`, `missingOrDiscrepancyDays`, `overdueSlaCount`, `importBatchesTotal`, `adjustmentEntriesInRange`) alongside current payroll closing blockers (`periodKey`, `periodStatus`, `isLocked`, `openDiscrepancyCount`, `pendingApprovalsCount`, `pendingRetroAdjustmentsCount`).
- **Advisor Concurrency & Ledger Trail**: Mutations lock per `(workspaceId, employeeId)` using PostgreSQL `pg_advisory_xact_lock` inside `runWithEmployeeLock`, emit transactional outbox events (`attendance.manual_updated`, `attendance.bulk_job_completed`, `attendance.import_batch_executed`, etc.), and append immutable `AttendanceAdjustmentEntry` records (`beforeSnapshot`, `afterSnapshot`, `deltaSummary`, pinned `policyVersionNumber`, `shiftVersion`, `workforceRequestId`, `importBatchId`, `bulkJobId`, `reversalOfId`).

---

## 4. Manual Attendance V3, Multi-Session/Break Editing & Live Before/After Preview

- **Side-Effect-Free Preview (`POST .../attendance/manual/preview`)**: Invokes `AttendanceReconciliationService.previewEmployeeDay` in memory without mutating `AttendanceRecord` or `AttendanceSession` rows, returning `before`, `after`, calculated `deltas` (`buildBeforeAfterDiff`), payroll period lock status, and policy `makerChecker` evaluation.
- **Extended Manual Submission (`POST .../attendance/manual/v3`)**: Supports multi-session + categorized break timelines (`sessions`: `WORK`/`BREAK`/`REMOTE`/`FIELD`, `isPaidBreak`, `breakCategory`), optional evidence URLs / `attachmentAssetId`, `submitForApproval`, and `allowRetroAdjustment`. Commits directly under an authorized `AttendanceAdjustmentEntry` when maker-checker thresholds do not trigger, or routes into an `ATTENDANCE_MANUAL` `HrmsWorkforceRequest` + `ApprovalEngineService` instance while preserving raw punch evidence.

---

## 5. Enterprise Bulk Attendance Engine

- **Two-Stage Preview & Execution (`POST .../bulk/preview`, `POST .../bulk/execute`, `GET .../bulk/jobs`, `GET .../bulk/jobs/:jobId`)**:
  - Supports 8 action types (`BULK_ACTION_TYPES`: `CREATE_MISSING`, `CORRECT_PUNCHES`, `ADD_PUNCHES`, `RESOLVE_DISCREPANCIES`, `SUBMIT_REGULARIZATION`, `APPROVE_RECORDS`, `UPDATE_WORK_MODE`, `APPLY_ADJUSTMENTS`).
  - Enforces processing modes: `ALL_OR_NOTHING` (aborts atomically on validation or `LOCKED` period conflict) and `PARTIAL_SUCCESS` (applies unlocked valid rows while reporting `skippedLockedItems` / `failedItems`).
  - Supports `idempotencyKey` deduplication (`attendance_bulk_operation_jobs_workspace_id_idempotency_key_key`) returning `duplicateIdempotent: true` on safe replay without duplicating mutations, plus maker-checker gating (`bulkThresholdRecords`, `bulkThresholdEmployees`, `bulkActionRequiresApproval`).

---

## 6. Guided CSV & XLSX Import Pipeline

- **Templates & Auto-Mapping (`GET .../import/template?format=csv|xlsx`, `GET|POST|DELETE .../import/templates`)**: Generates downloadable multi-sheet ExcelJS XLSX or RFC 4180 CSV templates, persists workspace saved column mapping templates (`AttendanceImportTemplate`), and suggests canonical header mappings (`suggestColumnMapping` across 11 `IMPORT_CANONICAL_FIELDS`: `employeeCode`, `employeeId`, `externalBadgeId`, `date`, `checkInAt`, `checkOutAt`, `status`, `workMode`, `breakMinutes`, `shiftCode`, `notes`).
- **Validation, Conflict Detection & Error Reports (`POST .../import/preview`, `POST .../import/execute`, `GET .../import/batches`, `GET .../import/batches/:batchId/errors`)**:
  - Parses UTF-8 BOM RFC 4180 CSV (`parseCsvText`) and ExcelJS `.xlsx` buffers (`parseXlsxBuffer`).
  - Enforces workspace isolation (rejecting foreign employee IDs/codes), duplicate file-hash warning (`fileHash` check unless `allowDuplicateReimport: true`), conflict strategies (`SKIP_EXISTING`, `SUBMIT_CORRECTION`, `REPLACE_DERIVED`), locked payroll protection (`lockedSkippedRows`), and maker-checker approval gating (`importThresholdRows`, `importRequiresApproval`, `REPLACE_DERIVED` escalation).
  - Generates downloadable sanitized CSV/XLSX error & outcome reports (`generateImportErrorsXlsx` / `toCsvString`).

---

## 7. Smart Missing Punch Resolution Center

- **9-Category Anomaly Queue (`GET .../missing-punches/queue`)**: Classifies open records via `generateMissingPunchSuggestion` across `MISSING_CHECK_IN`, `MISSING_CHECK_OUT`, `UNCLOSED_BREAK`, `OVERLAPPING_SESSIONS`, `INCOMPLETE_SPLIT_SEGMENT`, `CONFLICTING_TIMESTAMPS`, `UNSYNCED_OFFLINE`, `BIOMETRIC_MAPPING_FAILURE`, and `SHIFT_MISMATCH`.
- **Non-Authoritative Suggestions & Resolution (`POST .../missing-punches/:recordId/resolve`)**: Explicitly labels heuristic time proposals from shift/baseline windows with `isSuggestionOnly: true` (requiring human confirmation before committing), and supports `APPLY_FIX`, `REQUEST_CLARIFICATION`, and `SUBMIT_REGULARIZATION` (routing to maker-checker approval).

---

## 8. Unified Attendance Approval Center, Maker-Checker Engine, Disputes & SLA Automation

- **Configurable Policy Governance (`MakerCheckerPolicyConfig` in `PolicyRuleEditor` & `AttendanceReconciliationService`)**: Persists workspace/policy rules for `enabled`, `blockSelfApproval`, `manualEntryRequiresApproval`, `bulkActionRequiresApproval`, `importRequiresApproval`, `manualEntryRequiresApprovalOnLockedOrClosingPeriod`, `historicalCorrectionRequiresApprovalDays`, `workMinutesDeltaApprovalThreshold`, `overtimeMinutesDeltaApprovalThreshold`, `payableUnitsDeltaApprovalThreshold`, `bulkThresholdRecords`, `bulkThresholdEmployees`, `importThresholdRows`, `requireReasonForManualAndBulk`, `requireEvidenceForDisputes`, SLA timers (`slaDeadlineHours`, `slaReminderHours`, `slaEscalationHours`), and approval routing chain (`defaultChain`).
- **Disputes & Unified Queue (`POST .../disputes`, `GET .../approvals/unified`, `GET .../approvals/unified/:requestId`)**: Consolidates workforce requests (`ATTENDANCE_*`, `OVERTIME`, `WORK_FROM_HOME`, `ON_DUTY`, `POLICY_EXCEPTION`, shift changes/swaps) and verification reviews into tabs (`ALL`, `AWAITING_MY_APPROVAL`, `SUBMITTED_BY_ME`, `CHANGES_REQUESTED`, `OVERDUE`, `ESCALATED`, `APPROVED`, `REJECTED`) with saved vs live before/after comparison and stale drift detection.
- **Full Decision Lifecycle (`decide`, `resubmit`, `withdraw`, `delegate`, `escalate`, `comments`, `sla-sweep`)**: Supports `APPROVE`, `REJECT`, `REQUEST_CHANGES`, and `REQUEST_PROOF`, discussion comments, employee edits/resubmission on `CHANGES_REQUESTED`, withdrawal, delegation, manual escalation, and deduplicated SLA reminder/escalation sweeps (`runApprovalSlaSweep`, also wired into `AttendanceAutomationService.triggerWorkspaceSweep` with `lastReminderAt`/`lastEscalatedAt`/`escalationCount` deduplication).

---

## 9. Supervisor & Crew Attendance Mode & Immutable Adjustment Ledger / Reversals

- **Supervisor Crew Operations (`GET .../supervisor/roster`, `POST .../supervisor/mark`)**: Displays scoped crew roster (including `userId: null` accountless field workers) and supports bulk `CHECK_IN`, `CHECK_OUT`, `BREAK_START`, `BREAK_END`, and `MARK_STATUS` with mandatory supervisor attribution reasons tagged onto punch/session/ledger metadata.
- **Immutable Ledger & Compensating Reversals (`GET .../adjustments`, `GET .../adjustments/export`, `POST .../adjustments/:entryId/reverse`)**: Maintains append-only `AttendanceAdjustmentEntry` rows exportable as formula-safe CSV; reversals never delete history, instead creating a compensating reversal request or entry referencing `reversalOfId`.

---

## 10. Database Schema, API Routes, Navigation & OpenAPI Contract Changes

- **Schema (`backend/prisma/schema.prisma`, `10,928` lines) & Additive Migration (`backend/prisma/migrations/20270108000000_attendance_workforce_ops_approval_center/migration.sql`)**:
  - Extended `HrmsWorkforceRequest` with `before_snapshot`, `after_snapshot`, `snapshot_hash`, `evidence_urls`, `attachment_asset_id`, `dispute_category`, `sla_due_at`, `last_reminder_at`, `last_escalated_at`, `escalation_count`, plus index `hrms_workforce_requests_workspace_id_status_sla_due_at_idx`.
  - Added `attendance_import_batches`, `attendance_import_templates`, `attendance_bulk_operation_jobs`, and `attendance_adjustment_entries` with foreign keys and composite indexes.
  - Companion rollback script saved at `backend/prisma/migrations/20270108000000_attendance_workforce_ops_approval_center/migration.down.sql`.
- **OpenAPI & Navigation**: Exported updated `contracts/api/openapi.json` (including all 33 `/api/v1/workspaces/{workspaceId}/attendance/...` operations endpoints in `AttendanceOperationsController`) and registered `attendance-operations` (`/attendance/operations`) in Web and Backend navigation catalogs.

---

## 11. Web & Mobile Frontend Implementation Status & Verification Results

### Frontend Summary
- **Web (`web-frontend/`)**: Created `/attendance/operations` 7-tab Operations & Approval Center + 8 components under `src/components/attendance/operations/` (`BeforeAfterComparisonCard`, `ManualAttendanceOperationsPanel`, `BulkOperationsPanel`, `ImportWizardPanel`, `MissingPunchResolutionPanel`, `SupervisorCrewPanel`, `UnifiedApprovalCenterPanel`, `AdjustmentLedgerPanel`), added `Maker-Checker & SLA` tab in `PolicyRuleEditor.tsx`, linked Operations from `/attendance` and `/attendance/corrections`, extended `hr.api.ts`, and added `tests/unit/attendance-v3-part07.test.ts`.
- **Mobile (`mobile-frontend/`)**: Regenerated `src/api/generated/openapi.ts`, extended `src/config/api.ts` and `src/features/attendance/api.ts` with Part 07 Zod schemas/fetchers, added `MobileOperationsInboxPanel.tsx` and `MobileSupervisorCrewPanel.tsx`, upgraded `AttendanceHistoryScreen.tsx` (employee dispute submission) and `TeamAttendanceScreen.tsx` (`Approvals` & `Crew` tabs), and extended `tests/unit/part9/attendance-leave.test.ts`.

### Verified Commands & Results (Observed After Final Code & Schema Edits)

| Scope | Command / Task | Outcome | Exact Observed Counts / Notes |
| --- | --- | --- | --- |
| **Prisma & Migrations** | `npx prisma validate`, `npx prisma migrate status` (`task-6009`) | **PASS** | `schema.prisma` (`10,928` lines) valid; `65` migrations up to date on both `task_management_hierarchy_test` and `task_management_location_intel_test` |
| **Backend Types & Build** | `./node_modules/.bin/tsc -p tsconfig.build.json --noEmit && npm run build` (`task-6009`) | **PASS** | `tsc` `0` errors; `nest build` exit `0` |
| **Backend Unit Batch (13 suites run)** | `npx jest test/unit/{hr/attendance-operations.domain,...,part1-role-dashboard-navigation}.spec.ts --runInBand` (`task-6009`) | **11 PASS, 2 pre-existing unrelated FAIL** | `107 passed, 2 failed, 109 total` (`38.871 s`); `attendance-operations.domain.spec.ts` **PASS (`7/7`)**; 2 pre-existing unrelated failures in `multi-workspace-rbac-hr.spec.ts:447` (`LEAVE_OVERLAP_CONFLICT` order) & `hrms-part05-ecosystem.spec.ts:364` (expects 6 vs Part 03's 8 HRMS capabilities) |
| **PG16 E2E Part 07 & Attendance/HRMS/Location/Prompt6 Regression** | Sequential `npx jest --config ./test/jest-e2e.json --runInBand` (`task-5776`, `task-5881`, `task-5927`, `task-5952`) | **13/13 PASS** | **60/60 tests PASS**: `part07` **5/5**, `part06` **3/3**, `part05` **3/3**, `part04` **6/6**, `part03` **4/4**, `part02` **6/6**, `part01` **3/3**, `attendance-workforce-v2` **5/5**, `attendance-platform-ecosystem` **4/4**, `hrms-attendance-deep-integration` **5/5**, `hrms-attendance-v2-deep-integration` **4/4**, `location-intelligence-postgres` **10/10**, `prompt6-teams-roles-approvals-postgres` **2/2** |
| **PG16 E2E Approvals Regression** | `npx jest --config ./test/jest-e2e.json test/e2e/approvals.e2e-spec.ts --runInBand --forceExit` (`task-5972`) | **52 PASS, 2 pre-existing FAIL (`APPROVALS-2`)** | `52 passed, 2 failed, 54 total` (`432.521 s`): only pre-existing `APPROVALS-2` failures at line 683 (30 concurrent decisions 60s timeout) and line 900 (`403` vs `409` on `TASK_ASSIGN` `TEAM` scope); zero new regressions |
| **Web Frontend** | `npm run typecheck`, `npm test`, `npm run build` (`task-6030`) | **PASS** | `tsc --noEmit` `0` errors; `node --test` **47/47 suites, 244/244 PASS** (`0` failed, `0` skipped); `next build` (`Next.js 14.2.35`) `121` route entries compiled cleanly (`/attendance/operations` `14.6 kB` / `144 kB`), `0` errors |
| **Mobile Frontend** | `typecheck`, `check:permissions-drift`, `check:api-drift`, targeted `eslint`, `npm test -- --runInBand` (`task-6038`) | **PASS (12 suites skipped in config)** | `tsc --noEmit` `0` errors; Permissions `300/300` match; OpenAPI drift OK; targeted ESLint `0` errors (`7` pre-existing/explicit-return-type warnings); Jest **64 passed, 12 skipped (`64 of 76` suites); 1,080 passed, 72 skipped (`1,152` tests)** |

*(Note: During unforced initial run of `task-5776`, `part06`'s `3/3` test assertions passed, then `afterAll` timed out waiting on `fx.app.close()` with `Jest did not exit one second after the test run has completed`; `part06` subsequently passed and exited cleanly in `91.582 s` standalone and `52.432 s` with `--forceExit` alongside `part07` and `attendance-workforce-v2`.)*

---

## 12. Remaining Blockers, Local/Prod Migration Sync & Next Steps

1. **Interactive Signed-In Web & Mobile Walkthrough (`ATT-V3-P7-001`, `OPEN`)**: Signed-in browser QA of `/attendance/operations` (all 7 tabs, Maker-Checker & SLA tab in `/attendance/settings`, CSV/XLSX import wizard upload + error XLSX download, before/after comparison modal, SLA sweep trigger, light/dark themes) and native iOS/Android manual verification of `AttendanceHistoryScreen` (dispute sheet) and `TeamAttendanceScreen` (`Approvals` & `Crew` tabs) remain deferred (no Playwright/Detox E2E runner installed per `REL-BLK-002`).
2. **Local Dev & Production Database Migration Sync (`ATT-V3-P7-002`, `INFO`)**: Apply `cd backend && npx prisma migrate deploy` onto `task_management_dev` (preserving existing data per `AGENTS.md` §4) so migration `20270108000000_attendance_workforce_ops_approval_center` (`65` total) is active locally before starting dev servers; deploy backend only after git commit & push via `infrastructure/deploy/deploy-backend.sh`.
3. **Future Scope Notes (`ATT-V3-P7-003`)**: Physical hardware pull-sync device daemons, live field routing maps, Central Report Center redesign, and paid Central Wallet / AI Insights billing (`DEC-215`) remain outside Part 07 scope.
