-- Notification Command Center (DEC-353): additive columns and one new table. No data is changed or removed.
-- Rollback: prisma/rollbacks/20270119000000_notification_command_center.down.sql
--
-- Sender modes stay NULL on existing rows on purpose: NULL means "derived from the workspace's own connection",
-- which is exactly how routing behaved before (own channel first; official fallback unless the connection turned
-- it off). A NULL mode never enables a paid fallback a workspace did not already have, and every official send is
-- now authorized against the wallet before it is dispatched.

ALTER TABLE "notification_workspace_settings" ADD COLUMN "whatsapp_sender_mode" TEXT;
ALTER TABLE "notification_workspace_settings" ADD COLUMN "email_sender_mode" TEXT;

ALTER TABLE "notification_deliveries" ADD COLUMN "sender_mode" TEXT;
ALTER TABLE "notification_deliveries" ADD COLUMN "actual_sender" TEXT;
ALTER TABLE "notification_deliveries" ADD COLUMN "fallback_reason" TEXT;

CREATE TABLE "wallet_alert_configs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "threshold_minor" INTEGER,
    "recipient_mode" TEXT NOT NULL DEFAULT 'OWNER_AND_ADMINS',
    "recipient_user_ids" JSONB NOT NULL DEFAULT '[]',
    "channels" JSONB NOT NULL DEFAULT '["IN_APP","EMAIL"]',
    "alerted_at" TIMESTAMP(3),
    "last_alert_at" TIMESTAMP(3),
    "last_alert_balance_minor" INTEGER,
    "alert_count" INTEGER NOT NULL DEFAULT 0,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallet_alert_configs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "wallet_alert_configs_threshold_check" CHECK ("threshold_minor" IS NULL OR "threshold_minor" >= 0)
);

CREATE UNIQUE INDEX "wallet_alert_configs_workspace_id_key" ON "wallet_alert_configs"("workspace_id");

ALTER TABLE "wallet_alert_configs" ADD CONSTRAINT "wallet_alert_configs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "notification_deliveries_workspace_id_actual_sender_created_at_idx" ON "notification_deliveries"("workspace_id", "actual_sender", "created_at");
