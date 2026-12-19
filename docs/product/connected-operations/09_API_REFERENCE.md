# Master Prompt 03 — Deliverable 09: Material Request API

Base `/workspaces/:workspaceId/inventory`. Requires the `inventory` module and features `inventory_stock_ledger` + `inventory_task_materials` (which depends on `inventory_reservations`). Quantities are decimal strings in the item's base unit unless a `uomId` is given. Every command takes `idempotencyKey`.

| Method & path | Permission | Who / state rules |
|---|---|---|
| `POST material-requests` | `inventory.materials.request` | `{sourceLocationId, taskId?, reason?, priority?, requiredDate?, notes?, lines:[{itemId, variantId?, quantity, uomId?, notes?}]}` → DRAFT. Task: requester must be creator/assignee (or hold `inventory.materials.reconcile`). |
| `POST material-requests/:id/revise` | `inventory.materials.request` | Requester only, `{expectedRevision, lines?, reason?}`; refused once anything is issued. Back to DRAFT, new revision. |
| `POST material-requests/:id/submit` | `inventory.materials.request` | Requester only, DRAFT → PENDING_APPROVAL (or APPROVED when `approvalPolicy = NONE` / no rule applies). |
| `POST material-requests/:id/decide` | `inventory.materials.approve` + engine approver | `{decision: APPROVE|REJECT, comment?, lines?:[{lineId, approvedQuantity}]}` → `{outcome, request}`; outcome `IN_REVIEW` for multi-level rules. |
| `POST material-requests/:id/reserve` | `inventory.materials.issue` + source access | Reserves what is free for every line still to issue (partial allowed). |
| `POST material-requests/:id/issue` | `inventory.materials.issue` + source access | `{lines?:[{lineId, quantity}]}` (omit = everything outstanding). |
| `POST material-requests/:id/acknowledge` | `inventory.materials.use` | Custodian (requester) only. |
| `POST material-requests/:id/reject-handover` | `inventory.materials.use` | Custodian only, `notes` required. |
| `POST material-requests/:id/consume` | `inventory.materials.use` | `{lineId, quantity, kind: USED|WASTED, notes?}`; custodian or supervisor. |
| `POST material-requests/:id/returns` | `inventory.materials.return_accept` + warehouse access | `{lines, condition?: AVAILABLE|DAMAGED|QUARANTINED}`. |
| `POST material-requests/:id/cancel` | `inventory.materials.request` | Requester or supervisor. Before issue: CANCELLED (approval withdrawn). After issue: unissued quantity cancelled; closes when reconciled. |
| `GET material-requests?taskId&status&mine` | read scope | Employees see their own only. |
| `GET material-requests/:id` | read scope | Lines with all quantity identities, reservation, events; `consumedCost`/`wastedCost` only with `inventory.costs.read`. |
| `GET tasks/:taskId/materials` | read scope + task membership | Task summary and `reconciliation` (`NOT_REQUIRED`, `OUTSTANDING`, `RECONCILED`). |
| `GET my-custody` | `inventory.materials.use` | The caller's pending handovers and custody positions. |

Read scope: requester, or any of `inventory.materials.reconcile|issue|approve|return_accept`.

Errors use the Prompt 02 codes (`INVALID_TRANSFER_STATE` for wrong document state, `INSUFFICIENT_AVAILABLE_STOCK` with `stock` details for over-issue/over-use, `LOCATION_ACCESS_DENIED` for ownership violations, `DUPLICATE_IDEMPOTENCY_KEY`, `INVENTORY_CONCURRENCY_CONFLICT`), plus the engine's approval errors (`PERMISSION_DENIED`, `APPROVAL_*`). Disabling `inventory_task_materials` with open requests or custody returns `409 FEATURE_DISABLE_UNSAFE`.

Outbox events: the Prompt 02 events for every posted transaction and sourced reservation; approval events from the engine. Dedicated `material.*` events are **not** emitted yet (outstanding).

## Stage 03 endpoints

Records on tasks, task material requirements and service kits are documented in `03_STAGE03_TASK_RESOURCES.md` (section "API").
