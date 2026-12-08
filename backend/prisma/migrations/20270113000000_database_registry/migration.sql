-- Multi-PostgreSQL Phase 1: database registry. Additive only; no existing table is touched.
CREATE TABLE "database_servers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "region" TEXT,
    "host" TEXT NOT NULL,
    "direct_port" INTEGER NOT NULL,
    "pooled_port" INTEGER,
    "pooler_mode" TEXT NOT NULL DEFAULT 'NONE',
    "database_name" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "ssl_mode" TEXT NOT NULL DEFAULT 'REQUIRE',
    "pool_max_connections" INTEGER NOT NULL DEFAULT 10,
    "connect_timeout_ms" INTEGER NOT NULL DEFAULT 10000,
    "idle_timeout_ms" INTEGER NOT NULL DEFAULT 30000,
    "workspace_capacity" INTEGER,
    "storage_capacity_bytes" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "sealed_secret" TEXT NOT NULL,
    "secret_key_id" TEXT NOT NULL,
    "secret_version" INTEGER NOT NULL DEFAULT 1,
    "secret_rotated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "health_status" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "last_health_check_at" TIMESTAMP(3),
    "last_success_at" TIMESTAMP(3),
    "last_error" TEXT,
    "server_version" TEXT,
    "schema_version" TEXT,
    "schema_status" TEXT,
    "size_bytes" BIGINT,
    "created_by_id" TEXT,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "database_servers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "database_health_samples" (
    "id" TEXT NOT NULL,
    "server_id" TEXT NOT NULL,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL,
    "connect_latency_ms" INTEGER,
    "query_latency_ms" INTEGER,
    "active_connections" INTEGER,
    "idle_connections" INTEGER,
    "max_connections" INTEGER,
    "waiting_locks" INTEGER,
    "size_bytes" BIGINT,
    "in_recovery" BOOLEAN,
    "replication_lag_seconds" DOUBLE PRECISION,
    "error" TEXT,
    CONSTRAINT "database_health_samples_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "database_servers_host_direct_port_database_name_key" ON "database_servers"("host", "direct_port", "database_name");
CREATE INDEX "database_servers_status_idx" ON "database_servers"("status");
CREATE INDEX "database_health_samples_server_id_checked_at_idx" ON "database_health_samples"("server_id", "checked_at");
CREATE INDEX "database_health_samples_checked_at_idx" ON "database_health_samples"("checked_at");

ALTER TABLE "database_health_samples" ADD CONSTRAINT "database_health_samples_server_id_fkey" FOREIGN KEY ("server_id") REFERENCES "database_servers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
