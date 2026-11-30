-- Part 3: Advanced Centralized Widget Engine, Custom Dashboard Layouts, Global Filter State,
-- Smart Action Center States, and Dashboard Composite Performance Indexes.
-- Non-destructive additive migration preserving all existing rows and relationships.
--
-- Rollback instructions:
--   DROP TABLE IF EXISTS "user_action_center_states";
--   DROP TABLE IF EXISTS "user_dashboard_layouts";
--   DROP INDEX IF EXISTS "tasks_workspace_id_deleted_at_is_archived_due_date_idx";
--   DROP INDEX IF EXISTS "tasks_workspace_id_primary_assignee_id_deleted_at_idx";
--   DROP INDEX IF EXISTS "notifications_recipient_user_id_workspace_id_read_at_archived_at_idx";
--   DROP INDEX IF EXISTS "approval_requests_workspace_id_status_requested_at_idx";
--   DROP INDEX IF EXISTS "client_approvals_workspace_id_status_created_at_idx";

CREATE TABLE IF NOT EXISTS "user_dashboard_layouts" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "perspective" TEXT NOT NULL,
  "preset_version" INTEGER NOT NULL DEFAULT 1,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "layout_json" TEXT NOT NULL,
  "filters_json" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "user_dashboard_layouts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_dashboard_layouts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "user_dashboard_layouts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_dashboard_layouts_user_id_workspace_id_perspective_key"
  ON "user_dashboard_layouts" ("user_id", "workspace_id", "perspective");

CREATE INDEX IF NOT EXISTS "user_dashboard_layouts_workspace_id_perspective_idx"
  ON "user_dashboard_layouts" ("workspace_id", "perspective");

CREATE TABLE IF NOT EXISTS "user_action_center_states" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "action_key" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'ACTIVE',
  "snoozed_until" TIMESTAMP(3),
  "dismissed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "user_action_center_states_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_action_center_states_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "user_action_center_states_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_action_center_states_user_id_workspace_id_action_key_key"
  ON "user_action_center_states" ("user_id", "workspace_id", "action_key");

CREATE INDEX IF NOT EXISTS "user_action_center_states_user_id_workspace_id_state_idx"
  ON "user_action_center_states" ("user_id", "workspace_id", "state");

-- Composite query acceleration indexes matching scoped dashboard & Action Center predicates
CREATE INDEX IF NOT EXISTS "tasks_workspace_id_deleted_at_is_archived_due_date_idx"
  ON "tasks" ("workspace_id", "deleted_at", "is_archived", "due_date");

CREATE INDEX IF NOT EXISTS "tasks_workspace_id_primary_assignee_id_deleted_at_idx"
  ON "tasks" ("workspace_id", "primary_assignee_id", "deleted_at");

CREATE INDEX IF NOT EXISTS "notifications_recipient_user_id_workspace_id_read_at_archived_at_idx"
  ON "notifications" ("recipient_user_id", "workspace_id", "read_at", "archived_at");

CREATE INDEX IF NOT EXISTS "approval_requests_workspace_id_status_requested_at_idx"
  ON "approval_requests" ("workspace_id", "status", "requested_at");

CREATE INDEX IF NOT EXISTS "client_approvals_workspace_id_status_created_at_idx"
  ON "client_approvals" ("workspace_id", "status", "created_at");
