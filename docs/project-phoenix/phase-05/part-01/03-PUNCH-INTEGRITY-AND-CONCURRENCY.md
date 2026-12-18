# Phase 05 · Part 01 — 03: Punch Integrity, State Machine, Locking & Concurrency

**Date:** 2026-12-15  
**Status:** Implemented & verified against unit specs and isolated PostgreSQL 16 (`task_management_phx05_test`)

---

## 1. Attendance State Machine & Enforced Transitions

| Operation | Allowed Source State | Validation & Guards | Destination State | Replay / Conflict Handling |
|---|---|---|---|---|
| **Check-In** (`AttendanceService.checkIn`) | `NOT_CHECKED_IN`, or `CHECKED_OUT` when `allowMultipleSessionsPerDay !== false` | Active `WorkspaceMembership` (`ACTIVE`), active `Employee` (`status === 'ACTIVE'`, `deletedAt: null`), `ATTENDANCE_CREATE`, channel/method policy, geofence/QR/selfie/risk verification, chronological guard against earlier closed sessions, period lock guard (`isDatePeriodLocked(..., { employeeId })`) | `WORKING` (open session created, `checkOutAt: null`) | Matching `idempotencyKey` + compatible `{ eventType: 'CHECK_IN', workMode, clientEventId }` -> returns existing record without extra session/punch/outbox; conflicting payload -> `409 IDEMPOTENCY_CONFLICT`; active open session -> `400 ALREADY_CHECKED_IN` (or `MISSING_PUNCH` error); cross-employee key reuse -> `409 IDEMPOTENCY_KEY_REUSED` |
| **Break Start** (`AttendanceService.startBreak`) | Open non-break session (`WORKING`) | Active `Employee`, `ATTENDANCE_CREATE`, open work session exists, no active `BREAK` session, daily/category break limits, period lock guard | `ON_BREAK` (open `BREAK` session created) | Matching `idempotencyKey` + `eventType: 'BREAK_START'` -> returns existing `AttendanceSession`; active break -> `400 BREAK_ALREADY_ACTIVE` |
| **Break End** (`AttendanceService.endBreak`) | Open `BREAK` session (`ON_BREAK`) | Active `Employee`, `now >= activeBreak.startedAt` (`409 BREAK_END_BEFORE_START`), period lock guard before mutation | `WORKING` | Matching `idempotencyKey` + `eventType: 'BREAK_END'` -> looks up exact ended break matching `occurredAt` (fallback latest ended break) and returns it idempotently |
| **Work Mode Switch** (`AttendanceService.switchWorkMode`) | Open non-break session without active break | Validates `targetMode` (`OFFICE`, `ON_SITE`, `FIELD`, `TRAVEL`, `WAITING`, `REMOTE`), active `Employee`, no active break, period lock guard (`{ employeeId }`), work mode policy | `WORKING` (prior open work segment closed, new segment opened) | Matching `idempotencyKey` + `{ eventType: 'WORK_MODE_SWITCH', workMode }` -> replays existing record |
| **Check-Out** (`AttendanceService.checkOut`) | Open `AttendanceRecord` / open session (`WORKING` or `ON_BREAK` when `checkoutDuringBreakPolicy !== 'BLOCK'`) | Active `Employee`, chronological check against `checkInAt` and open work session `startedAt` (`409 CHECKOUT_BEFORE_CHECKIN`), chronological check on auto-closed active breaks (`409 BREAK_END_BEFORE_START`), period lock guard (`{ employeeId }`) | `CHECKED_OUT` | Matching `idempotencyKey` + `{ eventType: 'CHECK_OUT', clientEventId }` -> replays existing closed record with 0 extra `CHECK_OUT` punch or outbox events; no active session -> `400 NO_ACTIVE_CHECKIN` |
| **Offline Sync** (`AttendanceService.syncOfflineEvents`) | Event stream ordered by `occurredAt` | `allowOfflineCheckIn`, `offlineMaxAgeHours`, future skew guard (`+5m`), valid timestamp, per-date `op` resolution (`occurredAt`), period lock guard -> inserts `CONFLICT` punch event without mutating attendance | `SYNCED` / `DUPLICATE_IDEMPOTENT` / `CONFLICT` / `REJECTED` | `IDEMPOTENCY_CONFLICT` -> `outcome: 'CONFLICT'`; cross-employee key reuse -> `outcome: 'REJECTED'` (`IDEMPOTENCY_KEY_REUSED`); `P2002` race -> `DUPLICATE_IDEMPOTENT` |
| **Biometric Webhook** (`AttendanceService.ingestBiometricWebhook`) | HMAC/adapter-verified batch events | Rejects soft-deleted or non-`ACTIVE` employee, checks `bio:<extId>` idempotency with `occurredAt` + `employeeId`, checks chronological ordering (`occurredAt >= checkInAt`), checks period lock (`{ employeeId }`) | Updated/created `AttendanceRecord` + `VERIFIED` session | Replay of `bio:<extId>` increments `processedCount` without duplicating session/punch |
| **Approve / Bulk Approve** (`approveAttendance`, `bulkOperation` `APPROVE_RECORDS`, `resolveDiscrepancy`) | Existing un-locked record (subject to scope + maker-checker) | `ATTENDANCE_APPROVE` + visible scope + `assertNotOwnRecord` + `openReviews`; acquires `runWithEmployeeLock` and re-reads fresh DB row + `isDatePeriodLocked(..., { employeeId })` | Approved (`approvedById`, `approvedAt`) | Locked record/period/finalized payroll run -> `409 PAYROLL_PERIOD_LOCKED` / `409 ATTENDANCE_PERIOD_LOCKED` with zero write |

---

## 2. Employee Locking & Transaction Boundaries

1. **Dual-key PostgreSQL advisory transaction lock**: `AttendanceService.runWithEmployeeLock` and `AttendanceOperationsService.runWithEmployeeLock` execute `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))` with `($1 = 'att:' + workspaceId, $2 = employeeId)` inside `prisma.$transaction(...)`.
   - Using both 32-bit `hashtext` integers eliminates single-hash birthday collisions across workspaces/employees.
   - Because `pg_advisory_xact_lock` is transaction-scoped, PostgreSQL releases the lock automatically on either `COMMIT` or `ROLLBACK`.
   - Removed `.catch(() => null)` error swallowing so transaction/lock failures abort cleanly rather than silently proceeding unlocked (`CT-08`).
2. **In-lock authoritative reads & server clock sampling**: `checkIn`, `checkOut`, `switchWorkMode`, `startBreak`, `endBreak`, and `approveAttendance` sample `const now = new Date()`, re-run `findIdempotentPunchRecord`, resolve shift/work-date (`txClient`), inspect open sessions, and check `isDatePeriodLocked` **inside** `runWithEmployeeLock`.
3. **Closed payroll & period protection**:
   - `AttendanceReconciliationService.isDatePeriodLocked(workspaceId, dateKey, prismaTx?, opts?: { employeeId?: string })` now treats a finalized non-reversed `HrmsPayrollRun` (`status: 'FINALIZED'`, `periodStart <= dateUtc <= periodEnd`, matching global or employee run item) as locked alongside `HrmsAttendancePeriod (status: 'LOCKED')`, `payrollLockedAt`, and `periodLockedAt`.
   - `recalculateEmployeeDay` queries `db.hrmsPayrollRun` directly and propagates `options?.prismaTx` to `this.outbox?.recordEvent(..., options?.prismaTx)` so rollback reverts outbox rows atomically (`IT-08`).
4. **Active employee/membership integrity**: `ensureEmployeeRecord` checks existing profile status via `assertActiveEmployeeProfile` (`status === 'ACTIVE'` and `deletedAt: null`), rejects inactive/suspended employees before opening or modifying punches, and verifies an `ACTIVE` `WorkspaceMembership` exists (denying suspended/inactive memberships) rather than auto-creating an employee record for suspended users.

---

## 3. PostgreSQL 16 Concurrency Verification Evidence (`§27`)

Executed against isolated PostgreSQL 16 (`task_management_phx05_test`, `84/84` migrations) in [attendance-core-part01-postgres.e2e-spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/attendance-core-part01-postgres.e2e-spec.ts):

```json
[
  {"id":"CT-01","initial":{"recs":0,"sess":0,"evts":0},"final":{"recs":1,"sess":1,"evts":1,"outboxIn":1},"duplicateContribution":0,"result":"PASS"},
  {"id":"CT-02","final":{"evtsOut":1,"outboxOut":1,"workMinutes":0},"duplicateContribution":0,"result":"PASS"},
  {"id":"CT-03","statuses":[200,400],"finalOpenSessions":1,"result":"PASS"},
  {"id":"CT-04","statuses":[200,200],"workMinutes":0,"checkedOut":true,"result":"PASS"},
  {"id":"CT-05","empBFinishedWhileALocked":true,"result":"PASS"},
  {"id":"CT-06","instances":2,"recs":1,"sess":1,"evts":1,"duplicateContribution":0,"result":"PASS"},
  {"id":"CT-07","countAfterFirst":{"recs":1,"sess":1,"evts":1},"countAfterRetry":{"recs":1,"sess":1,"evts":1},"duplicateContribution":0,"result":"PASS"},
  {"id":"CT-08","recovered":true,"recs":1,"evts":1,"result":"PASS"},
  {"id":"CT-09","beforeCount":0,"afterCount":0,"duplicateContribution":0,"result":"PASS"}
]
```

| Test | Scenario & Mechanism | Observed Outcome | Result |
|---|---|---|---|
| **CT-01** | 3 simultaneous identical `check-in` requests (`ct01-same-key`) | All HTTP `200`; same record ID; PG counts: `1` record, `1` session, `1` punch event, `1` `attendance.checked_in` outbox event (`duplicateContribution: 0`) | **PASS** |
| **CT-02** | 2 simultaneous identical `check-out` requests (`ct02-same-out`) | Both HTTP `200`; `workMinutes` identical; PG counts: `1` `CHECK_OUT` punch, `1` `attendance.checked_out` outbox event (`duplicateContribution: 0`) | **PASS** |
| **CT-03** | 2 simultaneous distinct `check-in` keys (`ct03-distinct-1` vs `ct03-distinct-2`) | Serialized outcomes `[200, 400]`; `1` open session (`finalOpenSessions: 1`) | **PASS** |
| **CT-04** | Simultaneous `check-in` + `check-out` race | Valid serialized ordering (`statuses: [200, 200]`), `workMinutes: 0` (never negative), `checkedOut: true` | **PASS** |
| **CT-05** | Employee B `check-in` while Employee A holds advisory lock inside PG transaction | `empBFinishedWhileALocked: true`; unrelated employees do not block each other | **PASS** |
| **CT-06** | Two independent `AttendanceService` + `PrismaClient` instances racing on same PG DB (`instance-1`, `instance-2`) | Serialized by shared PG `pg_advisory_xact_lock`; `1` record, `1` session, `1` punch (`duplicateContribution: 0`) | **PASS** |
| **CT-07** | Committed punch with simulated response loss followed by same `idempotencyKey` retry | Same record returned; counts unchanged (`1` rec, `1` sess, `1` punch, `duplicateContribution: 0`) | **PASS** |
| **CT-08** | Mid-transaction failure (`SIMULATED_TX_ABORT` inside `recalculateEmployeeDay`) followed by retry | First attempt HTTP `500`, zero partial rows committed, advisory lock released; retry HTTP `200` (`recovered: true`) | **PASS** |
| **CT-09** | Offline sync vs `HrmsAttendancePeriod ('LOCKED')` & concurrent offline sync under `HrmsPayrollRun ('FINALIZED')` | Post-finalization concurrent offline requests both returned `CONFLICT`; record count before/after = `0` (`duplicateContribution: 0`) | **PASS** |

*Note on CT-06 host constraint: Because booting two separate NestJS processes with full `ts-jest` graphs on this 8 GB RAM host causes V8 OOM / heavy swap pressure, `CT-06` validates cross-instance PostgreSQL advisory locking using two independent `AttendanceService` + `PrismaClient` instances connected to `task_management_phx05_test` over separate connection pools.*
