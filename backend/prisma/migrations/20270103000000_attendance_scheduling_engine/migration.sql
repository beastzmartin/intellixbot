-- Attendance 3.0 Part 03: Advanced Shift, Roster & Workforce Scheduling Engine
-- Strictly additive migration preserving all existing shifts, assignments, roster entries, workforce requests, attendance records, and payroll history.

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "shift_version" INTEGER;

ALTER TABLE "hrms_workspace_settings"
  ADD COLUMN IF NOT EXISTS "scheduling_config" JSONB;

ALTER TABLE "hrms_shift_definitions"
  ADD COLUMN IF NOT EXISTS "description" TEXT,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "current_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "early_departure_grace_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "max_daily_work_minutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "min_rest_minutes_after" INTEGER,
  ADD COLUMN IF NOT EXISTS "working_days" JSONB,
  ADD COLUMN IF NOT EXISTS "applicable_branch_ids" JSONB,
  ADD COLUMN IF NOT EXISTS "applicable_department_ids" JSONB,
  ADD COLUMN IF NOT EXISTS "compatible_policy_ids" JSONB,
  ADD COLUMN IF NOT EXISTS "min_staffing_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "target_staffing_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "effective_from" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "effective_to" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "updated_by_id" TEXT;

CREATE INDEX IF NOT EXISTS "hrms_shift_definitions_workspace_id_status_idx"
  ON "hrms_shift_definitions"("workspace_id", "status");

CREATE TABLE IF NOT EXISTS "hrms_shift_definition_versions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "shift_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "snapshot" JSONB NOT NULL,
  "change_reason" TEXT,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_shift_definition_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_shift_definition_versions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_shift_definition_versions_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "hrms_shift_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "hrms_shift_definition_versions_shift_id_version_key"
  ON "hrms_shift_definition_versions"("shift_id", "version");
CREATE INDEX IF NOT EXISTS "hrms_shift_definition_versions_workspace_id_shift_id_idx"
  ON "hrms_shift_definition_versions"("workspace_id", "shift_id");

CREATE TABLE IF NOT EXISTS "hrms_rotation_patterns" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "pattern_type" TEXT NOT NULL DEFAULT 'WEEKLY',
  "cycle_days" INTEGER NOT NULL DEFAULT 7,
  "sequence" JSONB NOT NULL,
  "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
  "scope_target_id" TEXT,
  "effective_from" TIMESTAMPTZ NOT NULL,
  "effective_to" TIMESTAMPTZ,
  "default_offset_days" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_rotation_patterns_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_rotation_patterns_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "hrms_rotation_patterns_workspace_id_code_key"
  ON "hrms_rotation_patterns"("workspace_id", "code");
CREATE INDEX IF NOT EXISTS "hrms_rotation_patterns_workspace_id_is_active_idx"
  ON "hrms_rotation_patterns"("workspace_id", "is_active");

ALTER TABLE "hrms_shift_assignments"
  ADD COLUMN IF NOT EXISTS "rotation_pattern_id" TEXT,
  ADD COLUMN IF NOT EXISTS "rotation_offset_days" INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hrms_shift_assignments_rotation_pattern_id_fkey') THEN
    ALTER TABLE "hrms_shift_assignments"
      ADD CONSTRAINT "hrms_shift_assignments_rotation_pattern_id_fkey"
      FOREIGN KEY ("rotation_pattern_id") REFERENCES "hrms_rotation_patterns"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "hrms_roster_publications" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "from_date" TIMESTAMPTZ NOT NULL,
  "to_date" TIMESTAMPTZ NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
  "scheduled_for" TIMESTAMPTZ,
  "requires_acknowledgment" BOOLEAN NOT NULL DEFAULT false,
  "affected_employee_count" INTEGER NOT NULL DEFAULT 0,
  "change_summary" JSONB,
  "notes" TEXT,
  "published_by_id" TEXT,
  "published_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_roster_publications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_roster_publications_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hrms_roster_publications_workspace_id_version_idx"
  ON "hrms_roster_publications"("workspace_id", "version");
CREATE INDEX IF NOT EXISTS "hrms_roster_publications_workspace_id_status_scheduled_for_idx"
  ON "hrms_roster_publications"("workspace_id", "status", "scheduled_for");

ALTER TABLE "hrms_shift_roster_entries"
  ADD COLUMN IF NOT EXISTS "shift_version" INTEGER,
  ADD COLUMN IF NOT EXISTS "publish_state" TEXT NOT NULL DEFAULT 'PUBLISHED',
  ADD COLUMN IF NOT EXISTS "draft_shift_id" TEXT,
  ADD COLUMN IF NOT EXISTS "draft_status" TEXT,
  ADD COLUMN IF NOT EXISTS "draft_work_mode" TEXT,
  ADD COLUMN IF NOT EXISTS "draft_notes" TEXT,
  ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN IF NOT EXISTS "is_locked_override" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "scheduled_publish_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "published_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "published_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "acknowledged_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "acknowledged_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "publication_id" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hrms_shift_roster_entries_draft_shift_id_fkey') THEN
    ALTER TABLE "hrms_shift_roster_entries"
      ADD CONSTRAINT "hrms_shift_roster_entries_draft_shift_id_fkey"
      FOREIGN KEY ("draft_shift_id") REFERENCES "hrms_shift_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hrms_shift_roster_entries_publication_id_fkey') THEN
    ALTER TABLE "hrms_shift_roster_entries"
      ADD CONSTRAINT "hrms_shift_roster_entries_publication_id_fkey"
      FOREIGN KEY ("publication_id") REFERENCES "hrms_roster_publications"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "hrms_shift_roster_entries_workspace_id_publish_state_sched_idx"
  ON "hrms_shift_roster_entries"("workspace_id", "publish_state", "scheduled_publish_at");

ALTER TABLE "hrms_workforce_requests"
  ADD COLUMN IF NOT EXISTS "shift_id" TEXT,
  ADD COLUMN IF NOT EXISTS "open_shift_id" TEXT,
  ADD COLUMN IF NOT EXISTS "peer_status" TEXT,
  ADD COLUMN IF NOT EXISTS "peer_responded_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "conflict_summary" JSONB;

CREATE TABLE IF NOT EXISTS "hrms_staffing_requirements" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "scope_type" TEXT NOT NULL DEFAULT 'DEPARTMENT',
  "branch_id" TEXT,
  "department_id" TEXT,
  "team_id" TEXT,
  "shift_id" TEXT,
  "segment_key" TEXT,
  "designation_id" TEXT,
  "day_of_week" INTEGER,
  "min_staff_count" INTEGER NOT NULL DEFAULT 1,
  "target_staff_count" INTEGER NOT NULL DEFAULT 2,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_staffing_requirements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_staffing_requirements_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_staffing_requirements_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "hrms_shift_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hrms_staffing_requirements_workspace_id_is_active_idx"
  ON "hrms_staffing_requirements"("workspace_id", "is_active");
CREATE INDEX IF NOT EXISTS "hrms_staffing_requirements_workspace_id_shift_id_idx"
  ON "hrms_staffing_requirements"("workspace_id", "shift_id");

CREATE TABLE IF NOT EXISTS "hrms_open_shifts" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "shift_id" TEXT NOT NULL,
  "date" TIMESTAMPTZ NOT NULL,
  "branch_id" TEXT,
  "department_id" TEXT,
  "team_id" TEXT,
  "designation_id" TEXT,
  "work_mode" TEXT NOT NULL DEFAULT 'ON_SITE',
  "slots_required" INTEGER NOT NULL DEFAULT 1,
  "slots_filled" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "is_emergency" BOOLEAN NOT NULL DEFAULT false,
  "claim_mode" TEXT NOT NULL DEFAULT 'APPROVAL_REQUIRED',
  "expires_at" TIMESTAMPTZ,
  "notes" TEXT,
  "claimed_by_employee_ids" JSONB NOT NULL DEFAULT '[]',
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_open_shifts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_open_shifts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_open_shifts_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "hrms_shift_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hrms_open_shifts_workspace_id_date_status_idx"
  ON "hrms_open_shifts"("workspace_id", "date", "status");

CREATE TABLE IF NOT EXISTS "hrms_employee_availability" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "preferred_shift_ids" JSONB NOT NULL DEFAULT '[]',
  "available_days" JSONB NOT NULL DEFAULT '[1,2,3,4,5]',
  "unavailable_days" JSONB NOT NULL DEFAULT '[]',
  "preferred_off_days" JSONB NOT NULL DEFAULT '[6,7]',
  "overtime_opt_in" BOOLEAN NOT NULL DEFAULT false,
  "temporary_blocks" JSONB NOT NULL DEFAULT '[]',
  "notes" TEXT,
  "updated_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_employee_availability_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_employee_availability_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_employee_availability_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "hrms_employee_availability_employee_id_key"
  ON "hrms_employee_availability"("employee_id");
CREATE UNIQUE INDEX IF NOT EXISTS "hrms_employee_availability_workspace_id_employee_id_key"
  ON "hrms_employee_availability"("workspace_id", "employee_id");
CREATE INDEX IF NOT EXISTS "hrms_employee_availability_workspace_id_employee_id_idx"
  ON "hrms_employee_availability"("workspace_id", "employee_id");
