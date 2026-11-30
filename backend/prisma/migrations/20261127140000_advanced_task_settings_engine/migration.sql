-- Migration: 20261127140000_advanced_task_settings_engine
-- Description: Part 23 Advanced Task Settings, Centralized Configuration Hierarchy,
--   Checklist Proof/Approval Reviews, Task Approval Rules, Auto Time Tracking Rules,
--   Custom Field Extensions, Saved Filter Scoping, Reminder Metadata, and Settings Audit Log.

-- 1. Extend tasks table for Task Settings enforcement
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "checklist_auto_completed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "custom_reminder_config" TEXT;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "reminders_disabled" BOOLEAN NOT NULL DEFAULT false;

-- 2. Extend checklist_items for per-item approval and proof requirements
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "approval_required" BOOLEAN;
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "approval_status" TEXT NOT NULL DEFAULT 'NOT_REQUIRED';
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "reviewed_by_id" TEXT;
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMP(3);
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "review_comment" TEXT;
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT;
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "proof_required" BOOLEAN;
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "proof_type" TEXT;
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "proof_prompt" TEXT;
ALTER TABLE "checklist_items" ADD COLUMN IF NOT EXISTS "template_item_id" TEXT;

CREATE INDEX IF NOT EXISTS "checklist_items_approval_status_idx" ON "checklist_items"("approval_status");

-- 3. Checklist item proof & review submissions (revision history)
CREATE TABLE IF NOT EXISTS "checklist_item_submissions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "checklist_item_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "submitted_by_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "proof_type" TEXT NOT NULL DEFAULT 'COMMENT',
  "comment" TEXT,
  "proof_data" TEXT,
  "attachments" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "reviewed_by_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "review_notes" TEXT,
  "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "checklist_item_submissions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "checklist_item_submissions_checklist_item_id_fkey" FOREIGN KEY ("checklist_item_id") REFERENCES "checklist_items"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "checklist_item_submissions_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "checklist_item_submissions_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "checklist_item_submissions_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "checklist_item_submissions_workspace_id_status_idx" ON "checklist_item_submissions"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "checklist_item_submissions_checklist_item_id_version_idx" ON "checklist_item_submissions"("checklist_item_id", "version");
CREATE INDEX IF NOT EXISTS "checklist_item_submissions_task_id_idx" ON "checklist_item_submissions"("task_id");

-- 4. Extend custom_fields for scoping, client privacy, roles, archive/restore, formula & card visibility
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE';
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "scope_ids" TEXT;
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'INTERNAL';
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "is_archived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMP(3);
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "view_role_keys" TEXT;
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "edit_role_keys" TEXT;
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "include_in_exports" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "show_in_task_card" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "show_in_quick_create" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "custom_fields" ADD COLUMN IF NOT EXISTS "formula_expression" TEXT;

CREATE INDEX IF NOT EXISTS "custom_fields_workspace_id_is_archived_idx" ON "custom_fields"("workspace_id", "is_archived");

-- 5. Extend task_reminders
ALTER TABLE "task_reminders" ADD COLUMN IF NOT EXISTS "interval_label" TEXT;
ALTER TABLE "task_reminders" ADD COLUMN IF NOT EXISTS "recipient_mode" TEXT NOT NULL DEFAULT 'RESPONSIBLE';

-- 6. Extend time_entries
ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "rule_id" TEXT;
ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "approval_status" TEXT NOT NULL DEFAULT 'APPROVED';
ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "approved_by_id" TEXT;
ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMP(3);
ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT;
ALTER TABLE "time_entries" ADD COLUMN IF NOT EXISTS "revision_history" TEXT;

CREATE INDEX IF NOT EXISTS "time_entries_workspace_id_approval_status_idx" ON "time_entries"("workspace_id", "approval_status");
CREATE INDEX IF NOT EXISTS "time_entries_task_id_user_id_ended_at_idx" ON "time_entries"("task_id", "user_id", "ended_at");

-- 7. Extend saved_views
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "icon" TEXT;
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "color" TEXT;
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "is_pinned" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "sort_order" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "share_scope" TEXT NOT NULL DEFAULT 'PERSONAL';
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "shared_user_ids" TEXT;
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "shared_department_ids" TEXT;
ALTER TABLE "saved_views" ADD COLUMN IF NOT EXISTS "preset_key" TEXT;

-- 8. Extend user_workspace_preferences
ALTER TABLE "user_workspace_preferences" ADD COLUMN IF NOT EXISTS "default_due_time_override" TEXT;
ALTER TABLE "user_workspace_preferences" ADD COLUMN IF NOT EXISTS "reminder_default_mode_override" TEXT;
ALTER TABLE "user_workspace_preferences" ADD COLUMN IF NOT EXISTS "default_saved_view_id" TEXT;

-- 9. Extend approval_requests with rule_id link
ALTER TABLE "approval_requests" ADD COLUMN IF NOT EXISTS "rule_id" TEXT;

-- 10. Workspace Task Policies (Centralized 7-tab Workspace Task Configuration)
CREATE TABLE IF NOT EXISTS "workspace_task_policies" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,

  -- Reminders
  "max_reminders_per_task" INTEGER NOT NULL DEFAULT 2,
  "default_reminder_mode" TEXT NOT NULL DEFAULT 'REMINDERS',
  "default_reminder_intervals" TEXT NOT NULL DEFAULT '[60,1440]',
  "allow_creator_reminder_override" BOOLEAN NOT NULL DEFAULT true,
  "reminder_smart_suggest" BOOLEAN NOT NULL DEFAULT true,
  "reminder_channels" TEXT NOT NULL DEFAULT '["WHATSAPP","IN_APP"]',

  -- Approval
  "approval_master_enabled" BOOLEAN NOT NULL DEFAULT false,
  "default_approval_workflow_id" TEXT,
  "require_comment_on_approve" BOOLEAN NOT NULL DEFAULT false,
  "require_comment_on_reject" BOOLEAN NOT NULL DEFAULT true,
  "block_completion_on_pending_approval" BOOLEAN NOT NULL DEFAULT true,

  -- Checklists
  "checklist_show_page" BOOLEAN NOT NULL DEFAULT true,
  "checklist_auto_complete_task" TEXT NOT NULL DEFAULT 'OFF',
  "checklist_block_completion_open" BOOLEAN NOT NULL DEFAULT true,
  "checklist_require_approval_item" BOOLEAN NOT NULL DEFAULT false,
  "checklist_reviewer_strategy" TEXT NOT NULL DEFAULT 'TASK_CREATOR',
  "checklist_default_reviewer_id" TEXT,
  "checklist_allow_self_approval" BOOLEAN NOT NULL DEFAULT false,
  "checklist_require_proof" BOOLEAN NOT NULL DEFAULT false,
  "checklist_allowed_proof_types" TEXT NOT NULL DEFAULT '["COMMENT","PHOTO","DOCUMENT"]',
  "checklist_proof_custom_schema" TEXT,
  "checklist_allow_item_override" BOOLEAN NOT NULL DEFAULT true,

  -- Filters & Defaults
  "default_due_time" TEXT NOT NULL DEFAULT '19:00',
  "default_due_time_preset" TEXT NOT NULL DEFAULT '7PM',
  "allow_personal_due_time" BOOLEAN NOT NULL DEFAULT true,
  "default_task_view_filter" TEXT NOT NULL DEFAULT 'MY_OPEN',

  -- Workload
  "workload_free_max" INTEGER NOT NULL DEFAULT 0,
  "workload_balanced_min" INTEGER NOT NULL DEFAULT 1,
  "workload_balanced_max" INTEGER NOT NULL DEFAULT 5,
  "workload_busy_min" INTEGER NOT NULL DEFAULT 6,
  "workload_busy_max" INTEGER NOT NULL DEFAULT 9,
  "workload_overloaded_min" INTEGER NOT NULL DEFAULT 10,
  "workload_calculation_mode" TEXT NOT NULL DEFAULT 'TASK_COUNT',
  "workload_included_categories" TEXT NOT NULL DEFAULT '["NOT_STARTED","ACTIVE"]',
  "workload_included_status_ids" TEXT,
  "workload_include_subtasks" BOOLEAN NOT NULL DEFAULT false,
  "workload_priority_weights" TEXT NOT NULL DEFAULT '{"URGENT":3,"HIGH":2,"MEDIUM":1,"LOW":0.5,"NONE":0.5}',
  "workload_overload_action" TEXT NOT NULL DEFAULT 'WARN',

  -- Time Tracking
  "time_tracking_enabled" BOOLEAN NOT NULL DEFAULT true,
  "auto_start_on_in_progress" BOOLEAN NOT NULL DEFAULT true,
  "allow_simultaneous_timers" BOOLEAN NOT NULL DEFAULT false,
  "auto_pause_running_timers" BOOLEAN NOT NULL DEFAULT true,
  "require_estimate_for_auto_track" BOOLEAN NOT NULL DEFAULT false,
  "require_approval_for_manual_edits" BOOLEAN NOT NULL DEFAULT false,
  "time_alert_percent_1" INTEGER NOT NULL DEFAULT 75,
  "time_alert_percent_2" INTEGER NOT NULL DEFAULT 100,
  "time_alert_on_exceeded" BOOLEAN NOT NULL DEFAULT true,
  "tracking_priority_strategy" TEXT NOT NULL DEFAULT 'SPECIFICITY',

  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "workspace_task_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workspace_task_policies_workspace_id_key" UNIQUE ("workspace_id"),
  CONSTRAINT "workspace_task_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 11. Scoped Config Overrides (Department, Project, Template)
CREATE TABLE IF NOT EXISTS "scoped_task_config_overrides" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "scope_type" TEXT NOT NULL,
  "scope_id" TEXT NOT NULL,
  "settings_json" TEXT NOT NULL DEFAULT '{}',
  "updated_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "scoped_task_config_overrides_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "scoped_task_config_overrides_workspace_scope_key" UNIQUE ("workspace_id", "scope_type", "scope_id"),
  CONSTRAINT "scoped_task_config_overrides_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "scoped_task_config_overrides_scope_idx" ON "scoped_task_config_overrides"("workspace_id", "scope_type");

-- 12. Task Approval Rules
CREATE TABLE IF NOT EXISTS "task_approval_rules" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "priority_order" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "is_archived" BOOLEAN NOT NULL DEFAULT false,
  "workflow_id" TEXT,
  "match_conditions" TEXT NOT NULL DEFAULT '{}',
  "trigger_mode" TEXT NOT NULL DEFAULT 'ON_COMPLETION',
  "trigger_status_ids" TEXT,
  "approver_config" TEXT NOT NULL DEFAULT '{}',
  "auto_complete_on_approve" BOOLEAN NOT NULL DEFAULT true,
  "fallback_behavior" TEXT NOT NULL DEFAULT 'ESCALATE_TO_ADMIN',
  "created_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "task_approval_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_approval_rules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "task_approval_rules_workspace_active_idx" ON "task_approval_rules"("workspace_id", "is_active", "is_archived", "priority_order");

-- 13. Task Time Tracking Rules
CREATE TABLE IF NOT EXISTS "task_time_tracking_rules" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "apply_to_type" TEXT NOT NULL,
  "target_id" TEXT,
  "target_value" TEXT,
  "target_label" TEXT,
  "effective_from" TIMESTAMP(3),
  "duration_mode" TEXT NOT NULL DEFAULT 'ONGOING',
  "effective_until" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "auto_start_on_status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  "auto_stop_on_exit" BOOLEAN NOT NULL DEFAULT true,
  "priority_order" INTEGER NOT NULL DEFAULT 0,
  "is_billable_default" BOOLEAN NOT NULL DEFAULT true,
  "allow_manual_override" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "task_time_tracking_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_time_tracking_rules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "task_time_tracking_rules_workspace_status_idx" ON "task_time_tracking_rules"("workspace_id", "status", "apply_to_type");

-- 14. Task Settings Audit Logs
CREATE TABLE IF NOT EXISTS "task_settings_audit_logs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "actor_id" TEXT NOT NULL,
  "section" TEXT NOT NULL,
  "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
  "scope_id" TEXT,
  "action" TEXT NOT NULL,
  "previous_values" TEXT,
  "new_values" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "task_settings_audit_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_settings_audit_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_settings_audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "task_settings_audit_logs_ws_section_idx" ON "task_settings_audit_logs"("workspace_id", "section", "created_at");
