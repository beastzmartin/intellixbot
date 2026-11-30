-- Migration: 20261127003000_advanced_approval_management
-- Description: Centralized Multi-Level Approval Management & Workflow System

-- 1. Extend tasks table with approval columns
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "requires_approval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "approval_workflow_id" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "approval_status" TEXT DEFAULT 'NONE';

-- 2. Extend approval_workflows table
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "module" TEXT NOT NULL DEFAULT 'TASK';
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "is_default" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "priority" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "trigger_event" TEXT;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "scope_department_ids" TEXT;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "scope_project_ids" TEXT;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "scope_employee_ids" TEXT;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "conditions" TEXT;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "auto_complete_action" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "rejection_action" TEXT;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "resubmission_mode" TEXT NOT NULL DEFAULT 'CURRENT_STAGE';
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "allow_self_approval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "deadline_hours" INTEGER;
ALTER TABLE "approval_workflows" ADD COLUMN IF NOT EXISTS "escalation_rules" TEXT;

CREATE INDEX IF NOT EXISTS "approval_workflows_workspace_id_module_idx" ON "approval_workflows"("workspace_id", "module");

-- 3. Create approval_workflow_versions table
CREATE TABLE IF NOT EXISTS "approval_workflow_versions" (
  "id" TEXT NOT NULL,
  "workflow_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "snapshot" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_by" TEXT,

  CONSTRAINT "approval_workflow_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_workflow_versions_workflow_id_version_key" UNIQUE ("workflow_id", "version"),
  CONSTRAINT "approval_workflow_versions_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 4. Extend approval_requests table
ALTER TABLE "approval_requests" ALTER COLUMN "task_id" DROP NOT NULL;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "title" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "module" TEXT NOT NULL DEFAULT 'TASK';
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "entity_type" TEXT NOT NULL DEFAULT 'TASK';
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "entity_id" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "project_id" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "department_id" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "workflow_version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "priority" TEXT NOT NULL DEFAULT 'MEDIUM';
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "submission_version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "is_overdue" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "resolved_by_id" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "cancelled_reason" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "revision_notes" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "evidence_description" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "evidence_urls" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "delegated_to_user_id" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "escalated_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "approval_requests_workspace_id_module_idx" ON "approval_requests"("workspace_id", "module");

-- 5. Extend approval_decisions table
ALTER TABLE "approval_decisions" ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT;
ALTER TABLE "approval_decisions" ADD COLUMN IF NOT EXISTS "revision_instructions" TEXT;
ALTER TABLE "approval_decisions" ADD COLUMN IF NOT EXISTS "delegated_to_id" TEXT;
ALTER TABLE "approval_decisions" ADD COLUMN IF NOT EXISTS "submission_version" INTEGER NOT NULL DEFAULT 1;

-- Update unique constraint on approval_decisions to include submission_version
ALTER TABLE "approval_decisions" DROP CONSTRAINT IF EXISTS "approval_decisions_request_id_stage_index_approver_id_key";
CREATE UNIQUE INDEX IF NOT EXISTS "approval_decisions_request_id_stage_index_approver_id_submission_version_key"
  ON "approval_decisions"("request_id", "stage_index", "approver_id", "submission_version");

-- 6. Create approval_submissions table
CREATE TABLE IF NOT EXISTS "approval_submissions" (
  "id" TEXT NOT NULL,
  "request_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "submitted_by_id" TEXT NOT NULL,
  "description" TEXT,
  "evidence_urls" TEXT,
  "attachments" TEXT,
  "notes" TEXT,
  "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "approval_submissions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_submissions_request_id_version_key" UNIQUE ("request_id", "version"),
  CONSTRAINT "approval_submissions_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_submissions_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 7. Create approval_comments table
CREATE TABLE IF NOT EXISTS "approval_comments" (
  "id" TEXT NOT NULL,
  "request_id" TEXT NOT NULL,
  "author_id" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "is_internal_only" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "approval_comments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_comments_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "approval_comments_request_id_idx" ON "approval_comments"("request_id");

-- 8. Create approval_delegations table
CREATE TABLE IF NOT EXISTS "approval_delegations" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "primary_user_id" TEXT NOT NULL,
  "backup_user_id" TEXT NOT NULL,
  "start_date" TIMESTAMP(3) NOT NULL,
  "end_date" TIMESTAMP(3) NOT NULL,
  "reason" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "approval_delegations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_delegations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_delegations_primary_user_id_fkey" FOREIGN KEY ("primary_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_delegations_backup_user_id_fkey" FOREIGN KEY ("backup_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "approval_delegations_workspace_id_is_active_idx" ON "approval_delegations"("workspace_id", "is_active");

-- 9. Create approval_settings table
CREATE TABLE IF NOT EXISTS "approval_settings" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "allow_self_approval" BOOLEAN NOT NULL DEFAULT false,
  "allow_delegation" BOOLEAN NOT NULL DEFAULT true,
  "allow_withdrawal" BOOLEAN NOT NULL DEFAULT true,
  "allow_bulk_approval" BOOLEAN NOT NULL DEFAULT true,
  "default_deadline_hours" INTEGER NOT NULL DEFAULT 48,
  "require_task_proof" BOOLEAN NOT NULL DEFAULT false,
  "require_task_checklist" BOOLEAN NOT NULL DEFAULT false,
  "reminder_frequency_hours" INTEGER NOT NULL DEFAULT 24,
  "escalation_hours" INTEGER NOT NULL DEFAULT 48,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "approval_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_settings_workspace_id_key" UNIQUE ("workspace_id"),
  CONSTRAINT "approval_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 10. Create approval_audit_logs table
CREATE TABLE IF NOT EXISTS "approval_audit_logs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "request_id" TEXT,
  "action" TEXT NOT NULL,
  "actor_id" TEXT NOT NULL,
  "stage_index" INTEGER,
  "from_state" TEXT,
  "to_state" TEXT,
  "notes" TEXT,
  "metadata" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "approval_audit_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "approval_audit_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "approval_audit_logs_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "approval_audit_logs_workspace_id_created_at_idx" ON "approval_audit_logs"("workspace_id", "created_at");
CREATE INDEX IF NOT EXISTS "approval_audit_logs_request_id_idx" ON "approval_audit_logs"("request_id");
