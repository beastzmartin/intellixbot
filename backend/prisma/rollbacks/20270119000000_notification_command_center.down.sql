-- Rollback for 20270119000000_notification_command_center. Drops only what that migration added.
-- Export wallet_alert_configs first if customer thresholds must be kept.
DROP INDEX IF EXISTS "notification_deliveries_workspace_id_actual_sender_created_at_idx";
DROP TABLE IF EXISTS "wallet_alert_configs";
ALTER TABLE "notification_deliveries" DROP COLUMN IF EXISTS "fallback_reason";
ALTER TABLE "notification_deliveries" DROP COLUMN IF EXISTS "actual_sender";
ALTER TABLE "notification_deliveries" DROP COLUMN IF EXISTS "sender_mode";
ALTER TABLE "notification_workspace_settings" DROP COLUMN IF EXISTS "email_sender_mode";
ALTER TABLE "notification_workspace_settings" DROP COLUMN IF EXISTS "whatsapp_sender_mode";
