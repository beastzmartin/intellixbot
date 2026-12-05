-- Additive nullable tracking for membership suspension/removal provenance (HIER-007)
-- Safe rollback: DROP COLUMN IF EXISTS "suspension_reason";

ALTER TABLE "organization_memberships"
  ADD COLUMN IF NOT EXISTS "suspension_reason" TEXT;

ALTER TABLE "workspace_memberships"
  ADD COLUMN IF NOT EXISTS "suspension_reason" TEXT;
