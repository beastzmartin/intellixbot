-- Rollback for Attendance 3.0 Part 09 migration (20270109000000_field_workforce_location_attendance)
DROP TABLE IF EXISTS "field_client_visits";
DROP TABLE IF EXISTS "field_location_authorizations";

DROP INDEX IF EXISTS "attendance_sessions_workspace_id_field_visit_id_idx";
DROP INDEX IF EXISTS "attendance_sessions_workspace_id_location_id_idx";
ALTER TABLE "attendance_sessions"
  DROP COLUMN IF EXISTS "is_payable_travel",
  DROP COLUMN IF EXISTS "field_visit_id",
  DROP COLUMN IF EXISTS "location_id";

ALTER TABLE "attendance_records"
  DROP COLUMN IF EXISTS "active_location_name",
  DROP COLUMN IF EXISTS "active_location_id",
  DROP COLUMN IF EXISTS "unclassified_field_minutes",
  DROP COLUMN IF EXISTS "waiting_minutes",
  DROP COLUMN IF EXISTS "office_minutes",
  DROP COLUMN IF EXISTS "travel_minutes",
  DROP COLUMN IF EXISTS "field_work_minutes";

DROP INDEX IF EXISTS "workspace_locations_workspace_id_status_idx";
ALTER TABLE "workspace_locations"
  DROP COLUMN IF EXISTS "is_remote_authorized",
  DROP COLUMN IF EXISTS "is_temporary",
  DROP COLUMN IF EXISTS "assigned_employee_ids",
  DROP COLUMN IF EXISTS "assigned_department_ids",
  DROP COLUMN IF EXISTS "verification_rules",
  DROP COLUMN IF EXISTS "permitted_methods",
  DROP COLUMN IF EXISTS "effective_to",
  DROP COLUMN IF EXISTS "effective_from",
  DROP COLUMN IF EXISTS "status",
  DROP COLUMN IF EXISTS "reference_code";
