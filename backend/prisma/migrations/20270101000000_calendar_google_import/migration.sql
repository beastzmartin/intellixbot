-- Google Calendar -> Intellix.Bot import: incremental sync cursor per connection, and where each event link came from.
ALTER TABLE "integration_connections" ADD COLUMN "sync_cursor" TEXT;
ALTER TABLE "calendar_event_links" ADD COLUMN "origin" TEXT NOT NULL DEFAULT 'APP';
CREATE INDEX "calendar_event_links_connection_id_external_id_idx" ON "calendar_event_links"("connection_id", "external_id");
