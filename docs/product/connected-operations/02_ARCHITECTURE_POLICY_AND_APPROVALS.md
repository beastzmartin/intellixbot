# Master Prompt 03 — Deliverables 02–05: Architecture, Database, Material Accounting Policy, Approval Specification

Scope of this checkpoint: **task-connected materials and employee custody of consumable stock**. Everything else in Prompt 03 is listed as outstanding in `16_HANDOFF_AND_TRACKER.md`.

## Architecture

| Piece | Location | Responsibility |
|---|---|---|
| `MaterialRequestsService` | `backend/src/modules/inventory/materials/material-requests.service.ts` | Request lifecycle, approval integration, reservation, issue, handover, consumption, wastage, returns, cancel/close, reads. |
| `material-policy.ts` | same folder | Dependency-free workspace policy reader and task completion blocker (called by the task completion engine without a module cycle). |
| `MaterialRequestsController` | `controllers/material-requests.controller.ts` | REST surface (`09_API_REFERENCE.md`). |
| Prompt 02 engine | `stock/stock-posting.engine.ts` | Every physical step: one canonical inventory transaction in the same DB transaction as the document update (`runCommand` body). New types `MATERIAL_ISSUE`, `MATERIAL_HANDOVER`, `MATERIAL_CONSUMPTION`, `MATERIAL_RETURN`. Custody locations are refused by ordinary stock commands. |
| Reservations | `stock/inventory-reservations.service.ts` | `createSourcedTx` / `releaseSourcedTx`: reservations carry `source_type = 'MATERIAL_REQUEST_LINE'`, `source_id = line id`. |
| Approval engine (existing) | `approvals/` | Unchanged. Material requests are a new subject (`entityType 'MATERIAL_REQUEST'`, checkpoint `STATUS`). |
| Task completion (existing) | `tasks/services/task-completion-engine.service.ts` | One added readiness blocker category `MATERIALS`. Gates and lifecycle untouched. |

Lock order (same as Prompt 02, extended): policy lock → actor authority → idempotency claim → **material request + lines `FOR UPDATE`** → **line reservations `FOR UPDATE`** → **custody advisory lock (per member)** → items → locations → balances → valuation pools.

## Database (`20270202000000_task_materials`, additive)

| Table | Purpose / key constraints |
|---|---|
| `inventory_custody_locations` | One custody location per member (`unique(workspace_id, user_id)`, `unique(location_id)`); the location is a `resource_locations` row of new type `CUSTODY` (CHECK extended), visible to OWNER/ADMIN roles only. |
| `material_requests` | Header. `status` (DRAFT, PENDING_APPROVAL, APPROVED, REJECTED, CANCELLED, CLOSED), separate `approval_state`, `revision`, `approved_revision`, `accounting_model` + `policy_version` frozen on the document, `approval_request_id` FK. |
| `material_request_lines` | Base-unit quantities with entered unit + factor snapshot. CHECK: `issued + cancelled ≤ approved ≤ requested`, `acknowledged + handover_rejected ≤ issued`, `consumed + wasted + returned ≤ acknowledged`, `superseded_at` only when nothing issued. |
| `material_events` | Append-only history (same immutability trigger as the ledger), each physical step references its `inventory_transaction_id` (the cost source). |
| Partial unique index | `inventory_reservations(workspace_id, source_type, source_id)` for open reservations → duplicate approval events can never double-reserve. |

Composite workspace FKs to items, variants, locations, transactions, reservations; single-column FKs to `tasks`/`projects` (they have no `(workspace_id, id)` key — the service checks their workspace on every write). Timestamps use `now() AT TIME ZONE 'UTC'`.

## Material accounting policy (workspace setting `settings.materials`, version 1)

| Setting | Values | Default |
|---|---|---|
| `approvalPolicy` | `NONE`, `ALWAYS` | `ALWAYS` |
| `reservationPolicy` | `AUTO_ON_APPROVAL`, `MANUAL` | `AUTO_ON_APPROVAL` |
| `accountingModel` | `CUSTODY` (Model B), `DIRECT` (Model A) | `CUSTODY` |
| `completionPolicy` | `NONE`, `WARN`, `REQUIRE_RECONCILED` | `WARN` |

The model is copied onto each request when it is created and never re-interpreted.

**Quantity identities per line (base unit):**
- `toIssue = approved − issued − cancelled` (only while APPROVED)
- `pendingHandover = issued − acknowledged − handoverRejected`
- `inCustody = acknowledged − consumed − wasted − returned`
- `unreconciled = pendingHandover + inCustody`
- Requested/approved are planning, reserved is a commitment, issued/consumed/wasted/returned are cumulative movements, pendingHandover/inCustody are current physical positions. They are never added together.

**CUSTODY (Model B):** issue moves warehouse `AVAILABLE` → custody `IN_TRANSIT` (consuming the line reservation). Acknowledgement moves custody `IN_TRANSIT` → custody `AVAILABLE`. A refused handover moves it back to the warehouse. Consumption and wastage post `MATERIAL_CONSUMPTION` out of custody at the weighted-average cost. Returns move custody → warehouse in the chosen condition (`DAMAGED`/`QUARANTINED` never become usable). Internal legs carry no expense; only consumption/wastage reduce valuation. Task completion never posts stock.

**DIRECT (Model A):** issue is the consumption (`MATERIAL_CONSUMPTION` from the warehouse, reservation consumed once). Returns of directly consumed material are not supported in this phase.

**Model C (consumption recognised on issue with later returns)** is not implemented.

**Costs** are read from the ledger movements referenced by `material_events` (never recomputed in the material module). Example from the tests: 7 used × 120 = 840, 1 wasted = 120.

**Completion:** with `REQUIRE_RECONCILED`, a task with issued but unaccounted material gets a `MATERIALS_NOT_RECONCILED` blocker inside the existing completion readiness (also inside `completeInTransaction`). Tasks without material requests and workspaces without the feature are unaffected.

## Approval specification

- Subject: `module 'INVENTORY'`, `entityType 'MATERIAL_REQUEST'`, `entityId` = request id, checkpoint `STATUS`, `checkpointKey 'material_request:<id>'`. Rule selection is the engine's (published rules, project/department/workspace defaults, otherwise the built-in manager approval).
- **Revision binding:** the engine idempotency key is `material_request:<id>:r<revision>`; an approval only takes effect if that key matches the request's current revision. Any change after submission (`revise`) cancels the pending approval, releases reservations, clears approved quantities and starts a new revision. Tested: approve 10 → revise to 50 → old approval re-applied does nothing; issue refused.
- **Decision vs execution:** decisions are taken by the engine (`decideLinkedApproval` from `POST .../decide`, or the general approval inbox). Execution (`applyApproval`) runs as the requester with a fresh permission check, under idempotency key `apply:<approvalRequestId>`; duplicate events replay. Approval never implies stock: a shortage leaves the request APPROVED with an `AWAITING_STOCK` event and `reserved: 0`.
- **Partial approval:** `decide` with `lines[].approvedQuantity` lowers quantities (never raises). If the engine refuses the decider (not an approver, self-approval) the proposed quantities are restored.
- **Rejection** sets REJECTED; a rejected request can be revised and resubmitted.
- Self-approval and approver eligibility are enforced by the engine (tested: the requester gets 403).
