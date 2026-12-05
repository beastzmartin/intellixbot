-- Rollback for 20261231000000_hrms_part05_self_service_admin_analytics
-- Safe additive rollback: drops Part 05 tables, indexes, and workspace settings columns only.

DROP TABLE IF EXISTS "hrms_automation_run_logs";
DROP TABLE IF EXISTS "hrms_team_transfer_requests";
DROP TABLE IF EXISTS "hrms_policy_exceptions";
DROP TABLE IF EXISTS "hrms_custom_form_submissions";
DROP TABLE IF EXISTS "hrms_custom_forms";
DROP TABLE IF EXISTS "hrms_tax_declarations";
DROP TABLE IF EXISTS "hrms_profile_correction_requests";

DROP INDEX IF EXISTS "employees_workspace_id_exit_date_idx";
DROP INDEX IF EXISTS "employees_workspace_id_joining_date_idx";

ALTER TABLE "hrms_workspace_settings"
  DROP COLUMN IF EXISTS "retention_and_export_policy",
  DROP COLUMN IF EXISTS "approval_workflow_config",
  DROP COLUMN IF EXISTS "notification_preferences",
  DROP COLUMN IF EXISTS "numbering_formats",
  DROP COLUMN IF EXISTS "workspace_feature_toggles";
