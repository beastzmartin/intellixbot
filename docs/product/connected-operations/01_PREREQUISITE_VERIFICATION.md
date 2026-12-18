# Master Prompt 03 — Deliverable 01: Prerequisite Verification

> Date: 2026-12-17. Builds on uncommitted Prompt 01 and the Prompt 02 backend checkpoint (`docs/product/inventory/`). Nothing from either is deployed.

## Prompt 01 and 02

| Capability | Status | Evidence / consequence |
|---|---|---|
| Module registry, feature dependencies, safe-disable checks | **Verified and reusable** | `resources.constants.ts`, `ResourceConfigService.inventoryFeatureDisableBlockersTx`; PG tests 5/5 + 19/19. |
| Inventory posting engine (ledger, balances, valuation, locks, idempotency, policy lock) | **Verified and reusable** | `stock-posting.engine.ts`; 19/19 PG races. `runCommand(ctx, body)` already hands business services the posting transaction, so business documents and stock movements commit together (no new composable API needed). |
| Reservations with source references | **Verified with limitations** | `inventory_reservations.source_type/source_id` exist but were unused and not unique → Prompt 03 adds a partial unique index on open reservations per source. |
| Transfers / in-transit semantics | **Verified and reusable** | Reused for custody handover (warehouse → custody `IN_TRANSIT` → acknowledged `AVAILABLE`). |
| Returns, adjustments, condition states | **Verified and reusable** | Damaged returns land in `DAMAGED`. |
| Quality inspection documents | **Partially implemented** | Only states (`PENDING_INSPECTION` → accept/quarantine) exist. Goods-receipt QC (section 41) must wait. |
| **Serial tracking** | **Missing — blocker** | Serialized items are refused by the engine. Law 4 (one physical identity) cannot be honoured, so inventory-backed assets, serialized custody (laptops, tools) and asset disposal are **blocked** this phase. |
| Batch tracking, FEFO, FIFO cost layers | **Missing** | Weighted average only. Not needed for the material workflow; blocks batch-aware goods receipt. |
| Valuation adjustment contract | **Missing** | Invoice-matching discrepancies (section 43.5) cannot post value corrections. |
| Prompt 02 web UI | **Missing** | No inventory screens exist to extend; Prompt 03 UI would have no base. |
| Records database (Prompt 01) | **Verified with limitations** | `ResourceRecord` exists; no task link table yet (Prompt 03 scope). |

## Existing platform

| Capability | Status | Evidence |
|---|---|---|
| Approval engine for non-task subjects | **Verified and reusable** | `ApprovalEngineService.submit` with `checkpoint: 'STATUS'`, `checkpointKey`, `module`, `entityType`, `entityId`, `idempotencyKey` (unique per workspace). Used by HRMS attendance review (`attendance-verification.service.ts`). Rule selection falls back to the built-in manager approval for explicit non-task submissions. |
| Decision dispatch | **Verified and reusable** | Engine writes `approval.approved` / `approval.rejected` outbox events; modules subscribe and **re-read** the request (`attendance-verification.service.ts` `onModuleInit`). `decideLinkedApproval` (`linked-approval.helper.ts`) lets a module's own endpoint drive the engine and get the final outcome. Self-approval rules stay in the engine. |
| Task lifecycle gates | **Verified** | `CHECKPOINTS = COMPLETION, CREATION, ASSIGNMENT, START, STATUS, MILESTONE, REOPEN` (`approvals/engine/definition.ts`). Prompt 03 does not touch them. |
| Completion readiness | **Verified and reusable** | `TaskCompletionEngineService.evaluateCompletionReadiness(..., { db })` returns categorised blockers and runs inside the completion transaction (`completeInTransaction`). A `MATERIALS` blocker can be added there. |
| HRMS / member identity | **Verified** | Workspace members are `users` + `workspace_memberships`; custodians use these ids (no new employee identity). |
| Outbox | **Verified** | `OutboxService.recordEvent(event, tx)` + `subscribe`. Delivery is at least once → subscribers must be idempotent. |
| Local test database time zone | **Hazard** | Session time zone is Asia/Kolkata; all new SQL uses `now() AT TIME ZONE 'UTC'`. |

## Decision for this phase

Build the task-connected material workflow end to end on the verified pieces: material requests (approval via the existing engine, partial approval), source-linked reservations, custody issue with acknowledgement, consumption, wastage, returns, task reconciliation and a completion readiness blocker. Asset management, custody of serialized equipment, maintenance, procurement, budgets and project planning are **not started**; assets and serialized custody are **blocked** until serial tracking exists.
