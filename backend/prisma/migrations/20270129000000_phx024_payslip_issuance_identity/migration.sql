-- PHX-024: Enforce canonical payslip issuance uniqueness per (workspace_id, payroll_run_id, employee_id)
-- while preserving workspace-level payslip_number uniqueness, run_item_id uniqueness, and all historical rows.
-- No existing payslips are modified, renumbered, or deleted.
-- If legacy duplicate (workspace_id, payroll_run_id, employee_id) rows exist, this index creation fails safely
-- without mutating data so operators can reconcile inconsistencies first.
-- Rollback: prisma/rollbacks/20270129000000_phx024_payslip_issuance_identity.down.sql
CREATE UNIQUE INDEX "hrms_payslips_workspace_id_payroll_run_id_employee_id_key"
  ON "hrms_payslips"("workspace_id", "payroll_run_id", "employee_id");
