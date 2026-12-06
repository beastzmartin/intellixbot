-- Automation Studio Part 4: version history lineage. Additive only; existing rows keep NULLs.
-- restored_from_version: the earlier version a rollback re-published (NULL for ordinary publishes).
-- change_note: optional note the publisher gave (rollback reason).
ALTER TABLE "automation_rule_versions" ADD COLUMN "restored_from_version" INTEGER;
ALTER TABLE "automation_rule_versions" ADD COLUMN "change_note" TEXT;
ALTER TABLE "automation_rule_versions" ADD CONSTRAINT "automation_rule_versions_restored_from_check"
  CHECK ("restored_from_version" IS NULL OR ("restored_from_version" >= 1 AND "restored_from_version" < "version"));
