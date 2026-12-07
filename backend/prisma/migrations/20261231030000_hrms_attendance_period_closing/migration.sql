-- AlterTable attendance_records
ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "is_on_duty" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "raw_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "approved_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "locked_period_id" TEXT,
  ADD COLUMN IF NOT EXISTS "period_locked_at" TIMESTAMP(3);

-- AlterTable hrms_payroll_runs
ALTER TABLE "hrms_payroll_runs"
  ADD COLUMN IF NOT EXISTS "attendance_period_id" TEXT,
  ADD COLUMN IF NOT EXISTS "attendance_period_version" INTEGER,
  ADD COLUMN IF NOT EXISTS "attendance_snapshot_hash" TEXT;

-- CreateTable hrms_attendance_periods
CREATE TABLE IF NOT EXISTS "hrms_attendance_periods" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "period_key" TEXT NOT NULL,
  "period_start" TIMESTAMP(3) NOT NULL,
  "period_end" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "employee_count" INTEGER NOT NULL DEFAULT 0,
  "open_discrepancy_count" INTEGER NOT NULL DEFAULT 0,
  "pending_leave_count" INTEGER NOT NULL DEFAULT 0,
  "pending_workforce_request_count" INTEGER NOT NULL DEFAULT 0,
  "summary_json" JSONB,
  "snapshot_hash" TEXT,
  "approval_request_id" TEXT,
  "prepared_by_id" TEXT,
  "prepared_at" TIMESTAMP(3),
  "submitted_by_id" TEXT,
  "submitted_at" TIMESTAMP(3),
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "locked_by_id" TEXT,
  "locked_at" TIMESTAMP(3),
  "reopened_by_id" TEXT,
  "reopened_at" TIMESTAMP(3),
  "reopen_reason" TEXT,
  "reopen_count" INTEGER NOT NULL DEFAULT 0,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "hrms_attendance_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable hrms_attendance_period_snapshots
CREATE TABLE IF NOT EXISTS "hrms_attendance_period_snapshots" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "period_id" TEXT NOT NULL,
  "period_key" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "employee_id" TEXT NOT NULL,
  "employee_code" TEXT NOT NULL,
  "department_id" TEXT,
  "branch_id" TEXT,
  "calendar_days" INTEGER NOT NULL DEFAULT 30,
  "scheduled_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "present_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "half_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "wfh_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "on_duty_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "paid_leave_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "unpaid_leave_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "holiday_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "weekly_off_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "comp_off_days_earned" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "absent_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "lop_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "payable_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "approved_adjustment_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "expected_minutes" INTEGER NOT NULL DEFAULT 0,
  "total_work_minutes" INTEGER NOT NULL DEFAULT 0,
  "paid_break_minutes" INTEGER NOT NULL DEFAULT 0,
  "unpaid_break_minutes" INTEGER NOT NULL DEFAULT 0,
  "raw_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  "approved_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  "undertime_minutes" INTEGER NOT NULL DEFAULT 0,
  "late_minutes" INTEGER NOT NULL DEFAULT 0,
  "early_departure_minutes" INTEGER NOT NULL DEFAULT 0,
  "discrepancy_count" INTEGER NOT NULL DEFAULT 0,
  "regularized_count" INTEGER NOT NULL DEFAULT 0,
  "breakdown_json" JSONB,
  "row_hash" TEXT NOT NULL,
  "is_locked" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "hrms_attendance_period_snapshots_pkey" PRIMARY KEY ("id")
);

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS "hrms_attendance_periods_workspace_id_period_key_key"
  ON "hrms_attendance_periods"("workspace_id", "period_key");

CREATE INDEX IF NOT EXISTS "hrms_attendance_periods_workspace_id_status_idx"
  ON "hrms_attendance_periods"("workspace_id", "status");

CREATE INDEX IF NOT EXISTS "hrms_attendance_periods_approval_request_id_idx"
  ON "hrms_attendance_periods"("approval_request_id");

CREATE UNIQUE INDEX IF NOT EXISTS "hrms_attendance_period_snapshots_period_id_version_employee_key"
  ON "hrms_attendance_period_snapshots"("period_id", "version", "employee_id");

CREATE INDEX IF NOT EXISTS "hrms_attendance_period_snapshots_workspace_id_period_key_emp_idx"
  ON "hrms_attendance_period_snapshots"("workspace_id", "period_key", "employee_id");

-- Foreign keys (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hrms_attendance_periods_workspace_id_fkey') THEN
    ALTER TABLE "hrms_attendance_periods"
      ADD CONSTRAINT "hrms_attendance_periods_workspace_id_fkey"
      FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hrms_attendance_period_snapshots_workspace_id_fkey') THEN
    ALTER TABLE "hrms_attendance_period_snapshots"
      ADD CONSTRAINT "hrms_attendance_period_snapshots_workspace_id_fkey"
      FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hrms_attendance_period_snapshots_period_id_fkey') THEN
    ALTER TABLE "hrms_attendance_period_snapshots"
      ADD CONSTRAINT "hrms_attendance_period_snapshots_period_id_fkey"
      FOREIGN KEY ("period_id") REFERENCES "hrms_attendance_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hrms_attendance_period_snapshots_employee_id_fkey') THEN
    ALTER TABLE "hrms_attendance_period_snapshots"
      ADD CONSTRAINT "hrms_attendance_period_snapshots_employee_id_fkey"
      FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hrms_payroll_runs_attendance_period_id_fkey') THEN
    ALTER TABLE "hrms_payroll_runs"
      ADD CONSTRAINT "hrms_payroll_runs_attendance_period_id_fkey"
      FOREIGN KEY ("attendance_period_id") REFERENCES "hrms_attendance_periods"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
