-- Rollback for 20270122000000_whatsapp_assistant_controls.
-- Drops assistant settings, counters and the send ledger. Wallet transactions and usage records are kept.
DROP INDEX IF EXISTS "whatsapp_assistant_actions_content_purged_at_created_at_idx";
DROP INDEX IF EXISTS "whatsapp_inbound_events_content_purged_at_created_at_idx";
ALTER TABLE "whatsapp_assistant_actions" DROP COLUMN IF EXISTS "content_purged_at";
ALTER TABLE "whatsapp_inbound_events" DROP COLUMN IF EXISTS "content_purged_at", DROP COLUMN IF EXISTS "metered_at";
DROP TABLE IF EXISTS "whatsapp_assistant_sends";
DROP TABLE IF EXISTS "whatsapp_assistant_usage";
DROP TABLE IF EXISTS "whatsapp_assistant_settings";
