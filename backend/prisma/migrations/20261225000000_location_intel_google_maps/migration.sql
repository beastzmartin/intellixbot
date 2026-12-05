-- Location Intelligence: Google Maps integration (additive). See LOCATION_INTELLIGENCE_REPORT.md §10.
ALTER TABLE "location_platform_config"
  ADD COLUMN IF NOT EXISTS "google_map_id" TEXT,
  ADD COLUMN IF NOT EXISTS "google_places_daily_limit" INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS "google_routes_daily_limit" INTEGER NOT NULL DEFAULT 500;

ALTER TABLE "location_workspace_config"
  ADD COLUMN IF NOT EXISTS "google_maps_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "estimated_routes_enabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "workspace_locations" ADD COLUMN IF NOT EXISTS "google_place_id" TEXT;

CREATE TABLE IF NOT EXISTS "location_estimated_routes" (
  "key" TEXT NOT NULL,
  "workspace_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "from_at" TIMESTAMP(3) NOT NULL,
  "to_at" TIMESTAMP(3) NOT NULL,
  "provider" TEXT NOT NULL,
  "path" JSONB NOT NULL,
  "distance_meters" INTEGER,
  "duration_seconds" INTEGER,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "location_estimated_routes_pkey" PRIMARY KEY ("key")
);
CREATE INDEX IF NOT EXISTS "location_estimated_routes_workspace_id_user_id_from_at_idx"
  ON "location_estimated_routes"("workspace_id", "user_id", "from_at");

/*
-- ROLLBACK SQL (run manually only):
DROP TABLE IF EXISTS "location_estimated_routes";
ALTER TABLE "workspace_locations" DROP COLUMN IF EXISTS "google_place_id";
ALTER TABLE "location_workspace_config" DROP COLUMN IF EXISTS "google_maps_enabled", DROP COLUMN IF EXISTS "estimated_routes_enabled";
ALTER TABLE "location_platform_config" DROP COLUMN IF EXISTS "google_map_id", DROP COLUMN IF EXISTS "google_places_daily_limit", DROP COLUMN IF EXISTS "google_routes_daily_limit";
*/
