-- HRMS Part 05: Employee Self-Service, Manager Self-Service, Centralized HR Settings, Analytics & Automation

-- 1. Extend hrms_workspace_settings with workspace customization, numbering, notification, approval & retention governance
ALTER TABLE "hrms_workspace_settings"
  ADD COLUMN IF NOT EXISTS "workspace_feature_toggles" JSONB,
  ADD COLUMN IF NOT EXISTS "numbering_formats" JSONB,
  ADD COLUMN IF NOT EXISTS "notification_preferences" JSONB,
  ADD COLUMN IF NOT EXISTS "approval_workflow_config" JSONB,
  ADD COLUMN IF NOT EXISTS "retention_and_export_policy" JSONB;

-- 2. Analytics & reporting composite indexes on employees
CREATE INDEX IF NOT EXISTS "employees_workspace_id_joining_date_idx" ON "employees"("workspace_id", "joining_date");
CREATE INDEX IF NOT EXISTS "employees_workspace_id_exit_date_idx" ON "employees"("workspace_id", "exit_date");

-- 3. Profile correction requests for restricted employee information
CREATE TABLE IF NOT EXISTS "hrms_profile_correction_requests" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "request_number" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "section" TEXT NOT NULL DEFAULT 'EMPLOYMENT',
  "requested_changes_json" JSONB,
  "encrypted_payload" TEXT,
  "reason" TEXT NOT NULL,
  "supporting_asset_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "approval_request_id" TEXT,
  "reviewed_by_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "review_notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_profile_correction_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_profile_correction_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_profile_correction_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hrms_profile_correction_requests_workspace_id_request_number_key" ON "hrms_profile_correction_requests"("workspace_id", "request_number");
CREATE INDEX IF NOT EXISTS "hrms_profile_correction_requests_workspace_id_status_created_at_idx" ON "hrms_profile_correction_requests"("workspace_id", "status", "created_at");
CREATE INDEX IF NOT EXISTS "hrms_profile_correction_requests_workspace_id_employee_id_idx" ON "hrms_profile_correction_requests"("workspace_id", "employee_id");

-- 4. Employee tax declarations & investment proofs
CREATE TABLE IF NOT EXISTS "hrms_tax_declarations" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "fiscal_year" TEXT NOT NULL,
  "tax_regime" TEXT NOT NULL DEFAULT 'NEW_REGIME',
  "declarations_json" JSONB NOT NULL DEFAULT '{}',
  "total_declared_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "verified_amount" DECIMAL(14,2),
  "proof_asset_ids" JSONB,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "verified_by_id" TEXT,
  "verified_at" TIMESTAMP(3),
  "reviewer_notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_tax_declarations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_tax_declarations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_tax_declarations_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hrms_tax_declarations_workspace_id_employee_id_fiscal_year_key" ON "hrms_tax_declarations"("workspace_id", "employee_id", "fiscal_year");
CREATE INDEX IF NOT EXISTS "hrms_tax_declarations_workspace_id_fiscal_year_status_idx" ON "hrms_tax_declarations"("workspace_id", "fiscal_year", "status");

-- 5. Custom HR forms & submissions
CREATE TABLE IF NOT EXISTS "hrms_custom_forms" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "form_type" TEXT NOT NULL DEFAULT 'GENERAL',
  "fields_json" JSONB NOT NULL DEFAULT '[]',
  "target_department_ids" JSONB,
  "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_custom_forms_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_custom_forms_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hrms_custom_forms_workspace_id_code_key" ON "hrms_custom_forms"("workspace_id", "code");
CREATE INDEX IF NOT EXISTS "hrms_custom_forms_workspace_id_form_type_is_active_idx" ON "hrms_custom_forms"("workspace_id", "form_type", "is_active");

CREATE TABLE IF NOT EXISTS "hrms_custom_form_submissions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "form_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "responses_json" JSONB NOT NULL DEFAULT '{}',
  "submitted_by_id" TEXT,
  "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_custom_form_submissions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_custom_form_submissions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_custom_form_submissions_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "hrms_custom_forms"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_custom_form_submissions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hrms_custom_form_submissions_workspace_id_form_id_idx" ON "hrms_custom_form_submissions"("workspace_id", "form_id");
CREATE INDEX IF NOT EXISTS "hrms_custom_form_submissions_workspace_id_employee_id_idx" ON "hrms_custom_form_submissions"("workspace_id", "employee_id");

-- 6. Department-level & employee-level HR policy exceptions
CREATE TABLE IF NOT EXISTS "hrms_policy_exceptions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "policy_area" TEXT NOT NULL DEFAULT 'CUSTOM',
  "scope_type" TEXT NOT NULL DEFAULT 'EMPLOYEE',
  "department_id" TEXT,
  "employee_id" TEXT,
  "override_rules_json" JSONB NOT NULL DEFAULT '{}',
  "reason" TEXT NOT NULL,
  "effective_from" TIMESTAMP(3) NOT NULL,
  "effective_to" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "approved_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_policy_exceptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_policy_exceptions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_policy_exceptions_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hrms_policy_exceptions_workspace_id_code_key" ON "hrms_policy_exceptions"("workspace_id", "code");
CREATE INDEX IF NOT EXISTS "hrms_policy_exceptions_workspace_id_policy_area_status_idx" ON "hrms_policy_exceptions"("workspace_id", "policy_area", "status");

-- 7. Manager-initiated approval-backed team transfer requests
CREATE TABLE IF NOT EXISTS "hrms_team_transfer_requests" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "request_number" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "requested_by_id" TEXT NOT NULL,
  "target_department_id" TEXT,
  "target_branch_id" TEXT,
  "target_team_id" TEXT,
  "target_designation_id" TEXT,
  "target_manager_employee_id" TEXT,
  "effective_date" TIMESTAMP(3) NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  "approval_request_id" TEXT,
  "decided_by_id" TEXT,
  "decided_at" TIMESTAMP(3),
  "decision_notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_team_transfer_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_team_transfer_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "hrms_team_transfer_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "hrms_team_transfer_requests_workspace_id_request_number_key" ON "hrms_team_transfer_requests"("workspace_id", "request_number");
CREATE INDEX IF NOT EXISTS "hrms_team_transfer_requests_workspace_id_status_idx" ON "hrms_team_transfer_requests"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "hrms_team_transfer_requests_workspace_id_employee_id_idx" ON "hrms_team_transfer_requests"("workspace_id", "employee_id");

-- 8. HRMS scheduled & manual automation sweep run logs
CREATE TABLE IF NOT EXISTS "hrms_automation_run_logs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "trigger_mode" TEXT NOT NULL DEFAULT 'SCHEDULED',
  "triggered_by_id" TEXT,
  "events_evaluated" INTEGER NOT NULL DEFAULT 0,
  "notifications_dispatched" INTEGER NOT NULL DEFAULT 0,
  "deduplicated_skips" INTEGER NOT NULL DEFAULT 0,
  "errors_count" INTEGER NOT NULL DEFAULT 0,
  "summary_json" JSONB,
  "duration_ms" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_automation_run_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hrms_automation_run_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hrms_automation_run_logs_workspace_id_created_at_idx" ON "hrms_automation_run_logs"("workspace_id", "created_at");
