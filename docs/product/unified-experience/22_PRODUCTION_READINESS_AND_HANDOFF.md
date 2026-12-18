# Master Prompt 05 — production readiness, test evidence and handoff (2026-12-17)

## Release decision: **NOT READY — release blockers remain**

The canonical ledger, approval routing and tenant checks hold everywhere tested. The five-prompt ecosystem is
nonetheless far from its declared acceptance criteria:

- **Not built at all:** batches, serials, counts, assets, procurement, forecasting and AI flows, native mobile, realtime inventory events, analytics, localisation, and load evidence.
- **Not done in this pass:** a Phoenix regression matrix and a restore drill.

Nothing was committed, pushed or deployed.

## What this checkpoint delivers

| Area | Files | State |
|---|---|---|
| Scan resolver | `backend/src/modules/inventory/scan/{scan-code.ts,scan-resolver.service.ts}`, route in `controllers/inventory-stock.controller.ts` | Tested on PostgreSQL |
| Sync gateway and capability registry | `backend/src/modules/inventory/sync/*`, `controllers/sync.controller.ts`, migration `20270204000000_offline_sync_gateway` + rollback | Tested on PostgreSQL |
| Ambiguous identifier lookup | `inventory/services/inventory-catalog.service.ts` | Fixed and tested |
| Feature-aware navigation | `user-context/constants/navigation-registry.constant.ts`, `services/user-context.service.ts`; web `lib/navigation/*`, `lib/workspace/route-access.ts` | Checked in the browser |
| Web pages | `web-frontend/src/app/inventory/{stock,scan,requests,replenishment,labels,templates}/page.tsx`, `components/inventory/InventoryNav.tsx`, `lib/api/inventory-ops.api.ts`; tabs on `/inventory`, `locations`, `categories`, `units` | Checked in the browser |
| Contracts | `contracts/api/openapi.json`, `mobile-frontend/src/api/generated/openapi.ts` | Regenerated; drift checks OK |
| Mobile (added later on 2026-12-17, libraries approved) | encrypted SQLCipher offline store, `inventory.command` queue kind replayed through the sync gateway, Scan / My materials / request detail / New request / Offline work screens, a loop bug fixed in `contextStore.ts` | Unit tests and a browser walkthrough of the phone UI; **no device build** (see `05_REACT_NATIVE_IMPLEMENTATION.md`) |

## Tests executed (all local, PostgreSQL 16, `*_test` databases)

| Suite | Result |
|---|---|
| `scan-sync-postgres.e2e-spec.ts` (new) | **11/11** |
| `scan-code.spec.ts` (new unit) | **5/5** |
| Regression: Prompt 01 foundation | 5/5 |
| Regression: inventory core engine (races, rollback, reconciliation) | 19/19 |
| Regression: task materials | 10/10 |
| Regression: template marketplace | 11/11 |
| Regression: replenishment | 1/1 |
| Regression: unit (stock math, templates, foundation, scanner) | 24/24 |
| Backend `tsc -p tsconfig.build.json` | 0 errors |
| Web `tsc --noEmit` | 0 errors |
| Mobile API drift and permission drift | OK (368 keys) |

Full test runs not done: the whole backend, web `npm test`, `next build` and mobile Jest. They're too heavy for this 8 GB machine while other sessions run.
The pre-existing type errors in `test/unit/hrms-lifecycle.spec.ts` are unrelated to this work.

## Browser walkthrough (signed in, disposable DB `task_management_p05ui_test`, seeded through the API)

| Page | What was checked | Result |
|---|---|---|
| Stock | figures, value, desktop and 375 px phone layout | Value ₹36,358.00 = 196 × ₹185.50, matching what was seeded; the phone layout keeps every quantity |
| Scan | seeded barcode | Found, with 42 PCS at the main warehouse |
| Scan | web link | Refused and not opened |
| Scan | request number | Resolved |
| Scan | decoded location label in "Pick location" | Resolved to that location |
| Requests | request detail | Shows "Waiting for approval"; no Approve for your own request |
| Requests | new request with 12.5 pieces | Refused with the unit's precision message |
| Requests | new request with 12 pieces | Created as MR-00002 and sent for approval |
| Replenishment | suggestions | Buy and transfer lines are correct; found the never-stocked gap |
| Labels | item and bin labels | Rendered at true size, and the QR decoded back to the exact payload |
| Templates | Construction preview and install | Preview showed 26 to create; install succeeded |
| Sidebar | navigation | Stock, Material Requests and Scan come from the server |

## Release gates (§61)

| Gate | State |
|---|---|
| 1 Architecture | **Pass**: one ledger, one approval engine; the sync gateway and scanner reuse canonical services |
| 2 Functional completeness | **Fail**: see `01_PREREQUISITE_VERIFICATION.md`; native material flows built but not run on a device; no posting forms |
| 3 Data integrity | Pass for what exists (reconciliation healthy after sync); serials, batches, custody of assets and procurement don't exist |
| 4 Security | Partial: scanner and sync tenant and permission tests pass; one disclosure was found and fixed; no Phoenix matrix this pass; mobile storage not built |
| 5 Concurrency and recovery | Partial: sync and engine races pass on real PG; no restore drill |
| 6 UX and accessibility | Partial: core pages checked desktop and phone; no screen-reader or contrast audit; no Hindi strings |
| 7 Performance | **Fail**: no load tests |
| 8 Deployment | Not started: five migrations must ship together; no staging run |

## Continuation point (in order)

1. **Owner decisions:** the release scope of Prompts 01–05. The mobile libraries were approved on 2026-12-17.
1a. **First device build:** run `expo prebuild` plus a native build on a machine with Android Studio or Xcode. Check camera formats, the torch and permissions, and that `PRAGMA cipher_version` reports SQLCipher.
2. **Web posting forms:** receive, issue, transfers and reservations. Plug the disabled scanner actions into them.
3. **Replenishment:** fix the never-stocked gap.
4. **Realtime:** publish stock and request events from the existing outbox through the Socket.IO gateway, with workspace- and location-scoped rooms.
5. **Prompt 02/03 gaps:** batches, serials and counts, then assets, then procurement. Most Prompt 05 scenarios (C–F) need these.
6. **Native mobile:** extend the queue to receiving, issuing and transfers once those exist on the web and server; add evidence photos.
7. **Release work:** Phoenix regression matrix, load tests, restore drill and staging rollout.
