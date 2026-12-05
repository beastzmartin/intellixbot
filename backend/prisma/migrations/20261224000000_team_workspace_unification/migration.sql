-- Prompt 6 (HIER-009): Nullable workspace & optional department linkage on teams
-- Preserves legacy org-only teams (workspace_id IS NULL) while isolating unmapped teams outside workspace RBAC

ALTER TABLE "teams"
  ADD COLUMN IF NOT EXISTS "workspace_id" TEXT,
  ADD COLUMN IF NOT EXISTS "department_id" TEXT,
  ADD COLUMN IF NOT EXISTS "migration_batch_id" TEXT,
  ADD COLUMN IF NOT EXISTS "migrated_at" TIMESTAMP(3);

-- Staged cleanup before CHECK constraints
UPDATE "teams"
SET "visibility" = 'ORGANIZATION'
WHERE "visibility" NOT IN ('ORGANIZATION', 'WORKSPACE', 'PRIVATE') OR "visibility" IS NULL;

UPDATE "teams"
SET "status" = 'ACTIVE'
WHERE "status" NOT IN ('ACTIVE', 'ARCHIVED') OR "status" IS NULL;

UPDATE "team_members"
SET "role" = 'MEMBER'
WHERE "role" NOT IN ('LEADER', 'MEMBER') OR "role" IS NULL;

-- Composite uniqueness key on workspaces so teams can never bind to a workspace outside their organization
CREATE UNIQUE INDEX IF NOT EXISTS "workspaces_organization_id_id_key" ON "workspaces"("organization_id", "id");

-- Indexes for workspace/department team scoping and resumable migration batches
CREATE INDEX IF NOT EXISTS "teams_organization_id_workspace_id_status_idx" ON "teams"("organization_id", "workspace_id", "status");
CREATE INDEX IF NOT EXISTS "teams_workspace_id_status_idx" ON "teams"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "teams_workspace_id_department_id_idx" ON "teams"("workspace_id", "department_id");
CREATE INDEX IF NOT EXISTS "teams_migration_batch_id_idx" ON "teams"("migration_batch_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_teams_workspace_id') THEN
    ALTER TABLE "teams"
      ADD CONSTRAINT "fk_teams_workspace_id"
      FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_teams_workspace_same_org') THEN
    ALTER TABLE "teams"
      ADD CONSTRAINT "fk_teams_workspace_same_org"
      FOREIGN KEY ("organization_id", "workspace_id") REFERENCES "workspaces"("organization_id", "id") ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_teams_department_id') THEN
    ALTER TABLE "teams"
      ADD CONSTRAINT "fk_teams_department_id"
      FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_teams_dept_same_ws') THEN
    ALTER TABLE "teams"
      ADD CONSTRAINT "fk_teams_dept_same_ws"
      FOREIGN KEY ("workspace_id", "department_id") REFERENCES "departments"("workspace_id", "id") ON DELETE SET NULL ("department_id");
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_visibility') THEN
    ALTER TABLE "teams"
      ADD CONSTRAINT "chk_team_visibility" CHECK ("visibility" IN ('ORGANIZATION', 'WORKSPACE', 'PRIVATE')) NOT VALID;
    ALTER TABLE "teams" VALIDATE CONSTRAINT "chk_team_visibility";
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_member_role') THEN
    ALTER TABLE "team_members"
      ADD CONSTRAINT "chk_team_member_role" CHECK ("role" IN ('LEADER', 'MEMBER')) NOT VALID;
    ALTER TABLE "team_members" VALIDATE CONSTRAINT "chk_team_member_role";
  END IF;
END $$;
