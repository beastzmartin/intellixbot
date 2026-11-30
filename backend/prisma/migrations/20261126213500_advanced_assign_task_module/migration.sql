-- Additive, backward-compatible migration for Advanced Assign New Task Module
-- Safe to run on existing databases without data loss.

-- 1. User time display format preference
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "time_format" TEXT NOT NULL DEFAULT '12H';

-- 2. Task advanced attributes (Until Done, All-Day, Timezone, Milestone, Recurrence Series, Idempotency)
ALTER TABLE "tasks"
  ADD COLUMN IF NOT EXISTS "is_all_day" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "due_timezone" TEXT,
  ADD COLUMN IF NOT EXISTS "until_done" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "milestone_id" TEXT,
  ADD COLUMN IF NOT EXISTS "recurrence_series_id" TEXT,
  ADD COLUMN IF NOT EXISTS "recurrence_occurrence_index" INTEGER,
  ADD COLUMN IF NOT EXISTS "is_recurrence_occurrence" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tasks_milestone_id_fkey'
  ) THEN
    ALTER TABLE "tasks"
      ADD CONSTRAINT "tasks_milestone_id_fkey"
      FOREIGN KEY ("milestone_id") REFERENCES "milestones"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "tasks_workspace_id_idempotency_key_key"
  ON "tasks"("workspace_id", "idempotency_key");
CREATE INDEX IF NOT EXISTS "tasks_workspace_id_until_done_idx"
  ON "tasks"("workspace_id", "until_done");
CREATE INDEX IF NOT EXISTS "tasks_milestone_id_idx"
  ON "tasks"("milestone_id");
CREATE INDEX IF NOT EXISTS "tasks_recurrence_series_id_idx"
  ON "tasks"("recurrence_series_id");

-- 3. Multi-department assignments join table
CREATE TABLE IF NOT EXISTS "task_departments" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "department_id" TEXT NOT NULL,
  "assigned_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_departments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_departments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_departments_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "task_departments_task_id_department_id_key"
  ON "task_departments"("task_id", "department_id");
CREATE INDEX IF NOT EXISTS "task_departments_workspace_id_department_id_idx"
  ON "task_departments"("workspace_id", "department_id");
CREATE INDEX IF NOT EXISTS "task_departments_task_id_idx"
  ON "task_departments"("task_id");

-- 4. Recurrence rules enhancements & idempotent occurrences table
ALTER TABLE "recurrence_rules"
  ADD COLUMN IF NOT EXISTS "month_day_policy" TEXT NOT NULL DEFAULT 'CLAMP',
  ADD COLUMN IF NOT EXISTS "end_mode" TEXT NOT NULL DEFAULT 'NEVER',
  ADD COLUMN IF NOT EXISTS "template_snapshot" TEXT;

CREATE TABLE IF NOT EXISTS "task_occurrences" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "recurrence_rule_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "occurrence_index" INTEGER NOT NULL,
  "scheduled_for" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'GENERATED',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_occurrences_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_occurrences_recurrence_rule_id_fkey" FOREIGN KEY ("recurrence_rule_id") REFERENCES "recurrence_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_occurrences_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "task_occurrences_recurrence_rule_id_occurrence_index_key"
  ON "task_occurrences"("recurrence_rule_id", "occurrence_index");
CREATE INDEX IF NOT EXISTS "task_occurrences_workspace_id_scheduled_for_idx"
  ON "task_occurrences"("workspace_id", "scheduled_for");
CREATE INDEX IF NOT EXISTS "task_occurrences_task_id_idx"
  ON "task_occurrences"("task_id");

-- 5. Task reminders & delivery logs
ALTER TABLE "task_reminders"
  ADD COLUMN IF NOT EXISTS "is_relative" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "channels" TEXT NOT NULL DEFAULT 'IN_APP',
  ADD COLUMN IF NOT EXISTS "retry_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "max_retries" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS "next_retry_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "last_error" TEXT,
  ADD COLUMN IF NOT EXISTS "deduplication_key" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "task_reminders_deduplication_key_key"
  ON "task_reminders"("deduplication_key");

CREATE TABLE IF NOT EXISTS "reminder_delivery_logs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "reminder_id" TEXT NOT NULL,
  "task_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "attempt" INTEGER NOT NULL DEFAULT 1,
  "error_message" TEXT,
  "metadata" TEXT,
  "delivered_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reminder_delivery_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reminder_delivery_logs_reminder_id_fkey" FOREIGN KEY ("reminder_id") REFERENCES "task_reminders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "reminder_delivery_logs_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "reminder_delivery_logs_reminder_id_idx"
  ON "reminder_delivery_logs"("reminder_id");
CREATE INDEX IF NOT EXISTS "reminder_delivery_logs_task_id_created_at_idx"
  ON "reminder_delivery_logs"("task_id", "created_at");
CREATE INDEX IF NOT EXISTS "reminder_delivery_logs_workspace_id_created_at_idx"
  ON "reminder_delivery_logs"("workspace_id", "created_at");

-- 6. Task drafts table
CREATE TABLE IF NOT EXISTS "task_drafts" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "context_key" TEXT NOT NULL DEFAULT 'global',
  "title" TEXT,
  "draft_data" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_drafts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_drafts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_drafts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "task_drafts_workspace_id_user_id_context_key_key"
  ON "task_drafts"("workspace_id", "user_id", "context_key");
CREATE INDEX IF NOT EXISTS "task_drafts_user_id_updated_at_idx"
  ON "task_drafts"("user_id", "updated_at");

-- 7. Task attachments staged upload & checksum columns
ALTER TABLE "task_attachments"
  ALTER COLUMN "task_id" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "draft_id" TEXT,
  ADD COLUMN IF NOT EXISTS "storage_provider" TEXT NOT NULL DEFAULT 'LOCAL',
  ADD COLUMN IF NOT EXISTS "checksum" TEXT;

CREATE INDEX IF NOT EXISTS "task_attachments_workspace_id_status_idx"
  ON "task_attachments"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "task_attachments_draft_id_idx"
  ON "task_attachments"("draft_id");
