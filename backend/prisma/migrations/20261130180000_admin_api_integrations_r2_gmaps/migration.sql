-- Migration: 20261130180000_admin_api_integrations_r2_gmaps
-- Backward-compatible additive migration for Super Admin Integrations (Cloudflare R2 & Google Maps) and centralized storage assets.

ALTER TABLE "project_attachments"
  ADD COLUMN IF NOT EXISTS "storage_bucket" TEXT;

ALTER TABLE "task_attachments"
  ADD COLUMN IF NOT EXISTS "storage_bucket" TEXT;

CREATE TABLE IF NOT EXISTS "platform_integrations" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "provider_type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "is_enabled" BOOLEAN NOT NULL DEFAULT false,
  "is_configured" BOOLEAN NOT NULL DEFAULT false,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'DISABLED',
  "config_json" TEXT NOT NULL DEFAULT '{}',
  "credentials_encrypted" TEXT,
  "credential_hints_json" TEXT,
  "credential_version" INTEGER NOT NULL DEFAULT 1,
  "last_tested_at" TIMESTAMP(3),
  "last_connected_at" TIMESTAMP(3),
  "last_test_status" TEXT,
  "last_error" TEXT,
  "created_by" TEXT,
  "updated_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_integrations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "platform_integrations_key_key" ON "platform_integrations"("key");
CREATE INDEX IF NOT EXISTS "platform_integrations_category_is_default_idx" ON "platform_integrations"("category", "is_default");
CREATE INDEX IF NOT EXISTS "platform_integrations_status_idx" ON "platform_integrations"("status");

CREATE TABLE IF NOT EXISTS "platform_integration_audit_logs" (
  "id" TEXT NOT NULL,
  "integration_id" TEXT NOT NULL,
  "integration_key" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "actor_user_id" TEXT,
  "actor_label" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SUCCESS',
  "summary" TEXT NOT NULL,
  "changes_json" TEXT,
  "error_message" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_integration_audit_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_integration_audit_logs_integration_id_fkey"
    FOREIGN KEY ("integration_id") REFERENCES "platform_integrations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "platform_integration_audit_logs_integration_key_created_at_idx" ON "platform_integration_audit_logs"("integration_key", "created_at");
CREATE INDEX IF NOT EXISTS "platform_integration_audit_logs_action_created_at_idx" ON "platform_integration_audit_logs"("action", "created_at");

CREATE TABLE IF NOT EXISTS "stored_file_assets" (
  "id" TEXT NOT NULL,
  "workspace_id" TEXT,
  "owner_user_id" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT,
  "provider_key" TEXT NOT NULL DEFAULT 'LOCAL_STORAGE',
  "bucket_name" TEXT,
  "storage_key" TEXT NOT NULL,
  "original_file_name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "checksum" TEXT,
  "is_private" BOOLEAN NOT NULL DEFAULT true,
  "visibility" TEXT NOT NULL DEFAULT 'INTERNAL_ONLY',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "stored_file_assets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "stored_file_assets_workspace_id_entity_type_deleted_at_idx" ON "stored_file_assets"("workspace_id", "entity_type", "deleted_at");
CREATE INDEX IF NOT EXISTS "stored_file_assets_entity_type_entity_id_deleted_at_idx" ON "stored_file_assets"("entity_type", "entity_id", "deleted_at");
CREATE INDEX IF NOT EXISTS "stored_file_assets_provider_key_deleted_at_idx" ON "stored_file_assets"("provider_key", "deleted_at");
CREATE INDEX IF NOT EXISTS "stored_file_assets_owner_user_id_deleted_at_idx" ON "stored_file_assets"("owner_user_id", "deleted_at");
