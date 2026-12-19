-- Rollback for 20270207000000_task_resources.
-- Only safe before any task record link, task material requirement or service kit exists.
-- Once any exists, roll forward instead (the data is task history).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "task_record_links") OR EXISTS (SELECT 1 FROM "task_material_requirement_revisions") OR EXISTS (SELECT 1 FROM "service_recipes") THEN
    RAISE EXCEPTION 'task_resources holds data; roll forward instead of rolling back.';
  END IF;
END $$;

DROP TABLE IF EXISTS "task_material_requirements";
DROP TABLE IF EXISTS "task_material_requirement_revisions";
DROP TABLE IF EXISTS "service_recipe_lines";
DROP TABLE IF EXISTS "service_recipe_versions";
DROP TABLE IF EXISTS "service_recipes";
DROP FUNCTION IF EXISTS service_recipe_version_immutable();
DROP TABLE IF EXISTS "task_record_links";
DROP INDEX IF EXISTS "resource_records_workspace_id_id_key";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20270207000000_task_resources';
