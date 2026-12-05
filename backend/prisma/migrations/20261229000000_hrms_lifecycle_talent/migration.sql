-- HRMS Part 04: Employee Lifecycle & Talent Management Platform
-- Recruitment/ATS, Onboarding & Probation, Performance Management,
-- Learning & Development, Assets, HR Helpdesk & Confidential Grievances, Offboarding

ALTER TABLE "hrms_workspace_settings"
  ADD COLUMN IF NOT EXISTS "careers_portal_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "careers_config" JSONB,
  ADD COLUMN IF NOT EXISTS "employee_retention_months" INTEGER NOT NULL DEFAULT 84;

CREATE TABLE "hrms_job_requisitions" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "requisition_number" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "department_id" TEXT,
  "branch_id" TEXT,
  "designation_id" TEXT,
  "job_grade_id" TEXT,
  "employment_type" TEXT NOT NULL DEFAULT 'FULL_TIME',
  "work_mode" TEXT NOT NULL DEFAULT 'ON_SITE',
  "vacancy_count" INTEGER NOT NULL DEFAULT 1,
  "filled_count" INTEGER NOT NULL DEFAULT 0,
  "min_salary" DECIMAL(14,2),
  "max_salary" DECIMAL(14,2),
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "hiring_manager_employee_id" TEXT,
  "justification" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "approval_request_id" TEXT,
  "requested_by_id" TEXT NOT NULL,
  "approved_by_id" TEXT,
  "approved_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_job_requisitions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_job_requisitions_workspace_id_requisition_number_key" ON "hrms_job_requisitions"("workspace_id", "requisition_number");
CREATE INDEX "hrms_job_requisitions_workspace_id_status_idx" ON "hrms_job_requisitions"("workspace_id", "status");
ALTER TABLE "hrms_job_requisitions" ADD CONSTRAINT "hrms_job_requisitions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_job_openings" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "opening_code" TEXT NOT NULL,
  "requisition_id" TEXT,
  "title" TEXT NOT NULL,
  "department_id" TEXT,
  "branch_id" TEXT,
  "designation_id" TEXT,
  "employment_type" TEXT NOT NULL DEFAULT 'FULL_TIME',
  "work_mode" TEXT NOT NULL DEFAULT 'ON_SITE',
  "location_text" TEXT,
  "description" TEXT NOT NULL,
  "requirements" TEXT,
  "vacancy_count" INTEGER NOT NULL DEFAULT 1,
  "filled_count" INTEGER NOT NULL DEFAULT 0,
  "min_salary" DECIMAL(14,2),
  "max_salary" DECIMAL(14,2),
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "show_salary_publicly" BOOLEAN NOT NULL DEFAULT false,
  "is_public" BOOLEAN NOT NULL DEFAULT false,
  "public_slug" TEXT,
  "pipeline_stages" JSONB NOT NULL,
  "application_questions" JSONB,
  "hiring_manager_employee_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "published_at" TIMESTAMP(3),
  "closed_at" TIMESTAMP(3),
  "created_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_job_openings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_job_openings_workspace_id_opening_code_key" ON "hrms_job_openings"("workspace_id", "opening_code");
CREATE INDEX "hrms_job_openings_workspace_id_status_is_public_idx" ON "hrms_job_openings"("workspace_id", "status", "is_public");
ALTER TABLE "hrms_job_openings" ADD CONSTRAINT "hrms_job_openings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_job_openings" ADD CONSTRAINT "hrms_job_openings_requisition_id_fkey" FOREIGN KEY ("requisition_id") REFERENCES "hrms_job_requisitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "hrms_candidates" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT,
  "current_company" TEXT,
  "current_designation" TEXT,
  "experience_years" DECIMAL(5,2),
  "location" TEXT,
  "source" TEXT NOT NULL DEFAULT 'DIRECT',
  "skills" JSONB,
  "tags" JSONB,
  "resume_asset_id" TEXT,
  "portfolio_url" TEXT,
  "communication_log" JSONB,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_candidates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_candidates_workspace_id_email_key" ON "hrms_candidates"("workspace_id", "email");
CREATE INDEX "hrms_candidates_workspace_id_source_idx" ON "hrms_candidates"("workspace_id", "source");
ALTER TABLE "hrms_candidates" ADD CONSTRAINT "hrms_candidates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_candidate_applications" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "opening_id" TEXT NOT NULL,
  "candidate_id" TEXT NOT NULL,
  "current_stage" TEXT NOT NULL DEFAULT 'APPLIED',
  "stage_order" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "answers_json" JSONB,
  "overall_rating" DECIMAL(4,2),
  "stage_history" JSONB,
  "rejection_reason" TEXT,
  "converted_employee_id" TEXT,
  "applied_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_candidate_applications_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_candidate_applications_converted_employee_id_key" ON "hrms_candidate_applications"("converted_employee_id");
CREATE UNIQUE INDEX "hrms_candidate_applications_opening_id_candidate_id_key" ON "hrms_candidate_applications"("opening_id", "candidate_id");
CREATE INDEX "hrms_candidate_applications_workspace_id_opening_id_current_stage_idx" ON "hrms_candidate_applications"("workspace_id", "opening_id", "current_stage");
CREATE INDEX "hrms_candidate_applications_workspace_id_status_idx" ON "hrms_candidate_applications"("workspace_id", "status");
ALTER TABLE "hrms_candidate_applications" ADD CONSTRAINT "hrms_candidate_applications_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_candidate_applications" ADD CONSTRAINT "hrms_candidate_applications_opening_id_fkey" FOREIGN KEY ("opening_id") REFERENCES "hrms_job_openings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_candidate_applications" ADD CONSTRAINT "hrms_candidate_applications_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "hrms_candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_interviews" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "application_id" TEXT NOT NULL,
  "stage_key" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "interview_type" TEXT NOT NULL DEFAULT 'VIDEO',
  "scheduled_at" TIMESTAMP(3) NOT NULL,
  "duration_minutes" INTEGER NOT NULL DEFAULT 45,
  "meeting_link_or_location" TEXT,
  "interviewer_employee_ids" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
  "feedback_entries" JSONB,
  "created_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_interviews_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_interviews_workspace_id_application_id_idx" ON "hrms_interviews"("workspace_id", "application_id");
CREATE INDEX "hrms_interviews_workspace_id_scheduled_at_idx" ON "hrms_interviews"("workspace_id", "scheduled_at");
ALTER TABLE "hrms_interviews" ADD CONSTRAINT "hrms_interviews_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_interviews" ADD CONSTRAINT "hrms_interviews_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "hrms_candidate_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_candidate_offers" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "offer_number" TEXT NOT NULL,
  "application_id" TEXT NOT NULL,
  "template_id" TEXT,
  "designation_id" TEXT,
  "department_id" TEXT,
  "branch_id" TEXT,
  "proposed_joining_date" TIMESTAMP(3) NOT NULL,
  "annual_ctc" DECIMAL(14,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "salary_breakdown_json" JSONB,
  "letter_content" TEXT NOT NULL,
  "document_asset_id" TEXT,
  "approval_request_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "sent_at" TIMESTAMP(3),
  "responded_at" TIMESTAMP(3),
  "decline_reason" TEXT,
  "created_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_candidate_offers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_candidate_offers_workspace_id_offer_number_key" ON "hrms_candidate_offers"("workspace_id", "offer_number");
CREATE INDEX "hrms_candidate_offers_workspace_id_application_id_status_idx" ON "hrms_candidate_offers"("workspace_id", "application_id", "status");
ALTER TABLE "hrms_candidate_offers" ADD CONSTRAINT "hrms_candidate_offers_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_candidate_offers" ADD CONSTRAINT "hrms_candidate_offers_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "hrms_candidate_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_onboarding_templates" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
  "department_id" TEXT,
  "designation_id" TEXT,
  "branch_id" TEXT,
  "employment_type" TEXT,
  "items_json" JSONB NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_onboarding_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_onboarding_templates_workspace_id_code_key" ON "hrms_onboarding_templates"("workspace_id", "code");
CREATE INDEX "hrms_onboarding_templates_workspace_id_scope_type_is_active_idx" ON "hrms_onboarding_templates"("workspace_id", "scope_type", "is_active");
ALTER TABLE "hrms_onboarding_templates" ADD CONSTRAINT "hrms_onboarding_templates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_onboarding_plans" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "template_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PRE_JOINING',
  "start_date" TIMESTAMP(3) NOT NULL,
  "target_completion_date" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "pre_joining_form_json" JSONB,
  "progress_pct" INTEGER NOT NULL DEFAULT 0,
  "probation_status" TEXT NOT NULL DEFAULT 'IN_PROBATION',
  "probation_end_date" TIMESTAMP(3),
  "probation_review_json" JSONB,
  "approval_request_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_onboarding_plans_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_onboarding_plans_workspace_id_employee_id_status_idx" ON "hrms_onboarding_plans"("workspace_id", "employee_id", "status");
CREATE INDEX "hrms_onboarding_plans_workspace_id_probation_status_idx" ON "hrms_onboarding_plans"("workspace_id", "probation_status");
ALTER TABLE "hrms_onboarding_plans" ADD CONSTRAINT "hrms_onboarding_plans_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_onboarding_plans" ADD CONSTRAINT "hrms_onboarding_plans_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_onboarding_plans" ADD CONSTRAINT "hrms_onboarding_plans_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "hrms_onboarding_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "hrms_onboarding_tasks" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "plan_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "phase" TEXT NOT NULL DEFAULT 'DAY_ONE',
  "assignee_role" TEXT NOT NULL DEFAULT 'HR',
  "assigned_to_user_id" TEXT,
  "due_date" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "linked_task_id" TEXT,
  "linked_document_id" TEXT,
  "linked_policy_id" TEXT,
  "linked_training_program_id" TEXT,
  "completed_at" TIMESTAMP(3),
  "completed_by_id" TEXT,
  "notes" TEXT,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_onboarding_tasks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_onboarding_tasks_workspace_id_plan_id_status_idx" ON "hrms_onboarding_tasks"("workspace_id", "plan_id", "status");
CREATE INDEX "hrms_onboarding_tasks_workspace_id_assigned_to_user_id_idx" ON "hrms_onboarding_tasks"("workspace_id", "assigned_to_user_id");
ALTER TABLE "hrms_onboarding_tasks" ADD CONSTRAINT "hrms_onboarding_tasks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_onboarding_tasks" ADD CONSTRAINT "hrms_onboarding_tasks_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "hrms_onboarding_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_onboarding_tasks" ADD CONSTRAINT "hrms_onboarding_tasks_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_performance_cycles" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "cycle_type" TEXT NOT NULL DEFAULT 'QUARTERLY',
  "period_start" TIMESTAMP(3) NOT NULL,
  "period_end" TIMESTAMP(3) NOT NULL,
  "self_review_due_date" TIMESTAMP(3),
  "manager_review_due_date" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "rating_scale_json" JSONB NOT NULL,
  "criteria_template_json" JSONB NOT NULL,
  "enable_360_peer_feedback" BOOLEAN NOT NULL DEFAULT true,
  "include_task_insights" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_performance_cycles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_performance_cycles_workspace_id_code_key" ON "hrms_performance_cycles"("workspace_id", "code");
CREATE INDEX "hrms_performance_cycles_workspace_id_status_idx" ON "hrms_performance_cycles"("workspace_id", "status");
ALTER TABLE "hrms_performance_cycles" ADD CONSTRAINT "hrms_performance_cycles_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_employee_goals" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "cycle_id" TEXT,
  "goal_type" TEXT NOT NULL DEFAULT 'OKR',
  "title" TEXT NOT NULL,
  "description" TEXT,
  "weight_pct" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "target_metric" TEXT,
  "target_value" DECIMAL(14,2),
  "current_value" DECIMAL(14,2),
  "unit" TEXT,
  "progress_pct" DECIMAL(5,2) NOT NULL DEFAULT 0,
  "due_date" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'ON_TRACK',
  "created_by_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_employee_goals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_employee_goals_workspace_id_employee_id_status_idx" ON "hrms_employee_goals"("workspace_id", "employee_id", "status");
CREATE INDEX "hrms_employee_goals_workspace_id_cycle_id_idx" ON "hrms_employee_goals"("workspace_id", "cycle_id");
ALTER TABLE "hrms_employee_goals" ADD CONSTRAINT "hrms_employee_goals_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_goals" ADD CONSTRAINT "hrms_employee_goals_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_goals" ADD CONSTRAINT "hrms_employee_goals_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "hrms_performance_cycles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "hrms_performance_reviews" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "cycle_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "reviewer_employee_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING_SELF',
  "self_assessment_json" JSONB,
  "manager_assessment_json" JSONB,
  "peer_feedback_json" JSONB,
  "final_rating" DECIMAL(4,2),
  "recommendation_type" TEXT NOT NULL DEFAULT 'NONE',
  "recommendation_payload_json" JSONB,
  "recommendation_status" TEXT NOT NULL DEFAULT 'NONE',
  "recommendation_approval_id" TEXT,
  "published_at" TIMESTAMP(3),
  "employee_acknowledged_at" TIMESTAMP(3),
  "employee_comments" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_performance_reviews_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_performance_reviews_cycle_id_employee_id_key" ON "hrms_performance_reviews"("cycle_id", "employee_id");
CREATE INDEX "hrms_performance_reviews_workspace_id_cycle_id_status_idx" ON "hrms_performance_reviews"("workspace_id", "cycle_id", "status");
CREATE INDEX "hrms_performance_reviews_workspace_id_employee_id_idx" ON "hrms_performance_reviews"("workspace_id", "employee_id");
ALTER TABLE "hrms_performance_reviews" ADD CONSTRAINT "hrms_performance_reviews_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_performance_reviews" ADD CONSTRAINT "hrms_performance_reviews_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "hrms_performance_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_performance_reviews" ADD CONSTRAINT "hrms_performance_reviews_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_performance_reviews" ADD CONSTRAINT "hrms_performance_reviews_reviewer_employee_id_fkey" FOREIGN KEY ("reviewer_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "hrms_performance_pips" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "review_id" TEXT,
  "owner_employee_id" TEXT,
  "title" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "start_date" TIMESTAMP(3) NOT NULL,
  "end_date" TIMESTAMP(3) NOT NULL,
  "objectives_json" JSONB NOT NULL,
  "check_ins_json" JSONB,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "outcome_notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_performance_pips_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_performance_pips_workspace_id_employee_id_status_idx" ON "hrms_performance_pips"("workspace_id", "employee_id", "status");
ALTER TABLE "hrms_performance_pips" ADD CONSTRAINT "hrms_performance_pips_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_performance_pips" ADD CONSTRAINT "hrms_performance_pips_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_skills" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'TECHNICAL',
  "description" TEXT,
  "max_level" INTEGER NOT NULL DEFAULT 5,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_skills_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_skills_workspace_id_code_key" ON "hrms_skills"("workspace_id", "code");
CREATE INDEX "hrms_skills_workspace_id_category_idx" ON "hrms_skills"("workspace_id", "category");
ALTER TABLE "hrms_skills" ADD CONSTRAINT "hrms_skills_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_role_competencies" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "skill_id" TEXT NOT NULL,
  "department_id" TEXT,
  "designation_id" TEXT,
  "required_level" INTEGER NOT NULL,
  "is_mandatory" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_role_competencies_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_role_competencies_workspace_id_department_id_designation_id_idx" ON "hrms_role_competencies"("workspace_id", "department_id", "designation_id");
ALTER TABLE "hrms_role_competencies" ADD CONSTRAINT "hrms_role_competencies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_role_competencies" ADD CONSTRAINT "hrms_role_competencies_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "hrms_skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_employee_skills" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "skill_id" TEXT NOT NULL,
  "self_level" INTEGER NOT NULL DEFAULT 1,
  "assessed_level" INTEGER,
  "target_level" INTEGER,
  "assessed_by_employee_id" TEXT,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_employee_skills_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_employee_skills_employee_id_skill_id_key" ON "hrms_employee_skills"("employee_id", "skill_id");
CREATE INDEX "hrms_employee_skills_workspace_id_employee_id_idx" ON "hrms_employee_skills"("workspace_id", "employee_id");
ALTER TABLE "hrms_employee_skills" ADD CONSTRAINT "hrms_employee_skills_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_skills" ADD CONSTRAINT "hrms_employee_skills_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_skills" ADD CONSTRAINT "hrms_employee_skills_skill_id_fkey" FOREIGN KEY ("skill_id") REFERENCES "hrms_skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_training_programs" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "category" TEXT NOT NULL DEFAULT 'TECHNICAL',
  "delivery_mode" TEXT NOT NULL DEFAULT 'SELF_PACED',
  "provider" TEXT,
  "duration_hours" DECIMAL(6,2) NOT NULL DEFAULT 1,
  "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
  "recurrence_months" INTEGER,
  "linked_skill_ids" JSONB,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_training_programs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_training_programs_workspace_id_code_key" ON "hrms_training_programs"("workspace_id", "code");
CREATE INDEX "hrms_training_programs_workspace_id_status_idx" ON "hrms_training_programs"("workspace_id", "status");
ALTER TABLE "hrms_training_programs" ADD CONSTRAINT "hrms_training_programs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_training_enrollments" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "program_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "assigned_by_id" TEXT NOT NULL,
  "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
  "due_date" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'ASSIGNED',
  "progress_pct" INTEGER NOT NULL DEFAULT 0,
  "score" DECIMAL(5,2),
  "completed_at" TIMESTAMP(3),
  "certificate_document_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_training_enrollments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_training_enrollments_program_id_employee_id_key" ON "hrms_training_enrollments"("program_id", "employee_id");
CREATE INDEX "hrms_training_enrollments_workspace_id_employee_id_status_idx" ON "hrms_training_enrollments"("workspace_id", "employee_id", "status");
ALTER TABLE "hrms_training_enrollments" ADD CONSTRAINT "hrms_training_enrollments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_training_enrollments" ADD CONSTRAINT "hrms_training_enrollments_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "hrms_training_programs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_training_enrollments" ADD CONSTRAINT "hrms_training_enrollments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_employee_certifications" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "issuing_authority" TEXT NOT NULL,
  "credential_id" TEXT,
  "issue_date" TIMESTAMP(3) NOT NULL,
  "expiry_date" TIMESTAMP(3),
  "renewal_reminder_days" INTEGER NOT NULL DEFAULT 30,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "document_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_employee_certifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_employee_certifications_workspace_id_employee_id_expiry_date_idx" ON "hrms_employee_certifications"("workspace_id", "employee_id", "expiry_date");
ALTER TABLE "hrms_employee_certifications" ADD CONSTRAINT "hrms_employee_certifications_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_employee_certifications" ADD CONSTRAINT "hrms_employee_certifications_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_succession_plans" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "critical_role_title" TEXT NOT NULL,
  "designation_id" TEXT,
  "department_id" TEXT,
  "incumbent_employee_id" TEXT,
  "risk_of_loss" TEXT NOT NULL DEFAULT 'MEDIUM',
  "impact_of_loss" TEXT NOT NULL DEFAULT 'HIGH',
  "candidates_json" JSONB NOT NULL,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_succession_plans_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_succession_plans_workspace_id_department_id_idx" ON "hrms_succession_plans"("workspace_id", "department_id");
ALTER TABLE "hrms_succession_plans" ADD CONSTRAINT "hrms_succession_plans_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_assets" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "asset_tag" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'LAPTOP',
  "brand" TEXT,
  "model" TEXT,
  "serial_number" TEXT,
  "purchase_date" TIMESTAMP(3),
  "warranty_expiry" TIMESTAMP(3),
  "value_amount" DECIMAL(14,2),
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "condition" TEXT NOT NULL DEFAULT 'GOOD',
  "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
  "current_employee_id" TEXT,
  "branch_id" TEXT,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_assets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_assets_workspace_id_asset_tag_key" ON "hrms_assets"("workspace_id", "asset_tag");
CREATE INDEX "hrms_assets_workspace_id_status_category_idx" ON "hrms_assets"("workspace_id", "status", "category");
CREATE INDEX "hrms_assets_workspace_id_current_employee_id_idx" ON "hrms_assets"("workspace_id", "current_employee_id");
ALTER TABLE "hrms_assets" ADD CONSTRAINT "hrms_assets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_assets" ADD CONSTRAINT "hrms_assets_current_employee_id_fkey" FOREIGN KEY ("current_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "hrms_asset_assignments" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "asset_id" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "action_type" TEXT NOT NULL DEFAULT 'ASSIGNED',
  "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expected_return_date" TIMESTAMP(3),
  "returned_at" TIMESTAMP(3),
  "assigned_condition" TEXT NOT NULL DEFAULT 'GOOD',
  "returned_condition" TEXT,
  "damage_notes" TEXT,
  "assigned_by_id" TEXT NOT NULL,
  "received_by_id" TEXT,
  "acknowledged_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hrms_asset_assignments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_asset_assignments_workspace_id_asset_id_assigned_at_idx" ON "hrms_asset_assignments"("workspace_id", "asset_id", "assigned_at");
CREATE INDEX "hrms_asset_assignments_workspace_id_employee_id_idx" ON "hrms_asset_assignments"("workspace_id", "employee_id");
ALTER TABLE "hrms_asset_assignments" ADD CONSTRAINT "hrms_asset_assignments_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_asset_assignments" ADD CONSTRAINT "hrms_asset_assignments_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "hrms_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_asset_assignments" ADD CONSTRAINT "hrms_asset_assignments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_helpdesk_tickets" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "ticket_number" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'HR_QUERY',
  "subject" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
  "is_confidential" BOOLEAN NOT NULL DEFAULT false,
  "assigned_to_user_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "sla_due_at" TIMESTAMP(3),
  "resolved_at" TIMESTAMP(3),
  "resolution_notes" TEXT,
  "messages_json" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_helpdesk_tickets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_helpdesk_tickets_workspace_id_ticket_number_key" ON "hrms_helpdesk_tickets"("workspace_id", "ticket_number");
CREATE INDEX "hrms_helpdesk_tickets_workspace_id_status_is_confidential_idx" ON "hrms_helpdesk_tickets"("workspace_id", "status", "is_confidential");
CREATE INDEX "hrms_helpdesk_tickets_workspace_id_employee_id_idx" ON "hrms_helpdesk_tickets"("workspace_id", "employee_id");
ALTER TABLE "hrms_helpdesk_tickets" ADD CONSTRAINT "hrms_helpdesk_tickets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_helpdesk_tickets" ADD CONSTRAINT "hrms_helpdesk_tickets_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_grievances" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "case_number" TEXT NOT NULL,
  "complainant_employee_id" TEXT,
  "against_employee_id" TEXT,
  "is_anonymous" BOOLEAN NOT NULL DEFAULT false,
  "category" TEXT NOT NULL DEFAULT 'WORKPLACE_CONDUCT',
  "severity" TEXT NOT NULL DEFAULT 'MEDIUM',
  "description_encrypted" TEXT NOT NULL,
  "investigation_notes_encrypted" TEXT,
  "resolution_summary_encrypted" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "escalation_level" INTEGER NOT NULL DEFAULT 1,
  "assigned_investigator_user_id" TEXT,
  "escalated_to_user_id" TEXT,
  "attachment_asset_ids" JSONB,
  "resolved_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_grievances_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_grievances_workspace_id_case_number_key" ON "hrms_grievances"("workspace_id", "case_number");
CREATE INDEX "hrms_grievances_workspace_id_status_severity_idx" ON "hrms_grievances"("workspace_id", "status", "severity");
ALTER TABLE "hrms_grievances" ADD CONSTRAINT "hrms_grievances_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_grievances" ADD CONSTRAINT "hrms_grievances_complainant_employee_id_fkey" FOREIGN KEY ("complainant_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hrms_grievances" ADD CONSTRAINT "hrms_grievances_against_employee_id_fkey" FOREIGN KEY ("against_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "hrms_offboarding_cases" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "case_number" TEXT NOT NULL,
  "employee_id" TEXT NOT NULL,
  "separation_type" TEXT NOT NULL DEFAULT 'RESIGNATION',
  "initiated_by_id" TEXT NOT NULL,
  "resignation_date" TIMESTAMP(3) NOT NULL,
  "notice_period_days" INTEGER NOT NULL DEFAULT 30,
  "requested_last_working_date" TIMESTAMP(3) NOT NULL,
  "approved_last_working_date" TIMESTAMP(3),
  "notice_buyout_days" INTEGER NOT NULL DEFAULT 0,
  "reason_category" TEXT,
  "reason_details" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
  "approval_request_id" TEXT,
  "exit_interview_completed_at" TIMESTAMP(3),
  "exit_interview_json" JSONB,
  "tasks_reassigned_to_user_id" TEXT,
  "tasks_reassigned_count" INTEGER NOT NULL DEFAULT 0,
  "access_revoked_at" TIMESTAMP(3),
  "fnf_payroll_run_id" TEXT,
  "relieving_letter_doc_id" TEXT,
  "experience_letter_doc_id" TEXT,
  "retention_until_date" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_offboarding_cases_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hrms_offboarding_cases_workspace_id_case_number_key" ON "hrms_offboarding_cases"("workspace_id", "case_number");
CREATE INDEX "hrms_offboarding_cases_workspace_id_employee_id_status_idx" ON "hrms_offboarding_cases"("workspace_id", "employee_id", "status");
ALTER TABLE "hrms_offboarding_cases" ADD CONSTRAINT "hrms_offboarding_cases_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_offboarding_cases" ADD CONSTRAINT "hrms_offboarding_cases_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hrms_offboarding_clearance_items" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "case_id" TEXT NOT NULL,
  "department_type" TEXT NOT NULL DEFAULT 'HR',
  "title" TEXT NOT NULL,
  "assigned_to_user_id" TEXT,
  "linked_asset_id" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "cleared_by_id" TEXT,
  "cleared_at" TIMESTAMP(3),
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hrms_offboarding_clearance_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "hrms_offboarding_clearance_items_workspace_id_case_id_status_idx" ON "hrms_offboarding_clearance_items"("workspace_id", "case_id", "status");
ALTER TABLE "hrms_offboarding_clearance_items" ADD CONSTRAINT "hrms_offboarding_clearance_items_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hrms_offboarding_clearance_items" ADD CONSTRAINT "hrms_offboarding_clearance_items_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "hrms_offboarding_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
