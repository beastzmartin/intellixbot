-- Advanced Project Management Upgrade Migration
-- Alters projects, milestones, tasks and creates project membership, task groups, activity, attachments & template tables

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "description_format" TEXT NOT NULL DEFAULT 'MARKDOWN',
  ADD COLUMN IF NOT EXISTS "estimated_completion_date" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "estimated_hours" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "budget" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "progress_mode" TEXT NOT NULL DEFAULT 'TASK_COUNT',
  ADD COLUMN IF NOT EXISTS "auto_complete_on_100" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "projects_workspace_id_visibility_idx" ON "projects"("workspace_id", "visibility");
CREATE INDEX IF NOT EXISTS "projects_workspace_id_due_date_idx" ON "projects"("workspace_id", "due_date");

ALTER TABLE "milestones"
  ADD COLUMN IF NOT EXISTS "start_date" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "completion_date" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
  ADD COLUMN IF NOT EXISTS "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "sort_order" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "milestones_project_id_sort_order_idx" ON "milestones"("project_id", "sort_order");

CREATE TABLE IF NOT EXISTS "project_members" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'MEMBER',
  "is_direct" BOOLEAN NOT NULL DEFAULT true,
  "direct_role" TEXT,
  "inherited_from_department_ids" TEXT,
  "added_by" TEXT,
  "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "project_members_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_members_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_members_project_id_user_id_key" ON "project_members"("project_id", "user_id");
CREATE INDEX IF NOT EXISTS "project_members_workspace_id_user_id_idx" ON "project_members"("workspace_id", "user_id");
CREATE INDEX IF NOT EXISTS "project_members_project_id_role_idx" ON "project_members"("project_id", "role");

CREATE TABLE IF NOT EXISTS "project_member_histories" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "actor_id" TEXT,
  "action" TEXT NOT NULL,
  "previous_role" TEXT,
  "new_role" TEXT,
  "source" TEXT NOT NULL DEFAULT 'DIRECT',
  "department_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_member_histories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_member_histories_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "project_member_histories_project_id_created_at_idx" ON "project_member_histories"("project_id", "created_at");
CREATE INDEX IF NOT EXISTS "project_member_histories_user_id_idx" ON "project_member_histories"("user_id");

CREATE TABLE IF NOT EXISTS "project_departments" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "department_id" TEXT NOT NULL,
  "default_role" TEXT NOT NULL DEFAULT 'MEMBER',
  "assigned_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_departments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_departments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_departments_project_id_department_id_key" ON "project_departments"("project_id", "department_id");
CREATE INDEX IF NOT EXISTS "project_departments_workspace_id_department_id_idx" ON "project_departments"("workspace_id", "department_id");
CREATE INDEX IF NOT EXISTS "project_departments_project_id_idx" ON "project_departments"("project_id");

CREATE TABLE IF NOT EXISTS "project_access_roles" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "role_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_access_roles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_access_roles_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_access_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_access_roles_project_id_role_id_key" ON "project_access_roles"("project_id", "role_id");
CREATE INDEX IF NOT EXISTS "project_access_roles_project_id_idx" ON "project_access_roles"("project_id");

CREATE TABLE IF NOT EXISTS "project_task_groups" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '#6366f1',
  "sort_order" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "is_collapsed" BOOLEAN NOT NULL DEFAULT false,
  "is_archived" BOOLEAN NOT NULL DEFAULT false,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "project_task_groups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_task_groups_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "project_task_groups_project_id_sort_order_idx" ON "project_task_groups"("project_id", "sort_order");
CREATE INDEX IF NOT EXISTS "project_task_groups_workspace_id_idx" ON "project_task_groups"("workspace_id");

ALTER TABLE "tasks"
  ADD COLUMN IF NOT EXISTS "task_group_id" TEXT,
  ADD COLUMN IF NOT EXISTS "weight" DOUBLE PRECISION NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'tasks_task_group_id_fkey'
  ) THEN
    ALTER TABLE "tasks"
      ADD CONSTRAINT "tasks_task_group_id_fkey"
      FOREIGN KEY ("task_group_id") REFERENCES "project_task_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "tasks_project_id_task_group_id_idx" ON "tasks"("project_id", "task_group_id");

CREATE TABLE IF NOT EXISTS "project_labels" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "label_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_labels_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_labels_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_labels_label_id_fkey" FOREIGN KEY ("label_id") REFERENCES "labels"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_labels_project_id_label_id_key" ON "project_labels"("project_id", "label_id");
CREATE INDEX IF NOT EXISTS "project_labels_project_id_idx" ON "project_labels"("project_id");

CREATE TABLE IF NOT EXISTS "project_activities" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "actor_id" TEXT NOT NULL,
  "activity_type" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL DEFAULT 'project',
  "entity_id" TEXT,
  "field_changed" TEXT,
  "previous_value" TEXT,
  "new_value" TEXT,
  "metadata" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_activities_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_activities_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_activities_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "project_activities_project_id_created_at_idx" ON "project_activities"("project_id", "created_at");
CREATE INDEX IF NOT EXISTS "project_activities_workspace_id_created_at_idx" ON "project_activities"("workspace_id", "created_at");

CREATE TABLE IF NOT EXISTS "project_attachments" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "milestone_id" TEXT,
  "uploaded_by" TEXT NOT NULL,
  "storage_key" TEXT NOT NULL,
  "storage_provider" TEXT NOT NULL DEFAULT 'LOCAL',
  "original_file_name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "checksum" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "project_attachments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_attachments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_attachments_milestone_id_fkey" FOREIGN KEY ("milestone_id") REFERENCES "milestones"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "project_attachments_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "project_attachments_project_id_deleted_at_idx" ON "project_attachments"("project_id", "deleted_at");
CREATE INDEX IF NOT EXISTS "project_attachments_milestone_id_idx" ON "project_attachments"("milestone_id");

CREATE TABLE IF NOT EXISTS "project_templates" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "category" TEXT NOT NULL DEFAULT 'general',
  "icon" TEXT DEFAULT '📁',
  "color" TEXT DEFAULT '#4f46e5',
  "template_data" TEXT NOT NULL,
  "is_system" BOOLEAN NOT NULL DEFAULT false,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "project_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "project_templates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "project_templates_workspace_id_idx" ON "project_templates"("workspace_id");
