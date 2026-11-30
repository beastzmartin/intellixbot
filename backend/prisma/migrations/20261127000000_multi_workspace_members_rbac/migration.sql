-- Migration: Multi-Workspace Management, Members, Invitations, Granular RBAC, Employees, Attendance & Leave
-- Safe, additive, idempotent migration preserving all existing user, task, project, department, and membership records.

-- 1. Users extensions
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_active_at" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_key" ON "users"("email") WHERE "email" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "users_email_idx" ON "users"("email");

-- 2. Workspaces extensions
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "logo_url" TEXT;
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "business_name" TEXT;
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "industry_type" TEXT;
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "contact_email" TEXT;
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "contact_phone" TEXT;
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "business_address" TEXT;
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "brand_name" TEXT;
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "brand_color" TEXT;
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "language" TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "date_format" TEXT NOT NULL DEFAULT 'YYYY-MM-DD';
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "time_format" TEXT NOT NULL DEFAULT '12H';
ALTER TABLE "workspaces" ADD COLUMN IF NOT EXISTS "storage_used_bytes" DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "workspaces_slug_idx" ON "workspaces"("slug");

-- 3. Workspace Memberships extensions
ALTER TABLE "workspace_memberships" ADD COLUMN IF NOT EXISTS "department_id" TEXT;
ALTER TABLE "workspace_memberships" ADD COLUMN IF NOT EXISTS "designation" TEXT;
ALTER TABLE "workspace_memberships" ADD COLUMN IF NOT EXISTS "reporting_manager_id" TEXT;
ALTER TABLE "workspace_memberships" ADD COLUMN IF NOT EXISTS "employment_type" TEXT;
ALTER TABLE "workspace_memberships" ADD COLUMN IF NOT EXISTS "employee_code" TEXT;
ALTER TABLE "workspace_memberships" ADD COLUMN IF NOT EXISTS "last_active_at" TIMESTAMP(3);
ALTER TABLE "workspace_memberships" ADD COLUMN IF NOT EXISTS "deactivated_at" TIMESTAMP(3);
ALTER TABLE "workspace_memberships" ADD COLUMN IF NOT EXISTS "removed_at" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "workspace_memberships_workspace_id_department_id_idx" ON "workspace_memberships"("workspace_id", "department_id");

-- 4. Role Permissions Scope & Overrides
ALTER TABLE "role_permissions" ADD COLUMN IF NOT EXISTS "scope" TEXT NOT NULL DEFAULT 'ALL';
ALTER TABLE "role_permissions" ADD COLUMN IF NOT EXISTS "granted" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "member_permission_overrides" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "membership_id" TEXT NOT NULL,
  "permission_id" TEXT NOT NULL,
  "effect" TEXT NOT NULL DEFAULT 'ALLOW',
  "scope" TEXT NOT NULL DEFAULT 'ALL',
  "granted_by" TEXT,
  "reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "member_permission_overrides_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "member_permission_overrides_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "workspace_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "member_permission_overrides_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "member_permission_overrides_membership_id_permission_id_key" ON "member_permission_overrides"("membership_id", "permission_id");
CREATE INDEX IF NOT EXISTS "member_permission_overrides_workspace_id_membership_id_idx" ON "member_permission_overrides"("workspace_id", "membership_id");

-- 5. Invitations multi-channel & HR metadata
ALTER TABLE "invitations" ALTER COLUMN "recipient_phone_number" DROP NOT NULL;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "recipient_email" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "full_name" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "department_id" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "designation" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "reporting_manager_id" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "joining_date" TIMESTAMP(3);
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "employment_type" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "custom_permissions" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "personal_message" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "delivery_channels" TEXT NOT NULL DEFAULT 'LINK';
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "delivery_status" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "delivery_error" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "provider_message_id" TEXT;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "resend_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "last_sent_at" TIMESTAMP(3);
ALTER TABLE "invitations" ADD COLUMN IF NOT EXISTS "failed_at" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "invitations_recipient_email_status_idx" ON "invitations"("recipient_email", "status");

-- 6. Audit Logs diffs & result
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "previous_values" TEXT;
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "new_values" TEXT;
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "result" TEXT NOT NULL DEFAULT 'SUCCESS';
CREATE INDEX IF NOT EXISTS "audit_logs_workspace_id_created_at_idx" ON "audit_logs"("workspace_id", "created_at");

-- 7. Workspace Settings & User Preferences
CREATE TABLE IF NOT EXISTS "workspace_settings" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "custom_branding" TEXT,
  "default_task_priority" TEXT NOT NULL DEFAULT 'MEDIUM',
  "default_task_statuses" TEXT,
  "default_due_date_offset_days" INTEGER,
  "task_assignment_rules" TEXT,
  "default_reminder_minutes" INTEGER,
  "require_task_approval" BOOLEAN NOT NULL DEFAULT false,
  "working_days" TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
  "work_start_time" TEXT NOT NULL DEFAULT '09:00',
  "work_end_time" TEXT NOT NULL DEFAULT '18:00',
  "weekly_holidays" TEXT NOT NULL DEFAULT '[6,7]',
  "attendance_rules" TEXT,
  "leave_policies" TEXT,
  "employee_onboarding_prefs" TEXT,
  "in_app_notifications" BOOLEAN NOT NULL DEFAULT true,
  "email_notifications" BOOLEAN NOT NULL DEFAULT true,
  "whatsapp_notifications" BOOLEAN NOT NULL DEFAULT false,
  "task_reminders" BOOLEAN NOT NULL DEFAULT true,
  "project_notifications" BOOLEAN NOT NULL DEFAULT true,
  "attendance_alerts" BOOLEAN NOT NULL DEFAULT true,
  "invitation_notifications" BOOLEAN NOT NULL DEFAULT true,
  "invitation_permissions" TEXT NOT NULL DEFAULT 'ADMIN_AND_OWNER',
  "session_timeout_minutes" INTEGER NOT NULL DEFAULT 43200,
  "require_otp_for_sensitive_action" BOOLEAN NOT NULL DEFAULT false,
  "access_policy" TEXT,
  "auth_preferences" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workspace_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workspace_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_settings_workspace_id_key" ON "workspace_settings"("workspace_id");

CREATE TABLE IF NOT EXISTS "user_workspace_preferences" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "last_active_workspace_id" TEXT,
  "last_active_organization_id" TEXT,
  "preferences" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_workspace_preferences_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_workspace_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "user_workspace_preferences_user_id_key" ON "user_workspace_preferences"("user_id");
CREATE INDEX IF NOT EXISTS "user_workspace_preferences_last_active_workspace_id_idx" ON "user_workspace_preferences"("last_active_workspace_id");

-- 8. Employees, Attendance & Leave
CREATE TABLE IF NOT EXISTS "employees" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "membership_id" TEXT,
  "employee_code" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "email" TEXT,
  "phone_number" TEXT,
  "avatar_url" TEXT,
  "department_id" TEXT,
  "designation" TEXT,
  "reporting_manager_id" TEXT,
  "employment_type" TEXT NOT NULL DEFAULT 'FULL_TIME',
  "joining_date" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "settings" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "employees_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "employees_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employees_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "workspace_memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "employees_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "employees_membership_id_key" ON "employees"("membership_id");
CREATE UNIQUE INDEX IF NOT EXISTS "employees_workspace_id_user_id_key" ON "employees"("workspace_id", "user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "employees_workspace_id_employee_code_key" ON "employees"("workspace_id", "employee_code");
CREATE INDEX IF NOT EXISTS "employees_workspace_id_status_idx" ON "employees"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "employees_workspace_id_department_id_idx" ON "employees"("workspace_id", "department_id");
CREATE INDEX IF NOT EXISTS "employees_reporting_manager_id_idx" ON "employees"("reporting_manager_id");

CREATE TABLE IF NOT EXISTS "attendance_records" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PRESENT',
  "check_in_at" TIMESTAMP(3),
  "check_out_at" TIMESTAMP(3),
  "work_minutes" INTEGER NOT NULL DEFAULT 0,
  "notes" TEXT,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_records_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_records_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "attendance_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_records_workspace_id_user_id_date_key" ON "attendance_records"("workspace_id", "user_id", "date");
CREATE INDEX IF NOT EXISTS "attendance_records_workspace_id_date_idx" ON "attendance_records"("workspace_id", "date");
CREATE INDEX IF NOT EXISTS "attendance_records_employee_id_date_idx" ON "attendance_records"("employee_id", "date");

CREATE TABLE IF NOT EXISTS "leave_requests" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "leave_type" TEXT NOT NULL DEFAULT 'ANNUAL',
  "start_date" TIMESTAMP(3) NOT NULL,
  "end_date" TIMESTAMP(3) NOT NULL,
  "total_days" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "reason" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "reviewed_by_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "review_comment" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "leave_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "leave_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "leave_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "leave_requests_workspace_id_status_idx" ON "leave_requests"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "leave_requests_employee_id_status_idx" ON "leave_requests"("employee_id", "status");
CREATE INDEX IF NOT EXISTS "leave_requests_user_id_status_idx" ON "leave_requests"("user_id", "status");

-- 9. Subscriptions & Invoices
CREATE TABLE IF NOT EXISTS "workspace_subscriptions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "plan_code" TEXT NOT NULL DEFAULT 'FREE',
  "plan_name" TEXT NOT NULL DEFAULT 'Free Plan',
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "member_limit" INTEGER NOT NULL DEFAULT 25,
  "storage_limit_mb" INTEGER NOT NULL DEFAULT 5120,
  "features" TEXT,
  "billing_cycle" TEXT NOT NULL DEFAULT 'MONTHLY',
  "billing_email" TEXT,
  "current_period_start" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "current_period_end" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workspace_subscriptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workspace_subscriptions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_subscriptions_workspace_id_key" ON "workspace_subscriptions"("workspace_id");

CREATE TABLE IF NOT EXISTS "workspace_invoices" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "subscription_id" TEXT NOT NULL,
  "invoice_number" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "status" TEXT NOT NULL DEFAULT 'PAID',
  "period_start" TIMESTAMP(3) NOT NULL,
  "period_end" TIMESTAMP(3) NOT NULL,
  "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "pdf_url" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workspace_invoices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workspace_invoices_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "workspace_invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "workspace_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_invoices_invoice_number_key" ON "workspace_invoices"("invoice_number");
CREATE INDEX IF NOT EXISTS "workspace_invoices_workspace_id_issued_at_idx" ON "workspace_invoices"("workspace_id", "issued_at");
