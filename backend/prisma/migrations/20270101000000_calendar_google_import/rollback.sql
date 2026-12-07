DROP INDEX IF EXISTS "calendar_event_links_connection_id_external_id_idx";
ALTER TABLE "calendar_event_links" DROP COLUMN IF EXISTS "origin";
ALTER TABLE "integration_connections" DROP COLUMN IF EXISTS "sync_cursor";
