-- Deep Integration: Existing Attendance Module with HRMS
-- Backward-compatible additive migration preserving all existing Attendance, Leave, Shift, and Payroll records.

-- 1. Extend attendance_records with raw immutable evidence vs calculated outcomes, discrepancies, and payroll lock
ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "raw_check_in_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "raw_check_out_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "raw_source" TEXT,
  ADD COLUMN IF NOT EXISTS "raw_evidence" JSONB,
  ADD COLUMN IF NOT EXISTS "break_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "paid_leave_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "unpaid_leave_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "payable_units" DOUBLE PRECISION NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "is_holiday" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "is_weekly_off" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "is_wfh" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "discrepancy_code" TEXT,
  ADD COLUMN IF NOT EXISTS "discrepancy_status" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "discrepancy_resolution_note" TEXT,
  ADD COLUMN IF NOT EXISTS "resolved_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "resolved_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "calculation_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "calculated_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "calculation_meta" JSONB,
  ADD COLUMN IF NOT EXISTS "payroll_run_id" TEXT,
  ADD COLUMN IF NOT EXISTS "payroll_locked_at" TIMESTAMPTZ;

-- Backfill raw punch evidence & payable units from existing rows safely
UPDATE "attendance_records"
SET
  "raw_check_in_at" = COALESCE("raw_check_in_at", "check_in_at"),
  "raw_check_out_at" = COALESCE("raw_check_out_at", "check_out_at"),
  "raw_source" = COALESCE("raw_source", "source"),
  "payable_units" = CASE
    WHEN "status" = 'ABSENT' THEN 0
    WHEN "status" = 'HALF_DAY' THEN 0.5
    ELSE 1
  END,
  "is_holiday" = CASE WHEN "status" = 'HOLIDAY' THEN true ELSE "is_holiday" END,
  "is_weekly_off" = CASE WHEN "status" = 'WEEKLY_OFF' THEN true ELSE "is_weekly_off" END,
  "is_wfh" = CASE WHEN "work_mode" = 'REMOTE' OR "status" = 'REMOTE' THEN true ELSE "is_wfh" END,
  "calculated_at" = COALESCE("calculated_at", "updated_at")
WHERE "calculated_at" IS NULL;

-- Backfill employee_id on any legacy attendance_records or leave_requests if missing or mismatched is prevented by NOT NULL,
-- ensure attendance_records status normalization for remote/holiday/weekly off stays intact.
CREATE INDEX IF NOT EXISTS "attendance_records_workspace_id_discrepancy_status_idx"
  ON "attendance_records"("workspace_id", "discrepancy_status");
CREATE INDEX IF NOT EXISTS "attendance_records_workspace_id_payroll_run_id_idx"
  ON "attendance_records"("workspace_id", "payroll_run_id");

-- 2. Create attendance_sessions table
CREATE TABLE IF NOT EXISTS "attendance_sessions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "attendance_record_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "user_id" TEXT,
  "session_type" TEXT NOT NULL DEFAULT 'WORK',
  "started_at" TIMESTAMPTZ NOT NULL,
  "ended_at" TIMESTAMPTZ,
  "duration_minutes" INTEGER NOT NULL DEFAULT 0,
  "work_mode" TEXT NOT NULL DEFAULT 'ON_SITE',
  "source" TEXT NOT NULL DEFAULT 'TRACKER',
  "location_stamp_id" TEXT,
  "geofence_status" TEXT,
  "distance_meters" DOUBLE PRECISION,
  "location_flags" TEXT,
  "notes" TEXT,
  "is_manual" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_sessions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_sessions_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_sessions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "attendance_sessions_workspace_id_attendance_record_id_idx"
  ON "attendance_sessions"("workspace_id", "attendance_record_id");
CREATE INDEX IF NOT EXISTS "attendance_sessions_employee_id_started_at_idx"
  ON "attendance_sessions"("employee_id", "started_at");

-- 3. Extend hrms_shift_definitions with shift allowance rules
ALTER TABLE "hrms_shift_definitions"
  ADD COLUMN IF NOT EXISTS "shift_allowance_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "shift_allowance_mode" TEXT NOT NULL DEFAULT 'NONE';

-- 4. Extend hrms_payroll_runs with attendance reconciliation & cutoff metadata
ALTER TABLE "hrms_payroll_runs"
  ADD COLUMN IF NOT EXISTS "attendance_cutoff_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "attendance_reconciled_at" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "attendance_reconciled_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "unresolved_discrepancy_count" INTEGER NOT NULL DEFAULT 0;

-- 5. Create hrms_payroll_retro_adjustments for post-finalization attendance corrections
CREATE TABLE IF NOT EXISTS "hrms_payroll_retro_adjustments" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "source_attendance_record_id" TEXT,
  "source_request_id" TEXT,
  "source_run_id" TEXT,
  "target_period_key" TEXT NOT NULL,
  "delta_payable_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "delta_lop_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "delta_overtime_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "delta_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
  "applied_run_id" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMPTZ,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_payroll_retro_adjustments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_payroll_retro_adjustments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_payroll_retro_adjustments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_payroll_retro_adjustments_applied_run_id_fkey" FOREIGN KEY ("applied_run_id") REFERENCES "hrms_payroll_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hrms_payroll_retro_adjustments_workspace_id_status_idx"
  ON "hrms_payroll_retro_adjustments"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "hrms_payroll_retro_adjustments_workspace_id_employee_id_target_period_key_idx"
  ON "hrms_payroll_retro_adjustments"("workspace_id", "employee_id", "target_period_key");
CREATE INDEX IF NOT EXISTS "hrms_payroll_retro_adjustments_applied_run_id_idx"
  ON "hrms_payroll_retro_adjustments"("applied_run_id");
