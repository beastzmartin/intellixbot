-- PHX-011: each workspace has its own weekly share (weeks start Monday 00:00 UTC) of the map and address services. One new table and three nullable
-- columns. No data is changed or removed; the platform-wide counters in location_provider_usage stay as they are.
-- Rollback: prisma/rollbacks/20270125000000_phx011_workspace_map_allowance.down.sql
CREATE TABLE "location_workspace_provider_usage" (
    "workspace_id" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_workspace_provider_usage_pkey" PRIMARY KEY ("workspace_id","period","provider","kind")
);
CREATE INDEX "location_workspace_provider_usage_period_idx" ON "location_workspace_provider_usage"("period");
ALTER TABLE "location_workspace_provider_usage" ADD CONSTRAINT "location_workspace_provider_usage_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "location_platform_config" ADD COLUMN "google_places_workspace_weekly_limit" INTEGER;
ALTER TABLE "location_platform_config" ADD COLUMN "google_routes_workspace_weekly_limit" INTEGER;
ALTER TABLE "location_platform_config" ADD COLUMN "geocoding_workspace_weekly_limit" INTEGER;
