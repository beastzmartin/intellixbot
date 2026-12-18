-- Drops only the per-workspace counters and limits added by 20270125000000. Platform-wide counters are not touched.
ALTER TABLE "location_platform_config" DROP COLUMN "geocoding_workspace_weekly_limit";
ALTER TABLE "location_platform_config" DROP COLUMN "google_routes_workspace_weekly_limit";
ALTER TABLE "location_platform_config" DROP COLUMN "google_places_workspace_weekly_limit";
DROP TABLE "location_workspace_provider_usage";
