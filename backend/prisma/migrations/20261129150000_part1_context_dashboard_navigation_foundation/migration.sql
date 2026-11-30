-- Part 1: Enterprise Role-Based Dashboard Architecture, Context Revision & Navigation Preferences
-- Non-destructive additive migration preserving all existing rows and relationships.
--
-- Rollback instructions:
--   ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "permission_revision";
--   ALTER TABLE "workspace_memberships" DROP COLUMN IF EXISTS "permission_revision";
--   ALTER TABLE "user_workspace_states" DROP COLUMN IF EXISTS "preferred_dashboard";
--   ALTER TABLE "user_workspace_states" DROP COLUMN IF EXISTS "navigation_prefs";

ALTER TABLE "workspaces"
  ADD COLUMN IF NOT EXISTS "permission_revision" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "workspace_memberships"
  ADD COLUMN IF NOT EXISTS "permission_revision" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "user_workspace_states"
  ADD COLUMN IF NOT EXISTS "preferred_dashboard" TEXT,
  ADD COLUMN IF NOT EXISTS "navigation_prefs" TEXT;

CREATE INDEX IF NOT EXISTS "idx_department_members_user_dept"
  ON "department_members" ("user_id", "department_id");

CREATE INDEX IF NOT EXISTS "idx_project_members_user_project"
  ON "project_members" ("user_id", "project_id");
