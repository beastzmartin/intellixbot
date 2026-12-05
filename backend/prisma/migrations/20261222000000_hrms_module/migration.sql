-- HRMS Module Migration (additive & non-breaking)

-- 1. Create organizational structure & HRMS master tables first (referenced by employees)

CREATE TABLE "hrms_legal_entities" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "registration_number" TEXT,
    "tax_id" TEXT,
    "country" TEXT,
    "state" TEXT,
    "address" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_legal_entities_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_branches" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "legal_entity_id" TEXT,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "country" TEXT,
    "postal_code" TEXT,
    "timezone" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "head_employee_id" TEXT,
    "is_headquarters" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_branches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_job_grades" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "rank_order" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "min_salary" INTEGER,
    "max_salary" INTEGER,
    "currency" TEXT DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_job_grades_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_designations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "department_id" TEXT,
    "job_grade_id" TEXT,
    "level" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_designations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_teams" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "department_id" TEXT,
    "branch_id" TEXT,
    "lead_employee_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_teams_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_employee_categories" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "color" TEXT DEFAULT '#4f46e5',
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_employee_categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_custom_field_definitions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "field_type" TEXT NOT NULL DEFAULT 'TEXT',
    "section" TEXT NOT NULL DEFAULT 'EMPLOYMENT',
    "options" JSONB,
    "is_required" BOOLEAN NOT NULL DEFAULT false,
    "is_confidential" BOOLEAN NOT NULL DEFAULT false,
    "is_filterable" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_custom_field_definitions_pkey" PRIMARY KEY ("id")
);

-- 2. Extend existing employees table in-place (preserving all existing employee/attendance/leave records)

ALTER TABLE "employees" DROP CONSTRAINT IF EXISTS "employees_user_id_fkey";
ALTER TABLE "employees" ALTER COLUMN "user_id" DROP NOT NULL;

ALTER TABLE "employees"
    ADD COLUMN "first_name" TEXT,
    ADD COLUMN "last_name" TEXT,
    ADD COLUMN "work_email" TEXT,
    ADD COLUMN "personal_email" TEXT,
    ADD COLUMN "designation_id" TEXT,
    ADD COLUMN "job_grade_id" TEXT,
    ADD COLUMN "branch_id" TEXT,
    ADD COLUMN "legal_entity_id" TEXT,
    ADD COLUMN "team_id" TEXT,
    ADD COLUMN "category_id" TEXT,
    ADD COLUMN "primary_manager_employee_id" TEXT,
    ADD COLUMN "secondary_manager_employee_id" TEXT,
    ADD COLUMN "work_mode" TEXT,
    ADD COLUMN "work_location" TEXT,
    ADD COLUMN "probation_end_date" TIMESTAMP(3),
    ADD COLUMN "confirmation_date" TIMESTAMP(3),
    ADD COLUMN "exit_date" TIMESTAMP(3),
    ADD COLUMN "exit_reason" TEXT,
    ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "personal_info" JSONB,
    ADD COLUMN "emergency_contacts" JSONB,
    ADD COLUMN "qualifications" JSONB,
    ADD COLUMN "previous_employment" JSONB,
    ADD COLUMN "bank_details_encrypted" TEXT,
    ADD COLUMN "confidential_info_encrypted" TEXT,
    ADD COLUMN "custom_field_values" JSONB,
    ADD COLUMN "archived_at" TIMESTAMP(3),
    ADD COLUMN "archived_by_id" TEXT;

-- 3. Employment history, document templates, employee documents, versions, HR settings & audit logs

CREATE TABLE "hrms_employment_history" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "change_type" TEXT NOT NULL,
    "effective_date" TIMESTAMP(3) NOT NULL,
    "previous_values" JSONB,
    "new_values" JSONB,
    "reason" TEXT,
    "notes" TEXT,
    "actor_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hrms_employment_history_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_document_templates" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "category" TEXT NOT NULL DEFAULT 'OTHER',
    "description" TEXT,
    "body_template" TEXT NOT NULL,
    "requires_acknowledgment" BOOLEAN NOT NULL DEFAULT false,
    "default_expiry_days" INTEGER,
    "is_confidential" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_document_templates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_employee_documents" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "template_id" TEXT,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'OTHER',
    "description" TEXT,
    "document_number" TEXT,
    "issue_date" TIMESTAMP(3),
    "expiry_date" TIMESTAMP(3),
    "reminder_days_before" INTEGER NOT NULL DEFAULT 30,
    "last_reminder_sent_at" TIMESTAMP(3),
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "current_asset_id" TEXT,
    "generated_content" TEXT,
    "visibility" TEXT NOT NULL DEFAULT 'EMPLOYEE_AND_HR',
    "is_confidential" BOOLEAN NOT NULL DEFAULT false,
    "requires_acknowledgment" BOOLEAN NOT NULL DEFAULT false,
    "acknowledged_at" TIMESTAMP(3),
    "acknowledged_by_user_id" TEXT,
    "acknowledgment_note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "uploaded_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_employee_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_document_versions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "version_number" INTEGER NOT NULL,
    "asset_id" TEXT,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL DEFAULT 0,
    "change_note" TEXT,
    "uploaded_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hrms_document_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_workspace_settings" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_code_prefix" TEXT NOT NULL DEFAULT 'EMP-',
    "employee_code_padding" INTEGER NOT NULL DEFAULT 4,
    "default_probation_days" INTEGER NOT NULL DEFAULT 90,
    "document_expiry_reminder_days" JSONB NOT NULL DEFAULT '[30,14,7]',
    "require_acknowledgment_contracts" BOOLEAN NOT NULL DEFAULT true,
    "auto_link_members_by_contact" BOOLEAN NOT NULL DEFAULT true,
    "field_permissions" JSONB,
    "document_permissions" JSONB,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_workspace_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hrms_audit_logs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "actor_id" TEXT,
    "employee_id" TEXT,
    "document_id" TEXT,
    "category" TEXT NOT NULL DEFAULT 'PROFILE',
    "action" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT,
    "summary" TEXT NOT NULL,
    "metadata" JSONB,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hrms_audit_logs_pkey" PRIMARY KEY ("id")
);

-- 4. Unique constraints & indexes

CREATE UNIQUE INDEX "hrms_legal_entities_workspace_id_name_key" ON "hrms_legal_entities"("workspace_id", "name");
CREATE INDEX "hrms_legal_entities_workspace_id_status_idx" ON "hrms_legal_entities"("workspace_id", "status");

CREATE UNIQUE INDEX "hrms_branches_workspace_id_name_key" ON "hrms_branches"("workspace_id", "name");
CREATE INDEX "hrms_branches_workspace_id_status_idx" ON "hrms_branches"("workspace_id", "status");
CREATE INDEX "hrms_branches_legal_entity_id_idx" ON "hrms_branches"("legal_entity_id");

CREATE UNIQUE INDEX "hrms_job_grades_workspace_id_code_key" ON "hrms_job_grades"("workspace_id", "code");
CREATE INDEX "hrms_job_grades_workspace_id_rank_order_idx" ON "hrms_job_grades"("workspace_id", "rank_order");

CREATE UNIQUE INDEX "hrms_designations_workspace_id_name_key" ON "hrms_designations"("workspace_id", "name");
CREATE INDEX "hrms_designations_workspace_id_status_idx" ON "hrms_designations"("workspace_id", "status");

CREATE UNIQUE INDEX "hrms_teams_workspace_id_name_key" ON "hrms_teams"("workspace_id", "name");
CREATE INDEX "hrms_teams_workspace_id_department_id_idx" ON "hrms_teams"("workspace_id", "department_id");

CREATE UNIQUE INDEX "hrms_employee_categories_workspace_id_name_key" ON "hrms_employee_categories"("workspace_id", "name");
CREATE INDEX "hrms_employee_categories_workspace_id_status_idx" ON "hrms_employee_categories"("workspace_id", "status");

CREATE UNIQUE INDEX "hrms_custom_field_definitions_workspace_id_key_key" ON "hrms_custom_field_definitions"("workspace_id", "key");
CREATE INDEX "hrms_custom_field_definitions_workspace_id_is_active_sort_o_idx" ON "hrms_custom_field_definitions"("workspace_id", "is_active", "sort_order");

CREATE INDEX "employees_workspace_id_branch_id_idx" ON "employees"("workspace_id", "branch_id");
CREATE INDEX "employees_workspace_id_legal_entity_id_idx" ON "employees"("workspace_id", "legal_entity_id");
CREATE INDEX "employees_workspace_id_team_id_idx" ON "employees"("workspace_id", "team_id");
CREATE INDEX "employees_workspace_id_category_id_idx" ON "employees"("workspace_id", "category_id");
CREATE INDEX "employees_primary_manager_employee_id_idx" ON "employees"("primary_manager_employee_id");
CREATE INDEX "employees_secondary_manager_employee_id_idx" ON "employees"("secondary_manager_employee_id");

CREATE INDEX "hrms_employment_history_workspace_id_employee_id_effective__idx" ON "hrms_employment_history"("workspace_id", "employee_id", "effective_date");

CREATE UNIQUE INDEX "hrms_document_templates_workspace_id_name_key" ON "hrms_document_templates"("workspace_id", "name");
CREATE INDEX "hrms_document_templates_workspace_id_category_status_idx" ON "hrms_document_templates"("workspace_id", "category", "status");

CREATE INDEX "hrms_employee_documents_workspace_id_employee_id_status_idx" ON "hrms_employee_documents"("workspace_id", "employee_id", "status");
CREATE INDEX "hrms_employee_documents_workspace_id_category_idx" ON "hrms_employee_documents"("workspace_id", "category");
CREATE INDEX "hrms_employee_documents_workspace_id_expiry_date_idx" ON "hrms_employee_documents"("workspace_id", "expiry_date");

CREATE UNIQUE INDEX "hrms_document_versions_document_id_version_number_key" ON "hrms_document_versions"("document_id", "version_number");
CREATE INDEX "hrms_document_versions_workspace_id_document_id_idx" ON "hrms_document_versions"("workspace_id", "document_id");

CREATE UNIQUE INDEX "hrms_workspace_settings_workspace_id_key" ON "hrms_workspace_settings"("workspace_id");

CREATE INDEX "hrms_audit_logs_workspace_id_created_at_idx" ON "hrms_audit_logs"("workspace_id", "created_at");
CREATE INDEX "hrms_audit_logs_workspace_id_employee_id_created_at_idx" ON "hrms_audit_logs"("workspace_id", "employee_id", "created_at");
CREATE INDEX "hrms_audit_logs_workspace_id_category_created_at_idx" ON "hrms_audit_logs"("workspace_id", "category", "created_at");

-- 5. Foreign keys

ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_designation_id_fkey" FOREIGN KEY ("designation_id") REFERENCES "hrms_designations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_job_grade_id_fkey" FOREIGN KEY ("job_grade_id") REFERENCES "hrms_job_grades"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "hrms_branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "hrms_legal_entities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "hrms_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "hrms_employee_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_primary_manager_employee_id_fkey" FOREIGN KEY ("primary_manager_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_secondary_manager_employee_id_fkey" FOREIGN KEY ("secondary_manager_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "hrms_legal_entities" ADD CONSTRAINT "hrms_legal_entities_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hrms_branches" ADD CONSTRAINT "hrms_branches_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_branches" ADD CONSTRAINT "hrms_branches_legal_entity_id_fkey" FOREIGN KEY ("legal_entity_id") REFERENCES "hrms_legal_entities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_branches" ADD CONSTRAINT "hrms_branches_head_employee_id_fkey" FOREIGN KEY ("head_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "hrms_job_grades" ADD CONSTRAINT "hrms_job_grades_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hrms_designations" ADD CONSTRAINT "hrms_designations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_designations" ADD CONSTRAINT "hrms_designations_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_designations" ADD CONSTRAINT "hrms_designations_job_grade_id_fkey" FOREIGN KEY ("job_grade_id") REFERENCES "hrms_job_grades"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "hrms_teams" ADD CONSTRAINT "hrms_teams_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_teams" ADD CONSTRAINT "hrms_teams_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_teams" ADD CONSTRAINT "hrms_teams_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "hrms_branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_teams" ADD CONSTRAINT "hrms_teams_lead_employee_id_fkey" FOREIGN KEY ("lead_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "hrms_employee_categories" ADD CONSTRAINT "hrms_employee_categories_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hrms_custom_field_definitions" ADD CONSTRAINT "hrms_custom_field_definitions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hrms_employment_history" ADD CONSTRAINT "hrms_employment_history_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employment_history" ADD CONSTRAINT "hrms_employment_history_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hrms_document_templates" ADD CONSTRAINT "hrms_document_templates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hrms_employee_documents" ADD CONSTRAINT "hrms_employee_documents_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_documents" ADD CONSTRAINT "hrms_employee_documents_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_documents" ADD CONSTRAINT "hrms_employee_documents_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "hrms_document_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "hrms_document_versions" ADD CONSTRAINT "hrms_document_versions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_document_versions" ADD CONSTRAINT "hrms_document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "hrms_employee_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hrms_workspace_settings" ADD CONSTRAINT "hrms_workspace_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "hrms_audit_logs" ADD CONSTRAINT "hrms_audit_logs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_audit_logs" ADD CONSTRAINT "hrms_audit_logs_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_audit_logs" ADD CONSTRAINT "hrms_audit_logs_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "hrms_employee_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
