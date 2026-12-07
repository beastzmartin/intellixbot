-- Rollback for 20270101000000_automation_studio_governance. Drops governance controls and templates (data loss:
-- saved workspace templates and control settings). Wallet holds and ledger rows are untouched.
DROP INDEX IF EXISTS "wallet_holds_workspace_id_scope_settled_at_idx";
DROP INDEX IF EXISTS "automation_runs_workspace_id_finished_at_idx";
ALTER TABLE "wallet_spend_controls" DROP CONSTRAINT IF EXISTS "wallet_spend_controls_limits_check";
ALTER TABLE "wallet_spend_controls"
  DROP COLUMN IF EXISTS "daily_limit_minor",
  DROP COLUMN IF EXISTS "max_per_run_minor",
  DROP COLUMN IF EXISTS "rule_budgets",
  DROP COLUMN IF EXISTS "warn_at_percents";
DROP TABLE IF EXISTS "automation_templates";
DROP TABLE IF EXISTS "automation_controls";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20270101000000_automation_studio_governance';
