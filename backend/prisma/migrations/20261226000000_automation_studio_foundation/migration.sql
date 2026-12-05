-- Automation Studio Part 1: shared workflow definition, engine cutover column and execution identity.
-- Additive only. Legacy columns (trigger_config / condition_config / action_config) are not touched, so code from
-- before this migration keeps working against the migrated database. Rollback: see
-- docs/architecture/AUTOMATION_STUDIO_FOUNDATION.md ("Rollback").

-- AlterTable
ALTER TABLE "automation_rules" ADD COLUMN     "draft_definition" JSONB,
ADD COLUMN     "draft_revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "draft_updated_at" TIMESTAMP(3),
ADD COLUMN     "draft_updated_by_id" TEXT,
ADD COLUMN     "engine" TEXT NOT NULL DEFAULT 'LEGACY';

-- One engine per rule; the legacy worker only reads LEGACY rules, the Studio worker only STUDIO_V1 rules.
ALTER TABLE "automation_rules" ADD CONSTRAINT "chk_automation_rules_engine" CHECK ("engine" IN ('LEGACY', 'STUDIO_V1'));
ALTER TABLE "automation_rules" ADD CONSTRAINT "chk_automation_rules_draft_revision" CHECK ("draft_revision" >= 0);

-- AlterTable
ALTER TABLE "automation_rule_versions" ADD COLUMN     "definition" JSONB,
ADD COLUMN     "definition_hash" TEXT,
ADD COLUMN     "schema_version" INTEGER;

-- A stored definition always says which schema it follows.
ALTER TABLE "automation_rule_versions" ADD CONSTRAINT "chk_automation_rule_versions_definition_schema"
  CHECK (("definition" IS NULL AND "schema_version" IS NULL AND "definition_hash" IS NULL)
      OR ("definition" IS NOT NULL AND "schema_version" >= 1 AND "definition_hash" IS NOT NULL));

-- AlterTable
ALTER TABLE "automation_executions" ADD COLUMN     "engine" TEXT NOT NULL DEFAULT 'LEGACY',
ADD COLUMN     "execution_key" TEXT;

ALTER TABLE "automation_executions" ADD CONSTRAINT "chk_automation_executions_engine" CHECK ("engine" IN ('LEGACY', 'STUDIO_V1'));

-- CreateIndex
CREATE INDEX "automation_rules_workspace_id_engine_status_idx" ON "automation_rules"("workspace_id", "engine", "status");

-- CreateIndex
CREATE UNIQUE INDEX "automation_executions_execution_key_key" ON "automation_executions"("execution_key");
