-- Non-destructive companion rollback for 20261231030000_hrms_attendance_period_closing
ALTER TABLE "hrms_payroll_runs"
  DROP CONSTRAINT IF EXISTS "hrms_payroll_runs_attendance_period_id_fkey",
  DROP COLUMN IF EXISTS "attendance_period_id",
  DROP COLUMN IF EXISTS "attendance_period_version",
  DROP COLUMN IF EXISTS "attendance_snapshot_hash";

DROP TABLE IF EXISTS "hrms_attendance_period_snapshots";
DROP TABLE IF EXISTS "hrms_attendance_periods";

ALTER TABLE "attendance_records"
  DROP COLUMN IF EXISTS "is_on_duty",
  DROP COLUMN IF EXISTS "raw_overtime_minutes",
  DROP COLUMN IF EXISTS "approved_overtime_minutes",
  DROP COLUMN IF EXISTS "locked_period_id",
  DROP COLUMN IF EXISTS "period_locked_at";
