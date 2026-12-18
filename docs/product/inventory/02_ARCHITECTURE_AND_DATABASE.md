# Master Prompt 02 — Deliverables 02 & 03: Inventory Core Engine Architecture and Database

## Domain services (`backend/src/modules/inventory/stock/`)

| Service | Responsibility |
|---|---|
| `StockPostingEngine` | The only code that changes stock. Command runner (policy lock, authority re-check, idempotency, bounded retry), master-data locks, unit conversion, balance and valuation-pool locking, availability checks, costing, immutable header + movement inserts, projection updates, outbox event. |
| `InventoryStockService` | Opening stock, receipts, issues (incl. reservation fulfilment), adjustments/wastage/disposal, condition changes (inspection, quarantine, damage, release), returns against issues, full reversals. |
| `InventoryReservationsService` | Create, release (full/partial), bounded expiry sweep (60 s worker; off in tests or with `INVENTORY_RESERVATION_EXPIRY_WORKER=off`). |
| `InventoryTransfersService` | Create, dispatch, receive (to any condition state), return-to-source, cancel/close. |
| `InventoryStockReadService` | Location- and cost-filtered reads: stock directory, item drawer, ledger, transactions, reservations, transfers, command-center metrics, valuation, wastage, historical balances, reconciliation. |

Controller: `controllers/inventory-stock.controller.ts` (`/workspaces/:ws/inventory/...`).

## Posting transaction (one READ COMMITTED transaction per command)

1. `pg_advisory_xact_lock_shared(hashtext('resmod:<ws>'))` — module/feature changes take the same key exclusively.
2. Module and feature state re-read from `workspace_resource_modules` (no cache).
3. `AuthorizationService.lockActorAuthority` (workspace, membership, role rows `FOR SHARE`) + permission re-check.
4. Idempotency claim: `INSERT … ON CONFLICT DO NOTHING` on `(workspace_id, command_type, idempotency_key)`; a concurrent duplicate waits on the unique index and then replays.
5. Documents `FOR UPDATE` (reservation, transfer, source transaction).
6. Items and locations `FOR SHARE`, sorted by id.
7. Balances: missing rows created with `INSERT … ON CONFLICT DO NOTHING`, then `FOR UPDATE`, sorted by identity string.
8. Valuation pools: same pattern, sorted.
9. Header (`posting_seq` from the table sequence), movements, projection updates, outbox event.

Deadlocks (`40P01`) and serialization failures (`40001`, Prisma `P2034`) are retried up to 4 attempts with jittered backoff; validation and authorization errors are never retried. No network calls happen inside the transaction.

Expired-but-unswept reservations on a balance being drawn down are expired inside the posting (`FOR UPDATE SKIP LOCKED`, never waiting), so a late worker can never block stock.

## Tables (migration `20270201000000_inventory_core_engine`)

| Table | Purpose |
|---|---|
| `inventory_commands` | Permanent idempotency record: key, SHA-256 payload fingerprint, actor, result reference. Never expires. |
| `inventory_transactions` | Immutable header: reference (`RCV-000123`), type, reason, effective date, posting timestamp, actor, command, source/reversal/transfer/reservation links, correlation id, policy version. `reversal_of_transaction_id` is unique → one reversal per transaction. |
| `inventory_movements` | Immutable signed base-unit quantity per balance identity, entered quantity/unit/factor snapshot, unit cost, signed extended value, currency, source movement (returns/reversals). |
| `inventory_balances` | Projection per `(workspace, item, variant_key, location, ownership, state)` with `quantity`, `reserved_quantity`, `version`. |
| `inventory_valuation_pools` | Weighted-average pool per `(workspace, item, variant_key, ownership)`: quantity and value. |
| `inventory_reservations` | Reserved / fulfilled / released quantities, status, expiry, future `source_type`/`source_id` for Prompt 03. |
| `inventory_transfers`, `inventory_transfer_lines` | Transfer document; requested / dispatched / received / returned per line. |

Nullable dimensions: `variant_id` is nullable for the FK, and a non-null `variant_key` (`CHECK variant_key = COALESCE(variant_id,'')`) is used in every unique identity, so null can never create duplicate logical rows on any PostgreSQL version. Verified by the first-row race test.

### Constraints

- Composite `(workspace_id, x_id) → x(workspace_id, id)` foreign keys for items, variants, locations, transactions, reservations, transfers and movements (new `(workspace_id, id)` unique keys added on `inventory_items`, `inventory_variants`, `resource_locations`). Cross-workspace references are impossible at the database level (tested).
- `NO ACTION` foreign keys: master records with stock history cannot be deleted; whole-workspace deletion still cascades (tested).
- CHECKs: non-zero movements, non-negative balances, `0 ≤ reserved ≤ quantity`, reservations only on `AVAILABLE`, pool `quantity ≥ 0`, `value ≥ 0`, `value = 0` when empty, reservation and transfer-line quantity relationships, state/type/ownership enumerations.
- Partial unique index: one `OPENING` movement per balance identity.
- Trigger `inventory_ledger_immutable()` on transactions and movements: `UPDATE` always refused; `DELETE` refused unless the owning workspace row is already gone. Escape hatch for supervised recovery only: `SET LOCAL inventory.ledger_maintenance = 'on'`.
- All timestamps are UTC (`now() AT TIME ZONE 'UTC'`), matching the repository convention; the local test database runs in Asia/Kolkata and exposed a 5h30m skew before this was fixed.

### Indexes

Ledger by `(workspace, item, variant_key, location, posting_seq)`, `(workspace, location, posting_seq)`, `(workspace, posting_seq)`, source movement; transactions by type/time, effective date, source, transfer; reservations by `(status, expires_at)` and balance identity; transfers by status and each location.

### Numeric precision

Quantities and conversion factors `Decimal(30,10)`; unit cost `Decimal(30,10)`; extended values and pool value `Decimal(30,6)`. Arithmetic uses a 60-significant-digit decimal.js clone; values go to SQL as strings. API returns decimal **strings**.

## Feature model

`inventory_stock_ledger` (needs `inventory_locations`) → `inventory_reservations`, `inventory_transfers`. Batches, serials and stock counts are registered as not activatable. Presets: Simple = locations + ledger; Professional/Enterprise = ledger + reservations + transfers. Feature dependencies are enforced on save; turning reservations or transfers off is refused while reservations are open or stock is in transit (`GET stock/feature-impact/:featureKey` previews this).

## ER overview

```
inventory_commands 1─1 inventory_transactions 1─* inventory_movements *─1 inventory_items / resource_locations
inventory_transactions ─ source / reversal_of ─> inventory_transactions
inventory_movements ─ source_movement ─> inventory_movements
inventory_balances  (projection of movements, per identity)
inventory_valuation_pools (projection of movement values, per item/variant/ownership)
inventory_reservations ─> balance identity (AVAILABLE)      inventory_transfers 1─* inventory_transfer_lines
```
