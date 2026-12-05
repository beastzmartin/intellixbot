-- Notification Engine V2 (additive only; existing rows keep their behaviour).

-- Audience selectors and exclusions for the event matrix and rule actions.
ALTER TABLE "notification_workspace_event_configs" ADD COLUMN "audience_json" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "notification_rule_actions" ADD COLUMN "audience_json" TEXT NOT NULL DEFAULT '{}';

-- Acknowledgement.
ALTER TABLE "notifications" ADD COLUMN "requires_ack" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "notifications" ADD COLUMN "acknowledged_at" TIMESTAMP(3);
CREATE INDEX "notifications_recipient_user_id_requires_ack_acknowledged_a_idx"
  ON "notifications"("recipient_user_id", "requires_ack", "acknowledged_at");

-- Device registrations: Firebase Installation ID and app environment.
ALTER TABLE "notification_device_tokens" ADD COLUMN "installation_id" TEXT;
ALTER TABLE "notification_device_tokens" ADD COLUMN "environment" TEXT NOT NULL DEFAULT 'production';
CREATE INDEX "notification_device_tokens_user_id_installation_id_idx"
  ON "notification_device_tokens"("user_id", "installation_id");

-- Per-resource mutes.
CREATE TABLE "notification_mutes" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "muted_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notification_mutes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "notification_mutes_user_id_workspace_id_resource_type_resou_key"
  ON "notification_mutes"("user_id", "workspace_id", "resource_type", "resource_id");
CREATE INDEX "notification_mutes_user_id_workspace_id_idx" ON "notification_mutes"("user_id", "workspace_id");
ALTER TABLE "notification_mutes" ADD CONSTRAINT "notification_mutes_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
