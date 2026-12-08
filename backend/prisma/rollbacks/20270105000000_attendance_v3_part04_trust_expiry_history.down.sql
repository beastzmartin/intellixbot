DROP INDEX IF EXISTS "attendance_trusted_devices_trust_expires_at_idx";
ALTER TABLE "attendance_trusted_devices"
  DROP COLUMN IF EXISTS "trust_expires_at";
