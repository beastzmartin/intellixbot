-- Additive PostgreSQL performance indexes for high-volume enterprise reporting & visibility checks

CREATE INDEX IF NOT EXISTS "generated_report_rows_report_id_project_id_idx"
  ON "generated_report_rows"("report_id", "project_id");

CREATE INDEX IF NOT EXISTS "generated_report_rows_report_id_subject_user_id_idx"
  ON "generated_report_rows"("report_id", "subject_user_id");

CREATE INDEX IF NOT EXISTS "generated_reports_workspace_id_deleted_at_archived_at_creat_idx"
  ON "generated_reports"("workspace_id", "deleted_at", "archived_at", "created_at");

CREATE INDEX IF NOT EXISTS "tasks_workspace_id_deleted_at_is_archived_created_at_idx"
  ON "tasks"("workspace_id", "deleted_at", "is_archived", "created_at");
