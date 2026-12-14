-- Rollback for 20270121000000_whatsapp_assistant_actions.
-- Drops WhatsApp drafts and their history. Tasks and ideas already created are kept.
DROP INDEX IF EXISTS "workspace_ideas_source_key_key";
ALTER TABLE "workspace_ideas" DROP COLUMN IF EXISTS "source_key";
DROP TABLE IF EXISTS "whatsapp_assistant_actions";
