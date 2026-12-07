-- Rollback for 20270103000000_attendance_scheduling_engine
-- Reverses only newly introduced Part 03 scheduling tables and additive columns.

DROP TABLE IF EXISTS "hrms_employee_availability";
DROP TABLE IF EXISTS "hrms_open_shifts";
DROP TABLE IF EXISTS "hrms_staffing_requirements";

ALTER TABLE "hrms_workforce_requests"
  DROP COLUMN IF EXISTS "conflict_summary",
  DROP COLUMN IF EXISTS "expires_at",
  DROP COLUMN IF EXISTS "peer_responded_at",
  DROP COLUMN IF EXISTS "peer_status",
  DROP COLUMN IF EXISTS "open_shift_id",
  DROP COLUMN IF EXISTS "shift_id";

ALTER TABLE "hrms_shift_roster_entries"
  DROP CONSTRAINT IF EXISTS "hrms_shift_roster_entries_publication_id_fkey",
  DROP CONSTRAINT IF EXISTS "hrms_shift_roster_entries_draft_shift_id_fkey",
  DROP COLUMN IF EXISTS "publication_id",
  DROP COLUMN IF EXISTS "acknowledged_by_id",
  DROP COLUMN IF EXISTS "acknowledged_at",
  DROP COLUMN IF EXISTS "published_by_id",
  DROP COLUMN IF EXISTS "published_at",
  DROP COLUMN IF EXISTS "scheduled_publish_at",
  DROP COLUMN IF EXISTS "is_locked_override",
  DROP COLUMN IF EXISTS "source",
  DROP COLUMN IF EXISTS "draft_notes",
  DROP COLUMN IF EXISTS "draft_work_mode",
  DROP COLUMN IF EXISTS "draft_status",
  DROP COLUMN IF EXISTS "draft_shift_id",
  DROP COLUMN IF EXISTS "publish_state",
  DROP COLUMN IF EXISTS "shift_version";

DROP TABLE IF EXISTS "hrms_roster_publications";

ALTER TABLE "hrms_shift_assignments"
  DROP CONSTRAINT IF EXISTS "hrms_shift_assignments_rotation_pattern_id_fkey",
  DROP COLUMN IF EXISTS "rotation_offset_days",
  DROP COLUMN IF EXISTS "rotation_pattern_id";

DROP TABLE IF EXISTS "hrms_rotation_patterns";
DROP TABLE IF EXISTS "hrms_shift_definition_versions";

ALTER TABLE "hrms_shift_definitions"
  DROP COLUMN IF EXISTS "updated_by_id",
  DROP COLUMN IF EXISTS "effective_to",
  DROP COLUMN IF EXISTS "effective_from",
  DROP COLUMN IF EXISTS "target_staffing_count",
  DROP COLUMN IF EXISTS "min_staffing_count",
  DROP COLUMN IF EXISTS "compatible_policy_ids",
  DROP COLUMN IF EXISTS "applicable_department_ids",
  DROP COLUMN IF EXISTS "applicable_branch_ids",
  DROP COLUMN IF EXISTS "working_days",
  DROP COLUMN IF EXISTS "min_rest_minutes_after",
  DROP COLUMN IF EXISTS "max_daily_work_minutes",
  DROP COLUMN IF EXISTS "early_departure_grace_minutes",
  DROP COLUMN IF EXISTS "current_version",
  DROP COLUMN IF EXISTS "status",
  DROP COLUMN IF EXISTS "description";

ALTER TABLE "hrms_workspace_settings"
  DROP COLUMN IF EXISTS "scheduling_config";

ALTER TABLE "attendance_records"
  DROP COLUMN IF EXISTS "shift_version";
