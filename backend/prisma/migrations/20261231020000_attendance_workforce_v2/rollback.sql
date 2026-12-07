-- Companion rollback script for 20261231020000_attendance_workforce_v2
DROP TABLE IF EXISTS "attendance_punch_events";
DROP TABLE IF EXISTS "attendance_device_sync_logs";
DROP TABLE IF EXISTS "attendance_employee_credentials";
DROP TABLE IF EXISTS "attendance_device_adapters";
DROP TABLE IF EXISTS "attendance_qr_nonces";
DROP TABLE IF EXISTS "attendance_qr_terminals";

DROP INDEX IF EXISTS "attendance_sessions_workspace_id_idempotency_key_key";

ALTER TABLE "hrms_shift_definitions"
  DROP COLUMN IF EXISTS "required_methods",
  DROP COLUMN IF EXISTS "flex_core_end",
  DROP COLUMN IF EXISTS "flex_core_start",
  DROP COLUMN IF EXISTS "half_day_minutes",
  DROP COLUMN IF EXISTS "paid_break_minutes";

ALTER TABLE "attendance_sessions"
  DROP COLUMN IF EXISTS "idempotency_key",
  DROP COLUMN IF EXISTS "client_event_id",
  DROP COLUMN IF EXISTS "qr_terminal_id",
  DROP COLUMN IF EXISTS "selfie_asset_id",
  DROP COLUMN IF EXISTS "method",
  DROP COLUMN IF EXISTS "is_paid_break";

ALTER TABLE "attendance_records"
  DROP COLUMN IF EXISTS "idempotency_key",
  DROP COLUMN IF EXISTS "offline_synced",
  DROP COLUMN IF EXISTS "qr_verified",
  DROP COLUMN IF EXISTS "selfie_asset_id",
  DROP COLUMN IF EXISTS "verification_status",
  DROP COLUMN IF EXISTS "undertime_minutes",
  DROP COLUMN IF EXISTS "unpaid_break_minutes",
  DROP COLUMN IF EXISTS "paid_break_minutes",
  DROP COLUMN IF EXISTS "expected_minutes";
