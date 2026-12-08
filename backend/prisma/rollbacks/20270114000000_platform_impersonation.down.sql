DROP TABLE IF EXISTS "platform_impersonations";
DROP INDEX IF EXISTS "sessions_impersonation_id_idx";
ALTER TABLE "sessions" DROP COLUMN IF EXISTS "impersonation_id";
ALTER TABLE "sessions" DROP COLUMN IF EXISTS "impersonator_id";
