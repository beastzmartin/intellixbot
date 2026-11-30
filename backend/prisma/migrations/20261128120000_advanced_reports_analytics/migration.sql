-- Migration: Advanced Reports & Analytics Module (2026-11-28)
-- Extends ReportDefinition, ReportExport, ReportSchedule and adds ReportScheduleDelivery

ALTER TABLE "report_definitions"
  ADD COLUMN IF NOT EXISTS "report_type" TEXT NOT NULL DEFAULT 'TASK',
  ADD COLUMN IF NOT EXISTS "shared_with_user_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "share_token" TEXT,
  ADD COLUMN IF NOT EXISTS "is_default" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "last_run_at" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "report_definitions_share_token_key"
  ON "report_definitions" ("share_token") WHERE "share_token" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "report_definitions_workspace_id_report_type_idx"
  ON "report_definitions" ("workspace_id", "report_type");

ALTER TABLE "report_exports"
  ADD COLUMN IF NOT EXISTS "metadata_json" TEXT;

ALTER TABLE "report_schedules"
  ADD COLUMN IF NOT EXISTS "frequency" TEXT NOT NULL DEFAULT 'WEEKLY',
  ADD COLUMN IF NOT EXISTS "day_of_week" INTEGER,
  ADD COLUMN IF NOT EXISTS "day_of_month" INTEGER,
  ADD COLUMN IF NOT EXISTS "hour" INTEGER NOT NULL DEFAULT 9,
  ADD COLUMN IF NOT EXISTS "minute" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "timezone" TEXT NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS "channels" TEXT NOT NULL DEFAULT '["IN_APP","EMAIL"]',
  ADD COLUMN IF NOT EXISTS "filter_config" TEXT,
  ADD COLUMN IF NOT EXISTS "last_status" TEXT,
  ADD COLUMN IF NOT EXISTS "last_error" TEXT;

CREATE INDEX IF NOT EXISTS "report_schedules_is_active_next_run_at_idx"
  ON "report_schedules" ("is_active", "next_run_at");

CREATE TABLE IF NOT EXISTS "report_schedule_deliveries" (
  "id"                TEXT NOT NULL,
  "schedule_id"       TEXT NOT NULL,
  "report_id"         TEXT NOT NULL,
  "workspace_id"      TEXT NOT NULL,
  "recipient_user_id" TEXT,
  "recipient_label"   TEXT NOT NULL,
  "channel"           TEXT NOT NULL,
  "format"            TEXT NOT NULL,
  "status"            TEXT NOT NULL,
  "error_message"     TEXT,
  "delivered_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "report_schedule_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "report_schedule_deliveries_schedule_id_fkey"
    FOREIGN KEY ("schedule_id") REFERENCES "report_schedules" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "report_schedule_deliveries_ws_sched_idx"
  ON "report_schedule_deliveries" ("workspace_id", "schedule_id", "delivered_at");
