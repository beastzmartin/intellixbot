# Phase 05 · Part 04 — 05: Final Attendance Reconciliation (`§46`)

**Suite Executed:** [`backend/test/e2e/attendance-final-reconciliation-part04-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/attendance-final-reconciliation-part04-postgres.e2e-spec.ts) (`1/1 PASS`, `20.195 s`, PostgreSQL 16 `task_management_phx05_test`)  
**Policy Configuration:** UTC workspace timezone, `lopDayBasis: 'WORKING_DAYS'`, `22` October weekdays (`09:00..17:00` day shift), `21` November weekdays (`22:00..06:00` overnight shift), `allowOfflineCheckIn: true`, `offlineMaxAgeHours: 72`.

---

## 1. End-to-End Overnight Fixture & Replay Results

1. **Protected Finalized Historical Fixture (`2026-10`):**
   - `22` October weekdays (`480m` / `1.0000` each) -> Period `2026-10` prepared, approved, locked -> `HrmsPayrollRun` `2026-10` finalized -> `octItem.payableDays = 22`, `grossPay = '30000.00'`, `netPay = '30000.00'`, `HrmsPayslip.snapshotHash` captured.
2. **November Overnight Shift + Approved Adjustment + Month-End Offline Replay (`2026-11`):**
   - `19` weekdays (`2026-11-02..2026-11-26`, `22:00Z..+1d 06:00Z`) = `19.0000` units.
   - `2026-11-27`: Initially `22:00Z..02:00Z` (`240m` -> `0.5000`) + `2h` unpaid hourly leave (`04:00..06:00`) -> approved correction to `22:00Z..04:00Z` (`360m` -> `0.7500`), generating 1 `AttendanceAdjustmentEntry` (`workMinutesDelta = 120`, `payableUnitsDelta = 0.25`).
   - `2026-11-30 22:00Z -> 2026-12-01 06:00Z` (month-end overnight offline replay inside 72h sync window, delivered twice with same `idempotencyKey`s `p54-recon-nov30-in` / `p54-recon-nov30-out`):
     - Delivery 1 -> `['SYNCED', 'SYNCED']`, `dateKey = ['2026-11-30', '2026-11-30']`.
     - Delivery 2 -> `['DUPLICATE_IDEMPOTENT', 'DUPLICATE_IDEMPOTENT']`, `0` extra units.
     - Persisted DB state: `dec01Rec = null`, `nov30Rec.payableUnits = 1`, `nov30Rec.workMinutes = 480`, `nov30Sessions.length = 1`, `nov30Punches.length = 2`.

---

## 2. Cross-Surface Reconciliation Summary

| Output Surface | Period / Target | Observed Units / Values | Contract Relationship | Difference |
|---|---|---|---|---|
| **`AttendanceRecord` (`2026-11-30`)** | `2026-11-30` | `1.0000` unit (`480` min), `dec01Rec: null` | Single overnight work date | `0` |
| **Sum of `2026-11` `AttendanceRecord`s** | `2026-11` (`21` weekdays) | `19.00 + 0.75 + 1.00 = 20.7500` | Authoritative daily ledger | `0` |
| **`AttendanceMonthlySummary` (`2026-11`)** | `2026-11` | `20.7500` (`9960` min) | Reconciled via `reconcileEmployeePeriodIndependently` | `0` |
| **Calendar Summary (`/attendance/calendar/employee`)** | `2026-11` | `payableUnits = 29.75` (`9` paid `weeklyOffDays` + `20.75` scheduled working units), `totalActualMinutes = 9960` | Calendar adds paid weekly-off weekend cells; scheduled units match `20.75` | `0` (`29.75 - 9 = 20.75`) |
| **Timesheet (`/tasks/:id/time-entries` -> `/time-entries`)** | `2026-11-30` overnight | `28800 s` (`8.00 h`), `APPROVED`, post-approval `PATCH` rejected (`PHX-009`) | Matches `480m` worked shift duration | `0` |
| **`HrmsAttendancePeriodSnapshot` (`2026-11`, `LOCKED`)** | `2026-11` | `payableDays = 20.75`, `lopDays = 0.25` | Matches scheduled working units | `0` |
| **`HrmsPayrollRunItem` (`2026-11`)** | `2026-11` | `attendanceSource = 'ATTENDANCE_PERIOD_SNAPSHOT'`, `payableDays = '20.75'`, `lopDays = '0.25'` | Read directly from locked snapshot | `0` |
| **Filtered Adjustment CSV (`/attendance/adjustments/export`)** | `2026-11-01..2026-11-30` | `dateKey = '2026-11-27'`, `workMinutesDelta = '120'`, `payableUnitsDelta = '0.25'` | Matches `2026-11-27` adjustment `0.50 -> 0.75` | `0` |
| **Protected Finalized Historical Period (`2026-10`)** | `2026-10-15` replay + manual attempt | Delayed offline sync rejected (`CONFLICT / PAYROLL_PERIOD_LOCKED`); `grossPay = '30000.00'`, `netPay = '30000.00'`, `HrmsPayslip.snapshotHash` & `AttendanceRecord (1.0000)` unchanged | Historical financial snapshot preserved | `0` |
