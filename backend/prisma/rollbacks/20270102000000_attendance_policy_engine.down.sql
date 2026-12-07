-- Rollback for 20270102000000_attendance_policy_engine
-- Drops newly introduced Attendance Policy Engine tables and additive nullable columns only.

DROP INDEX IF EXISTS "attendance_policy_waivers_workspace_id_employee_id_status_effective_from_idx";
DROP TABLE IF EXISTS "attendance_policy_waivers";

DROP INDEX IF EXISTS "attendance_policy_assignments_workspace_id_policy_id_is_active_idx";
DROP INDEX IF EXISTS "attendance_policy_assignments_workspace_id_scope_type_scope_target_id_is_active_idx";
DROP TABLE IF EXISTS "attendance_policy_assignments";

DROP INDEX IF EXISTS "attendance_policy_versions_workspace_id_policy_id_status_idx";
DROP INDEX IF EXISTS "attendance_policy_versions_workspace_id_status_scheduled_for_idx";
DROP INDEX IF EXISTS "attendance_policy_versions_policy_id_version_key";
DROP TABLE IF EXISTS "attendance_policy_versions";

DROP INDEX IF EXISTS "attendance_policies_workspace_id_status_is_default_idx";
DROP INDEX IF EXISTS "attendance_policies_workspace_id_code_key";
DROP TABLE IF EXISTS "attendance_policies";

DROP INDEX IF EXISTS "hrms_leave_ledgers_workspace_id_entry_type_expires_at_idx";
ALTER TABLE "hrms_leave_ledgers"
  DROP COLUMN IF EXISTS "expires_at";

ALTER TABLE "attendance_sessions"
  DROP COLUMN IF EXISTS "break_category";
