-- Manual rollback for 20261226000000_automation_studio_foundation. Not run by Prisma.
-- Run only after no STUDIO_V1 rule is ACTIVE (see docs/architecture/AUTOMATION_STUDIO_FOUNDATION.md), then
-- delete the migration row: DELETE FROM "_prisma_migrations" WHERE migration_name = '20261226000000_automation_studio_foundation';
DROP INDEX IF EXISTS "automation_executions_execution_key_key";
DROP INDEX IF EXISTS "automation_rules_workspace_id_engine_status_idx";
ALTER TABLE "automation_executions" DROP CONSTRAINT IF EXISTS "chk_automation_executions_engine";
ALTER TABLE "automation_executions" DROP COLUMN IF EXISTS "execution_key", DROP COLUMN IF EXISTS "engine";
ALTER TABLE "automation_rule_versions" DROP CONSTRAINT IF EXISTS "chk_automation_rule_versions_definition_schema";
ALTER TABLE "automation_rule_versions" DROP COLUMN IF EXISTS "definition", DROP COLUMN IF EXISTS "definition_hash", DROP COLUMN IF EXISTS "schema_version";
ALTER TABLE "automation_rules" DROP CONSTRAINT IF EXISTS "chk_automation_rules_engine";
ALTER TABLE "automation_rules" DROP CONSTRAINT IF EXISTS "chk_automation_rules_draft_revision";
ALTER TABLE "automation_rules" DROP COLUMN IF EXISTS "draft_definition", DROP COLUMN IF EXISTS "draft_revision", DROP COLUMN IF EXISTS "draft_updated_at", DROP COLUMN IF EXISTS "draft_updated_by_id", DROP COLUMN IF EXISTS "engine";
