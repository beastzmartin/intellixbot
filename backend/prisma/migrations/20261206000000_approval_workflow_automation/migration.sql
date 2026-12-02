-- AlterTable
ALTER TABLE "approval_comments" ADD COLUMN     "attachments" JSONB;

-- AlterTable
ALTER TABLE "approval_decisions" ADD COLUMN     "attachments" JSONB,
ADD COLUMN     "delegation_id" TEXT,
ADD COLUMN     "idempotency_key" TEXT,
ADD COLUMN     "is_override" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "original_approver_id" TEXT,
ADD COLUMN     "review_checklist" JSONB,
ADD COLUMN     "stage_id" TEXT;

-- AlterTable
ALTER TABLE "approval_delegations" ADD COLUMN     "apply_to_existing" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "approval_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "created_by_id" TEXT,
ADD COLUMN     "department_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "project_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "revoked_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "approval_requests" ADD COLUMN     "blocked_at" TIMESTAMP(3),
ADD COLUMN     "blocked_reason" TEXT,
ADD COLUMN     "change_kind" TEXT,
ADD COLUMN     "checkpoint" TEXT NOT NULL DEFAULT 'COMPLETION',
ADD COLUMN     "checkpoint_key" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "definition" JSONB,
ADD COLUMN     "engine_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "finalized_at" TIMESTAMP(3),
ADD COLUMN     "idempotency_key" TEXT,
ADD COLUMN     "invalidated_at" TIMESTAMP(3),
ADD COLUMN     "lock_version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pending_change" JSONB,
ADD COLUMN     "performer_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "snapshot_hash" TEXT,
ADD COLUMN     "started_at" TIMESTAMP(3),
ADD COLUMN     "work_completed_at" TIMESTAMP(3),
ADD COLUMN     "workflow_version_id" TEXT;

-- AlterTable
ALTER TABLE "approval_settings" ADD COLUMN     "allow_external_client" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "approve_comment_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "business_end" TEXT NOT NULL DEFAULT '18:00',
ADD COLUMN     "business_hours" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "business_start" TEXT NOT NULL DEFAULT '09:00',
ADD COLUMN     "critical_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "default_workflow_id" TEXT,
ADD COLUMN     "disabled_at" TIMESTAMP(3),
ADD COLUMN     "evaluation_mode" TEXT NOT NULL DEFAULT 'FIRST_MATCH',
ADD COLUMN     "independent_review" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "material_fields" TEXT[] DEFAULT ARRAY['title', 'description', 'checklists', 'customValues', 'attachments', 'proof', 'assignees', 'project', 'department']::TEXT[],
ADD COLUMN     "max_revisions" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "resubmission_mode" TEXT NOT NULL DEFAULT 'RESTART',
ADD COLUMN     "same_person_policy" TEXT NOT NULL DEFAULT 'REQUIRE_EACH',
ADD COLUMN     "show_approvers" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "updated_by_id" TEXT;

-- AlterTable
ALTER TABLE "approval_submissions" ADD COLUMN     "resubmission" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "snapshot" JSONB,
ADD COLUMN     "snapshot_hash" TEXT;

-- AlterTable
ALTER TABLE "approval_workflow_versions" ADD COLUMN     "checksum" TEXT,
ADD COLUMN     "definition" JSONB,
ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "approval_workflows" ADD COLUMN     "archived_at" TIMESTAMP(3),
ADD COLUMN     "builder_mode" TEXT NOT NULL DEFAULT 'BASIC',
ADD COLUMN     "created_by_id" TEXT,
ADD COLUMN     "definition" JSONB,
ADD COLUMN     "has_draft_changes" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "legacy_rule_id" TEXT,
ADD COLUMN     "published_at" TIMESTAMP(3),
ADD COLUMN     "published_by_id" TEXT,
ADD COLUMN     "published_version" INTEGER,
ADD COLUMN     "template_key" TEXT,
ADD COLUMN     "updated_by_id" TEXT;

-- AlterTable
ALTER TABLE "client_approvals" ADD COLUMN     "approval_stage_id" TEXT;

-- AlterTable
ALTER TABLE "departments" ADD COLUMN     "default_approval_workflow_id" TEXT,
ADD COLUMN     "role_permissions" JSONB;

-- AlterTable
ALTER TABLE "milestones" ADD COLUMN     "approval_status" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "approval_workflow_id" TEXT,
ADD COLUMN     "requires_approval" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "approval_workflow_id" TEXT;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "approval_hold" TEXT,
ADD COLUMN     "approved_at" TIMESTAMP(3),
ADD COLUMN     "category" TEXT,
ADD COLUMN     "work_completed_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "department_role_assignments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "department_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "assigned_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "department_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_role_assignments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "assigned_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_reporting_relationships" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "manager_user_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_reporting_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_request_stages" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "submission_version" INTEGER NOT NULL DEFAULT 1,
    "sequence" INTEGER NOT NULL,
    "node_id" TEXT NOT NULL,
    "node_type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "level_number" INTEGER,
    "mode" TEXT,
    "min_approvals" INTEGER,
    "status" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "resolution" JSONB,
    "activated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMP(3),
    "next_action_at" TIMESTAMP(3),
    "reminders_sent" INTEGER NOT NULL DEFAULT 0,
    "escalation_step" INTEGER NOT NULL DEFAULT 0,
    "overdue_at" TIMESTAMP(3),
    "escalated_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "blocked_reason" TEXT,
    "carried_over" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "approval_request_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_stage_approvers" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "stage_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "original_user_id" TEXT,
    "delegation_id" TEXT,
    "source" TEXT NOT NULL,
    "reason" TEXT,
    "is_external" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responded_at" TIMESTAMP(3),

    CONSTRAINT "approval_stage_approvers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_escalation_logs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "stage_id" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_escalation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_execution_logs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "workflow_id" TEXT,
    "request_id" TEXT,
    "task_id" TEXT,
    "actor_id" TEXT,
    "checkpoint" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "evaluation" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_execution_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_action_executions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "action_key" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "actor_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_run_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "approval_action_executions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "department_role_assignments_workspace_id_user_id_idx" ON "department_role_assignments"("workspace_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "department_role_assignments_department_id_user_id_role_key" ON "department_role_assignments"("department_id", "user_id", "role");

-- CreateIndex
CREATE INDEX "project_role_assignments_workspace_id_user_id_idx" ON "project_role_assignments"("workspace_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_role_assignments_project_id_user_id_role_key" ON "project_role_assignments"("project_id", "user_id", "role");

-- CreateIndex
CREATE INDEX "employee_reporting_relationships_workspace_id_manager_user__idx" ON "employee_reporting_relationships"("workspace_id", "manager_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_reporting_relationships_workspace_id_user_id_type_key" ON "employee_reporting_relationships"("workspace_id", "user_id", "type");

-- CreateIndex
CREATE INDEX "approval_request_stages_workspace_id_status_idx" ON "approval_request_stages"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "approval_request_stages_status_next_action_at_idx" ON "approval_request_stages"("status", "next_action_at");

-- CreateIndex
CREATE INDEX "approval_request_stages_status_due_at_idx" ON "approval_request_stages"("status", "due_at");

-- CreateIndex
CREATE INDEX "approval_request_stages_request_id_status_idx" ON "approval_request_stages"("request_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_stages_request_id_submission_version_node__key" ON "approval_request_stages"("request_id", "submission_version", "node_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_stages_request_id_sequence_key" ON "approval_request_stages"("request_id", "sequence");

-- CreateIndex
CREATE INDEX "approval_stage_approvers_workspace_id_user_id_status_idx" ON "approval_stage_approvers"("workspace_id", "user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "approval_stage_approvers_stage_id_user_id_key" ON "approval_stage_approvers"("stage_id", "user_id");

-- CreateIndex
CREATE INDEX "approval_escalation_logs_workspace_id_created_at_idx" ON "approval_escalation_logs"("workspace_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "approval_escalation_logs_stage_id_kind_step_key" ON "approval_escalation_logs"("stage_id", "kind", "step");

-- CreateIndex
CREATE INDEX "approval_execution_logs_workspace_id_created_at_idx" ON "approval_execution_logs"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "approval_execution_logs_workflow_id_created_at_idx" ON "approval_execution_logs"("workflow_id", "created_at");

-- CreateIndex
CREATE INDEX "approval_execution_logs_request_id_idx" ON "approval_execution_logs"("request_id");

-- CreateIndex
CREATE INDEX "approval_action_executions_status_next_run_at_idx" ON "approval_action_executions"("status", "next_run_at");

-- CreateIndex
CREATE UNIQUE INDEX "approval_action_executions_request_id_action_key_key" ON "approval_action_executions"("request_id", "action_key");

-- CreateIndex
CREATE INDEX "approval_requests_task_id_checkpoint_status_idx" ON "approval_requests"("task_id", "checkpoint", "status");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_workspace_id_idempotency_key_key" ON "approval_requests"("workspace_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "approval_workflows_legacy_rule_id_key" ON "approval_workflows"("legacy_rule_id");

-- AddForeignKey
ALTER TABLE "department_role_assignments" ADD CONSTRAINT "department_role_assignments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department_role_assignments" ADD CONSTRAINT "department_role_assignments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department_role_assignments" ADD CONSTRAINT "department_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_role_assignments" ADD CONSTRAINT "project_role_assignments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_role_assignments" ADD CONSTRAINT "project_role_assignments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_role_assignments" ADD CONSTRAINT "project_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_reporting_relationships" ADD CONSTRAINT "employee_reporting_relationships_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_reporting_relationships" ADD CONSTRAINT "employee_reporting_relationships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_reporting_relationships" ADD CONSTRAINT "employee_reporting_relationships_manager_user_id_fkey" FOREIGN KEY ("manager_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request_stages" ADD CONSTRAINT "approval_request_stages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request_stages" ADD CONSTRAINT "approval_request_stages_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_stage_approvers" ADD CONSTRAINT "approval_stage_approvers_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "approval_request_stages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_stage_approvers" ADD CONSTRAINT "approval_stage_approvers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_escalation_logs" ADD CONSTRAINT "approval_escalation_logs_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_execution_logs" ADD CONSTRAINT "approval_execution_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_execution_logs" ADD CONSTRAINT "approval_execution_logs_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflows"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_action_executions" ADD CONSTRAINT "approval_action_executions_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One live request per task, checkpoint and guarded step. Earlier (engine 1) rows are left as they were.
CREATE UNIQUE INDEX "approval_requests_one_active" ON "approval_requests" ("task_id", "checkpoint", "checkpoint_key")
  WHERE "task_id" IS NOT NULL AND "engine_version" >= 2 AND "status" IN ('PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED');
CREATE UNIQUE INDEX "approval_requests_one_active_entity" ON "approval_requests" ("entity_type", "entity_id", "checkpoint", "checkpoint_key")
  WHERE "task_id" IS NULL AND "entity_id" IS NOT NULL AND "engine_version" >= 2 AND "module" <> 'IDEA' AND "status" IN ('PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED');

-- Decisions and audit records are history: they may be added, never rewritten.
CREATE OR REPLACE FUNCTION approval_history_is_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Approval history cannot be changed (%)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER approval_audit_logs_immutable BEFORE UPDATE ON "approval_audit_logs"
  FOR EACH ROW EXECUTE FUNCTION approval_history_is_immutable();
CREATE TRIGGER approval_workflow_versions_immutable BEFORE UPDATE ON "approval_workflow_versions"
  FOR EACH ROW EXECUTE FUNCTION approval_history_is_immutable();
CREATE TRIGGER approval_decisions_immutable BEFORE UPDATE ON "approval_decisions"
  FOR EACH ROW WHEN (OLD."stage_id" IS NOT NULL) EXECUTE FUNCTION approval_history_is_immutable();

-- Department managers become Department Heads or Managers in the role table; nobody loses a position.
INSERT INTO "department_role_assignments" ("id", "workspace_id", "department_id", "user_id", "role", "sort_order")
  SELECT gen_random_uuid()::text, d."workspace_id", d."id", d."manager_id", 'HEAD', 0
  FROM "departments" d WHERE d."manager_id" IS NOT NULL AND d."deleted_at" IS NULL
  ON CONFLICT DO NOTHING;
INSERT INTO "department_role_assignments" ("id", "workspace_id", "department_id", "user_id", "role", "sort_order")
  SELECT gen_random_uuid()::text, d."workspace_id", d."id", m."user_id", m."department_role", 1
  FROM "department_members" m JOIN "departments" d ON d."id" = m."department_id"
  WHERE m."department_role" IN ('HEAD', 'MANAGER') AND d."deleted_at" IS NULL
  ON CONFLICT DO NOTHING;

-- Tasks approved or completed before this release keep their dates.
UPDATE "tasks" t SET "approved_at" = r."resolved_at"
  FROM "approval_requests" r WHERE r."task_id" = t."id" AND r."status" = 'APPROVED' AND t."approval_status" = 'APPROVED';
UPDATE "approval_requests" SET "finalized_at" = "resolved_at" WHERE "resolved_at" IS NOT NULL;
