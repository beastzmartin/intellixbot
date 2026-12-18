# Project Phoenix — Phase 05, Part 03: Financial Precision Inventory

- **Phase / Part**: Phase 05 · Part 03 (`PHX-028` — Precision Facet)
- **Git Baseline**: Branch `fix/bugs-and-misc-improvements` @ `e701af695986f7ccfd1e389cf1fa6558aca8f`
- **Scope Boundary**: Exact Decimal arithmetic, fractional attendance/leave units, monthly reconciliation, payroll-input snapshots, retro precision, and safe precision migration ONLY. Location-history retention (`PHX-028` Facet 2) and `PHX-024`/`PHX-025`/`PHX-026`/`PHX-035`/`PHX-036` are strictly out of scope.

---

## 1. Reconciliation of the Historical 16-Column Float Audit

### 1.1 Audit Provenance & Availability
- `audits/full-project-reaudit/07_ATTENDANCE_AND_TIME_TRACKING.md` (line 79) cites `"AttendanceRecord.payableUnits, AttendanceMonthlySummary.payableUnits, plus 14 HRMS attendance snapshot/leave/retro Float columns (total 16 Float columns audited)"` referencing an earlier `ATTENDANCE_MODULE_AUDIT.md`.
- `audits/full-project-reaudit/08_HRMS_PAYROLL_AND_EMPLOYEE_SELF_SERVICE.md` (line 164) and `INTELLIX_BOT_COMPLETE_PROJECT_PHOENIX_AUDIT.md` additionally identify `HrmsAttendancePeriod`, `HrmsAttendancePeriodSnapshot`, `HrmsLeaveLedger.balanceAfter`, and `HrmsPayrollRetroAdjustment.deltaPayableDays`.
- Git history inspection (`git log --all -- "*ATTENDANCE_MODULE_AUDIT*"`) confirms `ATTENDANCE_MODULE_AUDIT.md` is not present in repository history; therefore, the exact 16-column enumeration from that prior file cannot be reconstructed verbatim beyond the 6 named columns/models above and has NOT been fabricated.
- In commit `39bca8a8d82fbec71b9c9cf8236f3474100905e9` (2026-12-14, `"fix: Phoenix remediation sections 04-06 and decimal attendance snapshots"`), migration [`backend/prisma/migrations/20270124000000_phx028_decimal_attendance_leave_snapshots/migration.sql`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/migrations/20270124000000_phx028_decimal_attendance_leave_snapshots/migration.sql) converted **51 `Float` (`DOUBLE PRECISION`) columns across 11 models** to `DECIMAL(...)`:
  1. **Already migrated in `20270124000000` (all 6 specifically named historical candidates)**: `AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`, `HrmsLeaveLedger.balanceAfter`, `HrmsPayrollRetroAdjustment.deltaPayableDays`, `HrmsAttendancePeriod.{totalShiftAllowance, totalOvertimePayHours}`, and `HrmsAttendancePeriodSnapshot` (all 20 numeric columns).
  2. **Expanded sibling coverage migrated in `20270124000000`**: all remaining float columns in `LeaveRequest`, `HrmsLeaveType`, `HrmsLeavePolicy`, `HrmsLeaveBalance`, `HrmsLeaveLedger`, `HrmsWorkforceRequest`, and `HrmsPayrollRetroAdjustment`.
  3. **Cannot be confirmed verbatim**: the exact 10 unnamed individual columns out of the original 16-column count (`14 HRMS attendance snapshot/leave/retro Float columns` in `07_ATTENDANCE_AND_TIME_TRACKING.md`), though all 51 candidate attendance/leave/period/snapshot/retro Float columns in the schema at commit `d7f9897` are now `Decimal`.

---

## 2. Authoritative Attendance, Leave, Period, Retro & Payroll Field Inventory

| Model | Field | Business Unit | Current Prisma / PG Type | Required Precision | Scale | Rounding Rule | Migration Decision |
|---|---|---|---|---|---|---|---|
| `AttendanceRecord` | `payableUnits` | Attendance day units | `Decimal` / `DECIMAL(8,4)` | 8 | 4 | `ROUND_HALF_UP` at 4dp (`roundDec(..., 4)`) | Already migrated (`20270124000000`) |
| `AttendanceMonthlySummary` | `payableUnits` | Monthly attendance day units | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | `ROUND_HALF_UP` at 4dp (`roundDec(..., 4)`) | Already migrated (`20270124000000`) |
| `LeaveRequest` | `totalHours` | Working/leave hours | `Decimal?` / `DECIMAL(8,2)` | 8 | 2 | `ROUND_HALF_UP` at 2dp (`roundDec(..., 2)`) | Already migrated (`20270124000000`) |
| `LeaveRequest` | `totalDays` | Leave day units | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | `ROUND_HALF_UP` at 4dp (`roundDec(..., 4)`) | Already migrated (`20270124000000`) |
| `LeaveRequest` | `workingDaysCount` | Leave working day units | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | `ROUND_HALF_UP` at 4dp (`roundDec(..., 4)`) | Already migrated (`20270124000000`) |
| `LeaveRequest` | `sandwichDaysCount` | Leave sandwich day units | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | `ROUND_HALF_UP` at 4dp | Already migrated (`20270124000000`) |
| `LeaveRequest` | `holidayDaysCount` | Holiday day units in span | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | Integer / 4dp | Already migrated (`20270124000000`) |
| `LeaveRequest` | `weeklyOffDaysCount` | Weekly off units in span | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | Integer / 4dp | Already migrated (`20270124000000`) |
| `HrmsLeaveType` | `documentRequiredAfterDays` | Leave threshold day units | `Decimal?` / `DECIMAL(10,4)` | 10 | 4 | Exact compare at 4dp | Already migrated (`20270124000000`) |
| `HrmsLeaveType` | `maxNegativeBalance` | Leave day limit | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | Exact compare at 4dp | Already migrated (`20270124000000`) |
| `HrmsLeavePolicy` | `annualQuotaDays` | Annual leave quota days | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | Legacy prorate rounds to nearest `0.5` | Already migrated (`20270124000000`) |
| `HrmsLeavePolicy` | `maxCarryForwardDays` | Carry-forward cap days | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | `ROUND_HALF_UP` at 4dp | Already migrated (`20270124000000`) |
| `HrmsLeavePolicy` | `maxEncashmentDays` | Encashment cap days | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | Exact compare / 4dp | Already migrated (`20270124000000`) |
| `HrmsLeavePolicy` | `maxConsecutiveDays` | Consecutive leave cap days | `Decimal?` / `DECIMAL(10,4)` | 10 | 4 | Exact compare / 4dp | Already migrated (`20270124000000`) |
| `HrmsLeaveBalance` | `allocated`, `accrued`, `carriedForward`, `adjusted`, `encashed`, `used`, `pending`, `expired` (8 fields) | Leave balance day units | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | `ROUND_HALF_UP` at 4dp | Already migrated (`20270124000000`) |
| `HrmsLeaveLedger` | `deltaDays`, `balanceAfter`, `remainingDays` (3 fields) | Leave ledger day deltas/balances | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | `ROUND_HALF_UP` at 4dp | Already migrated (`20270124000000`) |
| `HrmsWorkforceRequest` | `compOffDays` | Comp-off credit day units | `Decimal` / `DECIMAL(10,4)` | 10 | 4 | Nearest `0.5` default / 4dp override | Already migrated (`20270124000000`) |
| `HrmsPayrollRetroAdjustment` | `deltaPayableDays`, `deltaLopDays` (2 fields) | Retro day delta units | `Decimal` / `DECIMAL(8,4)` | 8 | 4 | `ROUND_HALF_UP` at 4dp (`roundDec(..., 4)`) | Already migrated (`20270124000000`) — writer fix required (currently truncating to 2dp!) |
| `HrmsPayrollRetroAdjustment` | `deltaOvertimeHours` | Retro overtime hours | `Decimal` / `DECIMAL(8,2)` | 8 | 2 | `ROUND_HALF_UP` at 2dp (`roundDec(..., 2)`) | Already migrated (`20270124000000`) |
| `HrmsPayrollRetroAdjustment` | `deltaAmount` | Retro monetary adjustment | `Decimal` / `DECIMAL(14,2)` | 14 | 2 | Configured `PayrollSettings.roundingMode` | Pre-existing Decimal; fix negation arithmetic |
| `HrmsAttendancePeriod` | `totalShiftAllowance` | Monetary allowance total | `Decimal` / `DECIMAL(14,2)` | 14 | 2 | `ROUND_HALF_UP` at 2dp | Already migrated (`20270124000000`) — accumulator fix required |
| `HrmsAttendancePeriod` | `totalOvertimePayHours` | Overtime hours total | `Decimal` / `DECIMAL(12,2)` | 12 | 2 | `ROUND_HALF_UP` at 2dp | Already migrated (`20270124000000`) |
| `HrmsAttendancePeriodSnapshot` | `scheduledDays`, `presentDays`, `halfDays`, `wfhDays`, `onDutyDays`, `paidLeaveDays`, `unpaidLeaveDays`, `holidayDays`, `weeklyOffDays`, `compOffDaysEarned`, `absentDays`, `lopDays`, `payableDays`, `approvedAdjustmentDays`, `lateDeductionDays` (15 fields) | Period-closed attendance/LOP/leave day summary | `Decimal` / `DECIMAL(6,2)` | 6 | 2 | `ROUND_HALF_UP` at 2dp (Payroll period boundary; see §5 policy question) | Already migrated (`20270124000000`) — keep 2dp boundary for hash stability; fix intermediate 2dp drift |
| `HrmsAttendancePeriodSnapshot` | `shiftAllowanceAmount`, `nightAllowanceAmount`, `weekendAllowanceAmount`, `holidayAllowanceAmount`, `fieldAllowanceAmount` (5 fields) | Period-closed monetary allowances | `Decimal` / `DECIMAL(12,2)` | 12 | 2 | `ROUND_HALF_UP` at 2dp | Already migrated (`20270124000000`) — accumulator fix required |
| `HrmsPayrollInput` | `payableDays`, `lopDays` | Manual/override pay days | `Decimal?` / `DECIMAL(6,2)` | 6 | 2 | `ROUND_HALF_UP` at 2dp | Pre-existing Decimal |
| `HrmsPayrollInput` | `paidHours`, `overtimeHours` | Manual/override work & OT hours | `Decimal?` / `DECIMAL(8,2)` | 8 | 2 | `ROUND_HALF_UP` at 2dp | Pre-existing Decimal |
| `HrmsPayrollRunItem` | `calendarDays`, `workingDays`, `payableDays`, `lopDays`, `paidLeaveDays` | Payroll-run attendance inputs | `Decimal` / `DECIMAL(6,2)` | 6 | 2 | `ROUND_HALF_UP` at 2dp | Pre-existing Decimal — fix intermediate daily summation |
| `HrmsPayrollRunItem` | `paidHours`, `overtimeHours` | Payroll-run hours inputs | `Decimal` / `DECIMAL(8,2)` | 8 | 2 | `ROUND_HALF_UP` at 2dp | Pre-existing Decimal |
| `HrmsPayrollRunItem` / `HrmsPayrollRun` / `HrmsPayslip` / `HrmsPayrollAdjustment` / `HrmsPayrollArrear` | `basicPay`, `grossPay`, `netPay`, `totalGross`, etc. | Monetary currency amounts | `Decimal` / `DECIMAL(14,2)`–`(16,2)` | 14–16 | 2 | `PayrollSettings.roundingMode` (`NEAREST_UNIT` / `TWO_DECIMALS` / `CEIL_UNIT`) | Pre-existing Decimal (exact via `payroll-calculator.ts`) |
| `AttendanceRecord` / `AttendanceSession` | `workMinutes`, `breakMinutes`, `paidBreakMinutes`, `unpaidBreakMinutes`, `lateMinutes`, `earlyLeaveMinutes`, `undertimeMinutes`, `overtimeMinutes`, `rawOvertimeMinutes`, `approvedOvertimeMinutes`, `paidLeaveMinutes`, `unpaidLeaveMinutes`, `expectedMinutes`, `durationMinutes` | Elapsed integer minutes | `Int` | N/A | 0 | Whole minutes (`Math.round` at punch delta) | Exact integer — no conversion needed |

---

## 3. Classification of All 66 Remaining `Float` Columns (Retained Intentionally)

Every remaining `Float` column in `backend/prisma/schema.prisma` (66 total) was inspected and verified NOT to represent payroll payable units, leave day units, or monetary ledger balances:

- **Spatial / GPS Coordinates, Bounds & Geofence Radii / Distances (35 columns)**:
  - `AttendanceSession.distanceMeters`, `AttendancePunchEvent.distanceMeters` (2)
  - `TaskLocationVerification`: `targetLatitude`, `targetLongitude`, `allowedRadiusMeters`, `capturedLatitude`, `capturedLongitude`, `accuracyMeters`, `distanceMeters`, `marginMeters` (8)
  - `WorkspaceLocation`: `latitude`, `longitude`, `defaultRadiusMeters`, `bboxMinLat`, `bboxMaxLat`, `bboxMinLng`, `bboxMaxLng` (7)
  - `LocationTrackerState`: `latitude`, `longitude`, `accuracyMeters`, `speedMps`, `headingDeg` (5)
  - `LocationPoint`: `latitude`, `longitude`, `accuracyMeters`, `altitude`, `speedMps`, `headingDeg` (6)
  - `LocationGeofenceEvent.accuracyMeters` (1)
  - `LocationAttendanceStamp`: `latitude`, `longitude`, `accuracyMeters`, `distanceMeters` (4 — part of location tracking telemetry)
  - `FieldLocationAuthorization`: `latitude`, `longitude`, `radiusMeters` (3)
  - `FieldClientVisit`: `checkInLatitude`, `checkInLongitude`, `checkInAccuracyMeters`, `checkOutLatitude`, `checkOutLongitude`, `checkOutAccuracyMeters` (6) — total 42 spatial/location columns.
- **Project / Task Management UI Ordering, Progress, Estimates & Budgets (19 columns)**:
  - `Project`: `estimatedHours`, `budget`, `progress`, `sortOrder` (4)
  - `ProjectTaskGroup.sortOrder`, `Folder.sortOrder`, `TaskList.sortOrder`, `TaskStatus.sortOrder`, `Checklist.sortOrder`, `ChecklistItem.sortOrder`, `CustomField.sortOrder` (7)
  - `Task`: `progress`, `sortOrder`, `weight` (3)
  - `Milestone`: `progress`, `sortOrder` (2)
  - `ProjectProgressHistory`: `previousProgress`, `newProgress` (2)
  - `WorkspaceIdea.position`, `IdeaStage.position` (2) — total 20 PM/UI columns.
- **System Telemetry, Media & Storage Metrics (4 columns)**:
  - `Workspace.storageUsedBytes` (1)
  - `AiRequest.audioSeconds` (1)
  - `AttendanceCaptureChallenge.livenessConfidence` (1)
  - `DatabaseHealthSample.replicationLagSeconds` (1)
- *(Check: 42 + 20 + 4 = 66 remaining `Float` columns in `schema.prisma`.)*
- **Decision**: Retain all 66 as `Float`; converting GPS coordinates, drag-sort positions, or telemetry floats to `Decimal` is explicitly unnecessary and out of scope.

---

## 4. Writers, Readers, Nullability & Default Semantics

- **Zero vs Null**:
  - `AttendanceRecord.payableUnits` defaults to `1` (`NOT NULL`), explicitly set to `0` on `ABSENT` / pre-join / zero-punch days. `0` and `null` are distinct across DTOs (`HrmsPayrollInput.{payableDays,lopDays,paidHours,overtimeHours}` are nullable `Decimal?` where `null` means *"no manual override; use calculated attendance"*, whereas `0` is an authoritative override of zero!).
  - **`dec()` Utility Caution**: [`backend/src/common/utils/decimal.util.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/common/utils/decimal.util.ts) `dec(null | undefined | '')` returns `Decimal(0)`. Callers checking optional nullable overrides (`HrmsPayrollInput`, `LeaveRequest.totalHours`) MUST preserve explicit `val != null` guards before invoking `dec(...)`.

---

## 5. Unresolved Product / Policy Decisions Identified

1. **Period-Snapshot Scale Boundary (`Decimal(6,2)` vs `Decimal(8,4)`) for Sub-Quarter Hourly Leave (`0.125`, `0.3333`)**:
   - `AttendanceRecord.payableUnits` (`(8,4)`), `AttendanceMonthlySummary.payableUnits` (`(10,4)`), `LeaveRequest.totalDays` (`(10,4)`), and `HrmsPayrollRetroAdjustment.deltaPayableDays` (`(8,4)`) preserve **4 decimal places** (needed for 1h/8h = `0.125` day or 1/3 day = `0.3333`).
   - Conversely, `HrmsAttendancePeriodSnapshot`, `HrmsPayrollInput`, and `HrmsPayrollRunItem` (`@db.Decimal(6,2)`), `computeUnifiedPayableAndLop` (`roundDec(..., 2)`), and `verifyPeriodSnapshotIntegrity` (`round2` in `rowHash`) enforce **2 decimal places (`ROUND_HALF_UP`)**.
   - Impact: Pairs of `0.125` days (e.g., two 1h hourly leaves = `0.25`) stay exact if summed at full precision BEFORE the period boundary, whereas a single unpaired `0.125` day rounds to `0.13` upon `HrmsAttendancePeriodSnapshot` / `HrmsPayrollRunItem` persistence.
   - Decision kept unchanged (documented, not invented): keep `@db.Decimal(6,2)` at the payroll period snapshot boundary so existing locked snapshot hashes (`rowHash`) and finalized runs remain backward-compatible, while fixing intermediate summation and 4dp daily/leave/summary/retro precision everywhere upstream. Product confirmation is needed before any future coordinated schema widening of `HrmsAttendancePeriodSnapshot` / `HrmsPayrollInput` / `HrmsPayrollRunItem` to `(8,4)` + hash v2.
