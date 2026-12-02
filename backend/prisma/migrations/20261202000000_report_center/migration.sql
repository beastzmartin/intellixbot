-- CreateTable
CREATE TABLE "generated_reports" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "source_report_id" TEXT,
    "version_number" INTEGER NOT NULL DEFAULT 1,
    "template_id" TEXT,
    "name" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "report_type" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "config_version" INTEGER NOT NULL DEFAULT 1,
    "columns" JSONB NOT NULL DEFAULT '[]',
    "visibility" TEXT NOT NULL DEFAULT 'PRIVATE',
    "includes_private" BOOLEAN NOT NULL DEFAULT false,
    "audience" TEXT NOT NULL DEFAULT 'INTERNAL',
    "scope_level" TEXT NOT NULL DEFAULT 'OWN',
    "required_permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "audience_department_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "audience_project_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "format" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "stage" TEXT,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "record_count" INTEGER,
    "period_label" TEXT NOT NULL,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "notice" TEXT,
    "failure_code" TEXT,
    "failure_message" TEXT,
    "idempotency_key" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generated_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generated_report_rows" (
    "report_id" TEXT NOT NULL,
    "row_index" INTEGER NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "task_id" TEXT,
    "project_id" TEXT,
    "subject_user_id" TEXT,
    "data" JSONB NOT NULL,

    CONSTRAINT "generated_report_rows_pkey" PRIMARY KEY ("report_id","row_index")
);

-- CreateTable
CREATE TABLE "generated_report_files" (
    "id" TEXT NOT NULL,
    "report_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "provider_key" TEXT NOT NULL,
    "bucket_name" TEXT,
    "storage_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_report_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_generation_jobs" (
    "id" TEXT NOT NULL,
    "report_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "run_after" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" TEXT,
    "lock_token" TEXT,
    "locked_until" TIMESTAMP(3),
    "cancel_requested" BOOLEAN NOT NULL DEFAULT false,
    "last_error_code" TEXT,
    "last_error" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "report_generation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_access_grants" (
    "id" TEXT NOT NULL,
    "report_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT,
    "role_id" TEXT,
    "granted_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "report_access_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_user_states" (
    "report_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "is_favourite" BOOLEAN NOT NULL DEFAULT false,
    "last_opened_at" TIMESTAMP(3),

    CONSTRAINT "report_user_states_pkey" PRIMARY KEY ("report_id","user_id")
);

-- CreateTable
CREATE TABLE "report_templates" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'REPORT',
    "name" TEXT NOT NULL,
    "description" TEXT,
    "report_type" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'PERSONAL',
    "config" JSONB NOT NULL,
    "config_version" INTEGER NOT NULL DEFAULT 1,
    "favourited_by" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "last_used_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "report_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_center_settings" (
    "workspace_id" TEXT NOT NULL,
    "retention_days" INTEGER NOT NULL DEFAULT 30,
    "expiry_notice_days" INTEGER NOT NULL DEFAULT 3,
    "week_starts_on" INTEGER NOT NULL DEFAULT 1,
    "default_format" TEXT NOT NULL DEFAULT 'XLSX',
    "updated_by_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "report_center_settings_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateIndex
CREATE INDEX "generated_reports_workspace_id_created_by_id_created_at_idx" ON "generated_reports"("workspace_id", "created_by_id", "created_at");

-- CreateIndex
CREATE INDEX "generated_reports_workspace_id_status_created_at_idx" ON "generated_reports"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "generated_reports_workspace_id_visibility_idx" ON "generated_reports"("workspace_id", "visibility");

-- CreateIndex
CREATE INDEX "generated_reports_expires_at_idx" ON "generated_reports"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "generated_reports_id_workspace_id_key" ON "generated_reports"("id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "generated_reports_workspace_id_created_by_id_idempotency_ke_key" ON "generated_reports"("workspace_id", "created_by_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "generated_report_files_storage_key_key" ON "generated_report_files"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "generated_report_files_report_id_key" ON "generated_report_files"("report_id");

-- CreateIndex
CREATE UNIQUE INDEX "generated_report_files_report_id_workspace_id_key" ON "generated_report_files"("report_id", "workspace_id");

-- CreateIndex
CREATE INDEX "report_generation_jobs_status_run_after_idx" ON "report_generation_jobs"("status", "run_after");

-- CreateIndex
CREATE INDEX "report_generation_jobs_workspace_id_status_idx" ON "report_generation_jobs"("workspace_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "report_generation_jobs_report_id_key" ON "report_generation_jobs"("report_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_generation_jobs_report_id_workspace_id_key" ON "report_generation_jobs"("report_id", "workspace_id");

-- CreateIndex
CREATE INDEX "report_access_grants_report_id_revoked_at_idx" ON "report_access_grants"("report_id", "revoked_at");

-- CreateIndex
CREATE INDEX "report_access_grants_user_id_revoked_at_idx" ON "report_access_grants"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "report_user_states_workspace_id_user_id_last_opened_at_idx" ON "report_user_states"("workspace_id", "user_id", "last_opened_at");

-- CreateIndex
CREATE INDEX "report_templates_workspace_id_kind_scope_deleted_at_idx" ON "report_templates"("workspace_id", "kind", "scope", "deleted_at");

-- CreateIndex
CREATE INDEX "report_templates_owner_id_idx" ON "report_templates"("owner_id");

-- AddForeignKey
ALTER TABLE "generated_reports" ADD CONSTRAINT "generated_reports_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_reports" ADD CONSTRAINT "generated_reports_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_report_rows" ADD CONSTRAINT "generated_report_rows_report_id_workspace_id_fkey" FOREIGN KEY ("report_id", "workspace_id") REFERENCES "generated_reports"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_report_files" ADD CONSTRAINT "generated_report_files_report_id_workspace_id_fkey" FOREIGN KEY ("report_id", "workspace_id") REFERENCES "generated_reports"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_generation_jobs" ADD CONSTRAINT "report_generation_jobs_report_id_workspace_id_fkey" FOREIGN KEY ("report_id", "workspace_id") REFERENCES "generated_reports"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_access_grants" ADD CONSTRAINT "report_access_grants_report_id_workspace_id_fkey" FOREIGN KEY ("report_id", "workspace_id") REFERENCES "generated_reports"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_user_states" ADD CONSTRAINT "report_user_states_report_id_workspace_id_fkey" FOREIGN KEY ("report_id", "workspace_id") REFERENCES "generated_reports"("id", "workspace_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_templates" ADD CONSTRAINT "report_templates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_templates" ADD CONSTRAINT "report_templates_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_center_settings" ADD CONSTRAINT "report_center_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Invariants the database keeps even if application code is wrong
ALTER TABLE "generated_reports"
  ADD CONSTRAINT "generated_reports_private_stays_private" CHECK (NOT "includes_private" OR "visibility" = 'PRIVATE'),
  ADD CONSTRAINT "generated_reports_visibility_check" CHECK ("visibility" IN ('PRIVATE','RESTRICTED','WORKSPACE','DEPARTMENT','PROJECT')),
  ADD CONSTRAINT "generated_reports_status_check" CHECK ("status" IN ('QUEUED','PROCESSING','COMPLETED','FAILED','CANCELLED','EXPIRED')),
  ADD CONSTRAINT "generated_reports_progress_check" CHECK ("progress" BETWEEN 0 AND 100);
ALTER TABLE "report_access_grants"
  ADD CONSTRAINT "report_access_grants_one_target" CHECK (("user_id" IS NULL) <> ("role_id" IS NULL));
CREATE UNIQUE INDEX "report_access_grants_active_user" ON "report_access_grants" ("report_id", "user_id") WHERE "revoked_at" IS NULL AND "user_id" IS NOT NULL;
CREATE UNIQUE INDEX "report_access_grants_active_role" ON "report_access_grants" ("report_id", "role_id") WHERE "revoked_at" IS NULL AND "role_id" IS NOT NULL;
ALTER TABLE "report_center_settings"
  ADD CONSTRAINT "report_center_settings_bounds" CHECK ("retention_days" BETWEEN 1 AND 365 AND "expiry_notice_days" BETWEEN 0 AND 30 AND "week_starts_on" IN (0,1,6));
CREATE INDEX "generated_report_rows_task" ON "generated_report_rows" ("report_id", "task_id");

-- Reads used by reports on existing tables
CREATE INDEX IF NOT EXISTS "time_entries_workspace_id_started_at_idx" ON "time_entries" ("workspace_id", "started_at") WHERE "deleted_at" IS NULL;

-- Rollback (removes generated reports only; no existing table is changed):
--   DROP TABLE "report_center_settings","report_templates","report_user_states","report_access_grants",
--     "report_generation_jobs","generated_report_files","generated_report_rows","generated_reports";
--   DROP INDEX IF EXISTS "time_entries_workspace_id_started_at_idx";
