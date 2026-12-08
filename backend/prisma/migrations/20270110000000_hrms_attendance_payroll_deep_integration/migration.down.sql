-- Rollback for Attendance 3.0 Part 10 additive columns/indexes (destructive only to Part 10 columns)

ALTER TABLE "hrms_attendance_period_snapshots"
  DROP COLUMN IF EXISTS "allowance_breakdown_json",
  DROP COLUMN IF EXISTS "field_allowance_amount",
  DROP COLUMN IF EXISTS "holiday_allowance_amount",
  DROP COLUMN IF EXISTS "weekend_allowance_amount",
  DROP COLUMN IF EXISTS "night_allowance_amount",
  DROP COLUMN IF EXISTS "shift_allowance_amount",
  DROP COLUMN IF EXISTS "night_overtime_minutes",
  DROP COLUMN IF EXISTS "holiday_overtime_minutes",
  DROP COLUMN IF EXISTS "weekend_overtime_minutes",
  DROP COLUMN IF EXISTS "weekday_overtime_minutes",
  DROP COLUMN IF EXISTS "late_deduction_days",
  DROP COLUMN IF EXISTS "lop_day_basis_applied";

ALTER TABLE "hrms_attendance_periods"
  DROP COLUMN IF EXISTS "total_overtime_pay_hours",
  DROP COLUMN IF EXISTS "total_shift_allowance",
  DROP COLUMN IF EXISTS "warning_count",
  DROP COLUMN IF EXISTS "blocker_count",
  DROP COLUMN IF EXISTS "closing_checklist_json",
  DROP COLUMN IF EXISTS "readiness_score";

DROP INDEX IF EXISTS "hrms_payroll_retro_adjustments_workspace_id_source_period_key_idx";
DROP INDEX IF EXISTS "hrms_payroll_retro_adjustments_workspace_id_idempotency_key_key";

ALTER TABLE "hrms_payroll_retro_adjustments"
  DROP COLUMN IF EXISTS "reversal_reason",
  DROP COLUMN IF EXISTS "reversed_by_id",
  DROP COLUMN IF EXISTS "reversed_at",
  DROP COLUMN IF EXISTS "reversal_of_id",
  DROP COLUMN IF EXISTS "delta_breakdown",
  DROP COLUMN IF EXISTS "delta_category",
  DROP COLUMN IF EXISTS "idempotency_key",
  DROP COLUMN IF EXISTS "source_snapshot_id",
  DROP COLUMN IF EXISTS "source_period_key";

ALTER TABLE "hrms_payroll_settings"
  DROP COLUMN IF EXISTS "night_overtime_multiplier",
  DROP COLUMN IF EXISTS "holiday_overtime_multiplier",
  DROP COLUMN IF EXISTS "weekend_overtime_multiplier",
  DROP COLUMN IF EXISTS "overtime_pay_with_comp_off_allowed";

ALTER TABLE "hrms_workforce_requests"
  DROP COLUMN IF EXISTS "compensation_mode",
  DROP COLUMN IF EXISTS "overtime_category",
  DROP COLUMN IF EXISTS "approved_minutes";

ALTER TABLE "hrms_shift_definitions"
  DROP COLUMN IF EXISTS "field_allowance_amount",
  DROP COLUMN IF EXISTS "holiday_allowance_amount",
  DROP COLUMN IF EXISTS "weekend_allowance_amount",
  DROP COLUMN IF EXISTS "night_allowance_amount";

DROP INDEX IF EXISTS "hrms_leave_ledgers_workspace_id_employee_id_entry_type_expi_idx";

ALTER TABLE "hrms_leave_ledgers"
  DROP COLUMN IF EXISTS "expired_by_id",
  DROP COLUMN IF EXISTS "expired_at",
  DROP COLUMN IF EXISTS "remaining_days",
  DROP COLUMN IF EXISTS "workforce_request_id",
  DROP COLUMN IF EXISTS "attendance_record_id";

ALTER TABLE "hrms_leave_policies"
  DROP COLUMN IF EXISTS "comp_off_encashable",
  DROP COLUMN IF EXISTS "comp_off_expiry_days",
  DROP COLUMN IF EXISTS "comp_off_enabled";

ALTER TABLE "leave_requests"
  DROP COLUMN IF EXISTS "retro_adjustment_id",
  DROP COLUMN IF EXISTS "payroll_period_locked",
  DROP COLUMN IF EXISTS "conflict_resolved_at",
  DROP COLUMN IF EXISTS "conflict_resolved_by_id",
  DROP COLUMN IF EXISTS "conflict_resolution_note",
  DROP COLUMN IF EXISTS "conflict_status";

ALTER TABLE "attendance_records"
  DROP COLUMN IF EXISTS "leave_conflict_summary",
  DROP COLUMN IF EXISTS "leave_conflict_status",
  DROP COLUMN IF EXISTS "night_work_minutes",
  DROP COLUMN IF EXISTS "night_overtime_minutes",
  DROP COLUMN IF EXISTS "holiday_overtime_minutes",
  DROP COLUMN IF EXISTS "weekend_overtime_minutes",
  DROP COLUMN IF EXISTS "weekday_overtime_minutes",
  DROP COLUMN IF EXISTS "overtime_category";
