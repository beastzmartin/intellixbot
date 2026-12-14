-- WhatsApp conversational workspace 3.0 (DEC-368): nullable or defaulted columns only. No data is changed or removed.
-- Rollback: prisma/rollbacks/20270123000000_whatsapp_conversational_workspace.down.sql
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "reply_interactive" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "context_message_id" TEXT;
ALTER TABLE "whatsapp_assistant_actions" ADD COLUMN "prompt_interactive" TEXT;
ALTER TABLE "whatsapp_assistant_settings" ADD COLUMN "manage_tasks" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "whatsapp_assistant_settings" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'auto';
