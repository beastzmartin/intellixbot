-- Rollback for 20270120000000_whatsapp_inbound_worker.
-- Drops processing metadata, transcripts and reply text; the stored messages themselves are kept.
DROP INDEX IF EXISTS "whatsapp_inbound_events_connection_id_created_at_idx";
DROP INDEX IF EXISTS "whatsapp_inbound_events_reply_status_processed_at_idx";
ALTER TABLE "whatsapp_inbound_events"
  DROP COLUMN IF EXISTS "reply_status", DROP COLUMN IF EXISTS "reply_purpose", DROP COLUMN IF EXISTS "reply_text",
  DROP COLUMN IF EXISTS "locked_at", DROP COLUMN IF EXISTS "locked_by", DROP COLUMN IF EXISTS "next_attempt_at",
  DROP COLUMN IF EXISTS "attempts", DROP COLUMN IF EXISTS "normalized_text", DROP COLUMN IF EXISTS "reply_id",
  DROP COLUMN IF EXISTS "authenticity", DROP COLUMN IF EXISTS "workspace_id", DROP COLUMN IF EXISTS "connection_id";
