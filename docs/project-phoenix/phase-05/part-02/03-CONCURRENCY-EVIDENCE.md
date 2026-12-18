# Phase 05 · Part 02 — 03: Concurrency Control & Transaction Isolation Evidence

**Date:** 2026-12-15  
**Environment:** PostgreSQL 16 (`localhost:5432`, isolated `task_management_phx05_test` with UTC session option)  
**Test Suite:** [`attendance-adjustments-time-part02-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/attendance-adjustments-time-part02-postgres.e2e-spec.ts) (`CT-01`–`CT-08`)

---

## 1. Concurrency Mechanisms Verified

1. **Attendance Adjustment & Regularization Consistency Boundary**:
   - All core and unified attendance mutations (`AttendanceService.{submitCorrection, decideCorrection}`, `AttendanceOperationsService.{submitManualAttendanceV3, resolveMissingPunch, submitDispute, resubmitUnifiedApproval, withdrawUnifiedApproval, reverseAdjustment, decideUnifiedApproval, finalizeNonApprovedRequest}`, `HrmsShiftsHolidaysService.reconcileWorkforceRequest`) serialize per `(workspaceId, employeeId)` via dual-key PostgreSQL advisory transaction lock:
     `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))` with `($1 = 'att:' + workspaceId, $2 = employeeId)`.
   - `synchronousLinkedDecide` (`AsyncLocalStorage`) ensures linked approval calls via `decideLinkedApproval` do not double-run or swallow exceptions inside outbox subscribers before the caller acquires its locked transaction.
   - `HrmsWorkforceRequest` updates inside `decideUnifiedApproval` / `reconcileWorkforceRequest` use row locks (`SELECT ... FOR UPDATE`) and conditional status claims (`status IN DECIDABLE_REQUEST`).
2. **PHX-009 Time-Entry Concurrency Boundary**:
   - `TimeTrackingService.{updateTimeEntry, deleteTimeEntry, decideTimeEntryApproval}` wrap reads and conditional writes inside `runWithTimeEntryLock` (`SELECT id FROM time_entries WHERE id = $1 FOR UPDATE` inside `prisma.$transaction`).
   - Conditional `updateMany` mutations preserve `NOT_APPROVED_BY_REVIEWER` (`approvedAt: null` when `APPROVED`) and `approvalStatus: 'PENDING_APPROVAL'` predicates atomically.
3. **Live Authority Revocation**:
   - `authz.lockActorAuthority(txClient, actorId, { workspaceId })` locks actor membership/role state inside the decision transaction across `decideCorrection`, `decideUnifiedApproval`, and `decideTimeEntryApproval` so mid-session suspensions committed on a separate DB connection take effect even when permission caches were warm (`CT-06`).

---

## 2. Observed PostgreSQL 16 Concurrency Output (Post-Final Edit)

Command (`cwd: backend/`, ran after all Part 5.2 source edits):
```bash
TEST_DATABASE_URL=".../task_management_phx05_test?options=-c%20TimeZone%3DUTC" \
DATABASE_URL="$TEST_DATABASE_URL" \
NODE_OPTIONS="--max-old-space-size=3584" \
./node_modules/.bin/jest --config ./test/jest-e2e.json --runInBand --forceExit \
test/e2e/attendance-adjustments-time-part02-postgres.e2e-spec.ts
```

Captured JSON evidence (`exit 0`, `13 passed, 13 total` in `79.42 s`):
```json
[
  {"id":"CT-01","winningStatus":"APPROVED","adjCount":1,"fulfilledCount":1,"rejectedCount":1,"result":"PASS"},
  {"id":"CT-02","finalStatus":"APPROVED","reviewedById":"c2a1fa7b-cd13-418e-b1dd-a0372ec5d0ae","adjCount":1,"result":"PASS"},
  {"id":"CT-03","finalStatus":"APPROVED","result":"PASS"},
  {"id":"CT-04","beforeSeconds":7200,"committedSeconds":7200,"approvalStatus":"APPROVED","editOutcome":"rejected","approvalOutcome":"fulfilled","approvedHistorySeconds":7200,"result":"PASS"},
  {"id":"CT-05","approvalStatus":"APPROVED","deletedAt":null,"result":"PASS"},
  {"id":"CT-06","enforcedOnWarmCache":true,"result":"PASS"},
  {"id":"CT-07","periodStatus":"LOCKED","result":"PASS"},
  {"id":"CT-08","rolledBackToPending":true,"recoveredOnRetry":true,"adjCount":1,"result":"PASS"}
]
```

*(Note: An earlier run prior to the optional-chaining defensive edit in `time-tracking.service.ts` exercised the opposite PostgreSQL race interleavings — `CT-01` `REJECTED` with `adjCount: 0`, `CT-04` edit committing `10800s` before approval recorded `approvedHistorySeconds: 10800`, and `CT-05` delete winning with `PENDING_APPROVAL` — demonstrating both valid serialized orderings uphold the invariants.)*

---

## 3. Per-Scenario Detailed Evidence (`CT-01`–`CT-08`)

| Test | Initial State | Participating Instances & Sync | Competing Operations | Expected Invariant | Actual Committed Outcome | Side-Effect / Ledger Count | Result |
|---|---|---|---|---|---|---|---|
| **CT-01** | `HrmsWorkforceRequest` (`PENDING`), `0` ledger rows | `ops1` (`fx.app`) vs `opsSvc2` (2nd `PrismaClient` pool) via `Promise.allSettled` | `mgrA` `APPROVE` vs `hrAdmin` `REJECT` | Exactly one terminal outcome; `fulfilled === 1`, `rejected === 1`; no contradictory correction | `winningStatus: 'APPROVED'`, `fulfilledCount: 1`, `rejectedCount: 1` | `adjCount: 1` (`0` when `REJECTED` wins) | **PASS** |
| **CT-02** | `HrmsWorkforceRequest` (`PENDING`), `0` ledger rows | `ops1` vs `opsSvc2` via `Promise.allSettled` | `mgrA` `APPROVE` vs `hrAdmin` `APPROVE` | One effective application; original reviewer metadata preserved | `finalStatus: 'APPROVED'`, `reviewedById: 'c2a1fa7b-cd13-418e-b1dd-a0372ec5d0ae'` | `adjCount: 1` | **PASS** |
| **CT-03** | `HrmsWorkforceRequest` (`CHANGES_REQUESTED`, `18:30` out) | `ops1` vs `opsSvc2` via `Promise.allSettled` | `empA` resubmit (`19:00`) vs `mgrA` premature `APPROVE` | Serialized under employee advisory lock; final state in `['PENDING', 'APPROVED']` matching ordering | `finalStatus: 'APPROVED'` | Consistent request payload & state | **PASS** |
| **CT-04 (`PHX-009`)** | `TimeEntry` (`PENDING_APPROVAL`, `durationSeconds: 7200` / `120m`) | `ttSvc1` (`fx.app`) vs `ttSvc2` (2nd `PrismaClient` pool), row-locked `FOR UPDATE` | `mgrA` `APPROVE` vs `empA` `updateTimeEntry(180m)` | Either edit wins first & approval records `10800s`, OR approval wins at `7200s` & edit gets `ConflictException`; `revisionHistory` matches `durationSeconds` | `approvalStatus: 'APPROVED'`, `editOutcome: 'rejected'`, `approvalOutcome: 'fulfilled'`, `committedSeconds: 7200` | `approvedHistorySeconds: 7200` (`=== committedSeconds`) | **PASS** |
| **CT-05 (`PHX-009`)** | `TimeEntry` (`PENDING_APPROVAL`, `durationSeconds: 3600`) | `ttSvc1` vs `ttSvc2`, row-locked `FOR UPDATE` via `Promise.allSettled` | `mgrA` `APPROVE` vs `empA` `deleteTimeEntry` | Approved entry is NEVER soft-deleted (`!(APPROVED && deletedAt != null)`) | `approvalStatus: 'APPROVED'`, `deletedAt: null` | `0` impossible states | **PASS** |
| **CT-06** | `mgrA` warmed via `GET /attendance/approvals/unified` | External `prisma2` connection suspends `mgrA` without local cache eviction | `POST /attendance/approvals/unified/:id/decide` by suspended `mgrA` | `lockActorAuthority` inside decision tx blocks suspended reviewer immediately (`403`) | `enforcedOnWarmCache: true`, HTTP `403` | `0` state mutations | **PASS** |
| **CT-07** | Open `AttendanceRecord` (`2026-09-15`, `420m`, `1` unit) + `PENDING` request | `fx.prisma.hrmsAttendancePeriod.upsert('LOCKED')` vs `attSvc2.decideCorrection` | Period lock vs adjustment approval race | Period ends `LOCKED`; historical record not silently dropped/corrupted | `periodStatus: 'LOCKED'`, `lockedRec` preserved | Period lock invariant intact | **PASS** |
| **CT-08** | 2-stage request at `IN_REVIEW` (`Stage 1` approved by `mgrA`) | Fault injected via `jest.spyOn(recon, 'recalculateEmployeeDay').mockRejectedValueOnce(new Error('SIMULATED_APPLY_FAILURE'))` | Final stage `APPROVE` fails inside locked tx -> followed by retry | Failed call returns HTTP `500`, `HrmsWorkforceRequest` stays `PENDING`, `0` ledger rows, `0` records; retry recovers cleanly despite settled linked `ApprovalRequest` | First attempt `500`, `rolledBackToPending: true`; retry `200`, `recoveredOnRetry: true` | `adjCount: 0` after rollback; `adjCount: 1` after retry | **PASS** |

*Host constraint note*: On this 8 GB RAM host, `opsSvc2`, `attSvc2`, and `ttSvc2` instantiate independent service objects backed by an independent `PrismaClient` connection pool (`prisma2`) inside the Jest E2E process rather than spawning two full NestJS OS processes, exercising real PostgreSQL row/advisory locks and pool isolation.
