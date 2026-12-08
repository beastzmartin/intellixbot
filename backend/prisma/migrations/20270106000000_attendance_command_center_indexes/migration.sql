-- Attendance 3.0 Part 05: Command Center Performance Indexes (Additive & Idempotent)
CREATE INDEX IF NOT EXISTS "attendance_records_workspace_id_date_status_idx"
  ON "attendance_records"("workspace_id", "date", "status");

CREATE INDEX IF NOT EXISTS "attendance_records_workspace_id_date_work_mode_idx"
  ON "attendance_records"("workspace_id", "date", "work_mode");

CREATE INDEX IF NOT EXISTS "attendance_records_workspace_id_shift_id_date_idx"
  ON "attendance_records"("workspace_id", "shift_id", "date");

CREATE INDEX IF NOT EXISTS "attendance_sessions_workspace_id_ended_at_started_at_idx"
  ON "attendance_sessions"("workspace_id", "ended_at", "started_at");

CREATE INDEX IF NOT EXISTS "attendance_sessions_workspace_id_session_type_started_at_idx"
  ON "attendance_sessions"("workspace_id", "session_type", "started_at");

CREATE INDEX IF NOT EXISTS "attendance_punch_events_workspace_id_date_key_occurred_at_idx"
  ON "attendance_punch_events"("workspace_id", "date_key", "occurred_at");

CREATE INDEX IF NOT EXISTS "attendance_punch_events_workspace_id_event_type_occurred_at_idx"
  ON "attendance_punch_events"("workspace_id", "event_type", "occurred_at");

CREATE INDEX IF NOT EXISTS "attendance_verification_reviews_workspace_id_date_key_status_idx"
  ON "attendance_verification_reviews"("workspace_id", "date_key", "status");
