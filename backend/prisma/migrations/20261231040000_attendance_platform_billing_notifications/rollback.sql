-- Rollback for 20261231040000_attendance_platform_billing_notifications
DROP INDEX IF EXISTS "notification_deliveries_hold_reference_idx";

ALTER TABLE "notification_deliveries"
  DROP COLUMN IF EXISTS "wallet_transaction_ref",
  DROP COLUMN IF EXISTS "billing_currency",
  DROP COLUMN IF EXISTS "billing_amount_minor",
  DROP COLUMN IF EXISTS "hold_reference",
  DROP COLUMN IF EXISTS "is_workspace_owned_channel",
  DROP COLUMN IF EXISTS "billing_mode";

ALTER TABLE "attendance_punch_events"
  DROP COLUMN IF EXISTS "location_purged_at";
