# Master Prompt 02 — Deliverables 07, 08, 09: Security, PostgreSQL Concurrency and Reconciliation Report

Environment: macOS dev machine (8 GB), local PostgreSQL 16 (session time zone Asia/Kolkata), Prisma 5.14, NestJS 10, Jest 29. Database `task_management_resources_test` (truncated by the fixture before each run). Concurrency is produced by firing parallel HTTP requests through the full Nest stack; each runs in its own pooled connection and its own interactive transaction.

## Commands executed (2026-12-17)

```bash
cd backend
npx prisma migrate deploy   # resources and hierarchy *_test databases only
NODE_OPTIONS=--max-old-space-size=3072 npx jest --config ./test/jest-e2e.json test/e2e/inventory-core-engine-postgres.e2e-spec.ts --runInBand
NODE_OPTIONS=--max-old-space-size=3072 npx jest --config ./test/jest-e2e.json test/e2e/resources-inventory-foundation-postgres.e2e-spec.ts --runInBand
NODE_OPTIONS=--max-old-space-size=3072 npx jest --config ./test/jest-e2e.json test/e2e/module-switch-rbac-security-postgres.e2e-spec.ts --runInBand
npx jest --runInBand test/unit/inventory-stock-math.spec.ts test/unit/resources-foundation.spec.ts test/unit/module-switch-rbac-hardening test/unit/navigation-workload-permission test/unit/phoenix-authz-policy
npx tsc -p tsconfig.build.json --noEmit
npm run openapi:export
cd ../mobile-frontend && npm run sync:permissions && npm run generate:api && npm run check:permissions-drift && npm run check:api-drift && npm run typecheck
```

## Results

| Suite | Result |
|---|---|
| `inventory-core-engine-postgres.e2e-spec.ts` (new) | **19/19 pass** |
| `resources-inventory-foundation-postgres.e2e-spec.ts` (Prompt 01) | **5/5 pass** (one assertion intentionally updated) |
| `module-switch-rbac-security-postgres.e2e-spec.ts` | **5/5 pass** (its test DB first needed pending migrations applied) |
| Unit: stock math + resources + RBAC/authz suites | **61/61 pass** across 5 suites (one Prompt 01 assertion intentionally updated) |
| Backend `tsc` | 0 errors |
| Mobile permission drift / API drift / typecheck | pass (359 permission keys) |

Not run: the full backend e2e suite, the web test suite (no web code changed), performance tests.

## Race scenarios (spec section 51)

| # | Scenario | Observed |
|---|---|---|
| 51.1 | Two 8-unit issues vs 10 | one 201, one 409 `INSUFFICIENT_AVAILABLE_STOCK`; balance 2; one ISSUE movement |
| 51.2 | Two 7-unit reservations vs 10 | one succeeds; physical 10, reserved 7 |
| 51.3 | Reservation 8 vs issue 8 | exactly one succeeds; available never negative |
| 51.4 | Same receipt ×3 concurrently, same key | one transaction; +50 once; retry returns same id with `idempotentReplay` |
| 51.5 | Same key, 500 instead of 50 | 409 `DUPLICATE_IDEMPOTENCY_KEY`; no movement |
| 51.6 | First balance row, 10 + 20 concurrently | one row, 30 |
| 51.7 | Concurrent dispatch of same line | one 200, one 409; source −30 once |
| 51.8 | Concurrent receipt of last 10 in transit | one 200, one 409; transit 0 |
| 51.9 | 5 A→B and 5 B→A transfers dispatched and received concurrently | all succeed; no persistent deadlock; balances unchanged; reconciled |
| 51.10 | Expiry worker vs fulfilment of an expired reservation | issue 409 `RESERVATION_EXPIRED`; reservation `EXPIRED`; reserved 0 |
| 51.11 | Three concurrent releases | exactly one 200; reserved freed once |
| — | Expired, unswept reservation vs direct issue | issue succeeds and expires the reservation in the same transaction |
| 51.16 | 100 pending inspection → 95 accepted, 5 quarantined | physical 100, available 95, quarantined 5; disposal then reported as wastage at cost |
| 51.18 | Transfer conservation 100/0/0 → 70/0/30 → 70/30/0 | as specified; pool value unchanged |
| 51.19 | Return 6 then 5 of a 10 issue | second rejected, `returnable: 4` |
| 51.20 | Two concurrent returns of 3 (3 left after a later step) | one succeeds |
| 51.21 | Two concurrent reversals | one 201, one 409; original unchanged and linked |
| 51.22 | Two-line issue, second line short | nothing posted |
| 51.23 | Fault injected after movements / after balance computation | 500; zero movements, zero idempotency claims, balances unchanged |
| 51.24–26 | 12 concurrent receipts (7.125) and issues (9.001), then 20 × 0.001 issues, then full depletion | quantity exactly 88.744 → 88.724 → 0; pool value exactly 0; reconciliation clean |
| 51.28 | Module deactivation racing six issues | zero issues committed after `disabled_at`; later posting 403; reactivation keeps balances |
| 51.29 | Permission revoked, then same idempotency key replayed | 403 (replay never bypasses revocation) |
| 51.30 | Opening, receipt, reservation, reserved issue, transfer, partial receipt, return to DAMAGED, hold, found-stock adjustment | reconciliation healthy; historical total 53 |
| Not covered | 51.12–51.15, 51.17 (serial/batch/FEFO/quality-hold races), 51.27 (counts) | features not implemented |

Not directly tested: a permission revoked *while* a command is mid-transaction (the code holds role rows `FOR SHARE` and re-checks, but no test interleaves it deterministically).

## Security (section 52)

Tested: wsB owner cannot read wsA stock or transactions; wsB cannot post wsA items; wsA cannot post into a wsB location (404); database refuses a balance row mixing workspaces (composite FK); employee with stock/ledger read sees only accessible locations, no cost fields, 403 on valuation and on a role-restricted location issue or overview; 403 on commands without permission; disabled module/feature → 403; ledger `UPDATE`/`DELETE` refused by trigger; negative balance refused by CHECK; whole-workspace delete still cascades.

Not tested: exports (none exist), realtime subscriptions (no inventory socket events emitted), background-job tenant isolation beyond the expiry sweep, attachments (none).

## Reconciliation engine (`GET stock/reconciliation`, read-only)

Checks: ledger sum vs balance per identity; open reservations vs `reserved_quantity`; pool quantity vs total balances; pool value vs sum of movement values; in-transit balance vs open transfer lines; reservations stale by over an hour. Every concurrency test ends with a clean run. The engine never repairs data; a projection rebuild procedure is documented in `11_DEPLOYMENT_AND_RECOVERY.md` but not automated.

## Defects found and fixed during testing

1. Read query joined a non-existent `users.name` column (500 after a successful post) → uses `display_name`.
2. Raw `now()` wrote local (Asia/Kolkata) wall time into UTC timestamp columns and JS `Date` parameters were converted the same way, so reservation expiry would be off by the server's UTC offset on any non-UTC database → all inventory SQL now uses `now() AT TIME ZONE 'UTC'` and explicit `::timestamptz AT TIME ZONE 'UTC'` casts; column defaults likewise.
3. Global error filter allow-list dropped structured shortage details → details travel under one allow-listed `stock` key.
