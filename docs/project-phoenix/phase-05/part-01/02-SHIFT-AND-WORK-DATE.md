# Phase 05 · Part 01 — 02: Shift Resolution, Office Timings & Work-Date Integrity

**Date:** 2026-12-15  
**Status:** Implemented & verified against unit suite (`TZ=America/New_York`: 12 suites, 95 tests total when combined with Batch B specs)

---

## 1. Shift Resolution Precedence (Authoritative Server-Side)

1. **Pinned Shift Snapshot (`AttendanceRecord.shiftId` + `shiftVersion`)**: Once an active session/record exists (e.g., open overnight clock-in), later clock-outs and recalculations preserve the pinned shift ID/version (falling back to the stored `HrmsShiftDefinition` row if the snapshot table has no version row) so mid-shift reassignments do not move the work date or shift anchor.
2. **Published Date-Specific Roster (`HrmsShiftRosterEntry`, `publishState !== 'DRAFT'`)**: Explicit date overrides (working shift, `OFF`, `HOLIDAY`, `LEAVE`). Draft entries never affect operational attendance.
3. **Shift Assignment & Active Rotation Pattern (`HrmsShiftAssignment`)**: Scope precedence `EMPLOYEE` > `TEAM` > `DEPARTMENT` > `BRANCH` > `WORKSPACE`, newest `effectiveFrom` / `createdAt` wins.
4. **Workspace Default Shift (`HrmsShiftDefinition`)**: Active, non-deleted shift ordered by `isDefault DESC, createdAt ASC`.
5. **Workspace Standard Hours (`DEFAULT_WS` from `WorkspaceSettings`)**: Uses configured `workStartTime`, `workEndTime`, `weeklyHolidays`, and `attendanceRules.{graceMinutes, breakMinutes, paidBreakMinutes}` when no `HrmsShiftDefinition` exists.

Clients cannot select an arbitrary shift or override shift timezone from device clock settings.

---

## 2. Office Timing & Grace Hierarchy Fixes

- **`DEFAULT_WS` workspace rules ([attendance-reconciliation.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-reconciliation.service.ts))**: Synthetic `DEFAULT_WS` shifts previously hardcoded `graceMinutes: 15`, `breakMinutes: 60`, `paidBreakMinutes: 0`. Now reads `WorkspaceSettings.attendanceRules.{graceMinutes, breakMinutes, paidBreakMinutes}`.
- **Policy merge ownership ([scheduling-engine.domain.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/scheduling-engine.domain.ts))**: `mergeShiftAndAttendancePolicy` no longer treats synthetic `DEFAULT_WS` (`!shift.id || shift.code === 'DEFAULT_WS'`) as a `SHIFT_DEFINITION` overriding workspace policy settings, ensuring workspace-configured grace (e.g., `10:00–19:00` with `10m` grace) applies cleanly.
- **Boundary rule (verified inclusive)**: `lateCutoff = startAnchor + graceMinutes`; arrival up to and including `10:10` is `PRESENT` (`lateMinutes = 0`); arrival at `10:11` is `LATE` (`lateMinutes = 1`).

---

## 3. Timezone Ownership & DST Fixes

- **Two-pass DST local-to-UTC convergence ([workforce-calculator.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/domain/workforce-calculator.ts))**: Fixed `localDateTimeInTzToUtc` sampling the timezone offset once at a UTC guess (which shifted instants by 1 hour on DST transition days such as `2026-03-08 03:30 America/New_York`). Now converges in two passes, selects deterministic first occurrence on fall-back repeated times, and advances cleanly across spring-forward missing times.
- **Server-UTC date leak remediation**: Replaced `new Date()` UTC `.toISOString().slice(0, 10)` / `getUTCMonth()` defaults with workspace-timezone resolution via `formatDateKeyInTz` and `localDateTimeInTzToUtc` across:
  - [attendance.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance.service.ts) (`submitCorrection` monthly quota boundary & `getWorkspaceTodayDateUtc`)
  - [hrms-shifts-holidays.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-shifts-holidays.service.ts)
  - [hrms-attendance-period.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/hrms-attendance-period.service.ts)
  - [my-workplace.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hrms/services/my-workplace.service.ts)
  - [attendance-operations.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/services/attendance-operations.service.ts)

---

## 4. Overnight & Boundary Work-Date Verification (`Asia/Kolkata` & DST)

| Scenario | Shift TZ | Clock-In | Clock-Out | Expected Work Date | Actual Work Date | Test |
|---|---|---|---|---|---|---|
| Normal day (`10:00–19:00`) | `Asia/Kolkata` | `2026-11-18 10:05 IST` | — | `2026-11-18` | `2026-11-18` | `UT-01` |
| Overnight (`22:00–06:00`) | `Asia/Kolkata` | `2026-11-30 22:00 IST` | `2026-12-01 06:00 IST` | `2026-11-30` | `2026-11-30` | `UT-02`/`UT-03` |
| Midnight clock-in (`22:00–06:00`) | `Asia/Kolkata` | `2026-12-01 00:00 IST` | — | `2026-11-30` | `2026-11-30` | `UT-02` |
| Late checkout (`22:00–06:00`) | `Asia/Kolkata` | `2026-11-30 22:00 IST` | `2026-12-01 07:30 IST` | `2026-11-30` | `2026-11-30` | `UT-02` |
| Next-morning fresh clock-in (no open night session) | `Asia/Kolkata` | `2026-12-01 07:55 IST` | — | `2026-12-01` | `2026-12-01` | `UT-02` |
| Year-end overnight (`22:00–06:00`) | `Asia/Kolkata` | `2026-12-31 22:00 IST` | `2027-01-01 06:00 IST` | `2026-12-31` | `2026-12-31` | `UT-04` |
| Evening ending at midnight (`16:00–00:00`) | `Asia/Kolkata` | `2026-11-30 16:00 IST` | `2026-12-01 00:00 IST` | `2026-11-30` | `2026-11-30` | `UT-02c` |
| Midnight start (`00:00–08:00`) | `Asia/Kolkata` | `2026-12-01 00:00 IST` | `2026-12-01 08:00 IST` | `2026-12-01` | `2026-12-01` | `UT-02c` |
| Open overnight with Dec 1 roster swap to Day | `Asia/Kolkata` | `2026-11-30 22:00 IST` | `2026-12-01 06:30 IST` | `2026-11-30` | `2026-11-30` (`shift-night`) | `UT-02b` |
| US DST spring-forward overnight (`22:00–06:00`) | `America/New_York` | `2026-03-07 22:00 EST` | `2026-03-08 06:00 EDT` | `2026-03-07` (`420m` elapsed) | `2026-03-07` (`420m` elapsed) | `UT-05` |
| OS TZ invariance (`America/Los_Angeles` vs `UTC`) | `Asia/Kolkata` | `2026-12-01 00:30 IST` | — | `2026-12-01` | `2026-12-01` | `UT-06` |

---

## 5. Unresolved / Deferred Downstream Scheduling Items

- Multi-facility split rosters across distinct shift timezones within the *same* calendar day for one employee are not modeled by the single-record-per-employee-date schema (`AttendanceRecord @@unique([workspaceId, employeeId, date])`).
- Floating-point `payableUnits` rounding vs strict Decimal migration in payroll aggregation remains scoped to Part 5.3 (`PHX-028`).
