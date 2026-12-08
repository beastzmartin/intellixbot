# Intellix.Bot — Attendance 3.0 Part 10 Implementation Report

## 1. Executive Summary

**Milestone:** Attendance 3.0 — Part 10: Advanced HRMS, Attendance, Leave & Payroll Deep Integration  
**Date:** 2026-12-08  
**Branch:** `feat/mobile-app`  
**Status:** Complete & Verified (Backend + OpenAPI + Web Frontend + Mobile Frontend against PostgreSQL 16)  
**Intentional Exclusion:** **Part 08** (physical biometric hardware, RFID, NFC, fingerprint terminals, and shared kiosk devices) remains intentionally deferred per project governance.

Part 10 deepens and unifies the existing Attendance, HRMS, Leave, Compensation, and Payroll engines into one cohesive, server-authoritative workforce ecosystem without creating parallel employee directories, leave engines, payroll calculators, or attendance ledgers. Across pure domain calculations, additive PostgreSQL schema evolution (`20270110000000_hrms_attendance_payroll_deep_integration`), service orchestration, OpenAPI contracts, Web Frontend consoles, Mobile Frontend screens, and outbox-driven automation triggers, every attendance event, leave conflict, compensatory off lot, monthly period snapshot, payroll calculation, and post-finalization retro adjustment flows deterministically with full auditability and lock immutability.

---

## 2. Reused Infrastructure vs. New Capabilities

Following strict **skip-what-works, extend-in-place** discipline, existing subsystems were reused rather than duplicated:

- **Employee Master & Identity (`Employee`):** Reused as the single source of truth across Attendance and HRMS, including active workspace synchronization (`POST .../hrms/employees/sync-workspace`) and accountless worker support (`userId: null`) for crew supervisors, rosters, attendance periods, payroll runs, and exit workflows.
- **Workforce Attendance & Reconciliation (`AttendanceRecord`, `AttendanceSession`, `AttendancePunchEvent`, `AttendanceReconciliationService`):** Preserved as the authoritative daily attendance and session record.
- **Leave Management (`LeaveRequest`, `HrmsLeavePolicy`, `HrmsLeaveLedger`, `HrmsLeaveService`):** Extended in place with leave-vs-attendance conflict tracking, dynamic hourly duration conversion (`resolveLeaveDurationUnits`), FIFO compensatory off tracking, and atomic post-exit leave release.
- **Monthly Closing (`HrmsAttendancePeriod`, `HrmsAttendancePeriodSnapshot`, `HrmsAttendancePeriodService`):** Extended with weighted readiness scoring, categorized overtime buckets, itemized shift/night/weekend/holiday/field allowances, canonical SHA-256 snapshot verification, version diffs, and targeted filter recalculation.
- **Payroll & Statutory Calculation (`HrmsPayrollSetting`, `HrmsPayrollInput`, `HrmsPayrollRun`, `HrmsPayrollRunItem`, `HrmsPayrollRetroAdjustment`, `HrmsPayrollRunsService`):** Extended with weekend/holiday/night overtime multipliers, `overtimePayWithCompOffAllowed` double-dipping policy, `CALENDAR_DAYS`/`WORKING_DAYS` unified LOP proration, itemized allowance payouts, readiness gating, salary impact simulation, and retro valuation preview + counter-entry reversal.
- **Enterprise Automations (`HrmsAutomationService`, `AutomationCapabilityRegistry`, `OutboxService`):** Extended with Part 10 trigger capabilities and transactional domain events with zero duplicate notification pipelines.

---

## 3. Defects Discovered & Fixed During Live PostgreSQL 16 Verification

Running end-to-end integration suites against real PostgreSQL 16 uncovered six concrete bugs, all resolved and verified:

1. **Leave-Attendance Conflict Audit Persistence (`hrms-workforce-integration.service.ts`):**  
   `listLeaveAttendanceConflicts` previously queried `prisma.auditLog` instead of `prisma.hrmsAuditLog` (using `actorId`), causing resolved and waived conflict states to drop back to `OPEN` on reload. Fixed to query `prisma.hrmsAuditLog` and map `actorId`.
2. **Post-Lock Timestamp Self-Trigger & JSONB Key Ordering SHA-256 Mismatch (`hrms-attendance-period.service.ts`):**  
   - `lockPeriod` updated `attendanceRecord.updateMany` without ordering `updatedAt` strictly before the stamped `lockedAt`, causing `verifyPeriodSnapshotIntegrity` to report false `postLockModifiedCount > 0`. Fixed by stamping `updatedAt: now` explicitly prior to `lockedAt = new Date()`.
   - Raw `JSON.stringify` over PostgreSQL `JSONB` columns failed SHA-256 integrity checks after round-trip because PostgreSQL reorders object keys in `JSONB`. Replaced raw hashing with recursive key-sorted `canonicalStringify`, aligned snapshot sort ordering, and normalized `round2(...)` float coercion.
3. **PostgreSQL Transaction Abort on Exit Leave Release (`hrms-leave-lifecycle.helper.ts`):**  
   `releaseEmployeeExitLeavesInTx` passed non-existent `completedAt` to `ApprovalRequest.updateMany` (fixed to `cancelledAt: now, resolvedAt: now`) and lacked pre-insert `idempotencyKey` `findFirst` checks before `tx.hrmsLeaveLedger.create`, which aborted PostgreSQL transactions on duplicate replay. Both fixed inside transactional bounds.
4. **Default Compensatory Leave Policy Blocked Double-Claim Check (`hrms-leave.service.ts`):**  
   `ensureDefaultLeaveSetup` initialized default `COMPENSATORY` policies with `compOffEnabled: false`, returning `400 COMP_OFF_DISABLED` before double-claim detection (`409 COMP_OFF_OT_DOUBLE_CLAIM`) could run. Fixed with `compOffEnabled: seed.code === 'COMPENSATORY'`.
5. **Holiday Comp-Off Body Rejected Under `forbidNonWhitelisted` (`hrms-workforce.dto.ts`, `hrms.controller.ts`):**  
   `POST .../hrms/attendance/:recordId/comp-off` previously used an inline parameter type `{ days?: number }` instead of a class-validator DTO, causing Nest `ValidationPipe` (`forbidNonWhitelisted`) to reject `{ days }`. Added `GrantHolidayCompOffDto` (`days?: number`, `@Min(0.25) @Max(5)`).
6. **Wall-Clock Clamping on Post-Finalization Retro Period Target (`attendance-reconciliation.service.ts`):**  
   `resolvedTargetPeriod` clamped the target payroll period to wall-clock `new Date()` (`2026-12`), collapsing historical next-month retro targeting (e.g. `2026-06` for finalized May, `2026-08` for finalized July). Updated lines 1265–1282 to inspect the latest `FINALIZED` non-reversed `HrmsPayrollRun` (`>= minTarget`) instead of wall-clock clamping. Verified across `hrms-attendance-deep-integration`, `hrms-attendance-v2-deep-integration`, and `attendance-v3-part10-postgres` (`7/7` Batch B E2E suites passing).

---

## 4. Database Schema & Additive Migration

Migration: [`backend/prisma/migrations/20270110000000_hrms_attendance_payroll_deep_integration/migration.sql`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/migrations/20270110000000_hrms_attendance_payroll_deep_integration/migration.sql) (migration `67` of `67`, purely additive `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`, preserving all existing user, workspace, attendance, leave, and payroll records):

| Table | Additive Columns / Indexes |
| --- | --- |
| `attendance_records` | `overtime_category`, `weekday_overtime_minutes`, `weekend_overtime_minutes`, `holiday_overtime_minutes`, `night_overtime_minutes`, `night_work_minutes`, `leave_conflict_status` (`NONE`), `leave_conflict_summary` (`JSONB`) |
| `leave_requests` | `conflict_status` (`NONE`), `conflict_resolution_note`, `conflict_resolved_by_id`, `conflict_resolved_at`, `payroll_period_locked`, `retro_adjustment_id` |
| `hrms_leave_policies` | `comp_off_enabled` (`false`), `comp_off_expiry_days` (`90`), `comp_off_encashable` (`false`) |
| `hrms_leave_ledgers` | `attendance_record_id`, `workforce_request_id`, `remaining_days`, `expired_at`, `expired_by_id` + index `(workspace_id, employee_id, entry_type, expires_at)` |
| `hrms_shift_definitions` | `night_allowance_amount`, `weekend_allowance_amount`, `holiday_allowance_amount`, `field_allowance_amount` |
| `hrms_workforce_requests` | `approved_minutes`, `overtime_category`, `compensation_mode` (`PAY`) |
| `hrms_payroll_settings` | `overtime_pay_with_comp_off_allowed` (`false`), `weekend_overtime_multiplier` (`2.0`), `holiday_overtime_multiplier` (`2.5`), `night_overtime_multiplier` (`1.75`) |
| `hrms_payroll_retro_adjustments` | `source_period_key`, `source_snapshot_id`, `idempotency_key`, `delta_category` (`ATTENDANCE_CHANGE`), `delta_breakdown` (`JSONB`), `reversal_of_id`, `reversed_at`, `reversed_by_id`, `reversal_reason` + unique index `(workspace_id, idempotency_key)` & index `(workspace_id, source_period_key)` |
| `hrms_attendance_periods` | `readiness_score` (`100`), `closing_checklist_json` (`JSONB`), `blocker_count` (`0`), `warning_count` (`0`), `total_shift_allowance` (`0`), `total_overtime_pay_hours` (`0`) |
| `hrms_attendance_period_snapshots` | `lop_day_basis_applied` (`CALENDAR_DAYS`), `late_deduction_days` (`0`), `weekday_overtime_minutes`, `weekend_overtime_minutes`, `holiday_overtime_minutes`, `night_overtime_minutes`, `shift_allowance_amount`, `night_allowance_amount`, `weekend_allowance_amount`, `holiday_allowance_amount`, `field_allowance_amount`, `allowance_breakdown_json` (`JSONB`) |

---

## 5. Pure Domain Integration Engine

[`backend/src/modules/hrms/domain/hrms-attendance-integration.domain.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hrms-attendance-integration.domain.ts) centralizes deterministic calculations (covered by [`attendance-part10-domain.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/hrms/attendance-part10-domain.spec.ts)):

- `resolveShiftDailyMinutes` & `resolveLeaveDurationUnits`: replaces hardcoded `8`-hour divisors when converting `HOURLY` / `HALF_DAY` / `FULL_DAY` leaves using active shift duration or workspace `standardDailyHours`.
- `computeNightWindowOverlapMinutes`: computes exact overlap across midnight in the employee's resolved IANA timezone without hardcoding `22:00..06:00`.
- `categorizeOvertimeMinutes`: partitions approved overtime exclusively across `weekdayOvertimeMinutes`, `weekendOvertimeMinutes`, `holidayOvertimeMinutes`, and `nightOvertimeMinutes` without double-counting any single minute.
- `computeLateDeductionDays`: calculates attendance policy late-to-day / LOP deduction equivalents.
- `computeShiftAndWorkAllowances`: evaluates shift, night, weekend, holiday, and field allowances with `PER_MONTH` proration and itemized breakdown JSON.
- `classifyLeaveAttendanceConflicts`: detects full-day, half-day, and hourly punch collisions against approved leaves plus WFH/overtime and holiday/weekly-off conflicts.
- `evaluateCompOffLotsFifo`: tracks FIFO credit lots, consumed debits, expired days, and active remaining balances.
- `resolveProrationBasisDays` & `computeUnifiedPayableAndLop`: unifies `CALENDAR_DAYS` vs `WORKING_DAYS` LOP and late deductions consistently between attendance period snapshots and `payroll-calculator.ts`.
- `evaluatePeriodReadiness`: computes readiness score (`0..100`) and weighted closing checklist across blockers and warnings.
- `computeAttendanceTaskUtilization`: calculates Attendance work minutes vs Task `TimeEntry` logged minutes strictly as advisory insights (`payrollImpact: 'NONE'`).

---

## 6. Multi-Subscription Degradation & Accountless Workforce Support

Verified against live PostgreSQL 16 `WorkspaceSubscription` and `EntitlementsService`:

- **HRMS-Only (`hrms: true, attendance: false, tasks: false`):** Full payroll runs execute cleanly using manual `GET/POST .../workspaces/:workspaceId/hrms/payroll/inputs` (`HrmsPayrollInput`), statutory rules, and leave balances without requiring the Attendance or Tasks modules.
- **HRMS + Attendance (`tasks: false`):** Automated attendance-to-payroll sync, leave conflicts, comp-off FIFO, and period snapshots operate normally; task utilization endpoints degrade gracefully (`taskTimeEnabled: false`, `loggedTaskMinutes: 0`, `payrollImpact: 'NONE'`).
- **Accountless Employees (`userId: null`):** Supported natively across directory onboarding, shift scheduling, leave balance & exit leave release (`releaseEmployeeExitLeavesInTx`), task availability reporting, attendance periods, and payroll calculations.

---

## 7. Backend Services, DTOs & API Surface

### DTOs ([`hrms-part10.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms-part10.dto.ts) & [`hrms-workforce.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms-workforce.dto.ts))
`SalaryImpactPreviewDto`, `ResolveLeaveConflictDto`, `SweepCompOffExpiryDto`, `AdjustCompOffLedgerDto`, `ReverseRetroAdjustmentDto`, `ConsistencyRepairDto` (`CONSISTENCY_CATEGORIES`), and `GrantHolidayCompOffDto`.

### Core Services Extended / Added
- [`hrms-workforce-integration.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-workforce-integration.service.ts): `previewSalaryImpact`, `getPayrollReadinessCenter`, `listLeaveAttendanceConflicts`, `resolveLeaveAttendanceConflict`, `listCompOffLedgerAndSummary`, `adjustCompOffLedger`, `getConsistencyDiagnostics`, `runConsistencyRepair`, and `getAttendanceVsTaskUtilization`.
- [`hrms-attendance-period.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-attendance-period.service.ts): readiness scoring, targeted prepare filters (`employeeIds`, `departmentId`, `branchId`, `teamId`), allowance & categorized OT snapshot fields, canonical SHA-256 verification, version diffs, and post-lock mutation detection (`verifyPeriodSnapshotIntegrity`).
- [`hrms-payroll-runs.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts): itemized shift/work allowances, weekend/holiday/night OT multipliers, `overtimePayWithCompOffAllowed` guard, readiness enforcement, `previewRetroAdjustmentValuation`, and `reverseRetroAdjustment`.
- [`hrms-leave.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-leave.service.ts) & [`hrms-leave-lifecycle.helper.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-leave-lifecycle.helper.ts): FIFO Comp-Off expiry sweep (`sweepExpiredCompOffLots`), conflict emission on overlapping leave/attendance, double-claim checks, and atomic post-exit leave release on separation.
- [`hrms-employees.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-employees.service.ts) & [`hrms-self-service.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-self-service.service.ts): unified `currentPeriodProjection` (or `attendanceSummary` projection fields in self-service), `compOffSummary`, `retroAdjustments`, `leaveAttendanceConflicts`, and advisory `taskUtilizationSummary` (`payrollImpact: 'NONE'`).

### Endpoints Added / Enhanced (all exported to [`contracts/api/openapi.json`](file:///Users/muzammil/Documents/Task%20Management%20System%20/contracts/api/openapi.json))

| Controller Base | Method & Path | Summary |
| --- | --- | --- |
| `workspaces/:workspaceId/hrms` | `GET leave/conflicts` | Detect and list leave vs attendance punch, holiday, weekly-off & WFH/OD overlaps |
| `workspaces/:workspaceId/hrms` | `POST leave/conflicts/resolve` | Resolve, waive, or re-reconcile a detected conflict (`WAIVE_CONFLICT` / `MARK_RESOLVED` / `RECONCILE_RECORD`) |
| `workspaces/:workspaceId/hrms` | `GET leave/comp-off/ledger` | Fetch Comp-Off FIFO lots, expiring quantities & audit trail |
| `workspaces/:workspaceId/hrms` | `POST leave/comp-off/sweep-expiry` | Run idempotent FIFO Comp-Off expiration sweep (`dryRun` supported) |
| `workspaces/:workspaceId/hrms` | `POST leave/comp-off/adjust` | Authorized FIFO Comp-Off credit, revocation, or expiration adjustment |
| `workspaces/:workspaceId/hrms` | `POST attendance/:recordId/comp-off` | Idempotently grant holiday/weekly-off Comp-Off (`GrantHolidayCompOffDto`) |
| `workspaces/:workspaceId/hrms` | `GET attendance-periods/:periodKey/verify-snapshots` | Verify per-row/period canonical SHA-256 snapshot integrity, lock immutability & version diffs |
| `workspaces/:workspaceId/hrms` | `GET integration/consistency` | Read-only cross-module consistency diagnostics scan |
| `workspaces/:workspaceId/hrms` | `POST integration/consistency/repair` | Consistency repair (`dryRun` supported; never mutates locked periods) |
| `workspaces/:workspaceId/hrms` | `GET analytics/attendance-utilization` | Advisory Attendance vs Task Time Tracking utilization (`payrollImpact: 'NONE'`) |
| `workspaces/:workspaceId/hrms/payroll` | `GET readiness` | Unified Payroll & Monthly Attendance Closing Readiness center |
| `workspaces/:workspaceId/hrms/payroll` | `POST salary-impact-preview` | Side-effect-free salary impact simulator (strictly payroll/compensation RBAC-gated) |
| `workspaces/:workspaceId/hrms/payroll` | `GET retro-adjustments/:adjustmentId/preview` | Monetary compensation-based valuation preview of a retro adjustment |
| `workspaces/:workspaceId/hrms/payroll` | `POST retro-adjustments/:adjustmentId/reverse` | Reverse retro adjustment with audit trail & counter-entry |

---

## 8. Automation Capabilities & Outbox Event Wiring

Registered in `HRMS_AUTOMATION_CAPABILITIES` inside [`hrms-automation.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-automation.service.ts) and emitted transactionally via existing `OutboxService`:

- **`hrms.leave_conflict_detected`** -> `hrms.leave.conflict_detected`
- **`hrms.compoff_lifecycle`** -> `hrms.compoff.credited`, `hrms.compoff.expiring`
- **`hrms.attendance_period_integration`** -> `hrms.attendance_period.ready`, `hrms.attendance_period.locked`, `hrms.payroll.readiness_blocked`
- **`hrms.payroll_lifecycle`** -> `hrms.payroll.retro_created`, `hrms.payroll.retro_decided`, `hrms.payroll.finalized`
- Alongside existing triggers: `hrms.leave.submitted`, `hrms.leave.decided`, and notification event `hrms.payslip.published`.

---

## 9. Web Frontend Implementation (`web-frontend/`)

- **API Clients:** Updated [`hrms-payroll.api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/hrms-payroll.api.ts) and [`hrms.api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/api/hrms.api.ts) with OT multiplier & `overtimePayWithCompOffAllowed` types plus `getReadiness`, `previewSalaryImpact`, `previewRetroAdjustment`, `reverseRetroAdjustment`, targeted `prepareAttendancePeriod`, `verifyAttendancePeriodSnapshots`, `listLeaveConflicts`, `resolveLeaveConflict`, `getCompOffLedger`, `sweepCompOffExpiry`, `adjustCompOffLedger`, `getConsistencyDiagnostics`, `repairConsistency`, `getAttendanceTaskUtilization`, and `getTaskAvailability`.
- **Upgraded Screens:**
  - [`web-frontend/src/app/hrms/payroll/settings/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/payroll/settings/page.tsx): configurable `standardWorkingDays`, `standardDailyHours`, `weekendOvertimeMultiplier`, `holidayOvertimeMultiplier`, `nightOvertimeMultiplier`, and `overtimePayWithCompOffAllowed`.
  - [`web-frontend/src/app/hrms/payroll/runs/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/payroll/runs/page.tsx): 5-step Readiness Center banner, Salary Impact Simulator dialog, Manual Payroll Inputs drawer (`source: 'MANUAL'`, mandatory `reason`), Consistency Diagnostics & Dry-Run Repair dialog (locked periods preserved), Item Breakdown dialog (categorized OT + itemized allowances + retro), searchable snapshot table with late deduction / OT breakdown / allowance columns & optional targeted dept prepare, Snapshot Integrity & Version Diff dialog, and Retro valuation preview + Reversal dialog.
  - [`web-frontend/src/app/hrms/leave/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/leave/page.tsx): new `Attendance conflicts` tab (`OPEN`/`RESOLVED`/`WAIVED` filter + `Reconcile`/`Waive` actions) and `Comp-Off FIFO Lots & Expiry Sweep` panel (`lotCount`, `totalExpiredDays`, dry-run/execute sweep, FIFO adjust modal) in `Balances & ledger`.
  - [`web-frontend/src/app/hrms/employees/[employeeId]/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/employees/%5BemployeeId%5D/page.tsx): `Current Cycle Projection` (payable/LOP, basis, late deduction, categorized OT, allowances, Comp-Off FIFO balance, and advisory task utilization `payrollImpact: NONE`).
  - [`web-frontend/src/app/hrms/me/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/me/page.tsx): deduplicated legacy summary into `Attendance & Leave Projection` + compact `Payable attendance & retro inputs` card.
  - [`web-frontend/src/app/hrms/analytics/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/hrms/analytics/page.tsx) & [`web-frontend/src/app/attendance/operations/page.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/operations/page.tsx): added advisory `Attendance vs Task Time Utilization` panel and quick links to `Leave Conflicts` / `Payroll Readiness`.

---

## 10. Mobile Frontend Implementation (`mobile-frontend/`)

- Regenerated [`mobile-frontend/src/api/generated/openapi.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/api/generated/openapi.ts) from `contracts/api/openapi.json`.
- Updated [`mobile-frontend/src/config/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/config/api.ts) and [`mobile-frontend/src/features/hrms/api.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/api.ts) with Part 10 schemas & fetchers while passing `check:permissions-drift` (`300/300`) and `check:api-drift`.
- Upgraded existing HRMS screens (`exactOptionalPropertyTypes`-compliant) without duplicating navigation flows:
  - [`HrmsEmployeeProfileScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsEmployeeProfileScreen.tsx)
  - [`HrmsSelfServiceScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsSelfServiceScreen.tsx)
  - [`HrmsLeaveScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsLeaveScreen.tsx)
  - [`HrmsAnalyticsScreen.tsx`](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/hrms/screens/HrmsAnalyticsScreen.tsx)

---

## 11. Verification & Test Matrix (All Post-Final-Edit Results)

| Check Scope | Command / Task | Result |
| --- | --- | --- |
| **Backend TypeScript + Production Build** | `cd backend && NODE_OPTIONS="--max-old-space-size=6144" npx tsc --noEmit && npm run build` (`task-8434`) | **PASS** — `0` TS errors, clean `nest build` |
| **Backend HR & HRMS Unit Suites** | `npx jest --testPathPattern="test/unit/(hr/\|hrms/\|hrms)" --runInBand` (`task-8434`) | **PASS** — `15/15` suites, `136/136` tests (`26.544 s`), incl. [`attendance-part10-domain.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/hrms/attendance-part10-domain.spec.ts) (`9/9` unit cases) |
| **Backend PG16 E2E — Batch A (Parts 01–05, Workforce v2, Platform Ecosystem)** | `npx jest --config test/jest-e2e.json --testPathPattern="test/e2e/(attendance-v3-part0[1-5]-postgres\|attendance-workforce-v2\|attendance-platform-ecosystem)\.e2e-spec\.ts$" --runInBand --forceExit` (`task-8441`) | **PASS** — `7/7` suites, `31/31` tests (`128.927 s`) |
| **Backend PG16 E2E — Batch B (Part 10, Deep Integration v1/v2, Ecosystem, Parts 06/07/09)** | `npx jest --config test/jest-e2e.json` Batch B (`task-8427`) | **PASS** — `7/7` suites, `31/31` tests (`145.238 s`), incl. [`attendance-v3-part10-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/attendance-v3-part10-postgres.e2e-spec.ts) (`4/4` tests, `19.896 s`) |
| **Combined Backend PG16 E2E (Batch A + B)** | Sum of `task-8441` + `task-8427` | **PASS** — `14/14` suites, `62/62` tests, `0` skipped, `0` failed |
| **Web Frontend Unit Tests** | `cd web-frontend && npm test` (`task-8427`) | **PASS** — `48/48` suites, `246/246` tests, `0` skipped, `0` failed (`3389.099 ms`) |
| **Web Frontend Typecheck & Production Build** | `cd web-frontend && npx tsc --noEmit && npm run build` (`task-8382`, unchanged since) | **PASS** — `0` TS errors, Next.js `14.2.35`, `115/115` static pages compiled |
| **Mobile Contract Drift, TS & ESLint** | `cd mobile-frontend` (`task-8373`, unchanged since) | **PASS** — `check:permissions-drift` (`300/300` OK), `check:api-drift` (OK), `tsc --noEmit` (`0` errors), targeted `eslint` (`0` errors, `0` warnings) |
| **Mobile Jest Test Suite** | `cd mobile-frontend && npm test` (`task-8373`, unchanged since) | **64 passed, 12 skipped (76 total suites) \| 1,081 passed, 72 skipped (1,153 total tests)** (`2.582 s`) — `12` React Native component-render suites pre-skipped by mobile Jest configuration |

---

## 12. Known Limitations, Operational Notes & Deferred Scope

- **Part 08 Intentionally Deferred:** Biometric push/pull device listeners (ZKTeco/Anviz/Hikvision), RFID/NFC readers, fingerprint templates, and shared kiosk terminals remain intentionally deferred.
- **Outside Part 10 Scope:** Attendance 3.0 Part 11 Central Report Center redesign and Central Wallet notification billing (`DEC-215`) remain outside Part 10 scope.
- **Database Safety:** All PostgreSQL 16 volumes, test/dev databases, user accounts, attendance histories, and payroll runs remain intact with zero resets or destructive migrations.
- **Mobile RN-Render Skips:** `12` React Native component-render Jest suites (`72` tests) remain skipped by existing mobile Jest configuration, while all `64` logic/store/API/screen-helper suites (`1,081` tests) passed alongside contract/type/lint verification.
- **Unit Mock Note:** In `test/unit/hrms-payroll.spec.ts`, `HrmsAutomationService` logs non-fatal `[HrmsAutomationService] Scheduling sweep failed for ws-1` warnings because the mock Prisma client omits an optional `updateMany` stub; all assertions pass cleanly.
