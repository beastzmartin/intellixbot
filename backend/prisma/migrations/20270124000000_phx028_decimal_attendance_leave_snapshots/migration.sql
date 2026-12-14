-- PHX-028 (Decimal Attendance Facet): Convert attendance, monthly summary, leave,
-- attendance period snapshot, and retro adjustment Float (DOUBLE PRECISION) columns
-- to fixed-precision NUMERIC(p, s) without deleting or truncating any existing data.
-- Non-finite IEEE-754 anomalies (NaN/Infinity) are safely coerced to 0; valid rows are
-- rounded HALF_UP semantics via PostgreSQL ROUND(col::numeric, scale).
-- Location coordinates/accuracy/distance columns (Section 09) are intentionally excluded.
-- Rollback: prisma/rollbacks/20270124000000_phx028_decimal_attendance_leave_snapshots.down.sql

-- 1. attendance_records
ALTER TABLE "attendance_records" ALTER COLUMN "payable_units" DROP DEFAULT;
ALTER TABLE "attendance_records"
  ALTER COLUMN "payable_units" TYPE DECIMAL(8,4)
  USING (CASE WHEN "payable_units"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("payable_units"::numeric, 4) END);
ALTER TABLE "attendance_records" ALTER COLUMN "payable_units" SET DEFAULT 1;

-- 2. attendance_monthly_summaries
ALTER TABLE "attendance_monthly_summaries"
  ALTER COLUMN "payable_units" TYPE DECIMAL(10,4)
  USING (CASE WHEN "payable_units"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("payable_units"::numeric, 4) END);

-- 3. leave_requests
ALTER TABLE "leave_requests"
  ALTER COLUMN "total_days" DROP DEFAULT,
  ALTER COLUMN "working_days_count" DROP DEFAULT,
  ALTER COLUMN "sandwich_days_count" DROP DEFAULT,
  ALTER COLUMN "holiday_days_count" DROP DEFAULT,
  ALTER COLUMN "weekly_off_days_count" DROP DEFAULT;
ALTER TABLE "leave_requests"
  ALTER COLUMN "total_hours" TYPE DECIMAL(8,2)
  USING (CASE WHEN "total_hours" IS NULL THEN NULL WHEN "total_hours"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("total_hours"::numeric, 2) END),
  ALTER COLUMN "total_days" TYPE DECIMAL(10,4)
  USING (CASE WHEN "total_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("total_days"::numeric, 4) END),
  ALTER COLUMN "working_days_count" TYPE DECIMAL(10,4)
  USING (CASE WHEN "working_days_count"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("working_days_count"::numeric, 4) END),
  ALTER COLUMN "sandwich_days_count" TYPE DECIMAL(10,4)
  USING (CASE WHEN "sandwich_days_count"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("sandwich_days_count"::numeric, 4) END),
  ALTER COLUMN "holiday_days_count" TYPE DECIMAL(10,4)
  USING (CASE WHEN "holiday_days_count"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("holiday_days_count"::numeric, 4) END),
  ALTER COLUMN "weekly_off_days_count" TYPE DECIMAL(10,4)
  USING (CASE WHEN "weekly_off_days_count"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("weekly_off_days_count"::numeric, 4) END);
ALTER TABLE "leave_requests"
  ALTER COLUMN "total_days" SET DEFAULT 1,
  ALTER COLUMN "working_days_count" SET DEFAULT 1,
  ALTER COLUMN "sandwich_days_count" SET DEFAULT 0,
  ALTER COLUMN "holiday_days_count" SET DEFAULT 0,
  ALTER COLUMN "weekly_off_days_count" SET DEFAULT 0;

-- 4. hrms_leave_types
ALTER TABLE "hrms_leave_types" ALTER COLUMN "max_negative_balance" DROP DEFAULT;
ALTER TABLE "hrms_leave_types"
  ALTER COLUMN "document_required_after_days" TYPE DECIMAL(10,4)
  USING (CASE WHEN "document_required_after_days" IS NULL THEN NULL WHEN "document_required_after_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("document_required_after_days"::numeric, 4) END),
  ALTER COLUMN "max_negative_balance" TYPE DECIMAL(10,4)
  USING (CASE WHEN "max_negative_balance"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("max_negative_balance"::numeric, 4) END);
ALTER TABLE "hrms_leave_types" ALTER COLUMN "max_negative_balance" SET DEFAULT 0;

-- 5. hrms_leave_policies
ALTER TABLE "hrms_leave_policies"
  ALTER COLUMN "annual_quota_days" DROP DEFAULT,
  ALTER COLUMN "max_carry_forward_days" DROP DEFAULT,
  ALTER COLUMN "max_encashment_days" DROP DEFAULT;
ALTER TABLE "hrms_leave_policies"
  ALTER COLUMN "annual_quota_days" TYPE DECIMAL(10,4)
  USING (CASE WHEN "annual_quota_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("annual_quota_days"::numeric, 4) END),
  ALTER COLUMN "max_carry_forward_days" TYPE DECIMAL(10,4)
  USING (CASE WHEN "max_carry_forward_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("max_carry_forward_days"::numeric, 4) END),
  ALTER COLUMN "max_encashment_days" TYPE DECIMAL(10,4)
  USING (CASE WHEN "max_encashment_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("max_encashment_days"::numeric, 4) END),
  ALTER COLUMN "max_consecutive_days" TYPE DECIMAL(10,4)
  USING (CASE WHEN "max_consecutive_days" IS NULL THEN NULL WHEN "max_consecutive_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("max_consecutive_days"::numeric, 4) END);
ALTER TABLE "hrms_leave_policies"
  ALTER COLUMN "annual_quota_days" SET DEFAULT 12,
  ALTER COLUMN "max_carry_forward_days" SET DEFAULT 5,
  ALTER COLUMN "max_encashment_days" SET DEFAULT 0;

-- 6. hrms_leave_balances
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
  ALTER COLUMN "allocated" TYPE DECIMAL(10,4) USING (CASE WHEN "allocated"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("allocated"::numeric, 4) END),
  ALTER COLUMN "accrued" TYPE DECIMAL(10,4) USING (CASE WHEN "accrued"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("accrued"::numeric, 4) END),
  ALTER COLUMN "carried_forward" TYPE DECIMAL(10,4) USING (CASE WHEN "carried_forward"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("carried_forward"::numeric, 4) END),
  ALTER COLUMN "adjusted" TYPE DECIMAL(10,4) USING (CASE WHEN "adjusted"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("adjusted"::numeric, 4) END),
  ALTER COLUMN "encashed" TYPE DECIMAL(10,4) USING (CASE WHEN "encashed"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("encashed"::numeric, 4) END),
  ALTER COLUMN "used" TYPE DECIMAL(10,4) USING (CASE WHEN "used"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("used"::numeric, 4) END),
  ALTER COLUMN "pending" TYPE DECIMAL(10,4) USING (CASE WHEN "pending"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("pending"::numeric, 4) END),
  ALTER COLUMN "expired" TYPE DECIMAL(10,4) USING (CASE WHEN "expired"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("expired"::numeric, 4) END);
ALTER TABLE "hrms_leave_balances"
  ALTER COLUMN "allocated" SET DEFAULT 0,
  ALTER COLUMN "accrued" SET DEFAULT 0,
  ALTER COLUMN "carried_forward" SET DEFAULT 0,
  ALTER COLUMN "adjusted" SET DEFAULT 0,
  ALTER COLUMN "encashed" SET DEFAULT 0,
  ALTER COLUMN "used" SET DEFAULT 0,
  ALTER COLUMN "pending" SET DEFAULT 0,
  ALTER COLUMN "expired" SET DEFAULT 0;

-- 7. hrms_leave_ledgers
ALTER TABLE "hrms_leave_ledgers"
  ALTER COLUMN "delta_days" TYPE DECIMAL(10,4) USING (CASE WHEN "delta_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("delta_days"::numeric, 4) END),
  ALTER COLUMN "balance_after" TYPE DECIMAL(10,4) USING (CASE WHEN "balance_after"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("balance_after"::numeric, 4) END),
  ALTER COLUMN "remaining_days" TYPE DECIMAL(10,4) USING (CASE WHEN "remaining_days" IS NULL THEN NULL WHEN "remaining_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("remaining_days"::numeric, 4) END);

-- 8. hrms_workforce_requests
ALTER TABLE "hrms_workforce_requests" ALTER COLUMN "comp_off_days" DROP DEFAULT;
ALTER TABLE "hrms_workforce_requests"
  ALTER COLUMN "comp_off_days" TYPE DECIMAL(10,4)
  USING (CASE WHEN "comp_off_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("comp_off_days"::numeric, 4) END);
ALTER TABLE "hrms_workforce_requests" ALTER COLUMN "comp_off_days" SET DEFAULT 0;

-- 9. hrms_payroll_retro_adjustments
ALTER TABLE "hrms_payroll_retro_adjustments"
  ALTER COLUMN "delta_payable_days" DROP DEFAULT,
  ALTER COLUMN "delta_lop_days" DROP DEFAULT,
  ALTER COLUMN "delta_overtime_hours" DROP DEFAULT;
ALTER TABLE "hrms_payroll_retro_adjustments"
  ALTER COLUMN "delta_payable_days" TYPE DECIMAL(8,4) USING (CASE WHEN "delta_payable_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("delta_payable_days"::numeric, 4) END),
  ALTER COLUMN "delta_lop_days" TYPE DECIMAL(8,4) USING (CASE WHEN "delta_lop_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("delta_lop_days"::numeric, 4) END),
  ALTER COLUMN "delta_overtime_hours" TYPE DECIMAL(8,2) USING (CASE WHEN "delta_overtime_hours"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("delta_overtime_hours"::numeric, 2) END);
ALTER TABLE "hrms_payroll_retro_adjustments"
  ALTER COLUMN "delta_payable_days" SET DEFAULT 0,
  ALTER COLUMN "delta_lop_days" SET DEFAULT 0,
  ALTER COLUMN "delta_overtime_hours" SET DEFAULT 0;

-- 10. hrms_attendance_periods
ALTER TABLE "hrms_attendance_periods"
  ALTER COLUMN "total_shift_allowance" DROP DEFAULT,
  ALTER COLUMN "total_overtime_pay_hours" DROP DEFAULT;
ALTER TABLE "hrms_attendance_periods"
  ALTER COLUMN "total_shift_allowance" TYPE DECIMAL(14,2) USING (CASE WHEN "total_shift_allowance"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("total_shift_allowance"::numeric, 2) END),
  ALTER COLUMN "total_overtime_pay_hours" TYPE DECIMAL(12,2) USING (CASE WHEN "total_overtime_pay_hours"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("total_overtime_pay_hours"::numeric, 2) END);
ALTER TABLE "hrms_attendance_periods"
  ALTER COLUMN "total_shift_allowance" SET DEFAULT 0,
  ALTER COLUMN "total_overtime_pay_hours" SET DEFAULT 0;

-- 11. hrms_attendance_period_snapshots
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
  ALTER COLUMN "scheduled_days" TYPE DECIMAL(6,2) USING (CASE WHEN "scheduled_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("scheduled_days"::numeric, 2) END),
  ALTER COLUMN "present_days" TYPE DECIMAL(6,2) USING (CASE WHEN "present_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("present_days"::numeric, 2) END),
  ALTER COLUMN "half_days" TYPE DECIMAL(6,2) USING (CASE WHEN "half_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("half_days"::numeric, 2) END),
  ALTER COLUMN "wfh_days" TYPE DECIMAL(6,2) USING (CASE WHEN "wfh_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("wfh_days"::numeric, 2) END),
  ALTER COLUMN "on_duty_days" TYPE DECIMAL(6,2) USING (CASE WHEN "on_duty_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("on_duty_days"::numeric, 2) END),
  ALTER COLUMN "paid_leave_days" TYPE DECIMAL(6,2) USING (CASE WHEN "paid_leave_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("paid_leave_days"::numeric, 2) END),
  ALTER COLUMN "unpaid_leave_days" TYPE DECIMAL(6,2) USING (CASE WHEN "unpaid_leave_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("unpaid_leave_days"::numeric, 2) END),
  ALTER COLUMN "holiday_days" TYPE DECIMAL(6,2) USING (CASE WHEN "holiday_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("holiday_days"::numeric, 2) END),
  ALTER COLUMN "weekly_off_days" TYPE DECIMAL(6,2) USING (CASE WHEN "weekly_off_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("weekly_off_days"::numeric, 2) END),
  ALTER COLUMN "comp_off_days_earned" TYPE DECIMAL(6,2) USING (CASE WHEN "comp_off_days_earned"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("comp_off_days_earned"::numeric, 2) END),
  ALTER COLUMN "absent_days" TYPE DECIMAL(6,2) USING (CASE WHEN "absent_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("absent_days"::numeric, 2) END),
  ALTER COLUMN "lop_days" TYPE DECIMAL(6,2) USING (CASE WHEN "lop_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("lop_days"::numeric, 2) END),
  ALTER COLUMN "payable_days" TYPE DECIMAL(6,2) USING (CASE WHEN "payable_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("payable_days"::numeric, 2) END),
  ALTER COLUMN "approved_adjustment_days" TYPE DECIMAL(6,2) USING (CASE WHEN "approved_adjustment_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("approved_adjustment_days"::numeric, 2) END),
  ALTER COLUMN "late_deduction_days" TYPE DECIMAL(6,2) USING (CASE WHEN "late_deduction_days"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("late_deduction_days"::numeric, 2) END),
  ALTER COLUMN "shift_allowance_amount" TYPE DECIMAL(12,2) USING (CASE WHEN "shift_allowance_amount"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("shift_allowance_amount"::numeric, 2) END),
  ALTER COLUMN "night_allowance_amount" TYPE DECIMAL(12,2) USING (CASE WHEN "night_allowance_amount"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("night_allowance_amount"::numeric, 2) END),
  ALTER COLUMN "weekend_allowance_amount" TYPE DECIMAL(12,2) USING (CASE WHEN "weekend_allowance_amount"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("weekend_allowance_amount"::numeric, 2) END),
  ALTER COLUMN "holiday_allowance_amount" TYPE DECIMAL(12,2) USING (CASE WHEN "holiday_allowance_amount"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("holiday_allowance_amount"::numeric, 2) END),
  ALTER COLUMN "field_allowance_amount" TYPE DECIMAL(12,2) USING (CASE WHEN "field_allowance_amount"::text IN ('NaN', 'Infinity', '-Infinity') THEN 0 ELSE ROUND("field_allowance_amount"::numeric, 2) END);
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
