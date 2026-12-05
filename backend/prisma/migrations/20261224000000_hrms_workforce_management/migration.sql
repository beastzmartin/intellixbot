-- Migration: 20261224000000_hrms_workforce_management
-- Extends AttendanceRecord, LeaveRequest and adds HRMS Workforce Management tables (Part 02).

-- 1. CreateTable: hrms_leave_types
CREATE TABLE "hrms_leave_types" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'CUSTOM',
    "description" TEXT,
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "allow_half_day" BOOLEAN NOT NULL DEFAULT true,
    "allow_hourly" BOOLEAN NOT NULL DEFAULT false,
    "requires_document" BOOLEAN NOT NULL DEFAULT false,
    "document_required_after_days" DOUBLE PRECISION,
    "negative_balance_allowed" BOOLEAN NOT NULL DEFAULT false,
    "max_negative_balance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sandwich_rule_enabled" BOOLEAN NOT NULL DEFAULT false,
    "include_holidays_in_count" BOOLEAN NOT NULL DEFAULT false,
    "include_weekly_offs_in_count" BOOLEAN NOT NULL DEFAULT false,
    "color" TEXT NOT NULL DEFAULT '#3b82f6',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_leave_types_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hrms_leave_types_workspace_id_code_key" ON "hrms_leave_types"("workspace_id", "code");
CREATE INDEX "hrms_leave_types_workspace_id_is_active_sort_order_idx" ON "hrms_leave_types"("workspace_id", "is_active", "sort_order");

ALTER TABLE "hrms_leave_types" ADD CONSTRAINT "hrms_leave_types_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. CreateTable: hrms_leave_policies
CREATE TABLE "hrms_leave_policies" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "leave_type_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
    "department_id" TEXT,
    "branch_id" TEXT,
    "designation_id" TEXT,
    "employment_type" TEXT,
    "employee_id" TEXT,
    "min_tenure_months" INTEGER,
    "max_tenure_months" INTEGER,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "annual_quota_days" DOUBLE PRECISION NOT NULL DEFAULT 12,
    "accrual_frequency" TEXT NOT NULL DEFAULT 'MONTHLY',
    "accrual_day_of_month" INTEGER NOT NULL DEFAULT 1,
    "prorate_on_join" BOOLEAN NOT NULL DEFAULT true,
    "probation_allowed" BOOLEAN NOT NULL DEFAULT true,
    "probation_wait_days" INTEGER NOT NULL DEFAULT 0,
    "carry_forward_enabled" BOOLEAN NOT NULL DEFAULT true,
    "max_carry_forward_days" DOUBLE PRECISION NOT NULL DEFAULT 5,
    "carry_forward_expiry_days" INTEGER,
    "encashment_enabled" BOOLEAN NOT NULL DEFAULT false,
    "max_encashment_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_consecutive_days" DOUBLE PRECISION,
    "notice_days_required" INTEGER NOT NULL DEFAULT 0,
    "allow_cancellation" BOOLEAN NOT NULL DEFAULT true,
    "allow_extension" BOOLEAN NOT NULL DEFAULT true,
    "approval_workflow_id" TEXT,
    "approval_chain_config" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "effective_from" TIMESTAMP(3),
    "effective_to" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_leave_policies_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hrms_leave_policies_workspace_id_leave_type_id_is_active_idx" ON "hrms_leave_policies"("workspace_id", "leave_type_id", "is_active");
CREATE INDEX "hrms_leave_policies_workspace_id_scope_type_priority_idx" ON "hrms_leave_policies"("workspace_id", "scope_type", "priority");

ALTER TABLE "hrms_leave_policies" ADD CONSTRAINT "hrms_leave_policies_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_policies" ADD CONSTRAINT "hrms_leave_policies_leave_type_id_fkey"
    FOREIGN KEY ("leave_type_id") REFERENCES "hrms_leave_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_policies" ADD CONSTRAINT "hrms_leave_policies_department_id_fkey"
    FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_policies" ADD CONSTRAINT "hrms_leave_policies_branch_id_fkey"
    FOREIGN KEY ("branch_id") REFERENCES "hrms_branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_policies" ADD CONSTRAINT "hrms_leave_policies_designation_id_fkey"
    FOREIGN KEY ("designation_id") REFERENCES "hrms_designations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_policies" ADD CONSTRAINT "hrms_leave_policies_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. CreateTable: hrms_leave_balances
CREATE TABLE "hrms_leave_balances" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "leave_type_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "allocated" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "accrued" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "carried_forward" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "adjusted" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "encashed" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "used" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "pending" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "expired" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0,
    "last_accrued_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_leave_balances_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hrms_leave_balances_workspace_id_employee_id_leave_type_id_year_key"
    ON "hrms_leave_balances"("workspace_id", "employee_id", "leave_type_id", "year");
CREATE INDEX "hrms_leave_balances_workspace_id_year_idx" ON "hrms_leave_balances"("workspace_id", "year");
CREATE INDEX "hrms_leave_balances_employee_id_year_idx" ON "hrms_leave_balances"("employee_id", "year");

ALTER TABLE "hrms_leave_balances" ADD CONSTRAINT "hrms_leave_balances_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_balances" ADD CONSTRAINT "hrms_leave_balances_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_balances" ADD CONSTRAINT "hrms_leave_balances_leave_type_id_fkey"
    FOREIGN KEY ("leave_type_id") REFERENCES "hrms_leave_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. CreateTable: hrms_leave_ledgers
CREATE TABLE "hrms_leave_ledgers" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "leave_type_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "entry_type" TEXT NOT NULL,
    "delta_days" DOUBLE PRECISION NOT NULL,
    "balance_after" DOUBLE PRECISION NOT NULL,
    "reference_type" TEXT,
    "reference_id" TEXT,
    "idempotency_key" TEXT,
    "actor_id" TEXT,
    "effective_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hrms_leave_ledgers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hrms_leave_ledgers_workspace_id_idempotency_key_key" ON "hrms_leave_ledgers"("workspace_id", "idempotency_key");
CREATE INDEX "hrms_leave_ledgers_workspace_id_employee_id_year_created_at_idx" ON "hrms_leave_ledgers"("workspace_id", "employee_id", "year", "created_at");
CREATE INDEX "hrms_leave_ledgers_workspace_id_leave_type_id_year_idx" ON "hrms_leave_ledgers"("workspace_id", "leave_type_id", "year");

ALTER TABLE "hrms_leave_ledgers" ADD CONSTRAINT "hrms_leave_ledgers_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_ledgers" ADD CONSTRAINT "hrms_leave_ledgers_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_leave_ledgers" ADD CONSTRAINT "hrms_leave_ledgers_leave_type_id_fkey"
    FOREIGN KEY ("leave_type_id") REFERENCES "hrms_leave_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 5. CreateTable: hrms_blackout_dates
CREATE TABLE "hrms_blackout_dates" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "branch_id" TEXT,
    "department_id" TEXT,
    "leave_type_ids" JSONB,
    "enforcement" TEXT NOT NULL DEFAULT 'BLOCK',
    "reason" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_blackout_dates_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hrms_blackout_dates_workspace_id_start_date_end_date_idx" ON "hrms_blackout_dates"("workspace_id", "start_date", "end_date");

ALTER TABLE "hrms_blackout_dates" ADD CONSTRAINT "hrms_blackout_dates_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_blackout_dates" ADD CONSTRAINT "hrms_blackout_dates_branch_id_fkey"
    FOREIGN KEY ("branch_id") REFERENCES "hrms_branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_blackout_dates" ADD CONSTRAINT "hrms_blackout_dates_department_id_fkey"
    FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6. CreateTable: hrms_holiday_calendars & hrms_holidays
CREATE TABLE "hrms_holiday_calendars" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "year" INTEGER NOT NULL,
    "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
    "branch_id" TEXT,
    "work_location" TEXT,
    "department_id" TEXT,
    "category_id" TEXT,
    "weekly_off_days" JSONB NOT NULL DEFAULT '[6,7]',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_holiday_calendars_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hrms_holiday_calendars_workspace_id_year_is_active_idx" ON "hrms_holiday_calendars"("workspace_id", "year", "is_active");
CREATE INDEX "hrms_holiday_calendars_workspace_id_branch_id_idx" ON "hrms_holiday_calendars"("workspace_id", "branch_id");

ALTER TABLE "hrms_holiday_calendars" ADD CONSTRAINT "hrms_holiday_calendars_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_holiday_calendars" ADD CONSTRAINT "hrms_holiday_calendars_branch_id_fkey"
    FOREIGN KEY ("branch_id") REFERENCES "hrms_branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_holiday_calendars" ADD CONSTRAINT "hrms_holiday_calendars_department_id_fkey"
    FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_holiday_calendars" ADD CONSTRAINT "hrms_holiday_calendars_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "hrms_employee_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "hrms_holidays" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "calendar_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "holiday_type" TEXT NOT NULL DEFAULT 'PUBLIC',
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "is_optional" BOOLEAN NOT NULL DEFAULT false,
    "recurring_yearly" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_holidays_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hrms_holidays_calendar_id_date_key" ON "hrms_holidays"("calendar_id", "date");
CREATE INDEX "hrms_holidays_workspace_id_date_idx" ON "hrms_holidays"("workspace_id", "date");

ALTER TABLE "hrms_holidays" ADD CONSTRAINT "hrms_holidays_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_holidays" ADD CONSTRAINT "hrms_holidays_calendar_id_fkey"
    FOREIGN KEY ("calendar_id") REFERENCES "hrms_holiday_calendars"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 7. CreateTable: hrms_shift_definitions, hrms_shift_assignments, hrms_shift_roster_entries
CREATE TABLE "hrms_shift_definitions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "shift_type" TEXT NOT NULL DEFAULT 'FIXED',
    "start_time" TEXT NOT NULL DEFAULT '09:00',
    "end_time" TEXT NOT NULL DEFAULT '18:00',
    "flexible_window_start" TEXT,
    "flexible_window_end" TEXT,
    "split_segments" JSONB,
    "is_overnight" BOOLEAN NOT NULL DEFAULT false,
    "break_minutes" INTEGER NOT NULL DEFAULT 60,
    "grace_minutes" INTEGER NOT NULL DEFAULT 15,
    "min_work_minutes" INTEGER NOT NULL DEFAULT 480,
    "overtime_threshold_minutes" INTEGER NOT NULL DEFAULT 480,
    "weekly_off_days" JSONB NOT NULL DEFAULT '[6,7]',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "color" TEXT NOT NULL DEFAULT '#2563eb',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_shift_definitions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hrms_shift_definitions_workspace_id_code_key" ON "hrms_shift_definitions"("workspace_id", "code");
CREATE INDEX "hrms_shift_definitions_workspace_id_is_active_idx" ON "hrms_shift_definitions"("workspace_id", "is_active");

ALTER TABLE "hrms_shift_definitions" ADD CONSTRAINT "hrms_shift_definitions_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_shift_assignments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "shift_id" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL DEFAULT 'EMPLOYEE',
    "employee_id" TEXT,
    "team_id" TEXT,
    "department_id" TEXT,
    "branch_id" TEXT,
    "work_location" TEXT,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "rotation_group" TEXT,
    "rotation_cycle_days" INTEGER,
    "rotation_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "assigned_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_shift_assignments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hrms_shift_assignments_workspace_id_employee_id_effective_from_idx" ON "hrms_shift_assignments"("workspace_id", "employee_id", "effective_from");
CREATE INDEX "hrms_shift_assignments_workspace_id_scope_type_is_active_idx" ON "hrms_shift_assignments"("workspace_id", "scope_type", "is_active");

ALTER TABLE "hrms_shift_assignments" ADD CONSTRAINT "hrms_shift_assignments_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_shift_assignments" ADD CONSTRAINT "hrms_shift_assignments_shift_id_fkey"
    FOREIGN KEY ("shift_id") REFERENCES "hrms_shift_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_shift_assignments" ADD CONSTRAINT "hrms_shift_assignments_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_shift_assignments" ADD CONSTRAINT "hrms_shift_assignments_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "hrms_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_shift_assignments" ADD CONSTRAINT "hrms_shift_assignments_department_id_fkey"
    FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_shift_assignments" ADD CONSTRAINT "hrms_shift_assignments_branch_id_fkey"
    FOREIGN KEY ("branch_id") REFERENCES "hrms_branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_shift_roster_entries" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "shift_id" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "work_mode" TEXT NOT NULL DEFAULT 'ON_SITE',
    "notes" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_shift_roster_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hrms_shift_roster_entries_workspace_id_employee_id_date_key"
    ON "hrms_shift_roster_entries"("workspace_id", "employee_id", "date");
CREATE INDEX "hrms_shift_roster_entries_workspace_id_date_idx" ON "hrms_shift_roster_entries"("workspace_id", "date");

ALTER TABLE "hrms_shift_roster_entries" ADD CONSTRAINT "hrms_shift_roster_entries_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_shift_roster_entries" ADD CONSTRAINT "hrms_shift_roster_entries_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_shift_roster_entries" ADD CONSTRAINT "hrms_shift_roster_entries_shift_id_fkey"
    FOREIGN KEY ("shift_id") REFERENCES "hrms_shift_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 8. CreateTable: hrms_workforce_requests
CREATE TABLE "hrms_workforce_requests" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "user_id" TEXT,
    "request_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "target_date" TIMESTAMP(3),
    "end_date" TIMESTAMP(3),
    "target_employee_id" TEXT,
    "requested_minutes" INTEGER,
    "grant_comp_off" BOOLEAN NOT NULL DEFAULT false,
    "comp_off_days" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "comp_off_granted" BOOLEAN NOT NULL DEFAULT false,
    "work_mode" TEXT,
    "payload" JSONB,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approval_request_id" TEXT,
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_workforce_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "hrms_workforce_requests_workspace_id_request_type_status_idx" ON "hrms_workforce_requests"("workspace_id", "request_type", "status");
CREATE INDEX "hrms_workforce_requests_employee_id_request_type_created_at_idx" ON "hrms_workforce_requests"("employee_id", "request_type", "created_at");
CREATE INDEX "hrms_workforce_requests_approval_request_id_idx" ON "hrms_workforce_requests"("approval_request_id");

ALTER TABLE "hrms_workforce_requests" ADD CONSTRAINT "hrms_workforce_requests_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_workforce_requests" ADD CONSTRAINT "hrms_workforce_requests_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_workforce_requests" ADD CONSTRAINT "hrms_workforce_requests_target_employee_id_fkey"
    FOREIGN KEY ("target_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 9. CreateTable: hrms_workforce_policies & hrms_policy_acknowledgments
CREATE TABLE "hrms_workforce_policies" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "policy_group_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
    "scope_target_id" TEXT,
    "summary" TEXT,
    "content" TEXT NOT NULL,
    "rules" JSONB,
    "requires_acknowledgment" BOOLEAN NOT NULL DEFAULT true,
    "allow_exceptions" BOOLEAN NOT NULL DEFAULT true,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "published_by_id" TEXT,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_workforce_policies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hrms_workforce_policies_workspace_id_policy_group_id_version_key"
    ON "hrms_workforce_policies"("workspace_id", "policy_group_id", "version");
CREATE INDEX "hrms_workforce_policies_workspace_id_category_status_idx" ON "hrms_workforce_policies"("workspace_id", "category", "status");
CREATE INDEX "hrms_workforce_policies_workspace_id_scope_type_scope_target_id_idx" ON "hrms_workforce_policies"("workspace_id", "scope_type", "scope_target_id");

ALTER TABLE "hrms_workforce_policies" ADD CONSTRAINT "hrms_workforce_policies_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_policy_acknowledgments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "policy_version" INTEGER NOT NULL,
    "employee_id" TEXT NOT NULL,
    "user_id" TEXT,
    "acknowledged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,

    CONSTRAINT "hrms_policy_acknowledgments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "hrms_policy_acknowledgments_policy_id_employee_id_key" ON "hrms_policy_acknowledgments"("policy_id", "employee_id");
CREATE INDEX "hrms_policy_acknowledgments_workspace_id_employee_id_idx" ON "hrms_policy_acknowledgments"("workspace_id", "employee_id");

ALTER TABLE "hrms_policy_acknowledgments" ADD CONSTRAINT "hrms_policy_acknowledgments_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_policy_acknowledgments" ADD CONSTRAINT "hrms_policy_acknowledgments_policy_id_fkey"
    FOREIGN KEY ("policy_id") REFERENCES "hrms_workforce_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_policy_acknowledgments" ADD CONSTRAINT "hrms_policy_acknowledgments_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 10. AlterTable: attendance_records
ALTER TABLE "attendance_records" ALTER COLUMN "user_id" DROP NOT NULL;
ALTER TABLE "attendance_records" ADD COLUMN "late_minutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "attendance_records" ADD COLUMN "early_leave_minutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "attendance_records" ADD COLUMN "overtime_minutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "attendance_records" ADD COLUMN "shift_id" TEXT;
ALTER TABLE "attendance_records" ADD COLUMN "work_mode" TEXT NOT NULL DEFAULT 'ON_SITE';
ALTER TABLE "attendance_records" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'TRACKER';
ALTER TABLE "attendance_records" ADD COLUMN "reconciled_leave_id" TEXT;

CREATE UNIQUE INDEX "attendance_records_workspace_id_employee_id_date_key" ON "attendance_records"("workspace_id", "employee_id", "date");
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_shift_id_fkey"
    FOREIGN KEY ("shift_id") REFERENCES "hrms_shift_definitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 11. AlterTable: leave_requests
ALTER TABLE "leave_requests" DROP CONSTRAINT IF EXISTS "leave_requests_user_id_fkey";
ALTER TABLE "leave_requests" ALTER COLUMN "user_id" DROP NOT NULL;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "leave_requests" ADD COLUMN "leave_type_id" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN "duration_mode" TEXT NOT NULL DEFAULT 'FULL_DAY';
ALTER TABLE "leave_requests" ADD COLUMN "half_day_slot" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN "start_time" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN "end_time" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN "total_hours" DOUBLE PRECISION;
ALTER TABLE "leave_requests" ADD COLUMN "working_days_count" DOUBLE PRECISION NOT NULL DEFAULT 1;
ALTER TABLE "leave_requests" ADD COLUMN "sandwich_days_count" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "leave_requests" ADD COLUMN "holiday_days_count" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "leave_requests" ADD COLUMN "weekly_off_days_count" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "leave_requests" ADD COLUMN "document_ids" JSONB;
ALTER TABLE "leave_requests" ADD COLUMN "approval_request_id" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN "extended_from_id" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN "timezone" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN "overlap_warning" JSONB;
ALTER TABLE "leave_requests" ADD COLUMN "cancelled_by_id" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN "cancelled_at" TIMESTAMP(3);
ALTER TABLE "leave_requests" ADD COLUMN "cancellation_reason" TEXT;

CREATE INDEX "leave_requests_approval_request_id_idx" ON "leave_requests"("approval_request_id");
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_leave_type_id_fkey"
    FOREIGN KEY ("leave_type_id") REFERENCES "hrms_leave_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_extended_from_id_fkey"
    FOREIGN KEY ("extended_from_id") REFERENCES "leave_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
