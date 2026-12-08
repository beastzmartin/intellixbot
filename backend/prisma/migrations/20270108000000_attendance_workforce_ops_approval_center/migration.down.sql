-- Rollback for Attendance 3.0 Part 07 migration (20270108000000_attendance_workforce_ops_approval_center)
DROP TABLE IF EXISTS "attendance_adjustment_entries";
DROP TABLE IF EXISTS "attendance_bulk_operation_jobs";
DROP TABLE IF EXISTS "attendance_import_templates";
DROP TABLE IF EXISTS "attendance_import_batches";

DROP INDEX IF EXISTS "hrms_workforce_requests_workspace_id_status_sla_due_at_idx";
ALTER TABLE "hrms_workforce_requests"
  DROP COLUMN IF EXISTS "escalation_count",
  DROP COLUMN IF EXISTS "last_escalated_at",
  DROP COLUMN IF EXISTS "last_reminder_at",
  DROP COLUMN IF EXISTS "sla_due_at",
  DROP COLUMN IF EXISTS "dispute_category",
  DROP COLUMN IF EXISTS "attachment_asset_id",
  DROP COLUMN IF EXISTS "evidence_urls",
  DROP COLUMN IF EXISTS "snapshot_hash",
  DROP COLUMN IF EXISTS "after_snapshot",
  DROP COLUMN IF EXISTS "before_snapshot";
