# Master Prompt 03 — Deliverables 11–13: Security, Integration/Concurrency Tests, Operational Reconciliation

Environment: local PostgreSQL 16 (session time zone Asia/Kolkata), Prisma 5.22 client, NestJS 10, Jest 29, `task_management_resources_test` (truncated by the fixture). Races are parallel HTTP requests through the full Nest stack, each in its own pooled connection and interactive transaction.

## Commands (2026-12-17)

```bash
cd backend
npx prisma migrate deploy                     # resources + hierarchy *_test databases
NODE_OPTIONS=--max-old-space-size=3072 npx jest --config ./test/jest-e2e.json test/e2e/task-materials-postgres.e2e-spec.ts --runInBand
NODE_OPTIONS=--max-old-space-size=3072 npx jest --config ./test/jest-e2e.json test/e2e/inventory-core-engine-postgres.e2e-spec.ts --runInBand
NODE_OPTIONS=--max-old-space-size=3072 npx jest --config ./test/jest-e2e.json test/e2e/resources-inventory-foundation-postgres.e2e-spec.ts --runInBand
NODE_OPTIONS=--max-old-space-size=3072 npx jest --config ./test/jest-e2e.json test/e2e/completion-engine-2-postgres.e2e-spec.ts --runInBand
NODE_OPTIONS=--max-old-space-size=3072 npx jest --config ./test/jest-e2e.json test/e2e/module-switch-rbac-security-postgres.e2e-spec.ts --runInBand
npx jest --runInBand test/unit/inventory-stock-math.spec.ts test/unit/resources-foundation.spec.ts test/unit/module-switch-rbac-hardening test/unit/navigation-workload-permission test/unit/phoenix-authz-policy
npx tsc -p tsconfig.build.json --noEmit && npm run openapi:export
cd ../mobile-frontend && npm run sync:permissions && npm run generate:api && npm run check:permissions-drift && npm run check:api-drift && npm run typecheck
```

## Results

| Suite | Result |
|---|---|
| `task-materials-postgres` (new) | **10/10** |
| `inventory-core-engine-postgres` (Prompt 02) | **19/19** (one assertion updated: removing reservations now also needs task materials removed — dependency rule) |
| `resources-inventory-foundation-postgres` (Prompt 01) | **5/5** |
| `completion-engine-2-postgres` (existing task completion) | **11/11** |
| `module-switch-rbac-security-postgres` | **5/5** |
| Unit suites | **61/61** |
| Backend `tsc` | 0 errors |
| Mobile permission drift (366 keys) / API drift / typecheck | pass |

Not run: the full backend e2e suite, web tests (no web code changed), performance tests, the end-to-end scenarios B–E (procurement, assets, maintenance are not built).

## Scenarios covered

| Spec | Scenario | Observed |
|---|---|---|
| Scenario A (partial) | Request for a task → engine approval (manager, partial 15 of 20) → auto-reserve 10 (only 10 in stock) → issue 10 → acknowledge → use 6, waste 1 → return 2 damaged → completion blocked → use 1 → unblocked → cancel unissued 5 → CLOSED | all as specified; costs 840 / 120 from the ledger; damaged return in `DAMAGED`; reconciliation healthy |
| 58.1 | Approved 10, two issues of 8 concurrently | one 200, one 409; warehouse −8 once; outstanding 2 |
| 58.2 | Same create key ×3 concurrently; same submit key ×2 | one request; one approval request |
| 58.3 | `applyApproval` ×3 concurrently after approval | one reservation (unique source index + command idempotency) |
| 58.4 | Approve 10, revise to 50, re-apply old approval, issue | revision 2 DRAFT, approval gone, reserved released, old approval ignored, issue 409 |
| 58.5 | Stock consumed between submit and approval | request APPROVED, `AWAITING_STOCK`, reserved 0, issue 409; later receipt + reserve works |
| 58.7 | Double acknowledgement concurrently | one 200, one 409; custody +10 once; warehouse unchanged |
| 58.8 | Custody 15 issued; two concurrent uses of 8 | one succeeds; custody 7 |
| 58.9 | 7 in custody; use 4 vs return 4 concurrently | exactly one succeeds; custody 3; documents match the ledger |
| — | DIRECT model issue of 8 against reservation 10 | warehouse 92, reserved 2, consumed 8 (reservation used once) |
| — | Refused handover (reason required) | stock back in the warehouse; issue history kept |
| 58.38 | Other workspace owner reads/acts on the request | 403/404 |
| — | Owner tries to acknowledge for the employee | 403 (custodian only) |
| — | Requester approves own request | 403 (engine/permission) |
| — | Ordinary stock command against a custody location | `INVALID_STOCK_LOCATION` |
| — | Disable task materials with open custody | 409 `FEATURE_DISABLE_UNSAFE` |
| — | Employee directory scope; employee cost visibility | own requests only; no cost fields |
| Scenario F (partial) | Plain task in a materials-enabled workspace | no `MATERIALS` blocker |

Not covered: 58.6 (fulfilment race on one reservation — covered indirectly by 58.1), 58.10–58.15 (completion-triggered consumption and task cancellation/reopen hooks are not built), 58.16–58.17 (projects, budgets), 58.18–58.37 (assets, maintenance, procurement), 58.39 (assets), 58.40 only for material reads (no export/realtime surfaces exist).

## Security notes

- Every command passes Prompt 02's policy lock, in-transaction permission re-check and idempotency claim.
- Tasks/projects are checked for workspace membership in the service (no composite FK available).
- Custody locations are hidden from non-admin location lists and refused by ordinary stock commands.
- Costs appear only with `inventory.costs.read`; events carry no cost data.
- Known gap: storekeepers with `inventory.materials.issue` can see every material request in the workspace (not filtered by warehouse access yet).

## Operational reconciliation

`GET stock/reconciliation` now also checks:
- **Transit:** open transfer lines **plus** material lines awaiting handover must equal `IN_TRANSIT` balances (per destination/custody location).
- **Material custody:** per custody location and item, acknowledged − consumed − wasted − returned must equal the custody balance.

Every material test ends with a clean reconciliation run.

## Defects found and fixed during this phase

1. Prompt 01's `resource_locations_type_check` rejected the new `CUSTODY` type (500 on first issue) → constraint extended in the migration.
2. Reconciliation flagged legitimate material handovers as transit mismatches → transit check extended.
3. Revising a request with reservation history could not replace lines (history rows reference them) → lines are now superseded, not deleted.
4. Local dev PostgreSQL had stopped between sessions (stale `postmaster.pid`); restarted with `~/.atmp-postgres/start.sh`.

## Stage 03 (2026-12-19)

`test/e2e/task-resources-postgres.e2e-spec.ts` — 11/11 passed on PostgreSQL (`task_management_resources_test`). Scenarios, security rules and commands: `03_STAGE03_TASK_RESOURCES.md`.
