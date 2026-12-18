# Master Prompt 02 — Deliverables 13 & 14: Checkpoint Status, Prompt 03 Handoff and Tracker

## Status: coherent tested checkpoint — Master Prompt 02 is **not complete**

The full Prompt 02 scope is far larger than one session. Work stopped at the point where the transactional core is implemented and verified on real PostgreSQL. Nothing is committed, pushed or deployed.

### Implemented and tested

Stages 01, 02, 03, 04 and 05 (backend): prerequisite verification and fixes; immutable ledger, balance and valuation projections, posting engine, locks, idempotency, retries, policy lock against module deactivation; opening stock, receipts (incl. into pending inspection), issues, reservations (create/partial fulfil/release/expiry), transfers (dispatch, partial receipt, return to source, cancel), returns, reversals, adjustments, wastage/disposal, condition states; weighted-average valuation; historical balances; reconciliation; feature switches with safe-disable checks; 15 new permissions; OpenAPI and mobile contract sync.

### Not implemented (exact continuation list)

| Area | Status |
|---|---|
| **Web UI** (command center, stock directory, receive/issue/transfer/reservation forms, ledger, settings) | **Not started.** Every page in spec sections 37–50 is outstanding. Next step. |
| Batch/lot tracking, expiry, FEFO, recall holds | Not started; feature registered as unavailable; batch-tracked items are refused (`TRACKING_NOT_AVAILABLE`). |
| Serial tracking, specific identification | Not started; same guard. |
| FIFO cost layers | Not started (weighted average only). |
| Quality inspection documents (criteria, inspector, evidence) | Only the state machine (pending inspection → accept/quarantine) exists. |
| Stock counts, blind/cycle counts, count schedules | Not started. |
| Assembly / disassembly | Not started. |
| Bulk opening-stock import | Not started (single opening document via API only). |
| Evidence attachments on adjustments | Not started. |
| Approval integration for high-risk adjustments | Not started; adjustments post directly with `inventory.stock.adjust`. |
| Inventory periods / locks | Not started. |
| Ownership types other than company | Dimension exists; only `COMPANY` accepted. |
| Realtime socket notifications | Not emitted (outbox events only). |
| Exports | None. |
| Performance testing (section 54) | **Not run.** No benchmark numbers exist. |
| Automated projection rebuild | Procedure documented only. |

## Prompt 03 integration contracts

- **Single ledger.** Every future flow must call `StockPostingEngine` through a service method like those in `InventoryStockService`; nothing writes balances directly.
- **Tasks / projects.** Reservations already carry `source_type` / `source_id` (unused). A task should create a reservation (`InventoryReservationsService.create`), consume it with an issue naming `reservationId`, and record returns with `postReturn` against that issue. Cost snapshots live on the movements. Project references should be added as columns on the transaction header, not as a second ledger.
- **Procurement.** Purchase-order goods receipt must call the receipt command (`postReceipt`) with the PO reference as `externalReference`; the PO itself never changes stock.
- **Employee custody.** Model custody holders as stock-holding locations (or a custody dimension) and move goods with transfers, so quantities reconcile in the same ledger.
- **Assets.** Serial tracking (not built) must provide the one physical identity that an asset record links to.
- **Approvals.** Existing approval engine not integrated. A future approved command must re-run the full command (same idempotency key derived from the approval id) so state and permission are re-validated at posting time.
- **Events.** See `05_API_SPECIFICATION.md`. At-least-once, idempotent consumers, no cost data.

## Five-part tracker

| Prompt | Status |
|---|---|
| 01 Resource foundation | Implemented, uncommitted, not deployed; narrow fixes applied in Prompt 02 |
| 02 Inventory core engine | **Partial** — backend core verified (19/19 PG tests); UI, batches, serials, FIFO, counts, assembly, performance outstanding |
| 03 Connected operations | Not started |
| 04 AI & automation | Not started |
| 05 Mobile & final audit | Not started |

## Known limitations

- Location security uses Prompt 01 role-key lists; there are no per-user location grants.
- Valuation is workspace-wide per item; location values are estimates.
- Reversal is refused for transfers (use return-to-source) and for issues that already have returns.
- Transfer cancel uses a deterministic idempotency key per version.
- The local test database runs in a non-UTC time zone; production should still be checked with the health query in `11_DEPLOYMENT_AND_RECOVERY.md`.
