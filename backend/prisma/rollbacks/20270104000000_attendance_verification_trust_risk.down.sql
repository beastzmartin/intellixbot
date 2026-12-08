-- Rollback for 20270104000000_attendance_verification_trust_risk
-- Warning: irreversible drops of Part 04 tables/columns; back up DB before running.

DROP TABLE IF EXISTS "attendance_verification_reviews";
DROP TABLE IF EXISTS "attendance_capture_challenges";
DROP TABLE IF EXISTS "attendance_trusted_devices";

DROP INDEX IF EXISTS "stored_file_assets_entity_type_expires_at_deleted_at_idx";
ALTER TABLE "stored_file_assets" DROP COLUMN IF EXISTS "expires_at";

DROP INDEX IF EXISTS "attendance_qr_nonces_terminal_id_employee_id_nonce_key";
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_qr_nonces_terminal_id_nonce_key"
  ON "attendance_qr_nonces"("terminal_id", "nonce");

ALTER TABLE "attendance_punch_events"
  DROP COLUMN IF EXISTS "verification_results",
  DROP COLUMN IF EXISTS "risk_level",
  DROP COLUMN IF EXISTS "risk_score",
  DROP COLUMN IF EXISTS "risk_signals",
  DROP COLUMN IF EXISTS "device_id",
  DROP COLUMN IF EXISTS "device_trust_status",
  DROP COLUMN IF EXISTS "network_status",
  DROP COLUMN IF EXISTS "ip_hash",
  DROP COLUMN IF EXISTS "policy_version_id",
  DROP COLUMN IF EXISTS "capture_challenge_id",
  DROP COLUMN IF EXISTS "selfie_purged_at";

ALTER TABLE "attendance_sessions"
  DROP COLUMN IF EXISTS "verification_results",
  DROP COLUMN IF EXISTS "device_id",
  DROP COLUMN IF EXISTS "device_trust_status",
  DROP COLUMN IF EXISTS "network_status";

DROP INDEX IF EXISTS "attendance_records_workspace_id_verification_status_idx";
DROP INDEX IF EXISTS "attendance_records_workspace_id_risk_level_idx";
ALTER TABLE "attendance_records"
  DROP COLUMN IF EXISTS "risk_level",
  DROP COLUMN IF EXISTS "risk_score",
  DROP COLUMN IF EXISTS "risk_flags",
  DROP COLUMN IF EXISTS "device_trust_status",
  DROP COLUMN IF EXISTS "network_status",
  DROP COLUMN IF EXISTS "verification_summary",
  DROP COLUMN IF EXISTS "verification_reviewed_by_id",
  DROP COLUMN IF EXISTS "verification_reviewed_at";
