-- WhatsApp assistant, phase 2 (DEC-363): additive columns and indexes only. No data is changed or removed.
-- Rollback: prisma/rollbacks/20270120000000_whatsapp_inbound_worker.down.sql
--
-- "authenticity" stays NULL on rows stored before this migration. NULL means "source not proven", so the
-- assistant never acts on them.
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "connection_id" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "workspace_id" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "authenticity" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "reply_id" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "normalized_text" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "next_attempt_at" TIMESTAMP(3);
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "locked_by" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "locked_at" TIMESTAMP(3);
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "reply_text" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "reply_purpose" TEXT;
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "reply_status" TEXT;

CREATE INDEX "whatsapp_inbound_events_reply_status_processed_at_idx" ON "whatsapp_inbound_events"("reply_status", "processed_at");
CREATE INDEX "whatsapp_inbound_events_connection_id_created_at_idx" ON "whatsapp_inbound_events"("connection_id", "created_at");
