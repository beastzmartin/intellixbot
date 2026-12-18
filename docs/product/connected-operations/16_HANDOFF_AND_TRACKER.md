# Master Prompt 03 — Deliverables 15–17: Deployment, Prompt 04 Handoff, Tracker

## Status: checkpoint — Master Prompt 03 is **not complete**

Implemented and tested: **task-connected material requests and employee custody of consumable stock** (Stages 01, 02, 04, 05 for materials). Nothing is committed, pushed or deployed. Prompt 01, 02 and 03 must ship together.

## Exact continuation list

| Area (spec section) | Status |
|---|---|
| Task ↔ record / asset links (7) | Not started |
| Material requirements on tasks, service recipes (8–9) | Not started (requests can link a task; no planning requirements yet) |
| Project material plans, budgets, commitments (10–11) | Not started |
| Material requests from projects/maintenance/standalone (12.1) | Standalone and task-linked work; project/maintenance sources not wired |
| Task cancellation / reopen / reassignment hooks (19.8–19.10) | Not started — requests survive task changes and must be reconciled manually |
| Completion-triggered consumption (19.5–19.6) | Not built; custody model needs none |
| Model C accounting (15.3) | Not built |
| Employee-initiated return requests (17.1) | Returns are storekeeper-confirmed only |
| Supervisor discrepancy exception approval (18.5) | Not built |
| Dedicated `material.*` domain events (49) | Not emitted |
| **Assets, serialized custody, tool lending, transfers, offboarding recovery (21–27, 33)** | **Blocked**: Prompt 02 has no serial tracking |
| Maintenance, meters, inspections, warranty (28–32) | Not started (standalone assets would be possible once asset identity exists) |
| Suppliers, requisitions, RFQs, quotations, purchase orders, goods receipt, purchase returns, invoice matching (34–43) | Not started; goods receipt must call the canonical receipt command; QC needs inspection documents (Prompt 02 gap) |
| Cross-module cost attribution beyond task/project ids on events (44) | Partial: `material_events` carry task/project ids and transaction ids |
| Web UI (50–57) | **Not started** (no Prompt 02 inventory UI exists either) |
| Performance (60) | Not run |
| User guides per role (14) | Not written |

Recommended next step: build the web UI for stock and material requests on the existing APIs, then serial tracking in Prompt 02 (unblocks assets), then procurement.

## Deployment (15)

1. Migration order: `20270131000000_universal_resource_foundation` → `20270201000000_inventory_core_engine` → `20270202000000_task_materials`. All additive; `deploy-backend.sh` backs up first. `20270202000000` replaces two CHECK constraints (`inventory_transactions_type_ck`, `resource_locations_type_check`) with wider lists.
2. Feature activation: `inventory_task_materials` (needs stock ledger + reservations); add the entitlement key to plans that offer it. Defaults: approval ALWAYS, auto-reserve, CUSTODY, completion WARN.
3. Health: `GET stock/reconciliation` healthy (includes transit + custody checks).
4. Rollback only before any material request exists (`prisma/rollbacks/20270202000000_task_materials.down.sql`); otherwise roll forward.

Recovery: approved request without reservation → `POST reserve`; issued awaiting acknowledgement → custodian acknowledges or refuses; task blocked by reconciliation → record usage/wastage/returns (no override exists yet); approval decided but not applied (e.g. requester lost permission) → restore permission, the apply command is idempotent and re-runs on the next approval event or via `decide`.

## Prompt 04 contracts (documented only)

- Read contracts: `GET material-requests`, `GET tasks/:id/materials`, `GET my-custody`, stock reads from Prompt 02.
- Safe commands for an assistant or automation: create a DRAFT request and submit it (approval still required by policy). No auto-approval, issue or consumption without a human.
- Events available: `inventory.transaction.posted` (types `MATERIAL_*`), `inventory.reservation.*` (with `sourceType`/`sourceId`), `approval.*`. Consumers must be idempotent on `eventId`.

## Five-part tracker

| Prompt | Status |
|---|---|
| 01 Resource foundation | Implemented, uncommitted |
| 02 Inventory core engine | Partial — backend core verified; UI, batches, serials, FIFO, counts, assembly outstanding |
| 03 Connected operations | **Partial** — task materials + consumable custody verified (10/10 PG); assets blocked by serials; projects, budgets, maintenance, procurement, UI not started |
| 04 AI & automation | Not started |
| 05 Mobile & final audit | Not started |
