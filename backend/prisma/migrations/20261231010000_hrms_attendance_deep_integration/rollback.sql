-- Safe Rollback Script for 20261231010000_hrms_attendance_deep_integration
-- Preserves core attendance_records, leave_requests, hrms_shift_definitions, and hrms_payroll_runs rows.

DROP TABLE IF EXISTS "hrms_payroll_retro_adjustments";
DROP TABLE IF EXISTS "attendance_sessions";

ALTER TABLE "hrms_payroll_runs"
  DROP COLUMN IF EXISTS "unresolved_discrepancy_count",
  DROP COLUMN IF EXISTS "attendance_reconciled_by_id",
  DROP COLUMN IF EXISTS "attendance_reconciled_at",
  DROP COLUMN IF EXISTS "attendance_cutoff_at";

ALTER TABLE "hrms_shift_definitions"
  DROP COLUMN IF EXISTS "shift_allowance_mode",
  DROP COLUMN IF EXISTS "shift_allowance_amount";

DROP INDEX IF EXISTS "attendance_records_workspace_id_payroll_run_id_idx";
DROP INDEX IF EXISTS "attendance_records_workspace_id_discrepancy_status_idx";

ALTER TABLE "attendance_records"
  DROP COLUMN IF EXISTS "payroll_locked_at",
  DROP COLUMN IF EXISTS "payroll_run_id",
  DROP COLUMN IF EXISTS "calculation_meta",
  DROP COLUMN IF EXISTS "calculated_at",
  DROP COLUMN IF EXISTS "calculation_version",
  DROP COLUMN IF EXISTS "resolved_at",
  DROP COLUMN IF EXISTS "resolved_by_id",
  DROP COLUMN IF EXISTS "discrepancy_resolution_note",
  DROP COLUMN IF EXISTS "discrepancy_status",
  DROP COLUMN IF EXISTS "discrepancy_code",
  DROP COLUMN IF EXISTS "is_wfh",
  DROP COLUMN IF EXISTS "is_weekly_off",
  DROP COLUMN IF EXISTS "is_holiday",
  DROP COLUMN IF EXISTS "payable_units",
  DROP COLUMN IF EXISTS "unpaid_leave_minutes",
  DROP COLUMN IF EXISTS "paid_leave_minutes",
  DROP COLUMN IF EXISTS "break_minutes",
  DROP COLUMN IF EXISTS "raw_evidence",
  DROP COLUMN IF EXISTS "raw_source",
  DROP COLUMN IF EXISTS "raw_check_out_at",
  DROP COLUMN IF EXISTS "raw_check_in_at";
