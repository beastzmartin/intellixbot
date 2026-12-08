-- Attendance 3.0 Part 07: Advanced Workforce Operations, Imports & Approval Center
-- Additive-only schema evolution (safe on live/historical attendance & HRMS data)

ALTER TABLE "hrms_workforce_requests"
  ADD COLUMN IF NOT EXISTS "before_snapshot" JSONB,
  ADD COLUMN IF NOT EXISTS "after_snapshot" JSONB,
  ADD COLUMN IF NOT EXISTS "snapshot_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "evidence_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "attachment_asset_id" TEXT,
  ADD COLUMN IF NOT EXISTS "dispute_category" TEXT,
  ADD COLUMN IF NOT EXISTS "sla_due_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "last_reminder_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "last_escalated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "escalation_count" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "hrms_workforce_requests_workspace_id_status_sla_due_at_idx"
  ON "hrms_workforce_requests"("workspace_id", "status", "sla_due_at");

CREATE TABLE IF NOT EXISTS "attendance_import_batches" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "file_hash" TEXT NOT NULL,
  "file_type" TEXT NOT NULL DEFAULT 'CSV',
  "status" TEXT NOT NULL DEFAULT 'PREVIEWED',
  "conflict_strategy" TEXT NOT NULL DEFAULT 'SUBMIT_CORRECTION',
  "total_rows" INTEGER NOT NULL DEFAULT 0,
  "valid_rows" INTEGER NOT NULL DEFAULT 0,
  "imported_rows" INTEGER NOT NULL DEFAULT 0,
  "skipped_rows" INTEGER NOT NULL DEFAULT 0,
  "error_rows" INTEGER NOT NULL DEFAULT 0,
  "conflict_rows" INTEGER NOT NULL DEFAULT 0,
  "locked_skipped_rows" INTEGER NOT NULL DEFAULT 0,
  "column_mapping" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "summary" JSONB,
  "row_results" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "approval_request_id" TEXT,
  "created_by_id" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_import_batches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_import_batches_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "attendance_import_batches_workspace_id_created_at_idx"
  ON "attendance_import_batches"("workspace_id", "created_at");
CREATE INDEX IF NOT EXISTS "attendance_import_batches_workspace_id_file_hash_idx"
  ON "attendance_import_batches"("workspace_id", "file_hash");
CREATE INDEX IF NOT EXISTS "attendance_import_batches_workspace_id_status_idx"
  ON "attendance_import_batches"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "attendance_import_batches_approval_request_id_idx"
  ON "attendance_import_batches"("approval_request_id");

CREATE TABLE IF NOT EXISTS "attendance_import_templates" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "file_type" TEXT NOT NULL DEFAULT 'BOTH',
  "column_mapping" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "conflict_strategy" TEXT NOT NULL DEFAULT 'SUBMIT_CORRECTION',
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "created_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_import_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_import_templates_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_import_templates_workspace_id_name_key"
  ON "attendance_import_templates"("workspace_id", "name");
CREATE INDEX IF NOT EXISTS "attendance_import_templates_workspace_id_is_default_idx"
  ON "attendance_import_templates"("workspace_id", "is_default");

CREATE TABLE IF NOT EXISTS "attendance_bulk_operation_jobs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "action_type" TEXT NOT NULL,
  "processing_mode" TEXT NOT NULL DEFAULT 'PARTIAL_SUCCESS',
  "idempotency_key" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PREVIEWED',
  "total_items" INTEGER NOT NULL DEFAULT 0,
  "processed_items" INTEGER NOT NULL DEFAULT 0,
  "succeeded_items" INTEGER NOT NULL DEFAULT 0,
  "failed_items" INTEGER NOT NULL DEFAULT 0,
  "skipped_locked_items" INTEGER NOT NULL DEFAULT 0,
  "reason" TEXT,
  "request_payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "result_summary" JSONB,
  "approval_request_id" TEXT,
  "created_by_id" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_bulk_operation_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_bulk_operation_jobs_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_bulk_operation_jobs_workspace_id_idempotency_key_key"
  ON "attendance_bulk_operation_jobs"("workspace_id", "idempotency_key");
CREATE INDEX IF NOT EXISTS "attendance_bulk_operation_jobs_workspace_id_created_at_idx"
  ON "attendance_bulk_operation_jobs"("workspace_id", "created_at");
CREATE INDEX IF NOT EXISTS "attendance_bulk_operation_jobs_workspace_id_status_idx"
  ON "attendance_bulk_operation_jobs"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "attendance_bulk_operation_jobs_approval_request_id_idx"
  ON "attendance_bulk_operation_jobs"("approval_request_id");

CREATE TABLE IF NOT EXISTS "attendance_adjustment_entries" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "attendance_record_id" TEXT,
  "date_key" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "category" TEXT,
  "before_snapshot" JSONB,
  "after_snapshot" JSONB,
  "delta_summary" JSONB,
  "reason" TEXT,
  "evidence_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "attachment_asset_id" TEXT,
  "policy_id" TEXT,
  "policy_version_number" INTEGER,
  "shift_id" TEXT,
  "shift_version" INTEGER,
  "workforce_request_id" TEXT,
  "approval_request_id" TEXT,
  "import_batch_id" TEXT,
  "bulk_job_id" TEXT,
  "retro_adjustment_id" TEXT,
  "reversal_of_id" TEXT,
  "actor_id" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_adjustment_entries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_adjustment_entries_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_adjustment_entries_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_adjustment_entries_attendance_record_id_fkey"
    FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "attendance_adjustment_entries_workspace_id_employee_id_date_key_idx"
  ON "attendance_adjustment_entries"("workspace_id", "employee_id", "date_key");
CREATE INDEX IF NOT EXISTS "attendance_adjustment_entries_workspace_id_created_at_idx"
  ON "attendance_adjustment_entries"("workspace_id", "created_at");
CREATE INDEX IF NOT EXISTS "attendance_adjustment_entries_attendance_record_id_idx"
  ON "attendance_adjustment_entries"("attendance_record_id");
CREATE INDEX IF NOT EXISTS "attendance_adjustment_entries_workforce_request_id_idx"
  ON "attendance_adjustment_entries"("workforce_request_id");
CREATE INDEX IF NOT EXISTS "attendance_adjustment_entries_import_batch_id_idx"
  ON "attendance_adjustment_entries"("import_batch_id");
CREATE INDEX IF NOT EXISTS "attendance_adjustment_entries_bulk_job_id_idx"
  ON "attendance_adjustment_entries"("bulk_job_id");
