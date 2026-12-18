# Phase 05 · Part 03 — 05: Completion Report & Handoff to Part 5.4

**Date:** 2026-12-16  
**Branch / Base Revision:** `fix/bugs-and-misc-improvements` @ `e701af6` (+ uncommitted Phase 02–05 working tree)  
**Scope:** Project Phoenix — Master Execution Prompt 05 · Part 3 of 4 (*Exact Decimal Arithmetic, Fractional Attendance and Leave, Monthly Reconciliation, Payroll Input Snapshots and Safe Precision Migration*)  
**Status:** **COMPLETE** (`PHX-028` Facet 1 Precision **VERIFIED_FIXED**; Facet 2 Location Retention **OPEN** -> canonical `PHX-028` **PARTIALLY_FIXED**; uncommitted; not deployed)

---

## 1. Confirmed Defects & Implemented Corrections

1. **Daily Calculator & Leave Ratio Float Truncation**:
   - [`attendance-calculator.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-calculator.ts): Replaced native JS float hourly-leave division (`workMinutes + paidLeaveMinutes`) with `dec`/`Prisma.Decimal` arithmetic and a single `roundDec(..., 4)` boundary output.
   - [`workforce-calculator.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/workforce-calculator.ts): Removed premature 2dp rounding on `HOURLY` `totalDays` (`1h / 8h = 0.125` previously became `0.13`); now divides exact minutes via `dec` with `roundDec(..., 4)` and uses `dec` for `calculateProratedQuota` / `calculateExpectedAccrualYtd` (`0.5` policy rounding preserved).
2. **Retro Adjustment 2dp Truncation & `Number.EPSILON` Pay Estimates**:
   - [`attendance-reconciliation.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-reconciliation.service.ts): Fixed post-lock `HrmsPayrollRetroAdjustment` `deltaPayableDays` / `deltaLopDays` from `.toFixed(2)` binary float to exact `roundDec(..., 4)` with `'0.00005'` threshold; replaced `Number.EPSILON` float multiplication in `previewEmployeeDay`.
   - Standardized 4dp `payableUnitsDelta` computation across [`attendance-operations.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-operations.service.ts), [`attendance-policies.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-policies.service.ts), [`attendance.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts), and [`hrms-shifts-holidays.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-shifts-holidays.service.ts).
3. **Premature Per-Day 2dp Rounding & Calendar-Day Off-by-One in Payroll & Projections**:
   - [`hrms-payroll-runs.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-payroll-runs.service.ts): Eliminated premature per-day `.toDecimalPlaces(2)` inside `calculateRun` (so paired `0.125 + 0.125` days accumulate to `0.25` instead of `0.26`); converted F&F `encashableDays`, `workedOnScheduledDaysEmp`, and `reverseRetroAdjustment` counter-entries (`D(...).negated()` + `deltaLopDays`); fixed `parsePeriodRange` UTC-midnight `calendarDays` off-by-one bug (`Math.round` on `23:59:59.999Z` added +1 extra day to months like November and March). Applied the same UTC-midnight `calendarDays` fix and Decimal accumulation in [`hrms-workforce-integration.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-workforce-integration.service.ts), [`hrms-employees.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-employees.service.ts), and [`hrms-self-service.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-self-service.service.ts).
   - [`hrms-attendance-integration.domain.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/hrms-attendance-integration.domain.ts) & [`hrms-attendance-period.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-attendance-period.service.ts): Moved allowance sums, proration ratios, and period projection loops into `dec`/`Prisma.Decimal`, preserving existing locked period `rowHash` stability.
4. **Leave Ledgers, Calendar Summaries & API Serialization**:
   - [`leave.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/leave.service.ts) & [`hrms-leave.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-leave.service.ts): Converted hour/day calculations, balance checks, encashment/carry-forward/comp-off sweeps, and `DEBIT_HOLD` negations to exact Decimal arithmetic.
   - [`attendance-calendar.domain.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-calendar.domain.ts) & [`attendance-calendar.service.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-calendar.service.ts): Preserved 4dp precision in `deriveCalendarDayCell`, `summarizeEmployeeCalendarPeriod`, and `workforceSummary`.
   - [`hrms-portal-admin.controller.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/controllers/hrms-portal-admin.controller.ts) & [`hrms-workforce.dto.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/dto/hrms-workforce.dto.ts): Added `@UseInterceptors(DecimalNumberInterceptor)` on self-service portal responses and `@Min(0)` on `CreateWorkforceRequestDto.compOffDays`.
   - [`attendance-precision-reconciliation.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-precision-reconciliation.ts) *(New)*: Independent Level 1–6 reconciliation verifier and bounded cursor backfill planner.

---

## 2. Acceptance Criteria Checklist (§30)

| Domain | Criterion Summary | Status | Evidence |
|---|---|---|---|
| **Precision Inventory** | Historical 16-col reference reconciled (`6` specifically named + `45` siblings in `20270124000000`, absent `ATTENDANCE_MODULE_AUDIT.md` explicitly reported); 66 non-financial `Float`s kept unchanged; unresolved snapshot widening decision documented | **PASS** | [01-PRECISION-INVENTORY.md](./01-PRECISION-INVENTORY.md) |
| **Decimal Arithmetic** | Attendance, hourly/half-day leave, adjustment deltas, retro deltas use exact Decimal math; zero vs null preserved; negative deltas retain sign; `0.1+0.2=0.3` | **PASS** | `DP-01..DP-12`, [attendance-leave-decimal-part03.spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/hr/attendance-leave-decimal-part03.spec.ts) |
| **Attendance & Summaries** | Fractional `payableUnits` (`1.00`, `0.50`, `0.25`, `0.75`, `0.125`, `0`) persist exact; monthly total `20.00` reconciles; Nov 30 -> Dec 1 overnight shift stays in `2026-11`; duplicate retry contributes `0` | **PASS** | `IT-01..IT-08`, [attendance-decimal-part03-postgres.e2e-spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/attendance-decimal-part03-postgres.e2e-spec.ts) |
| **Payroll Inputs & History** | Snapshot `20.00` matches monthly attendance & payroll run item; finalized `PR-HIST-1` / `2026-03` payroll & hashes unchanged before/after migration & post-lock adjustment (`0.25` routed to retro only) | **PASS** | `IT-04/05/09/10/12`, `MIG-05` |
| **Migration Safety** | In-place `DECIMAL(p, s)` strategy documented; disposable PG16 rehearsal (`MIG-01..MIG-10`) passed incl. overflow `22003`, bounded interrupted backfill & concurrent guard; rollback caveat documented; zero production migration executed | **PASS** | [03-MIGRATION-AND-RECONCILIATION.md](./03-MIGRATION-AND-RECONCILIATION.md) |
| **Previous Phase Integrity** | Part 5.1 work-date & advisory locks (`15/15`), Part 5.2 adjustment provenance & `PHX-009` (`13/13`), security (`21/21`), HRMS deep integration (`5/5` + `4/4`), Web (`332/332`), Mobile (`200/200` + `tsc`) all intact | **PASS** | [04-FINANCIAL-REGRESSION-EVIDENCE.md](./04-FINANCIAL-REGRESSION-EVIDENCE.md) |
| **Finding Integrity** | `PHX-028` Facet 1 precision marked `VERIFIED_FIXED`; Facet 2 location retention kept `OPEN`; canonical `PHX-028` stays `PARTIALLY_FIXED`; `PHX-024`, `PHX-025`, `PHX-026`, `PHX-035`, `PHX-036` unchanged | **PASS** | Registry updates |

---

## 3. Canonical Finding Disposition

- **`PHX-028` · P2**: **PARTIALLY_FIXED** (overall resolved canonical count unchanged):
  - **Facet 1 — Precision, Arithmetic, Migration & Payroll-Input Reconciliation**: **VERIFIED_FIXED** (migration `20270124000000` rehearsed `MIG-01..MIG-10`, Decimal arithmetic repaired across HR/HRMS services, `DP-01..DP-12`, `IT-01..IT-12`, and Levels 1–6 independent reconciliation verified on PostgreSQL 16).
  - **Facet 2 — Location-History Retention (`LocationRetentionService:69`)**: **OPEN** (out of Part 5.3 scope; remains tracked for its dedicated retention remediation phase).
- **`PHX-024`, `PHX-025`, `PHX-026`, `PHX-035`, `PHX-036`**: Left untouched in their prior open/partial states.

---

## 4. Remaining Unresolved Product Decisions

1. **Snapshot Scale Widening (`Decimal(6,2)` vs `Decimal(8,4)` on `HrmsAttendancePeriodSnapshot` / `HrmsPayrollInput` / `HrmsPayrollRunItem`)**: Single unpaired sub-quarter hourly leaves (`0.125` = `1h / 8h`) round at the 2dp period-snapshot boundary (`0.13`) to preserve backward compatibility with locked `rowHash` payloads and `Decimal(6,2)` payroll schemas (while pairs such as `0.125 + 0.125` accumulate cleanly to `0.25` prior to persistence). Product sign-off is required before widening snapshot/payroll input columns to `(8,4)` and rolling `rowHash` v2.

---

## 5. Handoff to Part 5.4 (Attendance CSV Export & Mobile Offline / QR Client Hardening)

1. **Authoritative Attendance Work-Date Representation**: UTC calendar midnight `Date` derived via `resolveOperationalDateKeyForEmployee` (`YYYY-MM-DD` in shift/workspace timezone); overnight shifts belong to the shift-start calendar date.
2. **Authoritative Final Payable-Unit Representation**:
   - Daily & monthly attendance (`AttendanceRecord.payableUnits`, `AttendanceMonthlySummary.payableUnits`): `Decimal(8,4)` / `Decimal(10,4)` exact to 4 decimal places (`1.0000`, `0.5000`, `0.2500`, `0.7500`, `0.1250`, `0.0000`).
   - Leave requests & ledgers (`LeaveRequest.totalDays`, `HrmsLeaveBalance.*`, `HrmsLeaveLedger.*`): `Decimal(10,4)`; `LeaveRequest.totalHours`: `Decimal(8,2)`.
   - Period snapshots & payroll run inputs (`HrmsAttendancePeriodSnapshot`, `HrmsPayrollInput`, `HrmsPayrollRunItem`): `Decimal(6,2)` (`ROUND_HALF_UP` at period boundary).
3. **Exact Decimal API Contracts**:
   - Attendance, leave, portal (`HrmsPortalAdminController`), and retro JSON endpoints serialize numeric unit fields as JSON numbers via [`DecimalNumberInterceptor`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/common/interceptors/decimal-number.interceptor.ts) (preserving `0` vs `null` and 4dp fractions such as `0.125`).
   - Payroll input (`HrmsPayrollInput`) and payroll run detail/item endpoints preserve explicit Decimal string serialization (`'0'`, `null`, `'20.00'`, `'28181.82'`).
4. **Monthly Summary & Adjustment Ledger Sources**:
   - Monthly aggregates read `AttendanceRecord` (`payableUnits` summed at full `Prisma.Decimal`), `AttendanceMonthlySummary`, and `HrmsAttendancePeriodSnapshot`.
   - Adjustment ledger exports (`AdjustmentLedgerPanel`) must consume exact `beforeSnapshot.payableUnits`, `afterSnapshot.payableUnits`, and `deltaSummary.payableUnitsDelta` (`4dp` numbers) via the authenticated API client (`api/client.ts`) instead of raw `localStorage.getItem('token')` (`PHX-035`) and sanitize spreadsheet formulas.
5. **Offline Event Deduplication Contract**:
   - [`POST /attendance/offline-sync`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/controllers/hr.controller.ts#L915-L925) returns HTTP `200`, enforces `idempotencyKey` + payload checks (`eventType`, `workMode`, `clientEventId`, `occurredAt`), rejects >`72h` platform max offline events with `OFFLINE_EVENT_EXPIRED`, and returns deterministic per-event `outcomes` (`SYNCED`, `DUPLICATE_IDEMPOTENT`, `CONFLICT`, `REJECTED`).
6. **CSV Reconciliation Expectations for Part 5.4**:
   - Exported adjustment & attendance CSVs must preserve 4 decimal places (`0.125`, `0.25`, `0.75`) without float drift or `.toFixed(2)` truncation, distinguish `0` from blank/null, format dates in workspace timezone work-date keys, and reconcile row totals identically against `AttendanceMonthlySummary` and `AttendanceAdjustmentEntry`.
