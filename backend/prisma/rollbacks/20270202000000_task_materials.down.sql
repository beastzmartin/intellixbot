-- Rollback for 20270202000000_task_materials. Only before any material request exists in production.
DROP TRIGGER IF EXISTS "material_events_immutable" ON "material_events";
DROP TABLE IF EXISTS "material_events";
DROP TABLE IF EXISTS "material_request_lines";
DROP TABLE IF EXISTS "material_requests";
DROP TABLE IF EXISTS "inventory_custody_locations";
DROP INDEX IF EXISTS "inventory_reservations_open_source_key";
ALTER TABLE "inventory_transactions" DROP CONSTRAINT "inventory_transactions_type_ck";
ALTER TABLE "inventory_transactions" ADD CONSTRAINT "inventory_transactions_type_ck" CHECK ("transaction_type" IN
  ('OPENING','RECEIPT','ISSUE','RETURN','ADJUSTMENT','CONDITION_CHANGE','TRANSFER_DISPATCH','TRANSFER_RECEIPT','TRANSFER_RETURN','REVERSAL'));
ALTER TABLE "resource_locations" DROP CONSTRAINT "resource_locations_type_check";
ALTER TABLE "resource_locations" ADD CONSTRAINT "resource_locations_type_check" CHECK ("location_type" IN
  ('BRANCH', 'WAREHOUSE', 'ZONE', 'AISLE', 'RACK', 'BIN', 'SITE', 'ROOM', 'COUNTER', 'OTHER'));
