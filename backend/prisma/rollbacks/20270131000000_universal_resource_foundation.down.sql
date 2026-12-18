-- Manual down migration for 20270131000000_universal_resource_foundation
-- WARNING: Only run manually on isolated test databases or before go-live; drops Universal Resource & Inventory Master Data tables cleanly in reverse dependency order.

DROP TABLE IF EXISTS "resource_bulk_row_errors" CASCADE;
DROP TABLE IF EXISTS "resource_bulk_jobs" CASCADE;
DROP TABLE IF EXISTS "inventory_item_locations" CASCADE;
DROP TABLE IF EXISTS "inventory_item_identifiers" CASCADE;
DROP TABLE IF EXISTS "inventory_variants" CASCADE;
DROP TABLE IF EXISTS "resource_record_field_values" CASCADE;
DROP TABLE IF EXISTS "resource_record_relationships" CASCADE;
DROP TABLE IF EXISTS "resource_merge_audits" CASCADE;
DROP TABLE IF EXISTS "resource_saved_views" CASCADE;
DROP TABLE IF EXISTS "resource_records" CASCADE;
DROP TABLE IF EXISTS "inventory_uom_conversions" CASCADE;
DROP TABLE IF EXISTS "inventory_items" CASCADE;
DROP TABLE IF EXISTS "inventory_categories" CASCADE;
DROP TABLE IF EXISTS "inventory_uoms" CASCADE;
DROP TABLE IF EXISTS "resource_locations" CASCADE;
DROP TABLE IF EXISTS "resource_field_definitions" CASCADE;
DROP TABLE IF EXISTS "resource_record_types" CASCADE;
DROP TABLE IF EXISTS "resource_number_sequences" CASCADE;
DROP TABLE IF EXISTS "workspace_resource_onboarding" CASCADE;
DROP TABLE IF EXISTS "workspace_resource_modules" CASCADE;
