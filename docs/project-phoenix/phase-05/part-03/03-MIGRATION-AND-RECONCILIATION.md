# Project Phoenix — Phase 05, Part 03: Safe Migration & Historical Reconciliation

- **Phase / Part**: Phase 05 · Part 03 (`PHX-028` — Precision Facet)
- **Migration Rehearsed**: [`backend/prisma/migrations/20270124000000_phx028_decimal_attendance_leave_snapshots/migration.sql`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/migrations/20270124000000_phx028_decimal_attendance_leave_snapshots/migration.sql)
- **Rollback Script Tested**: [`backend/prisma/rollbacks/20270124000000_phx028_decimal_attendance_leave_snapshots.down.sql`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/rollbacks/20270124000000_phx028_decimal_attendance_leave_snapshots.down.sql)
- **Production Operations Executed**: **NONE** (disposable isolated PostgreSQL 16 databases only; `task_management_dev` and production VPS untouched)

---

## 1. Chosen Migration Strategy & Compatibility Plan

1. **In-Place Type Conversion (`DOUBLE PRECISION` -> `NUMERIC(p, s)`)**:
   - All 51 attendance, leave, period-snapshot, and retro columns were converted in `20270124000000_phx028_decimal_attendance_leave_snapshots` (commit `39bca8a8`).
   - Rather than introducing parallel shadow columns and long-lived dual-write complexity across 11 models, Part 5.3 verified and retained the in-place `ALTER COLUMN ... TYPE DECIMAL(p, s)` DDL with explicit non-finite guards (`NaN`, `Infinity`, `-Infinity`) and `HALF_UP` conversion semantics, paired with runtime application code fixes across all writers, readers, aggregators, and serializers.
2. **Legacy Conversion Semantics (`USING` clause)**:
   - Each converted column drops its float default first, converts via:
     `CASE WHEN col::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND(col::numeric, scale) END`
     (`NULL` preserved cleanly for nullable columns `total_hours`, `document_required_after_days`, `max_consecutive_days`, `remaining_days`), then restores exact numeric defaults (`1`, `0`, `12`, `5`).
   - IEEE-754 binary artifacts such as `0.30000000000000004` (`0.1 + 0.2`) convert to exact `'0.3000'` (`DECIMAL(8,4)` / `DECIMAL(10,4)`).
   - Valid sub-quarter fractional values such as `0.125` convert to exact `'0.1250'` on `DECIMAL(8,4)` and `DECIMAL(10,4)`.
3. **Bounded Cursor Backfill & Concurrent Write Safety**:
   - Added [`planBoundedAttendanceBackfillCursor`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/hr/domain/attendance-precision-reconciliation.ts) and verified cursor SQL (`WHERE month = ... AND id > $cursor ORDER BY id ASC LIMIT batchSize`) against PostgreSQL 16.
   - Optimistic concurrency guard ensures a resumed backfill worker never overwrites a newer authoritative write captured after the worker read the snapshot (`UPDATE ... WHERE id = $1 AND payable_units = <expected>` returns `0` affected rows when stale).
4. **Deployment Ordering & Compatibility**:
   - Run preflight overflow queries before cutover to confirm `0` legacy rows exceed target precision (`ABS(payable_units) >= 10000` for `DECIMAL(8,4)`).
   - Deploy `20270124000000` via `prisma migrate deploy` (takes brief table lock during type rewrite; do NOT run `migrate reset` or destructive commands), followed by the updated backend binary enforcing Decimal arithmetic and [`DecimalNumberInterceptor`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/common/interceptors/decimal-number.interceptor.ts).

---

## 2. Disposable-Data Migration Rehearsal (`MIG-01` .. `MIG-10`)

- **Rehearsal Database**: Disposable PostgreSQL 16 database `phoenix_p05_part03_mig_test` created from scratch, migrated through all `82` pre-PHX028 migrations, seeded with synthetic legacy `DOUBLE PRECISION` rows + a finalized immutable payroll fixture (`PR-HIST-1`, `PS-HIST-1`), upgraded through the remaining `3` migrations (`20270124000000`, `20270125000000`, `20270126000000`), tested for overflow rejection, bounded interrupted cursor backfill + concurrent write protection + rollback DDL, and dropped cleanly on completion.

| Check | Scenario Tested | Observed PG16 Outcome | Status |
|---|---|---|---|
| **MIG-01** | Legacy Float conversion (`0.30000000000000004`, `0.125`, `0`, `-0.75`, `9.25`, `0.25`, `-0.25`, `1.5`, `20.5`, `0.75`) | All `17` audited sample columns transitioned `double precision` -> exact `numeric`; `0.30000000000000004` normalized to `'0.3000'`; `0.125` preserved as `'0.1250'` | **PASS** |
| **MIG-02** | Database column defaults post-migration | Inserted `attendance_records` row omitting `payable_units` -> stored `'1.0000'` | **PASS** |
| **MIG-03** | Nullable column preservation | `leave_requests.total_hours = NULL` and `hrms_leave_ledgers.remaining_days = NULL` remained `null` | **PASS** |
| **MIG-04** | Out-of-range detection & safe failure | Inserted `100000.0` inside rolled-back TX -> preflight query flagged `1` row (`overflowDetectedByPreflight: true`); `ALTER COLUMN TYPE DECIMAL(8,4)` threw PostgreSQL `22003` (`numeric field overflow`) cleanly without silent truncation | **PASS** |
| **MIG-05** | Finalized historical payroll preservation | `hrms_payroll_runs` (`PR-HIST-1`, `FINALIZED`, `total_gross: '30000.00'`, `total_net_pay: '29500.00'`, `snapshot_hash: 'final-run-hash-202609'`), `hrms_payroll_run_items` (`payable_days: '20.50'`, `lop_days: '1.50'`, `is_immutable: true`), and `hrms_payslips` (`PS-HIST-1`, `payslip-hash-202609`) matched identically before & after migration (`finalizedMatch: true`) | **PASS** |
| **MIG-06 / MIG-07** | Bounded cursor backfill (`batchSize: 2`), interruption & resume, idempotent retry | Batch 1 processed IDs `...991` (`'1.4250'`), `...992` (`'0.7500'`), interrupted before `...993` (`'0.5000'`); resumed Batch 2 updated `...993` (`'0.6000'`); idempotent repeat yielded identical final balances | **PASS** |
| **MIG-08** | Existing client read serialization | Tested live against PG16 `phoenix_p03_test` (`GET /attendance`, `GET /hrms/me/portal`, `GET /hrms/leave/balances`, `GET /hrms/payroll/retro-adjustments`, `GET /hrms/payroll/inputs`) | **PASS** |
| **MIG-09** | Concurrent write vs stale backfill overwrite | Guarded conditional `UPDATE ... WHERE id = $1 AND payable_units = 0.7500` after a concurrent update changed value to `0.8750` returned `0` affected rows (`concurrentWriteProtected: true`) | **PASS** |
| **MIG-10** | Rollback DDL rehearsal on disposable DB | Executed `20270124000000_phx028_decimal_attendance_leave_snapshots.down.sql`; `attendance_records.payable_units` and `attendance_monthly_summaries.payable_units` reverted to `double precision` | **PASS (see caveat below)** |

### Rollback Limitation Note (`MIG-10`)
- While the `.down.sql` DDL executes cleanly to revert PostgreSQL column types to `DOUBLE PRECISION`, converting `NUMERIC` back to IEEE-754 `DOUBLE PRECISION` re-introduces binary float approximations for decimal fractions (`0.3`, `0.1`) and drops scale fidelity past IEEE-754 limits if 4dp writes occurred post-upgrade. Always execute `pg_dump` before applying or reverting migrations, and revert the application container before evaluating any schema downgrade.

---

## 3. Reconciled Discrepancies & Legacy Artifact Handling

1. **Legacy binary float noise (`0.30000000000000004`)**: Converted deterministically by `ROUND(col::numeric, 4)` during `20270124000000` into `'0.3000'`.
2. **Pre-fix 2dp writer truncation (`AttendanceReconciliationService` & `WorkforceCalculator`)**: Fixed at the application layer so `0.125` hourly leaves and `0.125` retro deltas (`0.625 - 0.500`) persist verbatim to `DECIMAL(10,4)` / `DECIMAL(8,4)` without premature `.toFixed(2)` truncation.
3. **Finalized payroll immutability**: Preserved untouched across both disposable migration rehearsal (`PR-HIST-1` / `PS-HIST-1`) and live PG16 E2E (`2026-03` finalized run + post-finalization `2026-03-26` correction routed solely to `HrmsPayrollRetroAdjustment`).
