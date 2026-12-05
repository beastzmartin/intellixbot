-- Location Intelligence & Workforce Tracking (additive, backward compatible).
-- No PostGIS (PROPOSED, needs owner approval): coordinates are doubles, places carry a bounding
-- box for prefiltering, and the points table gets a BRIN index on time for cheap range scans.
-- Time partitioning of location_points is PROPOSED (see LOCATION_INTELLIGENCE_REPORT.md).

-- AlterTable
ALTER TABLE "workspace_locations" ADD COLUMN     "bbox_max_lat" DOUBLE PRECISION,
ADD COLUMN     "bbox_max_lng" DOUBLE PRECISION,
ADD COLUMN     "bbox_min_lat" DOUBLE PRECISION,
ADD COLUMN     "bbox_min_lng" DOUBLE PRECISION,
ADD COLUMN     "client_id" TEXT,
ADD COLUMN     "dwell_minutes" INTEGER,
ADD COLUMN     "geofence_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "min_accuracy_meters" INTEGER,
ADD COLUMN     "notify_on_dwell" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "notify_on_entry" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "notify_on_exit" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "polygon" JSONB,
ADD COLUMN     "project_id" TEXT,
ADD COLUMN     "shape" TEXT NOT NULL DEFAULT 'CIRCLE',
ADD COLUMN     "working_hours" JSONB;

-- CreateTable
CREATE TABLE "location_platform_config" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "workspace_mode" TEXT NOT NULL DEFAULT 'SELECTED',
    "tile_provider" TEXT NOT NULL DEFAULT 'NONE',
    "tile_url_template" TEXT,
    "tile_attribution" TEXT,
    "geocoding_provider" TEXT NOT NULL DEFAULT 'NONE',
    "geocoding_base_url" TEXT,
    "geocoding_api_key_sealed" TEXT,
    "geocoding_daily_limit" INTEGER NOT NULL DEFAULT 2000,
    "max_retention_days" INTEGER NOT NULL DEFAULT 365,
    "min_interval_seconds" INTEGER NOT NULL DEFAULT 30,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_platform_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_workspace_access" (
    "workspace_id" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_workspace_access_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "location_workspace_config" (
    "workspace_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "moving_interval_seconds" INTEGER NOT NULL DEFAULT 60,
    "stationary_interval_seconds" INTEGER NOT NULL DEFAULT 300,
    "stale_after_seconds" INTEGER NOT NULL DEFAULT 900,
    "max_accuracy_meters" INTEGER NOT NULL DEFAULT 100,
    "retention_days" INTEGER NOT NULL DEFAULT 90,
    "stop_radius_meters" INTEGER NOT NULL DEFAULT 75,
    "stop_min_minutes" INTEGER NOT NULL DEFAULT 5,
    "allow_employee_pause" BOOLEAN NOT NULL DEFAULT true,
    "heatmap_enabled" BOOLEAN NOT NULL DEFAULT false,
    "manager_visibility" TEXT NOT NULL DEFAULT 'SCOPE',
    "disclosure_text" TEXT NOT NULL,
    "disclosure_version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_workspace_config_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "location_policies" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "schedule_type" TEXT NOT NULL,
    "schedule" JSONB,
    "moving_interval_seconds" INTEGER,
    "stationary_interval_seconds" INTEGER,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_policy_assignments" (
    "id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_policy_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_consents" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "disclosure_version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "decided_at" TIMESTAMP(3) NOT NULL,
    "platform" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_tracker_states" (
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "paused_at" TIMESTAMP(3),
    "pause_reason" TEXT,
    "last_point_id" BIGINT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracy_meters" DOUBLE PRECISION,
    "speed_mps" DOUBLE PRECISION,
    "heading_deg" DOUBLE PRECISION,
    "battery_pct" INTEGER,
    "is_charging" BOOLEAN,
    "recorded_at" TIMESTAMP(3),
    "received_at" TIMESTAMP(3),
    "motion" TEXT,
    "source" TEXT,
    "flags" TEXT,
    "device_platform" TEXT,
    "app_version" TEXT,
    "last_sync_at" TIMESTAMP(3),
    "device_status" TEXT,
    "device_status_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_tracker_states_pkey" PRIMARY KEY ("workspace_id","user_id")
);

-- CreateTable
CREATE TABLE "location_points" (
    "id" BIGSERIAL NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "client_point_id" TEXT NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy_meters" DOUBLE PRECISION NOT NULL,
    "altitude" DOUBLE PRECISION,
    "speed_mps" DOUBLE PRECISION,
    "heading_deg" DOUBLE PRECISION,
    "battery_pct" INTEGER,
    "is_charging" BOOLEAN,
    "source" TEXT NOT NULL,
    "is_mocked" BOOLEAN NOT NULL DEFAULT false,
    "flags" TEXT,
    "device_id" TEXT,
    "policy_id" TEXT,

    CONSTRAINT "location_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_place_visits" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "place_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "entered_at" TIMESTAMP(3) NOT NULL,
    "exited_at" TIMESTAMP(3),
    "duration_seconds" INTEGER,
    "entry_point_id" BIGINT,
    "exit_point_id" BIGINT,
    "inside_working_hours" BOOLEAN,
    "dwell_notified_at" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "last_seen_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_place_visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_geofence_events" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "place_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "visit_id" TEXT,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "point_id" BIGINT,
    "accuracy_meters" DOUBLE PRECISION,
    "dedupe_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_geofence_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_gap_reports" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "from_at" TIMESTAMP(3) NOT NULL,
    "to_at" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_gap_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_attendance_stamps" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "attendance_record_id" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracy_meters" DOUBLE PRECISION,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    "place_id" TEXT,
    "place_name" TEXT,
    "inside_place" BOOLEAN,
    "distance_meters" DOUBLE PRECISION,
    "flags" TEXT,
    "coordinates_purged_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_attendance_stamps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "location_geocode_cache" (
    "key" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_geocode_cache_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "location_provider_usage" (
    "day" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "location_provider_usage_pkey" PRIMARY KEY ("day","provider","kind")
);

-- CreateIndex
CREATE INDEX "location_policies_workspace_id_is_active_idx" ON "location_policies"("workspace_id", "is_active");

-- CreateIndex
CREATE INDEX "location_policy_assignments_workspace_id_target_type_target_idx" ON "location_policy_assignments"("workspace_id", "target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "location_policy_assignments_policy_id_target_type_target_id_key" ON "location_policy_assignments"("policy_id", "target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "location_consents_workspace_id_user_id_key" ON "location_consents"("workspace_id", "user_id");

-- CreateIndex
CREATE INDEX "location_points_workspace_id_user_id_recorded_at_idx" ON "location_points"("workspace_id", "user_id", "recorded_at");

-- CreateIndex
CREATE INDEX "location_points_workspace_id_recorded_at_idx" ON "location_points"("workspace_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "location_points_workspace_id_user_id_client_point_id_key" ON "location_points"("workspace_id", "user_id", "client_point_id");

-- CreateIndex
CREATE INDEX "location_place_visits_workspace_id_user_id_entered_at_idx" ON "location_place_visits"("workspace_id", "user_id", "entered_at");

-- CreateIndex
CREATE INDEX "location_place_visits_workspace_id_place_id_entered_at_idx" ON "location_place_visits"("workspace_id", "place_id", "entered_at");

-- CreateIndex
CREATE INDEX "location_place_visits_workspace_id_user_id_status_idx" ON "location_place_visits"("workspace_id", "user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "location_geofence_events_dedupe_key_key" ON "location_geofence_events"("dedupe_key");

-- CreateIndex
CREATE INDEX "location_geofence_events_workspace_id_occurred_at_idx" ON "location_geofence_events"("workspace_id", "occurred_at");

-- CreateIndex
CREATE INDEX "location_geofence_events_workspace_id_user_id_occurred_at_idx" ON "location_geofence_events"("workspace_id", "user_id", "occurred_at");

-- CreateIndex
CREATE INDEX "location_gap_reports_workspace_id_status_created_at_idx" ON "location_gap_reports"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "location_gap_reports_workspace_id_user_id_from_at_idx" ON "location_gap_reports"("workspace_id", "user_id", "from_at");

-- CreateIndex
CREATE INDEX "location_attendance_stamps_workspace_id_user_id_recorded_at_idx" ON "location_attendance_stamps"("workspace_id", "user_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "location_attendance_stamps_attendance_record_id_phase_key" ON "location_attendance_stamps"("attendance_record_id", "phase");

-- CreateIndex
CREATE INDEX "workspace_locations_workspace_id_geofence_enabled_idx" ON "workspace_locations"("workspace_id", "geofence_enabled");

-- AddForeignKey
ALTER TABLE "location_workspace_access" ADD CONSTRAINT "location_workspace_access_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_workspace_config" ADD CONSTRAINT "location_workspace_config_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_policies" ADD CONSTRAINT "location_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_policy_assignments" ADD CONSTRAINT "location_policy_assignments_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "location_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_points" ADD CONSTRAINT "location_points_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_place_visits" ADD CONSTRAINT "location_place_visits_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "location_place_visits" ADD CONSTRAINT "location_place_visits_place_id_fkey" FOREIGN KEY ("place_id") REFERENCES "workspace_locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Cheap time-range scans and retention deletes on a large append-only table.
CREATE INDEX IF NOT EXISTS "location_points_recorded_at_brin_idx"
  ON "location_points" USING BRIN ("recorded_at");

-- Platform defaults row: module off everywhere until a platform administrator turns it on.
INSERT INTO "location_platform_config" ("id", "updated_at") VALUES ('global', CURRENT_TIMESTAMP)
  ON CONFLICT ("id") DO NOTHING;

/*
-- ROLLBACK SQL (run manually only):
DROP TABLE IF EXISTS "location_provider_usage", "location_geocode_cache", "location_attendance_stamps",
  "location_gap_reports", "location_geofence_events", "location_place_visits", "location_points",
  "location_tracker_states", "location_consents", "location_policy_assignments", "location_policies",
  "location_workspace_config", "location_workspace_access", "location_platform_config";
ALTER TABLE "workspace_locations" DROP COLUMN IF EXISTS "shape", DROP COLUMN IF EXISTS "polygon",
  DROP COLUMN IF EXISTS "geofence_enabled", DROP COLUMN IF EXISTS "dwell_minutes",
  DROP COLUMN IF EXISTS "notify_on_entry", DROP COLUMN IF EXISTS "notify_on_exit",
  DROP COLUMN IF EXISTS "notify_on_dwell", DROP COLUMN IF EXISTS "working_hours",
  DROP COLUMN IF EXISTS "min_accuracy_meters", DROP COLUMN IF EXISTS "bbox_min_lat",
  DROP COLUMN IF EXISTS "bbox_max_lat", DROP COLUMN IF EXISTS "bbox_min_lng",
  DROP COLUMN IF EXISTS "bbox_max_lng", DROP COLUMN IF EXISTS "project_id", DROP COLUMN IF EXISTS "client_id";
*/
