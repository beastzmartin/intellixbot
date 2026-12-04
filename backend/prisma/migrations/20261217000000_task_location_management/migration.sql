-- Enterprise location-based task management (additive, backward compatible).
-- Existing verification rows were completion checks, so they default to phase CHECK_OUT.
-- Task location rules stay in tasks.location_verification_config (JSON, now versioned).

ALTER TABLE "task_location_verifications"
  ADD COLUMN IF NOT EXISTS "phase" TEXT NOT NULL DEFAULT 'CHECK_OUT',
  ADD COLUMN IF NOT EXISTS "checkpoint_id" TEXT,
  ADD COLUMN IF NOT EXISTS "device_source" TEXT,
  ADD COLUMN IF NOT EXISTS "client_event_id" TEXT,
  ADD COLUMN IF NOT EXISTS "margin_meters" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "risk_flags" TEXT,
  ADD COLUMN IF NOT EXISTS "is_mocked" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "queued_offline" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "coordinates_purged_at" TIMESTAMP(3);

-- Idempotent retries: one record per client event per person per task (NULLs are not unique).
CREATE UNIQUE INDEX IF NOT EXISTS "task_location_verifications_task_user_client_event_key"
  ON "task_location_verifications"("task_id", "user_id", "client_event_id");
CREATE INDEX IF NOT EXISTS "task_location_verifications_task_id_phase_status_idx"
  ON "task_location_verifications"("task_id", "phase", "status");
CREATE INDEX IF NOT EXISTS "task_location_verifications_workspace_id_created_at_idx"
  ON "task_location_verifications"("workspace_id", "created_at");

CREATE TABLE IF NOT EXISTS "workspace_locations" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'OTHER',
  "address" TEXT,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "default_radius_meters" DOUBLE PRECISION NOT NULL DEFAULT 100,
  "notes" TEXT,
  "archived_at" TIMESTAMP(3),
  "created_by_id" TEXT,
  "updated_by_id" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workspace_locations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "workspace_locations_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "workspace_locations_workspace_id_archived_at_idx"
  ON "workspace_locations"("workspace_id", "archived_at");

CREATE TABLE IF NOT EXISTS "workspace_location_settings" (
  "workspace_id" TEXT NOT NULL,
  "retention_days" INTEGER NOT NULL DEFAULT 365,
  "updated_by_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workspace_location_settings_pkey" PRIMARY KEY ("workspace_id"),
  CONSTRAINT "workspace_location_settings_workspace_id_fkey"
    FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

/*
-- ROLLBACK SQL (run manually only):
DROP TABLE IF EXISTS "workspace_location_settings";
DROP TABLE IF EXISTS "workspace_locations";
DROP INDEX IF EXISTS "task_location_verifications_workspace_id_created_at_idx";
DROP INDEX IF EXISTS "task_location_verifications_task_id_phase_status_idx";
DROP INDEX IF EXISTS "task_location_verifications_task_user_client_event_key";
ALTER TABLE "task_location_verifications"
  DROP COLUMN IF EXISTS "coordinates_purged_at",
  DROP COLUMN IF EXISTS "queued_offline",
  DROP COLUMN IF EXISTS "is_mocked",
  DROP COLUMN IF EXISTS "risk_flags",
  DROP COLUMN IF EXISTS "margin_meters",
  DROP COLUMN IF EXISTS "client_event_id",
  DROP COLUMN IF EXISTS "device_source",
  DROP COLUMN IF EXISTS "checkpoint_id",
  DROP COLUMN IF EXISTS "phase";
*/
