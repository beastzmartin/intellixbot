-- Attendance 3.0 Part 04 Final Hardening: Trusted Device Expiration (Additive)
ALTER TABLE "attendance_trusted_devices"
  ADD COLUMN IF NOT EXISTS "trust_expires_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "attendance_trusted_devices_trust_expires_at_idx"
  ON "attendance_trusted_devices"("trust_expires_at");
