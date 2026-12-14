-- Rollback for 20270124000000_phx028_decimal_attendance_leave_snapshots
-- Restores DOUBLE PRECISION columns non-destructively if emergency downgrade is required.

ALTER TABLE "hrms_attendance_period_snapshots"
  ALTER COLUMN "scheduled_days" DROP DEFAULT,
  ALTER COLUMN "present_days" DROP DEFAULT,
  ALTER COLUMN "half_days" DROP DEFAULT,
  ALTER COLUMN "wfh_days" DROP DEFAULT,
  ALTER COLUMN "on_duty_days" DROP DEFAULT,
  ALTER COLUMN "paid_leave_days" DROP DEFAULT,
  ALTER COLUMN "unpaid_leave_days" DROP DEFAULT,
  ALTER COLUMN "holiday_days" DROP DEFAULT,
  ALTER COLUMN "weekly_off_days" DROP DEFAULT,
  ALTER COLUMN "comp_off_days_earned" DROP DEFAULT,
  ALTER COLUMN "absent_days" DROP DEFAULT,
  ALTER COLUMN "lop_days" DROP DEFAULT,
  ALTER COLUMN "payable_days" DROP DEFAULT,
  ALTER COLUMN "approved_adjustment_days" DROP DEFAULT,
  ALTER COLUMN "late_deduction_days" DROP DEFAULT,
  ALTER COLUMN "shift_allowance_amount" DROP DEFAULT,
  ALTER COLUMN "night_allowance_amount" DROP DEFAULT,
  ALTER COLUMN "weekend_allowance_amount" DROP DEFAULT,
  ALTER COLUMN "holiday_allowance_amount" DROP DEFAULT,
  ALTER COLUMN "field_allowance_amount" DROP DEFAULT;
ALTER TABLE "hrms_attendance_period_snapshots"
  ALTER COLUMN "scheduled_days" TYPE DOUBLE PRECISION USING "scheduled_days"::double precision,
  ALTER COLUMN "present_days" TYPE DOUBLE PRECISION USING "present_days"::double precision,
  ALTER COLUMN "half_days" TYPE DOUBLE PRECISION USING "half_days"::double precision,
  ALTER COLUMN "wfh_days" TYPE DOUBLE PRECISION USING "wfh_days"::double precision,
  ALTER COLUMN "on_duty_days" TYPE DOUBLE PRECISION USING "on_duty_days"::double precision,
  ALTER COLUMN "paid_leave_days" TYPE DOUBLE PRECISION USING "paid_leave_days"::double precision,
  ALTER COLUMN "unpaid_leave_days" TYPE DOUBLE PRECISION USING "unpaid_leave_days"::double precision,
  ALTER COLUMN "holiday_days" TYPE DOUBLE PRECISION USING "holiday_days"::double precision,
  ALTER COLUMN "weekly_off_days" TYPE DOUBLE PRECISION USING "weekly_off_days"::double precision,
  ALTER COLUMN "comp_off_days_earned" TYPE DOUBLE PRECISION USING "comp_off_days_earned"::double precision,
  ALTER COLUMN "absent_days" TYPE DOUBLE PRECISION USING "absent_days"::double precision,
  ALTER COLUMN "lop_days" TYPE DOUBLE PRECISION USING "lop_days"::double precision,
  ALTER COLUMN "payable_days" TYPE DOUBLE PRECISION USING "payable_days"::double precision,
  ALTER COLUMN "approved_adjustment_days" TYPE DOUBLE PRECISION USING "approved_adjustment_days"::double precision,
  ALTER COLUMN "late_deduction_days" TYPE DOUBLE PRECISION USING "late_deduction_days"::double precision,
  ALTER COLUMN "shift_allowance_amount" TYPE DOUBLE PRECISION USING "shift_allowance_amount"::double precision,
  ALTER COLUMN "night_allowance_amount" TYPE DOUBLE PRECISION USING "night_allowance_amount"::double precision,
  ALTER COLUMN "weekend_allowance_amount" TYPE DOUBLE PRECISION USING "weekend_allowance_amount"::double precision,
  ALTER COLUMN "holiday_allowance_amount" TYPE DOUBLE PRECISION USING "holiday_allowance_amount"::double precision,
  ALTER COLUMN "field_allowance_amount" TYPE DOUBLE PRECISION USING "field_allowance_amount"::double precision;
ALTER TABLE "hrms_attendance_period_snapshots"
  ALTER COLUMN "scheduled_days" SET DEFAULT 0,
  ALTER COLUMN "present_days" SET DEFAULT 0,
  ALTER COLUMN "half_days" SET DEFAULT 0,
  ALTER COLUMN "wfh_days" SET DEFAULT 0,
  ALTER COLUMN "on_duty_days" SET DEFAULT 0,
  ALTER COLUMN "paid_leave_days" SET DEFAULT 0,
  ALTER COLUMN "unpaid_leave_days" SET DEFAULT 0,
  ALTER COLUMN "holiday_days" SET DEFAULT 0,
  ALTER COLUMN "weekly_off_days" SET DEFAULT 0,
  ALTER COLUMN "comp_off_days_earned" SET DEFAULT 0,
  ALTER COLUMN "absent_days" SET DEFAULT 0,
  ALTER COLUMN "lop_days" SET DEFAULT 0,
  ALTER COLUMN "payable_days" SET DEFAULT 0,
  ALTER COLUMN "approved_adjustment_days" SET DEFAULT 0,
  ALTER COLUMN "late_deduction_days" SET DEFAULT 0,
  ALTER COLUMN "shift_allowance_amount" SET DEFAULT 0,
  ALTER COLUMN "night_allowance_amount" SET DEFAULT 0,
  ALTER COLUMN "weekend_allowance_amount" SET DEFAULT 0,
  ALTER COLUMN "holiday_allowance_amount" SET DEFAULT 0,
  ALTER COLUMN "field_allowance_amount" SET DEFAULT 0;

ALTER TABLE "hrms_attendance_periods"
  ALTER COLUMN "total_shift_allowance" DROP DEFAULT,
  ALTER COLUMN "total_overtime_pay_hours" DROP DEFAULT;
ALTER TABLE "hrms_attendance_periods"
  ALTER COLUMN "total_shift_allowance" TYPE DOUBLE PRECISION USING "total_shift_allowance"::double precision,
  ALTER COLUMN "total_overtime_pay_hours" TYPE DOUBLE PRECISION USING "total_overtime_pay_hours"::double precision;
ALTER TABLE "hrms_attendance_periods"
  ALTER COLUMN "total_shift_allowance" SET DEFAULT 0,
  ALTER COLUMN "total_overtime_pay_hours" SET DEFAULT 0;

ALTER TABLE "hrms_payroll_retro_adjustments"
  ALTER COLUMN "delta_payable_days" DROP DEFAULT,
  ALTER COLUMN "delta_lop_days" DROP DEFAULT,
  ALTER COLUMN "delta_overtime_hours" DROP DEFAULT;
ALTER TABLE "hrms_payroll_retro_adjustments"
  ALTER COLUMN "delta_payable_days" TYPE DOUBLE PRECISION USING "delta_payable_days"::double precision,
  ALTER COLUMN "delta_lop_days" TYPE DOUBLE PRECISION USING "delta_lop_days"::double precision,
  ALTER COLUMN "delta_overtime_hours" TYPE DOUBLE PRECISION USING "delta_overtime_hours"::double precision;
ALTER TABLE "hrms_payroll_retro_adjustments"
  ALTER COLUMN "delta_payable_days" SET DEFAULT 0,
  ALTER COLUMN "delta_lop_days" SET DEFAULT 0,
  ALTER COLUMN "delta_overtime_hours" SET DEFAULT 0;

ALTER TABLE "hrms_workforce_requests" ALTER COLUMN "comp_off_days" DROP DEFAULT;
ALTER TABLE "hrms_workforce_requests" ALTER COLUMN "comp_off_days" TYPE DOUBLE PRECISION USING "comp_off_days"::double precision;
ALTER TABLE "hrms_workforce_requests" ALTER COLUMN "comp_off_days" SET DEFAULT 0;

ALTER TABLE "hrms_leave_ledgers"
  ALTER COLUMN "delta_days" TYPE DOUBLE PRECISION USING "delta_days"::double precision,
  ALTER COLUMN "balance_after" TYPE DOUBLE PRECISION USING "balance_after"::double precision,
  ALTER COLUMN "remaining_days" TYPE DOUBLE PRECISION USING "remaining_days"::double precision;

ALTER TABLE "hrms_leave_balances"
  ALTER COLUMN "allocated" DROP DEFAULT,
  ALTER COLUMN "accrued" DROP DEFAULT,
  ALTER COLUMN "carried_forward" DROP DEFAULT,
  ALTER COLUMN "adjusted" DROP DEFAULT,
  ALTER COLUMN "encashed" DROP DEFAULT,
  ALTER COLUMN "used" DROP DEFAULT,
  ALTER COLUMN "pending" DROP DEFAULT,
  ALTER COLUMN "expired" DROP DEFAULT;
ALTER TABLE "hrms_leave_balances"
  ALTER COLUMN "allocated" TYPE DOUBLE PRECISION USING "allocated"::double precision,
  ALTER COLUMN "accrued" TYPE DOUBLE PRECISION USING "accrued"::double precision,
  ALTER COLUMN "carried_forward" TYPE DOUBLE PRECISION USING "carried_forward"::double precision,
  ALTER COLUMN "adjusted" TYPE DOUBLE PRECISION USING "adjusted"::double precision,
  ALTER COLUMN "encashed" TYPE DOUBLE PRECISION USING "encashed"::double precision,
  ALTER COLUMN "used" TYPE DOUBLE PRECISION USING "used"::double precision,
  ALTER COLUMN "pending" TYPE DOUBLE PRECISION USING "pending"::double precision,
  ALTER COLUMN "expired" TYPE DOUBLE PRECISION USING "expired"::double precision;
ALTER TABLE "hrms_leave_balances"
  ALTER COLUMN "allocated" SET DEFAULT 0,
  ALTER COLUMN "accrued" SET DEFAULT 0,
  ALTER COLUMN "carried_forward" SET DEFAULT 0,
  ALTER COLUMN "adjusted" SET DEFAULT 0,
  ALTER COLUMN "encashed" SET DEFAULT 0,
  ALTER COLUMN "used" SET DEFAULT 0,
  ALTER COLUMN "pending" SET DEFAULT 0,
  ALTER COLUMN "expired" SET DEFAULT 0;

ALTER TABLE "hrms_leave_policies"
  ALTER COLUMN "annual_quota_days" DROP DEFAULT,
  ALTER COLUMN "max_carry_forward_days" DROP DEFAULT,
  ALTER COLUMN "max_encashment_days" DROP DEFAULT;
ALTER TABLE "hrms_leave_policies"
  ALTER COLUMN "annual_quota_days" TYPE DOUBLE PRECISION USING "annual_quota_days"::double precision,
  ALTER COLUMN "max_carry_forward_days" TYPE DOUBLE PRECISION USING "max_carry_forward_days"::double precision,
  ALTER COLUMN "max_encashment_days" TYPE DOUBLE PRECISION USING "max_encashment_days"::double precision,
  ALTER COLUMN "max_consecutive_days" TYPE DOUBLE PRECISION USING "max_consecutive_days"::double precision;
ALTER TABLE "hrms_leave_policies"
  ALTER COLUMN "annual_quota_days" SET DEFAULT 12,
  ALTER COLUMN "max_carry_forward_days" SET DEFAULT 5,
  ALTER COLUMN "max_encashment_days" SET DEFAULT 0;

ALTER TABLE "hrms_leave_types" ALTER COLUMN "max_negative_balance" DROP DEFAULT;
ALTER TABLE "hrms_leave_types"
  ALTER COLUMN "document_required_after_days" TYPE DOUBLE PRECISION USING "document_required_after_days"::double precision,
  ALTER COLUMN "max_negative_balance" TYPE DOUBLE PRECISION USING "max_negative_balance"::double precision;
ALTER TABLE "hrms_leave_types" ALTER COLUMN "max_negative_balance" SET DEFAULT 0;

ALTER TABLE "leave_requests"
  ALTER COLUMN "total_days" DROP DEFAULT,
  ALTER COLUMN "working_days_count" DROP DEFAULT,
  ALTER COLUMN "sandwich_days_count" DROP DEFAULT,
  ALTER COLUMN "holiday_days_count" DROP DEFAULT,
  ALTER COLUMN "weekly_off_days_count" DROP DEFAULT;
ALTER TABLE "leave_requests"
  ALTER COLUMN "total_hours" TYPE DOUBLE PRECISION USING "total_hours"::double precision,
  ALTER COLUMN "total_days" TYPE DOUBLE PRECISION USING "total_days"::double precision,
  ALTER COLUMN "working_days_count" TYPE DOUBLE PRECISION USING "working_days_count"::double precision,
  ALTER COLUMN "sandwich_days_count" TYPE DOUBLE PRECISION USING "sandwich_days_count"::double precision,
  ALTER COLUMN "holiday_days_count" TYPE DOUBLE PRECISION USING "holiday_days_count"::double precision,
  ALTER COLUMN "weekly_off_days_count" TYPE DOUBLE PRECISION USING "weekly_off_days_count"::double precision;
ALTER TABLE "leave_requests"
  ALTER COLUMN "total_days" SET DEFAULT 1,
  ALTER COLUMN "working_days_count" SET DEFAULT 1,
  ALTER COLUMN "sandwich_days_count" SET DEFAULT 0,
  ALTER COLUMN "holiday_days_count" SET DEFAULT 0,
  ALTER COLUMN "weekly_off_days_count" SET DEFAULT 0;

ALTER TABLE "attendance_monthly_summaries"
  ALTER COLUMN "payable_units" TYPE DOUBLE PRECISION USING "payable_units"::double precision;

ALTER TABLE "attendance_records" ALTER COLUMN "payable_units" DROP DEFAULT;
ALTER TABLE "attendance_records"
  ALTER COLUMN "payable_units" TYPE DOUBLE PRECISION USING "payable_units"::double precision;
ALTER TABLE "attendance_records" ALTER COLUMN "payable_units" SET DEFAULT 1;
