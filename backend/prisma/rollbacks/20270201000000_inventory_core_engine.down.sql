-- Rollback for 20270201000000_inventory_core_engine.
-- DATA LOSS WARNING: only run before any stock has been posted in production.
-- If inventory transactions exist, roll forward instead (see docs/product/inventory/11_DEPLOYMENT_AND_RECOVERY.md).
DROP TRIGGER IF EXISTS "inventory_movements_immutable" ON "inventory_movements";
DROP TRIGGER IF EXISTS "inventory_transactions_immutable" ON "inventory_transactions";
DROP FUNCTION IF EXISTS inventory_ledger_immutable();
DROP TABLE IF EXISTS "inventory_transfer_lines";
DROP TABLE IF EXISTS "inventory_movements";
DROP TABLE IF EXISTS "inventory_transactions";
DROP TABLE IF EXISTS "inventory_balances";
DROP TABLE IF EXISTS "inventory_valuation_pools";
DROP TABLE IF EXISTS "inventory_reservations";
DROP TABLE IF EXISTS "inventory_transfers";
DROP TABLE IF EXISTS "inventory_commands";
DROP INDEX IF EXISTS "inventory_items_workspace_id_id_key";
DROP INDEX IF EXISTS "inventory_variants_workspace_id_id_key";
DROP INDEX IF EXISTS "resource_locations_workspace_id_id_key";
