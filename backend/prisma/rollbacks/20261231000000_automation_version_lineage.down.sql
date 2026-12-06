-- Manual rollback for 20261231000000_automation_version_lineage. Not run by Prisma. Loses rollback lineage only.
-- DELETE FROM "_prisma_migrations" WHERE migration_name = '20261231000000_automation_version_lineage';
ALTER TABLE "automation_rule_versions" DROP CONSTRAINT IF EXISTS "automation_rule_versions_restored_from_check";
ALTER TABLE "automation_rule_versions" DROP COLUMN IF EXISTS "change_note";
ALTER TABLE "automation_rule_versions" DROP COLUMN IF EXISTS "restored_from_version";
