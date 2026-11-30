-- Migration: Advanced Multi-Workspace Management, Personal Workspace & Unified Member Invitation System
-- Backward-compatible additive migration preserving all existing workspaces, users, employees, memberships, tasks, projects, clients, and attendance records.

ALTER TABLE "workspaces"
  ADD COLUMN IF NOT EXISTS "country" TEXT,
  ADD COLUMN IF NOT EXISTS "workspace_size" TEXT,
  ADD COLUMN IF NOT EXISTS "enabled_modules" TEXT;

ALTER TABLE "workspace_memberships"
  ADD COLUMN IF NOT EXISTS "member_type" TEXT NOT NULL DEFAULT 'EMPLOYEE',
  ADD COLUMN IF NOT EXISTS "module_access" TEXT,
  ADD COLUMN IF NOT EXISTS "scoped_project_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "scoped_task_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "guest_permissions" TEXT,
  ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "task_assignment_eligible" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "workspace_memberships_workspace_id_member_type_idx" ON "workspace_memberships"("workspace_id", "member_type");
CREATE INDEX IF NOT EXISTS "workspace_memberships_expires_at_idx" ON "workspace_memberships"("expires_at");

ALTER TABLE "invitations"
  ADD COLUMN IF NOT EXISTS "invitation_type" TEXT NOT NULL DEFAULT 'EMPLOYEE',
  ADD COLUMN IF NOT EXISTS "department_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "department_role" TEXT DEFAULT 'MEMBER',
  ADD COLUMN IF NOT EXISTS "project_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "project_role" TEXT DEFAULT 'MEMBER',
  ADD COLUMN IF NOT EXISTS "module_access" TEXT,
  ADD COLUMN IF NOT EXISTS "scoped_task_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "guest_permissions" TEXT,
  ADD COLUMN IF NOT EXISTS "task_assignment_eligible" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "is_reusable_link" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "max_uses" INTEGER,
  ADD COLUMN IF NOT EXISTS "use_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "client_id" TEXT,
  ADD COLUMN IF NOT EXISTS "client_permissions_json" TEXT;

ALTER TABLE "workspace_settings"
  ADD COLUMN IF NOT EXISTS "enabled_modules" TEXT,
  ADD COLUMN IF NOT EXISTS "module_warnings_ack" TEXT,
  ADD COLUMN IF NOT EXISTS "integration_configs" TEXT;

ALTER TABLE "user_workspace_preferences"
  ADD COLUMN IF NOT EXISTS "last_active_module" TEXT;

ALTER TABLE "workspace_subscriptions"
  ADD COLUMN IF NOT EXISTS "wallet_balance_cents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "wallet_currency" TEXT NOT NULL DEFAULT 'USD';

CREATE TABLE IF NOT EXISTS "user_workspace_states" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "is_favorite" BOOLEAN NOT NULL DEFAULT false,
  "is_pinned" BOOLEAN NOT NULL DEFAULT false,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "last_visited_at" TIMESTAMP(3),
  "last_module" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_workspace_states_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_workspace_states_user_id_workspace_id_key" UNIQUE ("user_id", "workspace_id"),
  CONSTRAINT "user_workspace_states_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "user_workspace_states_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "user_workspace_states_user_id_is_favorite_idx" ON "user_workspace_states"("user_id", "is_favorite");
CREATE INDEX IF NOT EXISTS "user_workspace_states_user_id_last_visited_at_idx" ON "user_workspace_states"("user_id", "last_visited_at");

CREATE TABLE IF NOT EXISTS "workspace_ideas" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "author_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "category" TEXT NOT NULL DEFAULT 'GENERAL',
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
  "tags" TEXT,
  "linked_task_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "workspace_ideas_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workspace_ideas_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "workspace_ideas_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "workspace_ideas_workspace_id_status_deleted_at_idx" ON "workspace_ideas"("workspace_id", "status", "deleted_at");
CREATE INDEX IF NOT EXISTS "workspace_ideas_author_id_idx" ON "workspace_ideas"("author_id");
