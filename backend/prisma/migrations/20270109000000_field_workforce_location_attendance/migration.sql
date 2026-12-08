-- Attendance 3.0 Part 09: Advanced Field Workforce & Location-Based Attendance Integration
-- Additive-only schema evolution (safe on live/historical attendance, location, task & HRMS data)

ALTER TABLE "workspace_locations"
  ADD COLUMN IF NOT EXISTS "reference_code" TEXT,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS "effective_from" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "effective_to" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "permitted_methods" JSONB,
  ADD COLUMN IF NOT EXISTS "verification_rules" JSONB,
  ADD COLUMN IF NOT EXISTS "assigned_department_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "assigned_employee_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "is_temporary" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "is_remote_authorized" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "workspace_locations_workspace_id_status_idx"
  ON "workspace_locations"("workspace_id", "status");

ALTER TABLE "attendance_records"
  ADD COLUMN IF NOT EXISTS "field_work_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "travel_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "office_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "waiting_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "unclassified_field_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "active_location_id" TEXT,
  ADD COLUMN IF NOT EXISTS "active_location_name" TEXT;

ALTER TABLE "attendance_sessions"
  ADD COLUMN IF NOT EXISTS "location_id" TEXT,
  ADD COLUMN IF NOT EXISTS "field_visit_id" TEXT,
  ADD COLUMN IF NOT EXISTS "is_payable_travel" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "attendance_sessions_workspace_id_location_id_idx"
  ON "attendance_sessions"("workspace_id", "location_id");
CREATE INDEX IF NOT EXISTS "attendance_sessions_workspace_id_field_visit_id_idx"
  ON "attendance_sessions"("workspace_id", "field_visit_id");

CREATE TABLE IF NOT EXISTS "field_location_authorizations" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT,
  "project_id" TEXT,
  "client_id" TEXT,
  "task_id" TEXT,
  "location_id" TEXT,
  "label" TEXT NOT NULL,
  "authorization_type" TEXT NOT NULL DEFAULT 'TEMPORARY_SITE',
  "shape" TEXT NOT NULL DEFAULT 'CIRCLE',
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "radius_meters" DOUBLE PRECISION NOT NULL DEFAULT 150,
  "polygon" JSONB,
  "valid_from" TIMESTAMP(3) NOT NULL,
  "valid_to" TIMESTAMP(3) NOT NULL,
  "daily_window_start" TEXT,
  "daily_window_end" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  "reason" TEXT,
  "workforce_request_id" TEXT,
  "approval_request_id" TEXT,
  "requested_by_id" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "revoked_by_id" TEXT,
  "revoked_at" TIMESTAMP(3),
  "revoked_reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "field_location_authorizations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "field_location_authorizations_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_location_authorizations_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_location_authorizations_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_location_authorizations_client_id_fkey"
    FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_location_authorizations_task_id_fkey"
    FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_location_authorizations_location_id_fkey"
    FOREIGN KEY ("location_id") REFERENCES "workspace_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "field_location_authorizations_workspace_id_status_valid_from_valid_to_idx"
  ON "field_location_authorizations"("workspace_id", "status", "valid_from", "valid_to");
CREATE INDEX IF NOT EXISTS "field_location_authorizations_workspace_id_employee_id_status_idx"
  ON "field_location_authorizations"("workspace_id", "employee_id", "status");
CREATE INDEX IF NOT EXISTS "field_location_authorizations_workspace_id_project_id_idx"
  ON "field_location_authorizations"("workspace_id", "project_id");
CREATE INDEX IF NOT EXISTS "field_location_authorizations_workspace_id_task_id_idx"
  ON "field_location_authorizations"("workspace_id", "task_id");
CREATE INDEX IF NOT EXISTS "field_location_authorizations_workforce_request_id_idx"
  ON "field_location_authorizations"("workforce_request_id");

CREATE TABLE IF NOT EXISTS "field_client_visits" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT,
  "assigned_team_id" TEXT,
  "assigned_department_id" TEXT,
  "location_id" TEXT,
  "client_id" TEXT,
  "project_id" TEXT,
  "task_id" TEXT,
  "attendance_record_id" TEXT,
  "attendance_session_id" TEXT,
  "detected_place_visit_id" TEXT,
  "title" TEXT NOT NULL,
  "purpose" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
  "planned_arrival_at" TIMESTAMP(3) NOT NULL,
  "planned_departure_at" TIMESTAMP(3),
  "expected_duration_minutes" INTEGER NOT NULL DEFAULT 60,
  "travel_started_at" TIMESTAMP(3),
  "actual_arrival_at" TIMESTAMP(3),
  "actual_departure_at" TIMESTAMP(3),
  "check_in_latitude" DOUBLE PRECISION,
  "check_in_longitude" DOUBLE PRECISION,
  "check_in_accuracy_meters" DOUBLE PRECISION,
  "check_out_latitude" DOUBLE PRECISION,
  "check_out_longitude" DOUBLE PRECISION,
  "check_out_accuracy_meters" DOUBLE PRECISION,
  "check_in_inside_geofence" BOOLEAN,
  "check_in_selfie_asset_id" TEXT,
  "outcome" TEXT,
  "notes" TEXT,
  "evidence_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "attachment_asset_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "supervisor_verified_by_id" TEXT,
  "supervisor_verified_at" TIMESTAMP(3),
  "coordinates_purged_at" TIMESTAMP(3),
  "created_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "field_client_visits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "field_client_visits_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "field_client_visits_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_client_visits_location_id_fkey"
    FOREIGN KEY ("location_id") REFERENCES "workspace_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_client_visits_client_id_fkey"
    FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_client_visits_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_client_visits_task_id_fkey"
    FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "field_client_visits_attendance_record_id_fkey"
    FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "field_client_visits_workspace_id_planned_arrival_at_status_idx"
  ON "field_client_visits"("workspace_id", "planned_arrival_at", "status");
CREATE INDEX IF NOT EXISTS "field_client_visits_workspace_id_employee_id_planned_arrival_at_idx"
  ON "field_client_visits"("workspace_id", "employee_id", "planned_arrival_at");
CREATE INDEX IF NOT EXISTS "field_client_visits_workspace_id_task_id_idx"
  ON "field_client_visits"("workspace_id", "task_id");
CREATE INDEX IF NOT EXISTS "field_client_visits_workspace_id_project_id_idx"
  ON "field_client_visits"("workspace_id", "project_id");
CREATE INDEX IF NOT EXISTS "field_client_visits_workspace_id_client_id_idx"
  ON "field_client_visits"("workspace_id", "client_id");
CREATE INDEX IF NOT EXISTS "field_client_visits_workspace_id_location_id_idx"
  ON "field_client_visits"("workspace_id", "location_id");
CREATE INDEX IF NOT EXISTS "field_client_visits_attendance_record_id_idx"
  ON "field_client_visits"("attendance_record_id");
