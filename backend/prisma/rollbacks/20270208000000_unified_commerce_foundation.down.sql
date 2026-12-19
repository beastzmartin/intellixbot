-- Rollback for 20270208000000_unified_commerce_foundation.
-- SAFE ONLY BEFORE ANY WORKSPACE WAS SWITCHED TO entitlement_engine = 'UNIFIED' AND BEFORE ANY ROW WAS WRITTEN
-- to the new tables. After that, do NOT run this: switch workspaces back with the ROLLBACK job
-- (scripts/commerce-migrate.ts rollback), which keeps every row. Take a pg_dump first either way.
DROP TABLE IF EXISTS "wallet_spend_delegations";
DROP TABLE IF EXISTS "commerce_migration_exceptions";
DROP TABLE IF EXISTS "commerce_migration_runs";
DROP TABLE IF EXISTS "entitlement_grant_events";
DROP TABLE IF EXISTS "commerce_mutations";
DROP INDEX IF EXISTS "wallet_transactions_attributed_workspace_id_created_at_idx";
ALTER TABLE "wallet_transactions" DROP COLUMN IF EXISTS "currency", DROP COLUMN IF EXISTS "operation_type",
  DROP COLUMN IF EXISTS "spend_category", DROP COLUMN IF EXISTS "correlation_id", DROP COLUMN IF EXISTS "related_type",
  DROP COLUMN IF EXISTS "related_id", DROP COLUMN IF EXISTS "billing_owner_id", DROP COLUMN IF EXISTS "attributed_workspace_id";
ALTER TABLE "billing_modules" DROP COLUMN IF EXISTS "price_configured";
ALTER TABLE "subscription_items" DROP CONSTRAINT IF EXISTS "subscription_items_source_check",
  DROP CONSTRAINT IF EXISTS "subscription_items_anchor_check", DROP CONSTRAINT IF EXISTS "subscription_items_validity_check",
  DROP CONSTRAINT IF EXISTS "subscription_items_seats_non_negative",
  DROP COLUMN IF EXISTS "source", DROP COLUMN IF EXISTS "anchor", DROP COLUMN IF EXISTS "starts_at",
  DROP COLUMN IF EXISTS "ends_at", DROP COLUMN IF EXISTS "removal_at", DROP COLUMN IF EXISTS "bundle_code",
  DROP COLUMN IF EXISTS "granted_by", DROP COLUMN IF EXISTS "grant_reason";
ALTER TABLE "workspace_subscriptions" DROP CONSTRAINT IF EXISTS "workspace_subscriptions_entitlement_engine_check",
  DROP COLUMN IF EXISTS "entitlement_engine", DROP COLUMN IF EXISTS "base_plan_terms",
  DROP COLUMN IF EXISTS "commerce_backfill_version";
