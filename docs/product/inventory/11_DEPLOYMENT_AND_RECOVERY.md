# Master Prompt 02 — Deliverable 11: Deployment and Recovery Checklist

## Order

1. Prompt 01 migration `20270131000000_universal_resource_foundation` must already be applied (it is not deployed yet; both ship together).
2. `20270201000000_inventory_core_engine` — additive: 8 new tables, 3 new unique indexes on Prompt 01 tables, FKs, CHECKs, one partial unique index, one trigger function. No existing data is changed. The three `CREATE UNIQUE INDEX` statements on Prompt 01 tables take a short lock; those tables are new and small.
3. `deploy-backend.sh` backs up the database first (unchanged rule). Run only `prisma migrate deploy`.
4. Deploy backend, then web (web has no Prompt 02 UI yet).

## Configuration

- No new secrets. Optional `INVENTORY_RESERVATION_EXPIRY_WORKER=off` disables the 60 s expiry sweep (reservations still stop blocking stock at expiry time inside postings).
- Inventory stays off for every workspace until an admin activates it and enables `inventory_stock_ledger`.
- Plans: `inventory_stock_ledger`, `inventory_reservations`, `inventory_transfers` are new grantable entitlement keys; add them to plans that should offer stock.

## Health checks after deploy

```sql
SELECT count(*) FROM inventory_transactions;               -- 0 on first deploy
SELECT proname FROM pg_proc WHERE proname = 'inventory_ledger_immutable';
```
Then, per workspace that uses stock: `GET /workspaces/:ws/inventory/stock/reconciliation` must return `healthy: true`.

## Rollback / roll-forward

- Before any stock is posted in production: `prisma/rollbacks/20270201000000_inventory_core_engine.down.sql` drops only the new objects.
- After stock exists: **roll forward only.** Never drop the ledger tables. Fix code and redeploy; disable the feature per workspace if needed (data is preserved).

## Recovery playbook

| Situation | Response |
|---|---|
| Stuck reservation expiry | Check logs for `reservation expiry`; postings already ignore expired reservations. Releasing through `POST reservations/:id/release` is always allowed while the stock ledger feature is on. |
| Transfer stuck in transit | Receive at destination or `return-to-source`; never edit lines. |
| Reconciliation `LEDGER_BALANCE_MISMATCH` / `VALUATION_*` | Stop postings for the workspace (turn the stock ledger feature off), take a backup, then rebuild projections from the ledger in a supervised transaction: recompute `inventory_balances.quantity` and `inventory_valuation_pools` as sums of `inventory_movements`, recompute `reserved_quantity` from open reservations, re-run reconciliation. The ledger itself is never edited. |
| Duplicate source document | Idempotency prevents double posting by key; a duplicate posted under a different key is corrected with a reversal. |
| Unexpected negative stock | Cannot occur (CHECK constraints); a CHECK violation surfaces as `INVENTORY_CONCURRENCY_CONFLICT` and nothing commits. |
| Supervised ledger maintenance | `BEGIN; SET LOCAL inventory.ledger_maintenance = 'on'; …; COMMIT;` — owner approval required (AGENTS.md data rule). |
