-- Part 08A: Additive Task Editing, Checklist Governance, On-Site Config & Table Preferences Migration
-- Safe & non-destructive; preserves all existing task, checklist, comment, activity & submission data.

ALTER TABLE "tasks"
  ADD COLUMN IF NOT EXISTS "assigned_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "assigned_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "instructions" TEXT,
  ADD COLUMN IF NOT EXISTS "links" TEXT,
  ADD COLUMN IF NOT EXISTS "requires_location_verification" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "location_verification_config" TEXT;

CREATE INDEX IF NOT EXISTS "tasks_workspace_id_created_at_idx" ON "tasks"("workspace_id", "created_at");
CREATE INDEX IF NOT EXISTS "tasks_workspace_id_completed_at_idx" ON "tasks"("workspace_id", "completed_at");
CREATE INDEX IF NOT EXISTS "tasks_workspace_id_is_archived_deleted_at_idx" ON "tasks"("workspace_id", "is_archived", "deleted_at");

ALTER TABLE "checklist_items"
  ADD COLUMN IF NOT EXISTS "instructions" TEXT,
  ADD COLUMN IF NOT EXISTS "is_required" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "proof_types" TEXT,
  ADD COLUMN IF NOT EXISTS "attachments" TEXT,
  ADD COLUMN IF NOT EXISTS "is_archived" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "checklist_items_checklist_id_is_archived_sort_order_idx"
  ON "checklist_items"("checklist_id", "is_archived", "sort_order");

CREATE TABLE IF NOT EXISTS "user_task_table_preferences" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "context_key" TEXT NOT NULL DEFAULT 'TASKS_HUB',
  "view_mode" TEXT NOT NULL DEFAULT 'TABLE',
  "visible_columns" TEXT,
  "column_order" TEXT,
  "column_widths" TEXT,
  "sort_by" TEXT,
  "sort_direction" TEXT,
  "group_by" TEXT,
  "default_saved_view_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_task_table_preferences_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_task_table_preferences_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "user_task_table_preferences_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_task_table_preferences_user_id_workspace_id_context_key_key"
  ON "user_task_table_preferences"("user_id", "workspace_id", "context_key");
CREATE INDEX IF NOT EXISTS "user_task_table_preferences_workspace_id_user_id_idx"
  ON "user_task_table_preferences"("workspace_id", "user_id");

/*
-- ROLLBACK SQL (Execute manually only to revert this Part 08A additive migration):
DROP TABLE IF EXISTS "user_task_table_preferences";
DROP INDEX IF EXISTS "checklist_items_checklist_id_is_archived_sort_order_idx";
ALTER TABLE "checklist_items"
  DROP COLUMN IF EXISTS "archived_at",
  DROP COLUMN IF EXISTS "is_archived",
  DROP COLUMN IF EXISTS "attachments",
  DROP COLUMN IF EXISTS "proof_types",
  DROP COLUMN IF EXISTS "is_required",
  DROP COLUMN IF EXISTS "instructions";
DROP INDEX IF EXISTS "tasks_workspace_id_is_archived_deleted_at_idx";
DROP INDEX IF EXISTS "tasks_workspace_id_completed_at_idx";
DROP INDEX IF EXISTS "tasks_workspace_id_created_at_idx";
ALTER TABLE "tasks"
  DROP COLUMN IF EXISTS "location_verification_config",
  DROP COLUMN IF EXISTS "requires_location_verification",
  DROP COLUMN IF EXISTS "links",
  DROP COLUMN IF EXISTS "instructions",
  DROP COLUMN IF EXISTS "assigned_at",
  DROP COLUMN IF EXISTS "assigned_by_id";
*/
