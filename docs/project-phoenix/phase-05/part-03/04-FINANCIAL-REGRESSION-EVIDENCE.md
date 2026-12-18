# Project Phoenix — Phase 05, Part 03: Financial Regression & Reconciliation Evidence

- **Branch / Base Revision**: `fix/bugs-and-misc-improvements` @ `e701af6` (+ uncommitted Phase 02–05 remediation working tree)
- **PostgreSQL 16 Test Databases**: `phoenix_p03_test` (`85` migrations applied, up to `20270126000000_phx022_client_approval_cycle`) & disposable migration rehearsal `phoenix_p05_part03_mig_test` (dropped cleanly post-rehearsal)
- **All test suites and builds below executed sequentially post-final code & test edit under host 8 GB memory safeguards (`--runInBand`).**

---

## 1. Deterministic Precision Test Fixtures (`DP-01` .. `DP-12`)

Verified in [`backend/test/unit/hr/attendance-leave-decimal-part03.spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/unit/hr/attendance-leave-decimal-part03.spec.ts) (`11/11` PASS) and [`backend/test/e2e/attendance-decimal-part03-postgres.e2e-spec.ts`](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/test/e2e/attendance-decimal-part03-postgres.e2e-spec.ts) (`7/7` PASS):

| Case | Scenario | Independent Expected | Observed Output | Status |
|---|---|---|---|---|
| **DP-01** | `0.1 + 0.2` (`dec` add, summary accumulation, formula AST) | `'0.3'` / `0.3` (no `0.30000000000000004`) | Exact `0.3` / `'0.3000'` | **PASS** |
| **DP-02** | Fractional sum `1.00 + 0.50 + 0.25 + 0.75` | `2.5` (`'2.5000'`) | `2.5` exact | **PASS** |
| **DP-03** | Repeated `0.1` x `100` additions | `10` (`'10.0000'`) | `10` exact (vs binary float `9.99999999999998`) | **PASS** |
| **DP-04** | Fractional leave balance `10.00 - 0.50 - 0.25` + `1h / 8h` hourly leave | Balance `9.25`; hourly `0.125` (then `9.125` remaining) | Unit `9.25` / `0.125`; PG16 E2E `used=0.875`, `available=9.125` | **PASS** |
| **DP-05** | Approved adjustment & retro delta `0.75 - 0.50`, `0.625 - 0.500`, `19.75 - 19.50` | `0.25`, `0.125`, `0.25` | Unit `0.125`, PG16 E2E `0.25` | **PASS** |
| **DP-06** | Valid financial zero persistence & serialization | `'0'` / `0` (not defaulted to `1` or omitted) | PG16 `HrmsPayrollInput.payableDays='0'`, `AttendanceRecord.payableUnits=0` | **PASS** |
| **DP-07** | Nullable field preservation (`null` vs `0`) | `null` remains `null` | PG16 `HrmsPayrollInput.lopDays=null`, `overtimeHours=null`, `LeaveRequest.totalHours=null` | **PASS** |
| **DP-08** | Negative correction / retro LOP deltas & negative source rejection | `-0.50` / `-0.25` delta retained; negative DTO input rejected (`400`) | Retro `deltaLopDays=-0.25`, negative DTO `@Min(0)` rejected | **PASS** |
| **DP-09** | Maximum upper-bound scale & shift allowances | `9999.9999` (`DECIMAL(8,4)`) & `100.1 * 1.5 = 150.15` | Exact | **PASS** |
| **DP-10** | Overflow above schema precision | Throws PostgreSQL `22003` numeric overflow cleanly (no silent truncation) | PG16 `payableUnits: '10000.0000'` rejected cleanly | **PASS** |
| **DP-11** | Rounding boundaries (`0.124`, `0.125`, `0.126` & paired `0.125 + 0.125`) | Paired `0.125 + 0.125` accumulated in full Decimal = `0.25` before period 2dp boundary | Unit `HrmsPayrollRunsService.calculateRun` produced `paidLeaveDays='0.25'`, `grossPay='1000.00'` (fixing `0.26` premature drift) | **PASS** |
| **DP-12** | API serialization round-trip | Numeric JSON on `/attendance`, `/hrms/me/portal`, `/hrms/leave/balances`, `/retro-adjustments`; exact Decimal strings on payroll runs & inputs | Verified live in PG16 E2E (`IT-01`, `IT-02`, `IT-10`, `IT-11`) | **PASS** |

---

## 2. Independent Reconciliation Report Table (`IT-01` .. `IT-12`, §15 & §16 Fixtures)

| Employee / Fixture | Period | Source Attendance | Leave Units | Adjustment Impact | Expected Total | Actual Total | Difference | Result |
|---|---|---|---|---|---|---|---|---|
| **Synthetic Unit Fixture (§15)** | `2026-11` | `18.00 + 1.00 + 0.25 = 19.25` | `0.75` (`360m` paid leave) | `0.00` | `20.00` | `MonthlySummary=20`, `computeUnifiedPayableAndLop=20`, `grossPay='20000.00'` | `0` | **PASS** |
| **`level4Employee` (`empA`, PG16 E2E §15)** | `2026-03` (`WORKING_DAYS=22`) | `19.25` (`18*1.00 + 2*0.50 + 1*0.25`) | `0.75` (`6h` paid hourly leave) | `0.00` (pre-lock) | `20.00` (`2.00` LOP) | `AttendanceMonthlySummary=20`, `HrmsAttendancePeriodSnapshot=20`, `HrmsPayrollRunItem=20` | `0` | **PASS** |
| **`level4Employee` (`empA`, PG16 E2E IT-02)** | `2026-04` (Leave balance) | — | `10.00 - 0.50 - 0.25 - 0.125` | Concurrent retry suppressed | `9.125` available (`0.875` used) | `available=9.125`, `used=0.875` | `0` | **PASS** |
| **`level4Employee` (`empA`, PG16 E2E IT-03/07)** | `2026-05-04` (Regularization) | `0.5000` -> `0.7500` | `2h` unpaid hourly | `+0.25` once (`1` ledger entry) | `0.75` | `payableUnits=0.75`, `deltaSummary.payableUnitsDelta=0.25` | `0` | **PASS** |
| **`level4Employee` (`empA`, PG16 E2E IT-09/10/12)** | `2026-03-26` (Post-finalization lock) | `0.5000` preserved | `2h` unpaid hourly | Retro pending `+0.25` (`-0.25` LOP) | Finalized `20.00` frozen; retro `0.25` | `marRec=0.5`, `marItem` & `hrmsPayslip.snapshotHash` unchanged; `marRetro.deltaPayableDays=0.25` | `0` | **PASS** |
| **`level3Lead` (`empOvernight`, PG16 E2E §16)** | `2026-11-30 22:00Z` -> `2026-12-01 06:00Z` | `480m` on `2026-11-30` | `0.00` | `0.00` | `1` in `2026-11`, `null` on `2026-12-01` | `novRec.payableUnits=1`, `workMinutes=480`, `decRec=null` | `0` | **PASS** |
| **`level3Lead` (`empOvernight`, PG16 E2E IT-06)** | Delayed offline sync + retry (`<72h`) | `480m` on shift-start day | `0.00` | Duplicate retry (`DUPLICATE_IDEMPOTENT`) | `1` (`0` duplicate addition) | `payableUnits=1`, `workMinutes=480`, `nextDayRec=null` | `0` | **PASS** |
| **`EMP-MIG`, `EMP-MIG-2`, `EMP-MIG-3` (PG16 Rehearsal)** | `2026-10` (Backfill & Migration) | `'1.4250'`, `'0.7500'`, `'0.6000'` | `-0.7500` -> `'9.2500'` | Interrupted/resumed cursor + stale guard | `'1.4250'`, `'0.7500'`, `'0.6000'` | `'1.4250'`, `'0.7500'`, `'0.6000'` | `0` | **PASS** |

---

## 3. Executed Build, Typecheck & Test Verification Ledger

*(Every build, unit, E2E, Web, and Mobile run below executed after the final code edit.)*

| Command & Directory | Git Rev | Env | Exit | Passed | Failed | Skipped | Notes |
|---|---|---|---|---|---|---|---|
| `cd backend && npx prisma validate && NODE_OPTIONS="--max-old-space-size=3072" ./node_modules/.bin/tsc -p tsconfig.build.json --noEmit` | `e701af6+M` | Prisma 5.14 / TS 5.9 | `0` | Valid schema & 0 TS errors | `0` | — | `53s` |
| `cd backend && NODE_OPTIONS="--max-old-space-size=4096" npm run build` | `e701af6+M` | Nest CLI | `0` | Compiled `dist/` | `0` | — | `1m33s` |
| `cd backend && NODE_OPTIONS="--max-old-space-size=3072" npx jest --runInBand` (Unit Batch 1: `attendance-leave-decimal-part03`, `attendance-reconciliation-tz-decimal`, `attendance-calculator`, `attendance-calendar.domain`, `attendance-operations.domain`, `attendance-adjustments-part02`, `attendance-core-part01-lifecycle`) | `e701af6+M` | Jest Unit | `0` | `7 suites / 58 tests` | `0` | `0` | `12.11s` |
| `cd backend && NODE_OPTIONS="--max-old-space-size=3072" npx jest --runInBand` (Unit Batch 2: `attendance-core-part01-shift-tz`, `attendance-part10-domain`, `hrms-payroll`, `hrms-workforce`, `hrms-part05-ecosystem`, `data-retention-policy`, `hrms`) | `e701af6+M` | Jest Unit | `0` | `7 suites / 71 tests` | `0` | `0` | `19.12s` |
| `cd backend && NODE_OPTIONS="--max-old-space-size=3072" npx jest --runInBand` (Unit Batch 3: `attendance-v3-part01`, `attendance-command-center.domain`, `attendance-verification.domain`, `attendance-policy.domain`, `field-workforce.domain`, `scheduling-engine.domain`, `hrms-lifecycle`, `attendance-platform-integration`, `saas-attendance-governance`) | `e701af6+M` | Jest Unit | `0` | `9 suites / 73 tests` | `0` | `0` | `15.23s` |
| `cd backend && TZ=America/New_York NODE_OPTIONS="--max-old-space-size=2560" npx jest --runInBand test/unit/hr/attendance-leave-decimal-part03.spec.ts test/unit/hr/attendance-reconciliation-tz-decimal.spec.ts test/unit/hr/attendance-core-part01-shift-tz.spec.ts` | `e701af6+M` | Jest (`America/New_York`) | `0` | `3 suites / 20 tests` | `0` | `0` | `26.95s` |
| `cd backend && NODE_OPTIONS="--max-old-space-size=3584" npx jest --config ./test/jest-e2e.json --runInBand test/e2e/attendance-decimal-part03-postgres.e2e-spec.ts` | `e701af6+M` | PG16 `phoenix_p03_test` (`85` migrations) | `0` | `1 suite / 7 tests` | `0` | `0` | `161.12s` |
| `cd backend && npx jest --config ./test/jest-e2e.json --runInBand test/e2e/attendance-core-part01-postgres.e2e-spec.ts test/e2e/attendance-adjustments-time-part02-postgres.e2e-spec.ts` | `e701af6+M` | PG16 `phoenix_p03_test` | `0` | `2 suites / 28 tests` (`15 + 13`) | `0` | `0` | `30.48s` |
| `cd backend && npx jest --config ./test/jest-e2e.json --runInBand` (separate PIDs `4096 MB`): `attendance-hrms-security-postgres`, `hrms-attendance-deep-integration`, `hrms-attendance-v2-deep-integration` | `e701af6+M` | PG16 `phoenix_p03_test` | `0` | `3 suites / 30 tests` (`21 + 5 + 4`) | `0` | `0` | `1m52s` |
| `node .../scratch/rehearse-phx028-migration.js` | `e701af6+M` | PG16 `phoenix_p05_part03_mig_test` | `0` | `MIG-01..MIG-10` pass | `0` | `0` | Disposable DB created, migrated, tested, dropped |
| `cd backend && npx eslint --quiet <22 edited/new files>` *(prior to E2E-fixture-only adjustments; `0` source files changed afterward)* | `e701af6+M` | ESLint | `1` | `0` functional/type errors in `attendance-precision-reconciliation.ts` | `6269` pre-existing Prettier/`no-explicit-any` errors across legacy files | — | Repo-wide Prettier backlog |
| `cd web-frontend && NODE_OPTIONS="--max-old-space-size=2048" npm test` | `e701af6+M` | Node test runner | `0` | `73 suites / 332 tests` | `0` | `0` | `8.30s` |
| `cd web-frontend && NODE_OPTIONS="--max-old-space-size=2048" ./node_modules/.bin/tsc --noEmit \|\| true` | `e701af6+M` | tsc 5.7 | `0` (`\|\| true`; `tsc` found 8 errors) | `0` errors in `src/` & `tests/` | `8` pre-existing external errors | — | Known `PHX-037` (`.next-location-qa`, `.next-notif-qa`, `open-next.config.ts`, `private/tmp/...`) |
| `cd mobile-frontend && NODE_OPTIONS="--max-old-space-size=2048" npm run typecheck` | `e701af6+M` | tsc | `0` | `0` errors | `0` | `0` | `1m25s` |
| `cd mobile-frontend && NODE_OPTIONS="--max-old-space-size=2048" npx jest --runInBand tests/unit/attendance-schemas tests/unit/hrms.test.ts tests/unit/part10 tests/unit/part13-attendance tests/unit/part14-attendance` | `e701af6+M` | Jest | `0` | `15 suites / 200 tests` | `0` | `0` | `10.74s` |

*(Failure & Mitigation Note: Combining all three heavyweight Nest E2E modules inside one Jest PID previously hit V8 heap `3584 MB` OOM `exit 134`; running each suite in its own sequential PID at `4096 MB` eliminated compilation-cache accumulation and passed `30/30`.)*
