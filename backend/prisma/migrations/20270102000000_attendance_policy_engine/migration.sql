-- Attendance 3.0 Part 02: Advanced Attendance Policy & Rules Engine
-- Additive, non-destructive migration preserving all existing settings, HRMS policies, attendance records, and leave ledgers.

-- 1. Extend attendance_sessions with break_category for lunch/tea/personal/rest categorization
ALTER TABLE "attendance_sessions"
  ADD COLUMN IF NOT EXISTS "break_category" TEXT;

-- 2. Extend hrms_leave_ledgers with expires_at for Comp-Off expiration tracking
ALTER TABLE "hrms_leave_ledgers"
  ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS "hrms_leave_ledgers_workspace_id_entry_type_expires_at_idx"
  ON "hrms_leave_ledgers"("workspace_id", "entry_type", "expires_at");

-- 3. Reusable Attendance Policy Profiles
CREATE TABLE IF NOT EXISTS "attendance_policies" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "color" TEXT NOT NULL DEFAULT '#2563EB',
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "is_system_fallback" BOOLEAN NOT NULL DEFAULT false,
  "template_key" TEXT,
  "current_version_id" TEXT,
  "latest_version_number" INTEGER NOT NULL DEFAULT 1,
  "active_effective_from" TIMESTAMPTZ,
  "active_effective_to" TIMESTAMPTZ,
  "created_by_id" TEXT,
  "updated_by_id" TEXT,
  "archived_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_policies_workspace_id_code_key"
  ON "attendance_policies"("workspace_id", "code");
CREATE INDEX IF NOT EXISTS "attendance_policies_workspace_id_status_is_default_idx"
  ON "attendance_policies"("workspace_id", "status", "is_default");

-- 4. Immutable Attendance Policy Version Snapshots
CREATE TABLE IF NOT EXISTS "attendance_policy_versions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "policy_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "rules" JSONB NOT NULL,
  "change_reason" TEXT,
  "effective_from" TIMESTAMPTZ,
  "effective_to" TIMESTAMPTZ,
  "scheduled_for" TIMESTAMPTZ,
  "activated_at" TIMESTAMPTZ,
  "activated_by_id" TEXT,
  "superseded_at" TIMESTAMPTZ,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_policy_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_policy_versions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_policy_versions_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "attendance_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_policy_versions_policy_id_version_key"
  ON "attendance_policy_versions"("policy_id", "version");
CREATE INDEX IF NOT EXISTS "attendance_policy_versions_workspace_id_status_scheduled_for_idx"
  ON "attendance_policy_versions"("workspace_id", "status", "scheduled_for");
CREATE INDEX IF NOT EXISTS "attendance_policy_versions_workspace_id_policy_id_status_idx"
  ON "attendance_policy_versions"("workspace_id", "policy_id", "status");

-- 5. Hierarchical Multi-Scope Policy Assignments
CREATE TABLE IF NOT EXISTS "attendance_policy_assignments" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "policy_id" TEXT NOT NULL,
  "scope_type" TEXT NOT NULL,
  "scope_target_id" TEXT,
  "scope_target_label" TEXT,
  "priority" INTEGER NOT NULL DEFAULT 500,
  "effective_from" TIMESTAMPTZ,
  "effective_to" TIMESTAMPTZ,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "notes" TEXT,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_policy_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_policy_assignments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_policy_assignments_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "attendance_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "attendance_policy_assignments_workspace_id_scope_type_scope_target_id_is_active_idx"
  ON "attendance_policy_assignments"("workspace_id", "scope_type", "scope_target_id", "is_active");
CREATE INDEX IF NOT EXISTS "attendance_policy_assignments_workspace_id_policy_id_is_active_idx"
  ON "attendance_policy_assignments"("workspace_id", "policy_id", "is_active");

-- 6. Time-Bounded Authorized Attendance Policy Waivers / Exceptions
CREATE TABLE IF NOT EXISTS "attendance_policy_waivers" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "policy_id" TEXT,
  "employee_id" TEXT NOT NULL,
  "waiver_type" TEXT NOT NULL DEFAULT 'RULE_OVERRIDE',
  "override_rules" JSONB NOT NULL,
  "effective_from" TIMESTAMPTZ NOT NULL,
  "effective_to" TIMESTAMPTZ,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "approved_by_id" TEXT,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_policy_waivers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_policy_waivers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_policy_waivers_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "attendance_policies"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "attendance_policy_waivers_workspace_id_employee_id_status_effective_from_idx"
  ON "attendance_policy_waivers"("workspace_id", "employee_id", "status", "effective_from");
