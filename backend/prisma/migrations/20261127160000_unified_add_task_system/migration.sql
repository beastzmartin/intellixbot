-- Migration: 20261127160000_unified_add_task_system
-- Description: Additive support for Unified Add Task System: assignment modes,
--   task-level completion proof, source context provenance, default due-time tracking,
--   and scoped Task Templates.

ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "assignment_mode" TEXT NOT NULL DEFAULT 'COLLABORATIVE';
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "primary_assignee_id" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "requires_completion_proof" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_proof_type" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_proof_prompt" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_proof_data" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_proof_notes" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_proof_submitted_at" TIMESTAMP(3);
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "source_module" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "source_record_id" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "default_due_time_applied" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE';
ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "department_id" TEXT;
ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "project_id" TEXT;
ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "category" TEXT NOT NULL DEFAULT 'GENERAL';
ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "icon" TEXT;
ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "color" TEXT;
ALTER TABLE "task_templates" ADD COLUMN IF NOT EXISTS "is_active" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "task_templates_workspace_id_scope_type_is_active_idx" ON "task_templates"("workspace_id", "scope_type", "is_active");
