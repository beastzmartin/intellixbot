-- HRMS Part 03: Payroll & Compensation Engine

-- 1. hrms_payroll_settings
CREATE TABLE "hrms_payroll_settings" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "cycle_frequency" TEXT NOT NULL DEFAULT 'MONTHLY',
    "pay_period_start_day" INTEGER NOT NULL DEFAULT 1,
    "attendance_cutoff_day" INTEGER NOT NULL DEFAULT 25,
    "pay_day_of_month" INTEGER NOT NULL DEFAULT 1,
    "lop_day_basis" TEXT NOT NULL DEFAULT 'CALENDAR_DAYS',
    "standard_working_days" DECIMAL(6,2) NOT NULL DEFAULT 26,
    "standard_daily_hours" DECIMAL(5,2) NOT NULL DEFAULT 8,
    "rounding_mode" TEXT NOT NULL DEFAULT 'NEAREST_UNIT',
    "fiscal_year_start_month" INTEGER NOT NULL DEFAULT 4,
    "jurisdiction" TEXT NOT NULL DEFAULT 'IN',
    "statutory_enabled" BOOLEAN NOT NULL DEFAULT true,
    "require_statutory_verification" BOOLEAN NOT NULL DEFAULT true,
    "require_separate_approver" BOOLEAN NOT NULL DEFAULT true,
    "variance_alert_threshold_pct" DECIMAL(6,2) NOT NULL DEFAULT 15,
    "auto_publish_payslips_on_finalize" BOOLEAN NOT NULL DEFAULT false,
    "bank_export_format" TEXT NOT NULL DEFAULT 'CSV_GENERIC',
    "approval_workflow_id" TEXT,
    "approval_chain_config" JSONB,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_payroll_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_payroll_settings_workspace_id_key" ON "hrms_payroll_settings"("workspace_id");
ALTER TABLE "hrms_payroll_settings" ADD CONSTRAINT "hrms_payroll_settings_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. hrms_salary_components
CREATE TABLE "hrms_salary_components" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "component_type" TEXT NOT NULL,
    "sub_category" TEXT NOT NULL DEFAULT 'ALLOWANCE',
    "pay_nature" TEXT NOT NULL DEFAULT 'FIXED',
    "calc_method" TEXT NOT NULL DEFAULT 'FLAT_AMOUNT',
    "default_value" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "formula_expression" TEXT,
    "is_taxable" BOOLEAN NOT NULL DEFAULT true,
    "is_pf_wage_eligible" BOOLEAN NOT NULL DEFAULT false,
    "is_esi_wage_eligible" BOOLEAN NOT NULL DEFAULT true,
    "is_pt_wage_eligible" BOOLEAN NOT NULL DEFAULT true,
    "is_prorated_on_lop" BOOLEAN NOT NULL DEFAULT true,
    "include_in_ctc" BOOLEAN NOT NULL DEFAULT true,
    "include_in_gross" BOOLEAN NOT NULL DEFAULT true,
    "include_in_net" BOOLEAN NOT NULL DEFAULT true,
    "show_on_payslip" BOOLEAN NOT NULL DEFAULT true,
    "payslip_order" INTEGER NOT NULL DEFAULT 100,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_salary_components_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_salary_components_workspace_id_code_key" ON "hrms_salary_components"("workspace_id", "code");
CREATE INDEX "hrms_salary_components_workspace_id_component_type_is_active_idx" ON "hrms_salary_components"("workspace_id", "component_type", "is_active");
ALTER TABLE "hrms_salary_components" ADD CONSTRAINT "hrms_salary_components_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. hrms_salary_templates
CREATE TABLE "hrms_salary_templates" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "wage_type" TEXT NOT NULL DEFAULT 'MONTHLY',
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
    "designation_id" TEXT,
    "job_grade_id" TEXT,
    "department_id" TEXT,
    "employment_type" TEXT,
    "employee_id" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "default_annual_ctc" DECIMAL(14,2),
    "components" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_salary_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_salary_templates_workspace_id_code_key" ON "hrms_salary_templates"("workspace_id", "code");
CREATE INDEX "hrms_salary_templates_workspace_id_scope_type_is_active_idx" ON "hrms_salary_templates"("workspace_id", "scope_type", "is_active");
ALTER TABLE "hrms_salary_templates" ADD CONSTRAINT "hrms_salary_templates_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_salary_templates" ADD CONSTRAINT "hrms_salary_templates_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. hrms_employee_compensations
CREATE TABLE "hrms_employee_compensations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "template_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "wage_type" TEXT NOT NULL DEFAULT 'MONTHLY',
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "annual_ctc" DECIMAL(14,2) NOT NULL,
    "monthly_ctc" DECIMAL(14,2) NOT NULL,
    "monthly_gross" DECIMAL(14,2) NOT NULL,
    "monthly_net_estimate" DECIMAL(14,2) NOT NULL,
    "fixed_annual_amount" DECIMAL(14,2) NOT NULL,
    "variable_annual_target" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "hourly_rate" DECIMAL(14,4),
    "daily_rate" DECIMAL(14,4),
    "overtime_hourly_multiplier" DECIMAL(6,2) NOT NULL DEFAULT 1.5,
    "tax_regime" TEXT NOT NULL DEFAULT 'NEW',
    "statutory_config" JSONB NOT NULL,
    "components_encrypted" TEXT NOT NULL,
    "notes_encrypted" TEXT,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "revision_reason" TEXT,
    "created_by_id" TEXT,
    "approved_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_employee_compensations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_employee_compensations_workspace_id_employee_id_version_key" ON "hrms_employee_compensations"("workspace_id", "employee_id", "version");
CREATE INDEX "hrms_employee_compensations_workspace_id_employee_id_status_effective_from_idx" ON "hrms_employee_compensations"("workspace_id", "employee_id", "status", "effective_from");
ALTER TABLE "hrms_employee_compensations" ADD CONSTRAINT "hrms_employee_compensations_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_compensations" ADD CONSTRAINT "hrms_employee_compensations_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_compensations" ADD CONSTRAINT "hrms_employee_compensations_template_id_fkey"
    FOREIGN KEY ("template_id") REFERENCES "hrms_salary_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. hrms_salary_revisions
CREATE TABLE "hrms_salary_revisions" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "previous_compensation_id" TEXT,
    "new_compensation_id" TEXT NOT NULL,
    "revision_type" TEXT NOT NULL DEFAULT 'INCREMENT',
    "effective_from" TIMESTAMP(3) NOT NULL,
    "previous_annual_ctc" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "new_annual_ctc" DECIMAL(14,2) NOT NULL,
    "increment_amount" DECIMAL(14,2) NOT NULL,
    "increment_pct" DECIMAL(8,4) NOT NULL,
    "arrears_applicable" BOOLEAN NOT NULL DEFAULT false,
    "arrears_from_date" TIMESTAMP(3),
    "total_arrears_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "approval_request_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "created_by_id" TEXT,
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_salary_revisions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_salary_revisions_workspace_id_employee_id_effective_from_idx" ON "hrms_salary_revisions"("workspace_id", "employee_id", "effective_from");
CREATE INDEX "hrms_salary_revisions_approval_request_id_idx" ON "hrms_salary_revisions"("approval_request_id");
ALTER TABLE "hrms_salary_revisions" ADD CONSTRAINT "hrms_salary_revisions_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_salary_revisions" ADD CONSTRAINT "hrms_salary_revisions_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 6. hrms_payroll_arrears
CREATE TABLE "hrms_payroll_arrears" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "revision_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "delta_basic" DECIMAL(14,2) NOT NULL,
    "delta_gross" DECIMAL(14,2) NOT NULL,
    "delta_employer_contribution" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "net_arrear_amount" DECIMAL(14,2) NOT NULL,
    "breakdown" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_PAYOUT',
    "applied_payroll_run_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_payroll_arrears_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_payroll_arrears_revision_id_period_key_key" ON "hrms_payroll_arrears"("revision_id", "period_key");
CREATE INDEX "hrms_payroll_arrears_workspace_id_employee_id_status_idx" ON "hrms_payroll_arrears"("workspace_id", "employee_id", "status");
ALTER TABLE "hrms_payroll_arrears" ADD CONSTRAINT "hrms_payroll_arrears_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payroll_arrears" ADD CONSTRAINT "hrms_payroll_arrears_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payroll_arrears" ADD CONSTRAINT "hrms_payroll_arrears_revision_id_fkey"
    FOREIGN KEY ("revision_id") REFERENCES "hrms_salary_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 7. hrms_statutory_rule_sets
CREATE TABLE "hrms_statutory_rule_sets" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL DEFAULT 'IN',
    "rule_type" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "config" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_by_id" TEXT,
    "verified_by_id" TEXT,
    "verified_at" TIMESTAMP(3),
    "verification_notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_statutory_rule_sets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_statutory_rule_sets_workspace_id_code_version_key" ON "hrms_statutory_rule_sets"("workspace_id", "code", "version");
CREATE INDEX "hrms_statutory_rule_sets_workspace_id_jurisdiction_rule_type_status_effective_from_idx" ON "hrms_statutory_rule_sets"("workspace_id", "jurisdiction", "rule_type", "status", "effective_from");
ALTER TABLE "hrms_statutory_rule_sets" ADD CONSTRAINT "hrms_statutory_rule_sets_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 8. hrms_payroll_inputs
CREATE TABLE "hrms_payroll_inputs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "payable_days" DECIMAL(6,2),
    "lop_days" DECIMAL(6,2),
    "paid_hours" DECIMAL(8,2),
    "overtime_hours" DECIMAL(8,2),
    "incentive_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "bonus_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "adhoc_earnings" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "adhoc_deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "component_overrides" JSONB,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "reason" TEXT,
    "entered_by_id" TEXT,
    "verified_by_id" TEXT,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_payroll_inputs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_payroll_inputs_workspace_id_employee_id_period_key_key" ON "hrms_payroll_inputs"("workspace_id", "employee_id", "period_key");
CREATE INDEX "hrms_payroll_inputs_workspace_id_period_key_idx" ON "hrms_payroll_inputs"("workspace_id", "period_key");
ALTER TABLE "hrms_payroll_inputs" ADD CONSTRAINT "hrms_payroll_inputs_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payroll_inputs" ADD CONSTRAINT "hrms_payroll_inputs_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 9. hrms_payroll_runs
CREATE TABLE "hrms_payroll_runs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "run_number" TEXT NOT NULL,
    "run_type" TEXT NOT NULL DEFAULT 'REGULAR',
    "period_key" TEXT NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "cutoff_date" TIMESTAMP(3),
    "pay_date" TIMESTAMP(3),
    "legal_entity_id" TEXT,
    "branch_id" TEXT,
    "department_id" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "employee_count" INTEGER NOT NULL DEFAULT 0,
    "exception_count" INTEGER NOT NULL DEFAULT 0,
    "total_gross" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_earnings" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_deductions" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_statutory_employee" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_statutory_employer" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_reimbursements" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_loan_recovery" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_arrears" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_net_pay" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "total_ctc_cost" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "statutory_snapshot" JSONB,
    "exceptions_summary" JSONB,
    "variance_summary" JSONB,
    "snapshot_hash" TEXT,
    "idempotency_key" TEXT,
    "approval_request_id" TEXT,
    "reverses_run_id" TEXT,
    "corrects_run_id" TEXT,
    "reversed_by_run_id" TEXT,
    "prepared_by_id" TEXT NOT NULL,
    "calculated_at" TIMESTAMP(3),
    "submitted_at" TIMESTAMP(3),
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "locked_by_id" TEXT,
    "locked_at" TIMESTAMP(3),
    "finalized_by_id" TEXT,
    "finalized_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_payroll_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_payroll_runs_workspace_id_run_number_key" ON "hrms_payroll_runs"("workspace_id", "run_number");
CREATE UNIQUE INDEX "hrms_payroll_runs_workspace_id_idempotency_key_key" ON "hrms_payroll_runs"("workspace_id", "idempotency_key");
CREATE INDEX "hrms_payroll_runs_workspace_id_period_key_run_type_status_idx" ON "hrms_payroll_runs"("workspace_id", "period_key", "run_type", "status");
CREATE INDEX "hrms_payroll_runs_approval_request_id_idx" ON "hrms_payroll_runs"("approval_request_id");
ALTER TABLE "hrms_payroll_runs" ADD CONSTRAINT "hrms_payroll_runs_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 10. hrms_payroll_run_items
CREATE TABLE "hrms_payroll_run_items" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "payroll_run_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "department_id" TEXT,
    "branch_id" TEXT,
    "designation_id" TEXT,
    "compensation_id" TEXT,
    "wage_type" TEXT NOT NULL DEFAULT 'MONTHLY',
    "calendar_days" DECIMAL(6,2) NOT NULL DEFAULT 30,
    "working_days" DECIMAL(6,2) NOT NULL DEFAULT 26,
    "payable_days" DECIMAL(6,2) NOT NULL DEFAULT 30,
    "lop_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "paid_leave_days" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "paid_hours" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "overtime_hours" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "attendance_source" TEXT NOT NULL DEFAULT 'ATTENDANCE_MODULE',
    "basic_pay" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "gross_pay" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total_earnings" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "pf_employee" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "pf_employer" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "esi_employee" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "esi_employer" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "pt_deduction" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "tds_deduction" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "other_deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "loan_recovery" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "reimbursements" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "arrears_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "leave_encashment_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total_deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "employer_contributions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "net_pay" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "ctc_for_period" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "breakdown_encrypted" TEXT NOT NULL,
    "exceptions" JSONB,
    "exception_resolved" BOOLEAN NOT NULL DEFAULT false,
    "exception_resolution_note" TEXT,
    "is_immutable" BOOLEAN NOT NULL DEFAULT false,
    "disbursement_status" TEXT NOT NULL DEFAULT 'PENDING',
    "payment_reference" TEXT,
    "paid_at" TIMESTAMP(3),
    "reconciled_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_payroll_run_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_payroll_run_items_payroll_run_id_employee_id_key" ON "hrms_payroll_run_items"("payroll_run_id", "employee_id");
CREATE INDEX "hrms_payroll_run_items_workspace_id_employee_id_idx" ON "hrms_payroll_run_items"("workspace_id", "employee_id");
CREATE INDEX "hrms_payroll_run_items_workspace_id_payroll_run_id_disbursement_status_idx" ON "hrms_payroll_run_items"("workspace_id", "payroll_run_id", "disbursement_status");
ALTER TABLE "hrms_payroll_run_items" ADD CONSTRAINT "hrms_payroll_run_items_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payroll_run_items" ADD CONSTRAINT "hrms_payroll_run_items_payroll_run_id_fkey"
    FOREIGN KEY ("payroll_run_id") REFERENCES "hrms_payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payroll_run_items" ADD CONSTRAINT "hrms_payroll_run_items_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 11. hrms_payroll_adjustments
CREATE TABLE "hrms_payroll_adjustments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "payroll_run_id" TEXT NOT NULL,
    "run_item_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "adjustment_type" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "is_taxable" BOOLEAN NOT NULL DEFAULT true,
    "reason" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hrms_payroll_adjustments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_payroll_adjustments_workspace_id_payroll_run_id_idx" ON "hrms_payroll_adjustments"("workspace_id", "payroll_run_id");
CREATE INDEX "hrms_payroll_adjustments_run_item_id_idx" ON "hrms_payroll_adjustments"("run_item_id");
ALTER TABLE "hrms_payroll_adjustments" ADD CONSTRAINT "hrms_payroll_adjustments_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payroll_adjustments" ADD CONSTRAINT "hrms_payroll_adjustments_payroll_run_id_fkey"
    FOREIGN KEY ("payroll_run_id") REFERENCES "hrms_payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payroll_adjustments" ADD CONSTRAINT "hrms_payroll_adjustments_run_item_id_fkey"
    FOREIGN KEY ("run_item_id") REFERENCES "hrms_payroll_run_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payroll_adjustments" ADD CONSTRAINT "hrms_payroll_adjustments_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 12. hrms_payslips
CREATE TABLE "hrms_payslips" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "payroll_run_id" TEXT NOT NULL,
    "run_item_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "payslip_number" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "pay_date" TIMESTAMP(3),
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "gross_pay" DECIMAL(14,2) NOT NULL,
    "total_deductions" DECIMAL(14,2) NOT NULL,
    "net_pay" DECIMAL(14,2) NOT NULL,
    "snapshot_encrypted" TEXT NOT NULL,
    "snapshot_hash" TEXT NOT NULL,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMP(3),
    "published_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hrms_payslips_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_payslips_run_item_id_key" ON "hrms_payslips"("run_item_id");
CREATE UNIQUE INDEX "hrms_payslips_workspace_id_payslip_number_key" ON "hrms_payslips"("workspace_id", "payslip_number");
CREATE INDEX "hrms_payslips_workspace_id_employee_id_period_key_idx" ON "hrms_payslips"("workspace_id", "employee_id", "period_key");
ALTER TABLE "hrms_payslips" ADD CONSTRAINT "hrms_payslips_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payslips" ADD CONSTRAINT "hrms_payslips_payroll_run_id_fkey"
    FOREIGN KEY ("payroll_run_id") REFERENCES "hrms_payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payslips" ADD CONSTRAINT "hrms_payslips_run_item_id_fkey"
    FOREIGN KEY ("run_item_id") REFERENCES "hrms_payroll_run_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payslips" ADD CONSTRAINT "hrms_payslips_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 13. hrms_payslip_access_logs
CREATE TABLE "hrms_payslip_access_logs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "payslip_id" TEXT,
    "employee_id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hrms_payslip_access_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_payslip_access_logs_workspace_id_employee_id_created_at_idx" ON "hrms_payslip_access_logs"("workspace_id", "employee_id", "created_at");
CREATE INDEX "hrms_payslip_access_logs_payslip_id_created_at_idx" ON "hrms_payslip_access_logs"("payslip_id", "created_at");
ALTER TABLE "hrms_payslip_access_logs" ADD CONSTRAINT "hrms_payslip_access_logs_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_payslip_access_logs" ADD CONSTRAINT "hrms_payslip_access_logs_payslip_id_fkey"
    FOREIGN KEY ("payslip_id") REFERENCES "hrms_payslips"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_payslip_access_logs" ADD CONSTRAINT "hrms_payslip_access_logs_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 14. hrms_bank_export_batches
CREATE TABLE "hrms_bank_export_batches" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "payroll_run_id" TEXT NOT NULL,
    "batch_number" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'CSV_GENERIC',
    "record_count" INTEGER NOT NULL,
    "total_amount" DECIMAL(16,2) NOT NULL,
    "file_checksum" TEXT NOT NULL,
    "exported_by_id" TEXT NOT NULL,
    "reconciled_count" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'GENERATED',
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hrms_bank_export_batches_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_bank_export_batches_workspace_id_batch_number_key" ON "hrms_bank_export_batches"("workspace_id", "batch_number");
CREATE INDEX "hrms_bank_export_batches_workspace_id_payroll_run_id_idx" ON "hrms_bank_export_batches"("workspace_id", "payroll_run_id");
ALTER TABLE "hrms_bank_export_batches" ADD CONSTRAINT "hrms_bank_export_batches_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_bank_export_batches" ADD CONSTRAINT "hrms_bank_export_batches_payroll_run_id_fkey"
    FOREIGN KEY ("payroll_run_id") REFERENCES "hrms_payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 15. hrms_expense_categories
CREATE TABLE "hrms_expense_categories" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category_type" TEXT NOT NULL DEFAULT 'OTHER',
    "per_claim_limit" DECIMAL(14,2),
    "monthly_limit" DECIMAL(14,2),
    "requires_receipt" BOOLEAN NOT NULL DEFAULT true,
    "receipt_required_above" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "is_tax_exempt" BOOLEAN NOT NULL DEFAULT true,
    "approval_chain_config" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_expense_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_expense_categories_workspace_id_code_key" ON "hrms_expense_categories"("workspace_id", "code");
CREATE INDEX "hrms_expense_categories_workspace_id_is_active_idx" ON "hrms_expense_categories"("workspace_id", "is_active");
ALTER TABLE "hrms_expense_categories" ADD CONSTRAINT "hrms_expense_categories_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 16. hrms_expense_claims
CREATE TABLE "hrms_expense_claims" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "claim_number" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "user_id" TEXT,
    "category_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "expense_date" TIMESTAMP(3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "amount" DECIMAL(14,2) NOT NULL,
    "approved_amount" DECIMAL(14,2),
    "payout_mode" TEXT NOT NULL DEFAULT 'PAYROLL',
    "receipt_storage_key" TEXT,
    "receipt_file_name" TEXT,
    "receipt_mime_type" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "approval_request_id" TEXT,
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_comment" TEXT,
    "payroll_run_id" TEXT,
    "reimbursed_at" TIMESTAMP(3),
    "payment_reference" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_expense_claims_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_expense_claims_workspace_id_claim_number_key" ON "hrms_expense_claims"("workspace_id", "claim_number");
CREATE INDEX "hrms_expense_claims_workspace_id_employee_id_status_idx" ON "hrms_expense_claims"("workspace_id", "employee_id", "status");
CREATE INDEX "hrms_expense_claims_workspace_id_status_payout_mode_idx" ON "hrms_expense_claims"("workspace_id", "status", "payout_mode");
CREATE INDEX "hrms_expense_claims_approval_request_id_idx" ON "hrms_expense_claims"("approval_request_id");
ALTER TABLE "hrms_expense_claims" ADD CONSTRAINT "hrms_expense_claims_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_expense_claims" ADD CONSTRAINT "hrms_expense_claims_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_expense_claims" ADD CONSTRAINT "hrms_expense_claims_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "hrms_expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 17. hrms_loan_advances
CREATE TABLE "hrms_loan_advances" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "loan_number" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "user_id" TEXT,
    "loan_type" TEXT NOT NULL DEFAULT 'SALARY_ADVANCE',
    "title" TEXT NOT NULL,
    "reason" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "principal_amount" DECIMAL(14,2) NOT NULL,
    "interest_rate_annual_pct" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "interest_method" TEXT NOT NULL DEFAULT 'ZERO',
    "total_payable_amount" DECIMAL(14,2) NOT NULL,
    "installment_count" INTEGER NOT NULL DEFAULT 1,
    "installment_amount" DECIMAL(14,2) NOT NULL,
    "repayment_start_period" TEXT NOT NULL,
    "recovered_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "outstanding_balance" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "approval_request_id" TEXT,
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "disbursed_at" TIMESTAMP(3),
    "disbursement_reference" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_loan_advances_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_loan_advances_workspace_id_loan_number_key" ON "hrms_loan_advances"("workspace_id", "loan_number");
CREATE INDEX "hrms_loan_advances_workspace_id_employee_id_status_idx" ON "hrms_loan_advances"("workspace_id", "employee_id", "status");
CREATE INDEX "hrms_loan_advances_approval_request_id_idx" ON "hrms_loan_advances"("approval_request_id");
ALTER TABLE "hrms_loan_advances" ADD CONSTRAINT "hrms_loan_advances_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_loan_advances" ADD CONSTRAINT "hrms_loan_advances_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 18. hrms_loan_repayments
CREATE TABLE "hrms_loan_repayments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "loan_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "installment_number" INTEGER NOT NULL,
    "period_key" TEXT NOT NULL,
    "scheduled_amount" DECIMAL(14,2) NOT NULL,
    "principal_component" DECIMAL(14,2) NOT NULL,
    "interest_component" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "deducted_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "balance_after" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "payroll_run_id" TEXT,
    "deducted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_loan_repayments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_loan_repayments_loan_id_installment_number_key" ON "hrms_loan_repayments"("loan_id", "installment_number");
CREATE INDEX "hrms_loan_repayments_workspace_id_employee_id_period_key_status_idx" ON "hrms_loan_repayments"("workspace_id", "employee_id", "period_key", "status");
ALTER TABLE "hrms_loan_repayments" ADD CONSTRAINT "hrms_loan_repayments_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_loan_repayments" ADD CONSTRAINT "hrms_loan_repayments_loan_id_fkey"
    FOREIGN KEY ("loan_id") REFERENCES "hrms_loan_advances"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_loan_repayments" ADD CONSTRAINT "hrms_loan_repayments_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 19. hrms_benefit_plans
CREATE TABLE "hrms_benefit_plans" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "benefit_type" TEXT NOT NULL DEFAULT 'HEALTH_INSURANCE',
    "provider_name" TEXT,
    "description" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "employer_monthly_cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "employee_monthly_deduction" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "coverage_amount" DECIMAL(14,2),
    "is_taxable_benefit" BOOLEAN NOT NULL DEFAULT false,
    "eligibility_rules" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "hrms_benefit_plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_benefit_plans_workspace_id_code_key" ON "hrms_benefit_plans"("workspace_id", "code");
CREATE INDEX "hrms_benefit_plans_workspace_id_is_active_idx" ON "hrms_benefit_plans"("workspace_id", "is_active");
ALTER TABLE "hrms_benefit_plans" ADD CONSTRAINT "hrms_benefit_plans_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 20. hrms_employee_benefit_enrollments
CREATE TABLE "hrms_employee_benefit_enrollments" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "benefit_plan_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ENROLLED',
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "employer_monthly_amount" DECIMAL(14,2) NOT NULL,
    "employee_monthly_deduction" DECIMAL(14,2) NOT NULL,
    "dependents" JSONB,
    "policy_member_number" TEXT,
    "enrolled_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hrms_employee_benefit_enrollments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_employee_benefit_enrollments_benefit_plan_id_employee_id_key" ON "hrms_employee_benefit_enrollments"("benefit_plan_id", "employee_id");
CREATE INDEX "hrms_employee_benefit_enrollments_workspace_id_employee_id_status_idx" ON "hrms_employee_benefit_enrollments"("workspace_id", "employee_id", "status");
ALTER TABLE "hrms_employee_benefit_enrollments" ADD CONSTRAINT "hrms_employee_benefit_enrollments_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_benefit_enrollments" ADD CONSTRAINT "hrms_employee_benefit_enrollments_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_benefit_enrollments" ADD CONSTRAINT "hrms_employee_benefit_enrollments_benefit_plan_id_fkey"
    FOREIGN KEY ("benefit_plan_id") REFERENCES "hrms_benefit_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;
