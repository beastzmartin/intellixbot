-- Attendance & Workforce Management 2.0
-- Backward-compatible additive migration preserving all existing Attendance, Session, Shift, Leave, and Payroll records.

-- 1. Extend attendance_records with expected vs actual hours, paid/unpaid break breakdown, verification, and idempotency
ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "expected_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "paid_break_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "unpaid_break_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "undertime_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "verification_status" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "selfie_asset_id" TEXT,
  ADD COLUMN IF NOT EXISTS "qr_verified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "offline_synced" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT;

-- Backfill expected_minutes and unpaid_break_minutes on existing records conservatively
UPDATE "attendance_records" ar
SET
  "unpaid_break_minutes" = CASE
    WHEN "unpaid_break_minutes" = 0 AND "break_minutes" > 0 THEN "break_minutes"
    ELSE "unpaid_break_minutes"
  END,
  "expected_minutes" = COALESCE(
    NULLIF("expected_minutes", 0),
    (SELECT s."min_work_minutes" FROM "hrms_shift_definitions" s WHERE s."id" = ar."shift_id"),
    CASE WHEN ar."status" IN ('HOLIDAY', 'WEEKLY_OFF', 'ON_LEAVE') THEN 0 ELSE 480 END
  )
WHERE "expected_minutes" = 0;

-- 2. Extend attendance_sessions with break payability, method metadata, selfie/QR references, and idempotency
ALTER TABLE "attendance_sessions"
  ADD COLUMN IF NOT EXISTS "is_paid_break" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "method" TEXT NOT NULL DEFAULT 'WEB',
  ADD COLUMN IF NOT EXISTS "selfie_asset_id" TEXT,
  ADD COLUMN IF NOT EXISTS "qr_terminal_id" TEXT,
  ADD COLUMN IF NOT EXISTS "client_event_id" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_sessions_workspace_id_idempotency_key_key"
  ON "attendance_sessions"("workspace_id", "idempotency_key");

-- 3. Extend hrms_shift_definitions with paid break allowance, half-day minutes, flexible core window, and required methods
ALTER TABLE "hrms_shift_definitions"
  ADD COLUMN IF NOT EXISTS "paid_break_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "half_day_minutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "flex_core_start" TEXT,
  ADD COLUMN IF NOT EXISTS "flex_core_end" TEXT,
  ADD COLUMN IF NOT EXISTS "required_methods" JSONB;

-- 4. Create office QR terminals and replay-protection nonce tables
CREATE TABLE IF NOT EXISTS "attendance_qr_terminals" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "branch_id" TEXT,
  "location_id" TEXT,
  "rotation_seconds" INTEGER NOT NULL DEFAULT 60,
  "hmac_secret_sealed" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "last_issued_at" TIMESTAMPTZ,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_qr_terminals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_qr_terminals_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_qr_terminals_workspace_id_code_key"
  ON "attendance_qr_terminals"("workspace_id", "code");
CREATE INDEX IF NOT EXISTS "attendance_qr_terminals_workspace_id_is_active_idx"
  ON "attendance_qr_terminals"("workspace_id", "is_active");

CREATE TABLE IF NOT EXISTS "attendance_qr_nonces" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "terminal_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "nonce" TEXT NOT NULL,
  "action" TEXT NOT NULL DEFAULT 'CHECK_IN',
  "expires_at" TIMESTAMPTZ NOT NULL,
  "consumed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_qr_nonces_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_qr_nonces_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_qr_nonces_terminal_id_fkey" FOREIGN KEY ("terminal_id") REFERENCES "attendance_qr_terminals"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_qr_nonces_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_qr_nonces_terminal_id_nonce_key"
  ON "attendance_qr_nonces"("terminal_id", "nonce");
CREATE INDEX IF NOT EXISTS "attendance_qr_nonces_workspace_id_consumed_at_idx"
  ON "attendance_qr_nonces"("workspace_id", "consumed_at");
CREATE INDEX IF NOT EXISTS "attendance_qr_nonces_expires_at_idx"
  ON "attendance_qr_nonces"("expires_at");

-- 5. Create extensible biometric / device webhook adapters, real employee credentials, and sync audit logs
CREATE TABLE IF NOT EXISTS "attendance_device_adapters" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "provider_type" TEXT NOT NULL DEFAULT 'WEBHOOK_PUSH',
  "endpoint_url" TEXT,
  "webhook_secret_sealed" TEXT,
  "branch_id" TEXT,
  "employee_mapping_field" TEXT NOT NULL DEFAULT 'employeeCode',
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "last_sync_at" TIMESTAMPTZ,
  "last_sync_status" TEXT,
  "last_sync_summary" JSONB,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_device_adapters_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_device_adapters_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "attendance_device_adapters_workspace_id_is_active_idx"
  ON "attendance_device_adapters"("workspace_id", "is_active");

CREATE TABLE IF NOT EXISTS "attendance_employee_credentials" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "adapter_id" TEXT,
  "external_badge_id" TEXT NOT NULL,
  "credential_type" TEXT NOT NULL DEFAULT 'BIOMETRIC_BADGE',
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "enrolled_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMPTZ,
  "meta" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_employee_credentials_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_employee_credentials_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_employee_credentials_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_employee_credentials_adapter_id_fkey" FOREIGN KEY ("adapter_id") REFERENCES "attendance_device_adapters"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_employee_credentials_workspace_id_credential_type_external_badge_id_key"
  ON "attendance_employee_credentials"("workspace_id", "credential_type", "external_badge_id");
CREATE INDEX IF NOT EXISTS "attendance_employee_credentials_workspace_id_employee_id_status_idx"
  ON "attendance_employee_credentials"("workspace_id", "employee_id", "status");

CREATE TABLE IF NOT EXISTS "attendance_device_sync_logs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "adapter_id" TEXT NOT NULL,
  "direction" TEXT NOT NULL DEFAULT 'PUSH',
  "status" TEXT NOT NULL DEFAULT 'SUCCESS',
  "received_count" INTEGER NOT NULL DEFAULT 0,
  "processed_count" INTEGER NOT NULL DEFAULT 0,
  "rejected_count" INTEGER NOT NULL DEFAULT 0,
  "error_details" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_device_sync_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_device_sync_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_device_sync_logs_adapter_id_fkey" FOREIGN KEY ("adapter_id") REFERENCES "attendance_device_adapters"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "attendance_device_sync_logs_workspace_id_adapter_id_created_at_idx"
  ON "attendance_device_sync_logs"("workspace_id", "adapter_id", "created_at");

-- 6. Immutable append-only raw attendance punch events
CREATE TABLE IF NOT EXISTS "attendance_punch_events" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "user_id" TEXT,
  "attendance_record_id" TEXT,
  "event_type" TEXT NOT NULL,
  "method" TEXT NOT NULL DEFAULT 'WEB',
  "work_mode" TEXT NOT NULL DEFAULT 'ON_SITE',
  "occurred_at" TIMESTAMPTZ NOT NULL,
  "received_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "date_key" TEXT NOT NULL,
  "idempotency_key" TEXT,
  "client_event_id" TEXT,
  "is_offline" BOOLEAN NOT NULL DEFAULT false,
  "conflict_status" TEXT NOT NULL DEFAULT 'NONE',
  "conflict_reason" TEXT,
  "location_data" JSONB,
  "location_stamp_id" TEXT,
  "geofence_status" TEXT,
  "distance_meters" DOUBLE PRECISION,
  "selfie_asset_id" TEXT,
  "qr_terminal_id" TEXT,
  "device_adapter_id" TEXT,
  "external_event_id" TEXT,
  "device_meta" JSONB,
  "raw_payload" JSONB,
  "created_by_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_punch_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_punch_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_qr_terminal_id_fkey" FOREIGN KEY ("qr_terminal_id") REFERENCES "attendance_qr_terminals"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "attendance_punch_events_device_adapter_id_fkey" FOREIGN KEY ("device_adapter_id") REFERENCES "attendance_device_adapters"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "attendance_punch_events_workspace_id_idempotency_key_key"
  ON "attendance_punch_events"("workspace_id", "idempotency_key");
CREATE INDEX IF NOT EXISTS "attendance_punch_events_workspace_id_employee_id_date_key_idx"
  ON "attendance_punch_events"("workspace_id", "employee_id", "date_key");
CREATE INDEX IF NOT EXISTS "attendance_punch_events_workspace_id_occurred_at_idx"
  ON "attendance_punch_events"("workspace_id", "occurred_at");
CREATE INDEX IF NOT EXISTS "attendance_punch_events_attendance_record_id_idx"
  ON "attendance_punch_events"("attendance_record_id");
