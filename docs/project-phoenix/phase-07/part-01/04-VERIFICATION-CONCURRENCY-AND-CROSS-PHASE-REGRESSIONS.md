# 04 — Verification, Concurrency & Cross-Phase Regressions

All checks below were executed **after the final code edit** on isolated test databases (`phoenix_p06_part01_test` on PostgreSQL 16, 88 applied migrations) and mocked external HTTP adapters (zero live Google Maps API calls).

---

## 1. Backend Schema, Build & Unit Suites

| Check | Command Scope | Outcome | Result |
|---|---|---|---|
| Prisma Schema Validation | `cd backend && npx prisma validate` | PASS | `exit 0` |
| NestJS Production Compile | `cd backend && rm -f tsconfig.build.tsbuildinfo && NODE_OPTIONS="--max-old-space-size=4096" npm run build` | PASS | `exit 0` (`0` TS errors) |
| Location Domain Units | `test/unit/location-intelligence-domain.spec.ts` | PASS | Included in `7/7` (`89/89`) |
| Google Maps Integration Units | `test/unit/location-intelligence-google.spec.ts` | PASS | Included in `7/7` (`89/89`) |
| Authz Policy & `workspaceAllowance` Units | `test/unit/phoenix-authz-policy.spec.ts` | PASS | Included in `7/7` (`89/89`) |
| Task Location Policy Units (`PHX-021`) | `test/unit/task-location-policy.spec.ts` | PASS | Included in `7/7` (`89/89`) |
| Scheduling/Proof/Location Gates Units | `test/unit/part08b-scheduling-recurrence-proof-location-gates.spec.ts` | PASS | Included in `7/7` (`89/89`) |
| Attendance Location & Verification Units | `test/unit/hr/attendance-v3-part01.spec.ts`, `attendance-verification.domain.spec.ts` | PASS | Included in `7/7` (`89/89`) |

---

## 2. Backend Real PostgreSQL 16 E2E & Concurrency Suites (`10/10` Passed)

| Suite | Scope Covered | Result | Time |
|---|---|---|---|
| `test/e2e/phx011-location-quotas-privacy-postgres.e2e-spec.ts` | Shared Places pool, wsA vs wsB isolation, geocoding cache/failure/outage, dual-instance parallel races (`CT-Q01..10`), daily/Monday rollover, `estimatedRoutes` `P2002` recovery, disclosure bump & consent withdrawal, multi-session & overnight `WORKING_HOURS`, concurrent geofence `OPEN` visit lock, unassigned geofence block & coordinate redaction (`Worked Cases 1–3`) | **9/9 PASS** | `8.863 s` |
| `test/e2e/location-intelligence-postgres.e2e-spec.ts` | Module platform/ws gating, RBAC, scope, ingest dedup, geofence entry/exit, CSV export, pause/gap/erasure | **10/10 PASS** | `12.67 s` |
| `test/e2e/phoenix-tenant-isolation-postgres.e2e-spec.ts -t "PHX-011 map allowances"` | Phase 02 `PHX-011` map allowances (`4/4` ran; `23` unrelated tests skipped by `-t` filter) | **4/4 PASS** (23 skipped by filter) | `7.613 s` |
| `test/e2e/task-location-postgres.e2e-spec.ts` | `PHX-021` task location check-in/out, start/completion gates, advisory locks, late offline readings | **10/10 PASS** | `10.216 s` |
| `test/e2e/completion-engine-2-postgres.e2e-spec.ts` | Phase 04 completion governance & evidence gates | **11/11 PASS** | `11.849 s` |
| `test/e2e/attendance-v3-part09-postgres.e2e-spec.ts` | Field workforce, temporary geofences, remote WFH exclusion, module isolation | **6/6 PASS** | `12.101 s` |
| `test/e2e/attendance-v3-part01-postgres.e2e-spec.ts` | Core attendance + `LocationOperationsService` check-in/out + multi-session | **3/3 PASS** | `11.718 s` |
| `test/e2e/attendance-offline-part04-postgres.e2e-spec.ts` | Phase 05 offline sync replay, ordering, idempotency, period lock | **5/5 PASS** | `9.875 s` |
| `test/e2e/attendance-hrms-security-postgres.e2e-spec.ts` | Attendance/HRMS security boundaries (`0` `P2022` query errors on `phoenix_p06_part01_test`) | **21/21 PASS** | `12.493 s` |
| `test/e2e/payroll-payslip-identity-part01-postgres.e2e-spec.ts` | Phase 06 Part 1 payroll payslip regression | **4/4 PASS** | `14.296 s` |

---

## 3. Web & Mobile Post-Edit Checks

- **Mobile TypeScript (`cd mobile-frontend && npm run typecheck`)**: **0 errors** (`exit 0`).
- **Mobile Unit Suites (`npx jest tests/unit/location/ tests/unit/native-platform-readiness.test.ts tests/unit/part13-attendance/ --runInBand`)**: **10/10 suites, 81/81 tests PASS** (`3.059 s`), including new background refresh stop-guard & flush revocation tests in `tracking-engine.test.ts`.
- **Native Syntax (`swiftc -parse ios/AtmpNative/*.swift && node -c plugins/withAtmpNative.js`)**: **PASS** (`exit 0`).
- **Web Tests (`cd web-frontend && npm test`)**: **77/77 suites, 351/351 PASS** (`2695.56 ms`).
- **Web TypeScript (`./node_modules/.bin/tsc --noEmit`)**: **`0` errors in `src/` & `tests/`**; `8` pre-existing external `PHX-037` errors (`open-next.config.ts`, `.next-location-qa`, `.next-notif-qa`, `private/tmp/...`).
- **Untouched / Known Style Debt**: Backend `eslint --quiet` on the 9 touched Location/Channels files reports pre-existing repo Prettier/explicit-`any` formatting findings (`405` issues) and `0` runtime/compiler errors.
