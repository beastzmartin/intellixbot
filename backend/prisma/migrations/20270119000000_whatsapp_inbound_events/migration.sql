-- Additive only: new table, no existing data touched.
CREATE TABLE "whatsapp_inbound_events" (
    "id" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "phone_number_id" TEXT,
    "from_phone" TEXT,
    "message_type" TEXT,
    "text" TEXT,
    "media_id" TEXT,
    "status" TEXT,
    "provider_time" TIMESTAMP(3),
    "process_status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "process_note" TEXT,
    "user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "whatsapp_inbound_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "whatsapp_inbound_events_provider_event_id_key" ON "whatsapp_inbound_events"("provider_event_id");
CREATE INDEX "whatsapp_inbound_events_process_status_created_at_idx" ON "whatsapp_inbound_events"("process_status", "created_at");
CREATE INDEX "whatsapp_inbound_events_from_phone_created_at_idx" ON "whatsapp_inbound_events"("from_phone", "created_at");
