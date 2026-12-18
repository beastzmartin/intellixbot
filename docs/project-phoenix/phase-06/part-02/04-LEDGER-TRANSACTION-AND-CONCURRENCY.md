# Phase 06 Part 2 — Ledger, Transaction Boundaries & Concurrency (`PHX-025`)

## 1. Financial Operation Identity & Compensating Entry Linkage

| Financial Operation | Logical Identity | Compensating Linkage | Deduplication Mechanism |
| --- | --- | --- | --- |
| Retro Adjustment | `HrmsPayrollRetroAdjustment.id` (+ optional `idempotencyKey` embedded/bound to payload) | `sourcePeriodKey`, `targetPeriodKey`, `employeeId`, `appliedInRunId` | Advisory lock on `adjustmentId`; payload-bound `idempotencyKey` conflict (`409 IDEMPOTENCY_KEY_CONFLICT`) |
| Retro Reversal | Counter `HrmsPayrollRetroAdjustment.id` | `reversalOfId = original.id`, negated `Decimal` `deltaAmount` & `deltaPayableDays` | Sorted dual advisory locks `[adj.id, adj.reversalOfId]`; conditional claim `WHERE id = orig.id AND reversedAt IS NULL` |
| Full Payroll-Run Reversal | `HrmsPayrollRun.id` (`runType = 'REVERSAL'`) | `reversesRunId = original.id`, `original.reversedByRunId = revRun.id`, negated `HrmsPayrollRunItem` rows | Sorted dual advisory locks `[original.id, revRun.id]`; conditional claim `WHERE id = original.id AND status = 'FINALIZED' AND reversedByRunId IS NULL` |
| Outbox Side Effects | `deterministicPayrollEventId(eventType, workspaceId, aggregateId)` | `OutboxEvent.id` (UUIDv5-shaped deterministic ID), `aggregateId` | Written inside the same DB transaction via `outboxEvent.createMany({ skipDuplicates: true })` |

---

## 2. Authoritative Atomic Transaction Boundary

Every financial decision (`decideRetroAdjustment`, `decideRunReversal`, `approveRun`) executes inside a single PostgreSQL transaction (`this.prisma.$transaction`):

1. Acquire deterministic sorted PostgreSQL transaction advisory locks (`pg_advisory_xact_lock`) on all involved aggregate IDs (eliminates deadlocks between opposing operations).
2. Acquire live authority row lock (`lockAndReassertPayrollAccess` → `AuthorizationService.lockActorAuthority`) and re-verify active membership + current `HRMS_PAYROLL_APPROVE` permission.
3. Re-read authoritative pending record(s) and original source record(s) under lock.
4. Enforce employee scope (`resolveVisibleEmployeeIds`), maker-checker SoD (`actorId ∉ initiatorIds`), and affected-employee CoI (`actorId ∉ affectedEmployeeUserIds`).
5. Handle terminal states idempotently (same decision replays safely with zero extra mutations; opposite decision returns `409`).
6. Validate reviewed payload (`expectedReviewHash` / `expectedDeltaAmount` / `expectedDeltaPayableDays` or `expectedSnapshotHash`).
7. Atomically apply state transition + compensating financial entries via conditional `updateMany` checks.
8. Write `HrmsAuditLog` (`audit.logInTx`) and deterministic `OutboxEvent` (`recordOutboxInTx`) **inside the exact same transaction**.
9. Commit atomically — any failure in ledger posting, audit write, or outbox write rolls back the entire decision cleanly (verified in `FAIL-01..FAIL-06`).

---

## 3. Exact Decimal Financial Reconciliation (Verified on PostgreSQL 16)

All authoritative amounts use Prisma `Decimal` / `decimal.js` (`D(...)`, `toMoneyString(...)`) with zero binary floating-point rounding drift:

| Step / Operation | Original Run Net | Requested Correction | New Posted Effect | Final Applicable Total |
| --- | ---: | ---: | ---: | ---: |
| Baseline regular run (`2026-11`, Emp E) | `₹25,000.00` | — | `₹25,000.00` | `₹25,000.00` |
| Submit retro adjustment (`+₹2,000.25`) | `₹25,000.00` | `+₹2,000.25` (`PENDING_REVIEW`) | `₹0.00` | `₹25,000.00` |
| Prohibited self-approval (preparer / role-switch / session / owner / affected emp) | `₹25,000.00` | `+₹2,000.25` (`PENDING_REVIEW`) | `₹0.00` (`403`) | `₹25,000.00` |
| Independent rejection (`REJECT`) | `₹25,000.00` | `+₹2,000.25` → `REJECTED` | `₹0.00` | `₹25,000.00` |
| Fresh request + independent approval (`APPROVE`) + `2026-12` run | `₹25,000.00` | `+₹2,000.25` → `APPROVED` → `APPLIED` | `+₹2,000.25` (exact `2000.25`) | `₹27,000.25` (combined with `2026-11`) |
| Repeated approval replay (lost-response retry) | `₹25,000.00` | Replay `APPROVE` | `₹0.00` (idempotent) | `₹27,000.25` |
| Initiate retro reversal (`-₹2,000.25`) | `₹27,000.25` | `-₹2,000.25` (`PENDING_REVIEW`) | `₹0.00` | `₹27,000.25` |
| Independent approval of retro reversal | `₹27,000.25` | `-₹2,000.25` → `APPROVED` | `-₹2,000.25` (exact `-2000.25`) | `₹25,000.00` (`+2000.25 + (-2000.25) = 0.00`) |
| Initiate full payroll-run reversal (`2026-11`) | `₹25,000.00` | `-₹25,000.00` (`PENDING_APPROVAL`) | `₹0.00` (original still `FINALIZED`) | `₹25,000.00` |
| Independent approval of full run reversal | `₹25,000.00` (historical preserved) | `-₹25,000.00` → `FINALIZED` (`REVERSAL`) | `-₹25,000.00` compensating item | `₹0.00` (`25000.00 + (-25000.00) = 0.00`) |

---

## 4. Concurrency & Failure Injection Evidence (`CT-01..11`, `FAIL-01..06`)

All verified against real PostgreSQL 16 in [payroll-maker-checker-part02-postgres.e2e-spec.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/payroll-maker-checker-part02-postgres.e2e-spec.ts):

- **`CT-01` / `CT-08`**: Dual concurrent `APPROVE` on same retro adjustment (Checker 1 + Checker 2) and lost-response retry → single `APPROVED` state, single `RETRO_ADJUSTMENT_APPROVED` audit log, single `OutboxEvent`.
- **`CT-02`**: Concurrent `APPROVE` vs `REJECT` on same pending retro adjustment → deterministic single terminal outcome (`APPROVED` or `REJECTED`); losing caller receives `409 RETRO_ALREADY_DECIDED`.
- **`CT-03`**: Concurrent duplicate `APPROVE` on same pending payroll-run reversal → single `FINALIZED` reversal run, single set of compensating items, single `PAYROLL_RUN_REVERSAL_APPROVED` audit log and `OutboxEvent`.
- **`CT-04`**: Two competing pending retro-reversal requests targeting the same `APPLIED` retro adjustment approved concurrently → exactly 1 succeeds; second receives `409 RETRO_ALREADY_REVERSED`; zero double negative postings.
- **`CT-05`**: Two competing pending run-reversal requests targeting the same `FINALIZED` run approved concurrently → exactly 1 claims `original.reversedByRunId`; second receives `409 ALREADY_REVERSED`.
- **`CT-06`**: Concurrent preparer payload mutation (`+₹2,000.25` → `+₹20,000.00`) vs checker `APPROVE` with `expectedReviewHash` → either edit wins and approve rejects with `409 REVIEWED_PAYLOAD_MISMATCH`, or approve locks first and edit rejects with `409 RETRO_ADJUSTMENT_IMMUTABLE` (never approves `₹2,000.25` and posts `₹20,000.00`).
- **`CT-07`**: Concurrent preparer `cancel` vs checker `APPROVE` → one valid terminal state, never cancelled + posted.
- **`CT-09`**: Concurrent permission revocation (`AuthorizationService.lockActorAuthority`) vs checker `APPROVE` → serialized by DB row lock; revoked checker is rejected (`403`).
- **`CT-10` / `CT-11`**: Two completely separate `HrmsPayrollRunsService` + `PrismaClient` instances over independent PostgreSQL 16 connection pools racing on retro approval and run reversal approval → strictly 1 logical financial posting, 1 audit entry, 1 outbox event.
- **`FAIL-01..FAIL-06`**: Controlled fault injection inside DB transaction (retro reversal claim failure, run reversal compensating item failure, audit write failure, outbox write failure) rolls back the entire transaction cleanly leaving source records intact and allowing subsequent clean retry to succeed once.
