-- Attendance 3.0 Part 06: Attendance Calendar & Matrix Composite Range Indexes (Additive & Idempotent)
CREATE INDEX IF NOT EXISTS "leave_requests_workspace_id_status_start_date_end_date_idx"
  ON "leave_requests"("workspace_id", "status", "start_date", "end_date");

CREATE INDEX IF NOT EXISTS "hrms_shift_roster_entries_workspace_id_publish_state_date_idx"
  ON "hrms_shift_roster_entries"("workspace_id", "publish_state", "date");

CREATE INDEX IF NOT EXISTS "hrms_workforce_requests_workspace_id_request_type_target_date_idx"
  ON "hrms_workforce_requests"("workspace_id", "request_type", "target_date");

CREATE INDEX IF NOT EXISTS "hrms_workforce_requests_workspace_id_employee_id_target_date_status_idx"
  ON "hrms_workforce_requests"("workspace_id", "employee_id", "target_date", "status");
