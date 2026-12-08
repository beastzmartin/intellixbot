-- Rollback for Attendance 3.0 Part 05 Command Center Performance Indexes
DROP INDEX IF EXISTS "attendance_verification_reviews_workspace_id_date_key_status_idx";
DROP INDEX IF EXISTS "attendance_punch_events_workspace_id_event_type_occurred_at_idx";
DROP INDEX IF EXISTS "attendance_punch_events_workspace_id_date_key_occurred_at_idx";
DROP INDEX IF EXISTS "attendance_sessions_workspace_id_session_type_started_at_idx";
DROP INDEX IF EXISTS "attendance_sessions_workspace_id_ended_at_started_at_idx";
DROP INDEX IF EXISTS "attendance_records_workspace_id_shift_id_date_idx";
DROP INDEX IF EXISTS "attendance_records_workspace_id_date_work_mode_idx";
DROP INDEX IF EXISTS "attendance_records_workspace_id_date_status_idx";
