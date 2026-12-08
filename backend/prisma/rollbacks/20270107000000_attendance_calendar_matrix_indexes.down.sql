-- Rollback for Attendance 3.0 Part 06 Calendar & Matrix Composite Range Indexes
DROP INDEX IF EXISTS "hrms_workforce_requests_workspace_id_employee_id_target_date_status_idx";
DROP INDEX IF EXISTS "hrms_workforce_requests_workspace_id_request_type_target_date_idx";
DROP INDEX IF EXISTS "hrms_shift_roster_entries_workspace_id_publish_state_date_idx";
DROP INDEX IF EXISTS "leave_requests_workspace_id_status_start_date_end_date_idx";
