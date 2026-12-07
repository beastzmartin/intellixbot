# Deep Integration Report: Existing Attendance Module with HRMS

## 1. Executive Audit Findings & Root-Cause Fixes
Prior to integration, the Attendance (`HrModule`) and HRMS (`HrmsModule`) modules shared database tables (`employees`, `attendance_records`, `leave_requests`) while running partially disconnected workflows:
1. **Employee & Visibility Drift**: `AttendanceService.listAttendance` filtered by `where.userId` only, excluding account-less employees (`userId: null`). `DashboardStatisticsService.buildHrAttendanceOverview` and Web `attendance/reports/page.tsx` keyed daily attendance maps by `userId`. Transfers/archives updated `Employee` without cascading future schedule/leave cleanup.
   - **Fix**: Unified employee lookup on `employeeId` across `AttendanceService`, `HrmsEmployeesService`, `DashboardStatisticsService`, and Web Attendance Reports; `HrmsEmployeesService.transferOrPromote` now triggers post-effective-date attendance recalculation (`AttendanceReconciliationService.reconcileWorkspaceRange`) and `archiveEmployee`/`HrmsOffboardingService.revokeAccessAndCompleteExit` deactivate future shift assignments/roster entries and future pending leave requests while preserving historical attendance and employment records.
2. **Naive Attendance Calculation & Raw Evidence Overwrites**: `AttendanceService.checkIn/checkOut` used only `WorkspaceSettings.workStartTime` (`+15m`) without shift assignments, overnight window resolution, break sessions, geofence policy enforcement, or leave split rules. `HrmsLeaveService.reconcileApprovedLeave` overwrote `status`/`source` and deleted `LEAVE_SYNC` rows on cancellation, risking loss of raw punch context.
   - **Fix**: Created pure `backend/src/modules/hr/domain/attendance-calculator.ts` and `backend/src/modules/hr/services/attendance-reconciliation.service.ts` separating immutable raw evidence (`rawCheckInAt`, `rawCheckOutAt`, `rawSource`, `rawEvidence`) from calculated outcomes (`status`, `workMinutes`, `breakMinutes`, `lateMinutes`, `earlyLeaveMinutes`, `overtimeMinutes`, `paidLeaveMinutes`, `unpaidLeaveMinutes`, `payableUnits`, `discrepancyCode`, `discrepancyStatus`). Added overnight shift operational date-key resolution, multi-session/break tracking (`AttendanceSession`), Location Intelligence (`LocationAttendanceStamp`) geofence enforcement (`BLOCK` / `FLAG_DISCREPANCY` / `WARN`), and scoped policy hierarchy (`EMPLOYEE` > `TEAM` > `DEPARTMENT` > `BRANCH` > `WORKSPACE` > `WorkspaceSettings`).
3. **Disconnected Leave Endpoints**: `/workspaces/:wsId/leave-requests` (`LeaveService`) bypassed HRMS leave balances, ledger entries, and attendance reconciliation.
   - **Fix**: `LeaveService` now links matching `HrmsLeaveType` records, checks/updates `HrmsLeaveBalance` + `HrmsLeaveLedger`, supports `FULL_DAY`/`HALF_DAY`/`HOURLY` leave, permits cancellation of approved leaves, and recalculates affected attendance days cleanly via `AttendanceReconciliationService` without wiping raw punches.
4. **Payroll Double-Counting & Unprotected Finalization**: `HrmsPayrollRunsService.calculateRun` aggregated `LeaveRequest` and `AttendanceRecord` independently, omitted late-deduction rules and shift allowances, and had no cut-off discrepancy gate or post-finalization lock.
   - **Fix**: Deduplicated leave/attendance aggregation via `payableUnits` + `paidLeaveMinutes`, added shift allowances (`HrmsShiftDefinition.shiftAllowanceAmount`/`shiftAllowanceMode`) and policy `lateDeduction` LOP rules, added Payroll Attendance Cut-off Reconciliation (`GET/POST .../attendance-reconciliation` / `reconcile-attendance`), blocked finalization on unwaived `OPEN` discrepancies (`ATTENDANCE_CUTOFF_RECONCILIATION_REQUIRED`), locked included `AttendanceRecord` rows on finalize (`payrollRunId`, `payrollLockedAt`), and routed post-finalization corrections into `HrmsPayrollRetroAdjustment` for review and automatic inclusion in the next open payroll run.
5. **Broken / Hardcoded Frontend Pages**: Web `/attendance/settings` did not persist to the backend, `/attendance/corrections` used hardcoded mock items, `/attendance/devices` showed static ZKTeco buttons instead of honest capture-source telemetry, and `/attendance/page.tsx` computed today's date in UTC rather than workspace timezone.
   - **Fix**: Implemented real DB-backed `/attendance/settings`, `/attendance/corrections` (backed by `HrmsWorkforceRequest` + `ApprovalEngineService` + `NotificationEngineService`), `/attendance/sources`, break start/end endpoints, discrepancy resolution UI, HRMS Employee Profile **Attendance & Shifts** tab (`Web` + `Mobile`), and Payroll Run **Attendance cut-off** & **Retro adjustments** workflows.

## 2. Database Migration (`20261231010000_hrms_attendance_deep_integration`)
- Extended `attendance_records` with `raw_check_in_at`, `raw_check_out_at`, `raw_source`, `raw_evidence`, `break_minutes`, `paid_leave_minutes`, `unpaid_leave_minutes`, `payable_units`, `is_holiday`, `is_weekly_off`, `is_wfh`, `discrepancy_code`, `discrepancy_status`, `discrepancy_resolution_note`, `resolved_by_id`, `resolved_at`, `calculation_version`, `calculated_at`, `calculation_meta`, `payroll_run_id`, and `payroll_locked_at`, backfilling existing rows cleanly.
- Added `attendance_sessions` for multi-segment work, break, remote, and field sessions with geofence metadata.
- Extended `hrms_shift_definitions` with `shift_allowance_amount` and `shift_allowance_mode`.
- Extended `hrms_payroll_runs` with `attendance_cutoff_at`, `attendance_reconciled_at`, `attendance_reconciled_by_id`, and `unresolved_discrepancy_count`.
- Added `hrms_payroll_retro_adjustments` for post-finalization attendance/leave deltas.
- Included companion `rollback.sql` inside `backend/prisma/migrations/20261231010000_hrms_attendance_deep_integration/`.

## 3. Subscription Matrix & Access Boundaries
- **Attendance-only**: Full access to check-in/out, breaks, settings, sources, regularizations, and standalone leave without requiring HRMS.
- **HRMS-only**: Attendance tracker/punch endpoints blocked (`403`); `HrmsAccessService.getSubscriptionState.features.attendanceModuleSubscribed` resolves `false` when `'attendance'` is ungranted or disabled on workspace; authorized manual summary imports (`POST /hrms/attendance/import`) remain supported.
- **HRMS + Attendance**: Full bidirectional leave/attendance/shift/geofence/payroll cut-off/retro-adjustment synchronization.
- **Expired / Suspended / Reactivated**: Preserves historical records and supports idempotent range reconciliation (`reconcileAttendance`).

## 4. Verification Summary
- **Backend Build & OpenAPI**: `nest build` exit 0; `contracts/api/openapi.json` exported cleanly.
- **Backend Unit Tests (`backend/test/unit/`)**: 4 suites, `48/48` passed (`attendance-calculator.spec.ts` `7/7`, `hrms.spec.ts`, `hrms-workforce.spec.ts`, `hrms-payroll.spec.ts`).
- **Backend PostgreSQL 16 E2E (`backend/test/e2e/hrms-attendance-deep-integration.e2e-spec.ts`)**: `5/5` passed covering Attendance-only workspace persistence/break tracking, HRMS-only tracker isolation + manual import, Leave/Punch conflict preservation & cancellation restore, Payroll cut-off lock + post-finalization retro adjustments, and Employee transfer/offboarding/profile summary sync + cross-tenant isolation.
- **Web Frontend**: Programmatic `tsc` check (excluding unrelated pre-existing syntax error in `src/app/notifications/page.tsx`) -> `WEB_TSC_OK` (0 errors); `npm test` -> `37/37` suites, `206/206` passed.
- **Mobile Frontend**: Verified via `tsc --noEmit`, ESLint on all touched mobile files, and `npx jest tests/unit/hrms.test.ts` (`6/6` passed).
- **Deferred**: Signed-in browser UI walkthrough and native device interactive pass (noted in `.ai/KNOWN_ISSUES.md` §61).

---

## 5. Deep Integration v2 Extension: Rotational Shifts, Attendance 2.0 Closing & Payroll Snapshots (2026-12-06)

### 5.1 Architectural Additions (`backend/prisma/migrations/20261231030000_hrms_attendance_period_closing/`)
- **Schema & Migration** (applied to `task_management_dev` and `task_management_hierarchy_test`, 55 migrations total, with companion `rollback.sql`):
  - Extended `attendance_records` with `is_on_duty`, `raw_overtime_minutes`, `approved_overtime_minutes`, `locked_period_id`, and `period_locked_at`.
  - Extended `hrms_payroll_runs` with `attendance_period_id`, `attendance_period_version`, and `attendance_snapshot_hash`.
  - Added `hrms_attendance_periods` (`HrmsAttendancePeriod`) and `hrms_attendance_period_snapshots` (`HrmsAttendancePeriodSnapshot`) for versioned monthly review, approval, immutable closing snapshots, and controlled reopening.

### 5.2 Backend Capabilities & Fixes
- **Shared Rotational Shift & Attendance 2.0 Calculator (`attendance-calculator.ts`, `attendance-reconciliation.service.ts`)**:
  - Exported shared `resolveAssignedShiftAssignment` handling deterministic precedence (`EMPLOYEE > TEAM > DEPARTMENT > BRANCH > WORK_LOCATION > WORKSPACE`) plus rotational shift cycles (`rotationGroup`, `rotationCycleDays`, `rotationOrder`).
  - Added `joiningDate` / `exitDate` employment-window boundary enforcement, approved `ON_DUTY` reconciliation, `overtimeRequiresApproval` split (`rawOvertimeMinutes` vs `approvedOvertimeMinutes`), and locked-period write guards (`isDatePeriodLocked`).
- **Monthly Attendance Period Closing (`HrmsAttendancePeriodService`, `hrms.controller.ts`, `hrms-workforce-coordinator.service.ts`)**:
  - Added `POST /hrms/attendance-periods/prepare`, `GET /hrms/attendance-periods`, `GET /hrms/attendance-periods/:periodKey`, `POST .../submit`, `POST .../decide`, `POST .../lock`, and `POST .../reopen`.
  - Enforces pre-closing blocker checks (`409` on unresolved discrepancies / pending leave / pending workforce requests), integrates with `ApprovalEngineService` (`HRMS_ATTENDANCE_PERIOD`), freezes `AttendanceRecord` rows with `lockedPeriodId` + `periodLockedAt`, generates immutable SHA-256 `HrmsAttendancePeriodSnapshot` rows, requires `reason` (`>= 5` chars) to reopen, increments period `version`, and blocks reopening after payroll run finalization (`409`).
- **Comp-Off, Recalculation & Workspace Backfill (`hrms-shifts-holidays.service.ts`, `hrms-employees.service.ts`)**:
  - Added idempotent holiday/weekly-off compensatory leave credit (`POST /hrms/attendance/:recordId/comp-off`) and controlled attendance recalculation on holiday, shift, assignment, and roster mutations.
  - Added idempotent workspace member & Attendance 2.0 backfill (`POST /hrms/employees/sync-workspace`), expanded `getEmployeeAttendanceSummary` lookback window up to `365` days with Attendance 2.0 metrics and `recentPunchEvents`, and restored self-service `updateEmployee` (`assertAnyAccess`) with `RESTRICTED_FIELD_CORRECTION_REQUIRED` guard.
- **Payroll Snapshot Consumption & Targeted Run Fix (`hrms-payroll-runs.service.ts`)**:
  - Updated `calculateRun` to prefer locked `HrmsAttendancePeriodSnapshot` rows (`attendanceSource: 'ATTENDANCE_PERIOD_SNAPSHOT'`) when closing snapshots exist while preserving `ATTENDANCE_RECORD` / `HRMS_STANDALONE` fallbacks and enforcing unclosed-period / cut-off checks in `finalizeRun` without auto-finalizing salaries.
  - Persisted `scopedEmployeeIds` inside `statutorySnapshot` so recalculating a scoped payroll run via `POST /runs/:runId/calculate` does not pull unrelated unconfigured employees into the run.

### 5.3 Web & Mobile Surfaces Updated
- **Web (`web-frontend/src/`)**: Updated `lib/api/hrms.api.ts`, `app/hrms/shifts/page.tsx`, `app/hrms/payroll/runs/page.tsx` (Monthly Attendance Closing workflow + accessible `NativeModalDialog` controlled reopen), `app/hrms/employees/[employeeId]/page.tsx`, `app/hrms/me/page.tsx`, `app/hrms/team/page.tsx`, and `app/hrms/settings/page.tsx` (`Sync workspace members & attendance`).
- **Mobile (`mobile-frontend/src/`)**: Regenerated `src/api/generated/openapi.ts` (`check:api-drift` OK), updated `config/api.ts`, `features/hrms/api.ts`, and `features/hrms/screens/{HrmsShiftsScreen,HrmsEmployeeProfileScreen,HrmsSelfServiceScreen,HrmsManagerHubScreen}.tsx`.

### 5.4 Final Verified Automated Test Results (2026-12-06, Post-Final Edit)
- **Backend Build & OpenAPI**: `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npm run build` exit 0; `TS_NODE_TRANSPILE_ONLY=1 npm run openapi:export` updated `contracts/api/openapi.json` (`1.7M`).
- **Backend Unit Suites (`7/7` suites, `81/81` PASS)**: `attendance-calculator.spec.ts`, `hrms.spec.ts`, `hrms-workforce.spec.ts`, `hrms-payroll.spec.ts`, `hrms-lifecycle.spec.ts`, `hrms-part05-ecosystem.spec.ts`, `multi-workspace-rbac-hr.spec.ts`.
- **Backend PostgreSQL 16 E2E Suites (`3/3` suites, `14/14` PASS)**:
  - `test/e2e/attendance-workforce-v2.e2e-spec.ts` (**5/5 PASS**)
  - `test/e2e/hrms-attendance-deep-integration.e2e-spec.ts` (**5/5 PASS**)
  - `test/e2e/hrms-attendance-v2-deep-integration.e2e-spec.ts` (**4/4 PASS**)
- **Mobile Frontend**: `check:api-drift` OK, `check:permissions-drift` (`300` keys OK), ESLint (`0` errors; `5` pre-existing warnings), `tsc --noEmit` (`0` errors), Jest **3/3 suites, 23/23 PASS** (`attendance-leave.test.ts`, `hrms.test.ts`, `prompt7-parity-cache-offline.test.ts`).
- **Web Frontend**: `npx tsc --noEmit` (`0` errors across all HRMS and Attendance files; `4` unrelated concurrent errors in `AdvancedBuilder.tsx` & `graph.ts`), `npm test` (**37/38 suites, 211/212 PASS**; `hrms.test.ts` + `hrms-payroll.test.ts` **8/8 PASS**; `1` unrelated concurrent failure in `automation-advanced-graph.test.ts`).
- **Deferred**: Signed-in browser UI walkthrough and native device walkthrough (`.ai/KNOWN_ISSUES.md` §64).
