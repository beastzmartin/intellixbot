-- Attendance 3.0 Part 10: Advanced HRMS, Attendance, Leave & Payroll Deep Integration
-- Additive-only schema evolution (safe on live/historical employees, attendance, leave & payroll data)

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "overtime_category" TEXT,
  ADD COLUMN IF NOT EXISTS "weekday_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "weekend_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "holiday_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "night_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "night_work_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "leave_conflict_status" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "leave_conflict_summary" JSONB;

ALTER TABLE "leave_requests"
  ADD COLUMN IF NOT EXISTS "conflict_status" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "conflict_resolution_note" TEXT,
  ADD COLUMN IF NOT EXISTS "conflict_resolved_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "conflict_resolved_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "payroll_period_locked" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "retro_adjustment_id" TEXT;

ALTER TABLE "hrms_leave_policies"
  ADD COLUMN IF NOT EXISTS "comp_off_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "comp_off_expiry_days" INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS "comp_off_encashable" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "hrms_leave_ledgers"
  ADD COLUMN IF NOT EXISTS "attendance_record_id" TEXT,
  ADD COLUMN IF NOT EXISTS "workforce_request_id" TEXT,
  ADD COLUMN IF NOT EXISTS "remaining_days" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "expired_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "expired_by_id" TEXT;

CREATE INDEX IF NOT EXISTS "hrms_leave_ledgers_workspace_id_employee_id_entry_type_expi_idx"
  ON "hrms_leave_ledgers"("workspace_id", "employee_id", "entry_type", "expires_at");

ALTER TABLE "hrms_shift_definitions"
  ADD COLUMN IF NOT EXISTS "night_allowance_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "weekend_allowance_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "holiday_allowance_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "field_allowance_amount" DECIMAL(12,2) NOT NULL DEFAULT 0;

ALTER TABLE "hrms_workforce_requests"
  ADD COLUMN IF NOT EXISTS "approved_minutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "overtime_category" TEXT,
  ADD COLUMN IF NOT EXISTS "compensation_mode" TEXT NOT NULL DEFAULT 'PAY';

ALTER TABLE "hrms_payroll_settings"
  ADD COLUMN IF NOT EXISTS "overtime_pay_with_comp_off_allowed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "weekend_overtime_multiplier" DECIMAL(5,2) NOT NULL DEFAULT 2.0,
  ADD COLUMN IF NOT EXISTS "holiday_overtime_multiplier" DECIMAL(5,2) NOT NULL DEFAULT 2.5,
  ADD COLUMN IF NOT EXISTS "night_overtime_multiplier" DECIMAL(5,2) NOT NULL DEFAULT 1.75;

ALTER TABLE "hrms_payroll_retro_adjustments"
  ADD COLUMN IF NOT EXISTS "source_period_key" TEXT,
  ADD COLUMN IF NOT EXISTS "source_snapshot_id" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT,
  ADD COLUMN IF NOT EXISTS "delta_category" TEXT NOT NULL DEFAULT 'ATTENDANCE_CHANGE',
  ADD COLUMN IF NOT EXISTS "delta_breakdown" JSONB,
  ADD COLUMN IF NOT EXISTS "reversal_of_id" TEXT,
  ADD COLUMN IF NOT EXISTS "reversed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "reversed_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "reversal_reason" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "hrms_payroll_retro_adjustments_workspace_id_idempotency_key_key"
  ON "hrms_payroll_retro_adjustments"("workspace_id", "idempotency_key");

CREATE INDEX IF NOT EXISTS "hrms_payroll_retro_adjustments_workspace_id_source_period_key_idx"
  ON "hrms_payroll_retro_adjustments"("workspace_id", "source_period_key");

ALTER TABLE "hrms_attendance_periods"
  ADD COLUMN IF NOT EXISTS "readiness_score" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS "closing_checklist_json" JSONB,
  ADD COLUMN IF NOT EXISTS "blocker_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "warning_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "total_shift_allowance" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "total_overtime_pay_hours" DOUBLE PRECISION NOT NULL DEFAULT 0;

ALTER TABLE "hrms_attendance_period_snapshots"
  ADD COLUMN IF NOT EXISTS "lop_day_basis_applied" TEXT NOT NULL DEFAULT 'CALENDAR_DAYS',
  ADD COLUMN IF NOT EXISTS "late_deduction_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "weekday_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "weekend_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "holiday_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "night_overtime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "shift_allowance_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "night_allowance_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "weekend_allowance_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "holiday_allowance_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "field_allowance_amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "allowance_breakdown_json" JSONB;
