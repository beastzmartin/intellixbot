-- Drops only the canonical issuance unique index added by 20270129000000_phx024_payslip_issuance_identity.
-- Existing payslips, payslip numbers, and historical financial snapshots are not modified or deleted.
-- Note: Dropping this index removes database-level protection against duplicate (workspace_id, payroll_run_id, employee_id)
-- rows; do not run unless rolling back to an application version that no longer expects this constraint.
DROP INDEX IF EXISTS "hrms_payslips_workspace_id_payroll_run_id_employee_id_key";
