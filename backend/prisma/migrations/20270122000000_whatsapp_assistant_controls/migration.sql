-- WhatsApp assistant, phase 4 (DEC-365): three new tables and nullable columns. No data is changed or removed.
-- Rollback: prisma/rollbacks/20270122000000_whatsapp_assistant_controls.down.sql
CREATE TABLE "whatsapp_assistant_settings" (
    "workspace_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "platform_number" BOOLEAN NOT NULL DEFAULT false,
    "workspace_number" BOOLEAN NOT NULL DEFAULT false,
    "tasks" BOOLEAN NOT NULL DEFAULT true,
    "ideas" BOOLEAN NOT NULL DEFAULT false,
    "voice" BOOLEAN NOT NULL DEFAULT false,
    "text_per_user_per_day" INTEGER NOT NULL DEFAULT 100,
    "voice_per_user_per_day" INTEGER NOT NULL DEFAULT 20,
    "requests_per_day" INTEGER NOT NULL DEFAULT 500,
    "replies_per_month" INTEGER NOT NULL DEFAULT 1000,
    "retention_days" INTEGER NOT NULL DEFAULT 90,
    "costs_accepted_at" TIMESTAMP(3),
    "costs_accepted_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_assistant_settings_pkey" PRIMARY KEY ("workspace_id")
);
ALTER TABLE "whatsapp_assistant_settings" ADD CONSTRAINT "whatsapp_assistant_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "whatsapp_assistant_usage" (
    "subject" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_assistant_usage_pkey" PRIMARY KEY ("subject", "metric", "period")
);
CREATE INDEX "whatsapp_assistant_usage_updated_at_idx" ON "whatsapp_assistant_usage"("updated_at");

CREATE TABLE "whatsapp_assistant_sends" (
    "id" TEXT NOT NULL,
    "logical_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "user_id" TEXT,
    "channel" TEXT NOT NULL,
    "connection_id" TEXT,
    "billing_owner" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'SERVICE',
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "authorization" TEXT,
    "price_status" TEXT NOT NULL,
    "amount_minor" INTEGER,
    "currency" TEXT,
    "price_version" TEXT,
    "period" TEXT NOT NULL,
    "provider_message_id" TEXT,
    "provider_billable" BOOLEAN,
    "provider_category" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_assistant_sends_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "whatsapp_assistant_sends_logical_key_key" ON "whatsapp_assistant_sends"("logical_key");
CREATE INDEX "whatsapp_assistant_sends_provider_message_id_idx" ON "whatsapp_assistant_sends"("provider_message_id");
CREATE INDEX "whatsapp_assistant_sends_workspace_id_created_at_idx" ON "whatsapp_assistant_sends"("workspace_id", "created_at");
CREATE INDEX "whatsapp_assistant_sends_status_created_at_idx" ON "whatsapp_assistant_sends"("status", "created_at");

ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "metered_at" TIMESTAMP(3);
ALTER TABLE "whatsapp_inbound_events" ADD COLUMN "content_purged_at" TIMESTAMP(3);
ALTER TABLE "whatsapp_assistant_actions" ADD COLUMN "content_purged_at" TIMESTAMP(3);
CREATE INDEX "whatsapp_inbound_events_content_purged_at_created_at_idx" ON "whatsapp_inbound_events"("content_purged_at", "created_at");
CREATE INDEX "whatsapp_assistant_actions_content_purged_at_created_at_idx" ON "whatsapp_assistant_actions"("content_purged_at", "created_at");
