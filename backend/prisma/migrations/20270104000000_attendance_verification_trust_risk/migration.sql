-- Attendance 3.0 Part 04: Smart Attendance Verification, Device Trust & Anti-Fraud Engine (Additive)

-- 1. Extend attendance_records with risk & verification review metadata
ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "risk_level" TEXT NOT NULL DEFAULT 'LOW',
  ADD COLUMN IF NOT EXISTS "risk_score" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "risk_flags" JSONB,
  ADD COLUMN IF NOT EXISTS "device_trust_status" TEXT,
  ADD COLUMN IF NOT EXISTS "network_status" TEXT,
  ADD COLUMN IF NOT EXISTS "verification_summary" JSONB,
  ADD COLUMN IF NOT EXISTS "verification_reviewed_by_id" TEXT,
  ADD COLUMN IF NOT EXISTS "verification_reviewed_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "attendance_records_workspace_id_verification_status_idx"
  ON "attendance_records"("workspace_id", "verification_status");
CREATE INDEX IF NOT EXISTS "attendance_records_workspace_id_risk_level_idx"
  ON "attendance_records"("workspace_id", "risk_level");

-- 2. Extend attendance_sessions with structured verification, device & network context
ALTER TABLE "attendance_sessions"
  ADD COLUMN IF NOT EXISTS "verification_results" JSONB,
  ADD COLUMN IF NOT EXISTS "device_id" TEXT,
  ADD COLUMN IF NOT EXISTS "device_trust_status" TEXT,
  ADD COLUMN IF NOT EXISTS "network_status" TEXT;

-- 3. Extend attendance_punch_events with immutable verification evidence & risk timeline metadata
ALTER TABLE "attendance_punch_events"
  ADD COLUMN IF NOT EXISTS "verification_results" JSONB,
  ADD COLUMN IF NOT EXISTS "risk_level" TEXT,
  ADD COLUMN IF NOT EXISTS "risk_score" INTEGER,
  ADD COLUMN IF NOT EXISTS "risk_signals" JSONB,
  ADD COLUMN IF NOT EXISTS "device_id" TEXT,
  ADD COLUMN IF NOT EXISTS "device_trust_status" TEXT,
  ADD COLUMN IF NOT EXISTS "network_status" TEXT,
  ADD COLUMN IF NOT EXISTS "ip_hash" TEXT,
  ADD COLUMN IF NOT EXISTS "policy_version_id" TEXT,
  ADD COLUMN IF NOT EXISTS "capture_challenge_id" TEXT,
  ADD COLUMN IF NOT EXISTS "selfie_purged_at" TIMESTAMP(3);

-- 4. Upgrade attendance_qr_nonces replay protection so multiple employees can scan the same rotating frame,
-- while any repeat scan of the same nonce by the same employee is rejected
DROP INDEX IF EXISTS "attendance_qr_nonces_terminal_id_nonce_key";
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_qr_nonces_terminal_id_employee_id_nonce_key"
  ON "attendance_qr_nonces"("terminal_id", "employee_id", "nonce");

-- 5. Add retention expiry support on stored_file_assets
ALTER TABLE "stored_file_assets"
  ADD COLUMN IF NOT EXISTS "expires_at" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "stored_file_assets_entity_type_expires_at_deleted_at_idx"
  ON "stored_file_assets"("entity_type", "expires_at", "deleted_at");

-- 6. Privacy-preserving employee trusted device registry
CREATE TABLE IF NOT EXISTS "attendance_trusted_devices" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "user_id" TEXT,
  "installation_id_hash" TEXT NOT NULL,
  "device_label" TEXT,
  "platform" TEXT NOT NULL DEFAULT 'WEB',
  "user_agent" TEXT,
  "app_version" TEXT,
  "os_version" TEXT,
  "attestation_status" TEXT NOT NULL DEFAULT 'NONE',
  "attestation_provider" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "trusted_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3),
  "revoked_by_id" TEXT,
  "revocation_reason" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_ip_hash" TEXT,
  "replaced_device_id" TEXT,
  "meta" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_trusted_devices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_trusted_devices_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_trusted_devices_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_trusted_devices_workspace_id_employee_id_installation_id_hash_key"
  ON "attendance_trusted_devices"("workspace_id", "employee_id", "installation_id_hash");
CREATE INDEX IF NOT EXISTS "attendance_trusted_devices_workspace_id_status_idx"
  ON "attendance_trusted_devices"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "attendance_trusted_devices_workspace_id_installation_id_hash_idx"
  ON "attendance_trusted_devices"("workspace_id", "installation_id_hash");
CREATE INDEX IF NOT EXISTS "attendance_trusted_devices_user_id_installation_id_hash_idx"
  ON "attendance_trusted_devices"("user_id", "installation_id_hash");

-- 7. Short-lived selfie & optional liveness challenge sessions
CREATE TABLE IF NOT EXISTS "attendance_capture_challenges" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "user_id" TEXT,
  "purpose" TEXT NOT NULL DEFAULT 'SELFIE',
  "nonce" TEXT NOT NULL,
  "liveness_mode" TEXT NOT NULL DEFAULT 'NONE',
  "challenge_prompt" TEXT,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  "selfie_asset_id" TEXT,
  "liveness_status" TEXT NOT NULL DEFAULT 'NOT_APPLICABLE',
  "liveness_confidence" DOUBLE PRECISION,
  "liveness_provider" TEXT,
  "accessibility_fallback" BOOLEAN NOT NULL DEFAULT false,
  "accessibility_reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_capture_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_capture_challenges_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_capture_challenges_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_capture_challenges_workspace_id_nonce_key"
  ON "attendance_capture_challenges"("workspace_id", "nonce");
CREATE INDEX IF NOT EXISTS "attendance_capture_challenges_workspace_id_employee_id_expires_at_idx"
  ON "attendance_capture_challenges"("workspace_id", "employee_id", "expires_at");

-- 8. Attendance verification exceptions, risk assessments, human reviews & appeals
CREATE TABLE IF NOT EXISTS "attendance_verification_reviews" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "attendance_record_id" TEXT,
  "punch_event_id" TEXT,
  "date_key" TEXT NOT NULL,
  "queue_category" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "risk_level" TEXT NOT NULL DEFAULT 'LOW',
  "risk_score" INTEGER NOT NULL DEFAULT 0,
  "risk_signals" JSONB NOT NULL DEFAULT '[]',
  "verification_results" JSONB NOT NULL DEFAULT '[]',
  "triggered_actions" JSONB NOT NULL DEFAULT '[]',
  "decision_reason" TEXT,
  "decided_by_id" TEXT,
  "decided_at" TIMESTAMP(3),
  "appeal_reason" TEXT,
  "appealed_at" TIMESTAMP(3),
  "approval_request_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_verification_reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_verification_reviews_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_verification_reviews_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_verification_reviews_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "attendance_verification_reviews_workspace_id_status_risk_level_idx"
  ON "attendance_verification_reviews"("workspace_id", "status", "risk_level");
CREATE INDEX IF NOT EXISTS "attendance_verification_reviews_workspace_id_employee_id_date_key_idx"
  ON "attendance_verification_reviews"("workspace_id", "employee_id", "date_key");
CREATE INDEX IF NOT EXISTS "attendance_verification_reviews_attendance_record_id_idx"
  ON "attendance_verification_reviews"("attendance_record_id");
