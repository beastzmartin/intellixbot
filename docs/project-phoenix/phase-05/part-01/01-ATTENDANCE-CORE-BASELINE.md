# Phase 05 · Part 01 — 01: Attendance Core Baseline

**Date:** 2026-12-15  
**Repository:** `/Users/muzammil/Documents/Task Management System `  
**Branch:** `fix/bugs-and-misc-improvements`  
**Git HEAD:** `e701af695986f7ccfd1e389cf1fa65b561faa30b` (alongside existing uncommitted Phase 02 / Phase 03 / location / SaaS workspace changes preserved intact)  
**Scope:** Project Phoenix — Master Execution Prompt 05 · Part 1 of 4 (Attendance Core, Shift Resolution, Work-Date Integrity, Clock-In/Clock-Out & Concurrent Punch Protection)

---

## 1. Baseline Verification Before Part 5.1 Edits

| Suite / Check | Target / Database | Outcome |
|---|---|---|
| `NODE_OPTIONS="--max-old-space-size=3584" npx jest test/unit/hr/ test/unit/hrms/ --runInBand` | Unit specs (`hr/` + `hrms/`) | **11 suites passed, 88 tests passed** (`11.941 s`) |
| `TEST_DATABASE_URL=".../task_management_phx05_test?schema=public&options=-c%20TimeZone%3DUTC" npx jest --config ./test/jest-e2e.json --runInBand --forceExit test/e2e/attendance-hrms-security-postgres.e2e-spec.ts` | PostgreSQL 16 (`84/84` migrations) | **1 suite passed, 21 tests passed** (`17.428 s`) |

*(Note: `task_management_hierarchy_test` on host lacks migration `20270125000000_phx011_workspace_map_allowance`; `task_management_phx05_test` has all `84/84` migrations applied.)*

---

## 2. Authoritative Attendance Domain Architecture

| Concept | Database Representation | Source of Truth / Ownership | Key Code Paths |
|---|---|---|---|
| **Employee** | `Employee` (`employee`) | `EmployeesService`, `AttendanceService.ensureEmployeeRecord` | [employees.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/employees.service.ts), [attendance.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts) |
| **Workspace & Membership** | `Workspace`, `WorkspaceMembership`, `WorkspaceSettings` | `AuthorizationService` (enforces `ACTIVE` membership & tenant scope) | [authorization.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/rbac/services/authorization.service.ts) |
| **Attendance Record (Daily)** | `AttendanceRecord` (`@@unique([workspaceId, employeeId, date])`) | `AttendanceService` + `AttendanceReconciliationService.recalculateEmployeeDay` | [schema.prisma](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/schema.prisma), [attendance-reconciliation.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-reconciliation.service.ts) |
| **Attendance Session** | `AttendanceSession` (`WORK`, `BREAK`, `REMOTE`, `FIELD`, `TRAVEL`, `WAITING`) | `AttendanceService` (`checkIn`, `checkOut`, `switchWorkMode`, `startBreak`, `endBreak`) | [attendance.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts) |
| **Attendance Punch Event** | `AttendancePunchEvent` (`@@unique([workspaceId, idempotencyKey])`) | `AttendanceService` | [attendance.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts) |
| **Shift Definition & Version** | `HrmsShiftDefinition`, `HrmsShiftDefinitionVersion` | `HrmsShiftsHolidaysService`, read/resolved by `AttendanceReconciliationService` | [hrms-shifts-holidays.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-shifts-holidays.service.ts) |
| **Shift Assignment / Roster / Rotation** | `HrmsShiftAssignment`, `HrmsShiftRosterEntry`, `HrmsShiftRotationPattern` | `AttendanceReconciliationService.resolveEffectiveShift` + `resolveAssignedShiftAssignment` | [attendance-calculator.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-calculator.ts), [scheduling-engine.domain.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/scheduling-engine.domain.ts) |
| **Office Timing & Attendance Policy** | `WorkspaceSettings` (`workStartTime`, `workEndTime`, `weeklyHolidays`, `attendanceRules`), `AttendancePolicy` / `HrmsWorkforcePolicy` | `AttendanceReconciliationService.resolveEffectivePolicyForEmployee`, `AttendancePoliciesService`, `attendance-policy.domain.ts` | [attendance-policies.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-policies.service.ts), [attendance-policy.domain.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-policy.domain.ts) |
| **Holiday, Leave, Adjustment** | `HrmsHoliday`, `LeaveRequest`, `HrmsWorkforceRequest`, `HrmsAttendanceAdjustment` | `HrmsLeaveService`, `AttendanceOperationsService`, `HrmsShiftsHolidaysService` | [attendance-operations.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-operations.service.ts), [hrms-leave.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-leave.service.ts) |
| **Closed Period & Finalized Payroll** | `HrmsAttendancePeriod` (`status = 'LOCKED'`), `HrmsPayrollRun` (`FINALIZED`), `AttendanceRecord.{payrollLockedAt, periodLockedAt, lockedPeriodId}` | `HrmsAttendancePeriodService`, `HrmsPayrollRunsService`, guarded by `AttendanceReconciliationService.isDatePeriodLocked` | [hrms-attendance-period.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-attendance-period.service.ts), [hrms-payroll-runs.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts) |

---

## 3. Supported Attendance Entrypoints (Inspected)

| Entrypoint | Controller / Method | Core Handler | Identity & Workspace Auth | Timestamp Source | Duplicate Protection |
|---|---|---|---|---|---|
| **Self Clock-In** (Web / Mobile / QR / Selfie / GPS) | `HrController` -> `clockIn` | `AttendanceService.checkIn` | JWT + `AuthorizationService.assertPermission(ATTENDANCE_CREATE)` + `ensureEmployeeRecord` | **Server-observed `now`** (`clientRecordedAt` metadata only) | `idempotencyKey` (`AttendancePunchEvent`) + open session state |
| **Self Clock-Out** | `HrController` -> `clockOut` | `AttendanceService.checkOut` | JWT + `ATTENDANCE_CREATE` + `ensureEmployeeRecord` | **Server-observed `now`** | `idempotencyKey` + closed session check |
| **Mode Switch / Break Start / Break End** | `HrController` -> `switchWorkMode` / `startBreak` / `endBreak` | `AttendanceService` + `FieldWorkforceService` | JWT + `ATTENDANCE_CREATE` | **Server-observed `now`** | `idempotencyKey` (partial on breaks) |
| **Location Attendance** | `LocationOperationsController` -> `attendanceWithLocation` | `LocationOperationsService` -> `AttendanceService.checkIn`/`checkOut` | JWT + location checks + `ATTENDANCE_CREATE` | Delegates to online `checkIn`/`checkOut` | Delegates `idempotencyKey` |
| **Offline Batch Sync** | `HrController` -> `syncOfflineEvents` | `AttendanceService.syncOfflineEvents` | JWT + `ATTENDANCE_CREATE` + `allowOfflineCheckIn` / `offlineMaxAgeHours` | Validated `dto.occurredAt` (recorded) + `receivedAt` (server) | `AttendancePunchEvent.workspaceId_idempotencyKey` |
| **Biometric Device Webhook** | `AttendanceWebhookController` | `AttendanceService.ingestBiometricWebhook` | HMAC secret + active `AttendanceDeviceAdapter` + credential/code map | Verified device timestamp / server fallback | `(workspaceId, deviceAdapterId, externalEventId)` + `idempotencyKey` |
| **Manual / Regularization / Supervisor / Bulk / Verification** | `AttendanceOperationsController`, `HrController`, `AttendanceVerificationService` | `AttendanceOperationsService`, `AttendanceService`, `AttendanceVerificationService` | Permission + scope + maker-checker approval policy | Explicit administrative / approved event timestamps | Transactional lock + idempotent claim / approval state |

---

## 4. Shift Configuration Ownership & Precedence Baseline

1. **Date-specific Published Roster** (`HrmsShiftRosterEntry` with `publishState !== 'DRAFT'`, including explicit `OFF` / `LEAVE` / `HOLIDAY` markers).
2. **Shift Assignment Pattern / Explicit Scope** (`resolveAssignedShiftAssignment` priority: `EMPLOYEE` > `TEAM` > `DEPARTMENT` > `BRANCH` > `WORKSPACE`, selecting newest effective/updated record).
   - If the matched assignment links an active `HrmsShiftRotationPattern`, expand rotation slot for the operational `dateKey`.
3. **Workspace Default Shift** (`HrmsShiftDefinition` with `isDefault: true`, `status: 'ACTIVE'`, `deletedAt: null`, `isActive: true`).
4. **Workspace Settings Fallback (`DEFAULT_WS`)**: Derived from `WorkspaceSettings.{workStartTime, workEndTime, weeklyHolidays, workingDays, attendanceRules}` when no `HrmsShiftDefinition` applies.

Timezone precedence: Assigned shift `timezone` (when explicit `HrmsShiftDefinition` exists) > `Workspace.timezone` > `'UTC'`. Never device timezone.

---

## 5. Timestamp Semantics Baseline

- **`now` (online `checkIn`/`checkOut`/`startBreak`/`endBreak`/`switchWorkMode`)**: Server `new Date()`. `clientRecordedAt` is recorded only as metadata and never shifts online attendance time or lateness.
- **`occurredAt` (offline sync / biometric webhook)**: Original event timestamp validated against `offlineMaxAgeHours`, future skew tolerance, and chronological ordering; `receivedAt` tracks backend receipt instant.
- **`rawCheckInAt` / `rawCheckOutAt`**: First check-in and last check-out preserved immutably before punch-rounding adjustments.
- **`date` (`dateKey`)**: Normalized UTC midnight (`YYYY-MM-DDT00:00:00.000Z`) representing the resolved business operational date in the authoritative shift/workspace timezone.

---

## 6. Confirmed Batch A Issues Requiring Remediation in Parts 5.1 (Batches B & C)

1. **Workspace-configured `graceMinutes` ignored (`attendance-reconciliation.service.ts`, `scheduling-engine.domain.ts`)**: When `!picked` returns synthetic `DEFAULT_WS`, `graceMinutes` is hardcoded to `15` (and `breakMinutes: 60`) and `mergeShiftAndAttendancePolicy` grants `graceOwner = 'SHIFT_DEFINITION'` whenever `!policy.policyId || policy.scopeType === 'WORKSPACE_SETTINGS'`, silently overriding workspace-admin `graceMinutes` (e.g., `10`).
2. **Single-pass DST conversion error (`workforce-calculator.ts:localDateTimeInTzToUtc`)**: Offset is sampled once at a UTC guess instead of converging at the target local instant, causing 1-hour shifts across DST transition boundaries (e.g., `2026-03-08 03:30 America/New_York`).
3. **Overnight & shift-timezone resolution gaps (`attendance-reconciliation.service.ts`, `attendance-calculator.ts`)**:
   - `resolveOperationalDateKeyForEmployee` computes initial calendar `dateKey` using workspace timezone before inspecting an assigned shift with a different timezone, skips open-session selection in yesterday's check, blocks `CHECK_IN` re-entry when yesterday has `checkOutAt != null` without distinguishing open vs closed overnight shifts cleanly, and uses `dateKey === calKey` instead of `resolvedShiftDateKey` when refreshing `finalShiftRes`.
   - `resolveOperationalDateKey` attributes fresh morning `CHECK_IN` punches (`< end + 4h`) to `yesterdayKey` without knowing whether an active overnight shift session or intended new-day shift applies.
4. **Server UTC date leakage (`AttendanceService.submitCorrection`, `HrmsShiftsHolidaysService`, `HrmsAttendancePeriodService`, `MyWorkplaceService`)**: Uses `new Date().getUTCFullYear()`/`new Date().toISOString().slice(0, 10)` instead of workspace timezone `formatDateKeyInTz`.
5. **Check-out missing shift include & pinned shift preservation (`attendance.service.ts:checkOut`)**: `checkOut` fetches `AttendanceRecord` without `include: { shift: true }`, breaking `existing.shift?.requiredMethods`, and risks losing shift/date stability across mid-shift schedule edits.
6. **Lock placement, error swallowing, and non-transactional queries (`attendance.service.ts`, `attendance-operations.service.ts`, `attendance-reconciliation.service.ts`)**:
   - `checkIn` and `checkOut` compute operational `dateKey`, policy/shift lookup, and open-session checks *outside* `runWithEmployeeLock` instead of resolving authoritative state *after* lock acquisition.
   - `runWithEmployeeLock` swallows `$executeRawUnsafe` failures with `.catch(() => null)` and uses single-arg `hashtext($1)`.
   - `recalculateEmployeeDay` issues `hrmsPayrollRun.findFirst` and `this.outbox?.recordEvent` on `this.prisma` rather than `txClient`, breaking transaction atomicity/rollback (`IT-08`).
   - `approveAttendance` and `resolveDiscrepancy` in `AttendanceService` (plus `APPROVE_RECORDS` / clarify paths in `AttendanceOperationsService`) lack employee locks and/or locked-period guards (`resolveDiscrepancy` updates `discrepancyStatus` even when `discLocked` is true!).
7. **Employee eligibility gap (`AttendanceService.ensureEmployeeRecord`)**: Does not fail closed when an employee record is archived/deleted or `status` is `SUSPENDED` / `TERMINATED` / `RESIGNED` / `DEACTIVATED` (or non-active membership).
8. **Idempotency conflict gaps (`AttendanceService.findIdempotentPunchRecord`, `startBreak`, `endBreak`)**: Does not reject reusing an `idempotencyKey` with a conflicting `eventType` or materially conflicting payload (`occurredAt` / `workMode` / `break`), swallows DB lookup errors, and `endBreak` returns any ended break instead of matching the idempotent operation.
9. **Timestamp tampering / ordering edge cases**: Need strict regression verification that online `checkIn`/`checkOut` ignore client-clock tampering (`clientRecordedAt` backdating) and invalid ordering/clock values never produce negative durations.

---

## 7. Tracking Boundaries (Preserved Canonical Phoenix IDs)

- **PHX-009**: Time-entry privacy & approved-record protection — preserved across Phase 02/03/04 regressions.
- **PHX-028**: Partial work-date & shift timezone alignment covered in Part 5.1; **remains PARTIAL** (Decimal migration/payroll math deferred to Part 5.3).
- **PHX-035**: Deferred to Part 5.4.
- **PHX-036**: Backend core deduplication & conflict binding hardened in Part 5.1; **remains PARTIAL** until client/mobile contracts and offline sync telemetry are verified in Part 5.4.
