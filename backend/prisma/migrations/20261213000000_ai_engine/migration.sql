-- Intellix AI Engine: platform and workspace AI settings with sealed OpenRouter keys, the live model catalog,
-- prompt template versions, the AI request ledger (tokens, audio seconds, actual cost, latency) and a workspace-scoped cache.
-- Additive only: new tables, indexes, constraints and foreign keys to workspaces. No existing table is changed.

-- CreateTable
CREATE TABLE "ai_platform_settings" (
    "id" TEXT NOT NULL DEFAULT 'platform',
    "config_json" TEXT NOT NULL DEFAULT '{}',
    "api_key_encrypted" TEXT,
    "api_key_hint" TEXT,
    "api_key_verified_at" TIMESTAMP(3),
    "catalog_refreshed_at" TIMESTAMP(3),
    "catalog_error" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_platform_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_workspace_settings" (
    "workspace_id" TEXT NOT NULL,
    "config_json" TEXT NOT NULL DEFAULT '{}',
    "api_key_encrypted" TEXT,
    "api_key_hint" TEXT,
    "api_key_verified_at" TIMESTAMP(3),
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_workspace_settings_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "ai_models" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "context_length" INTEGER,
    "max_completion_tokens" INTEGER,
    "prompt_price" TEXT NOT NULL DEFAULT '0',
    "completion_price" TEXT NOT NULL DEFAULT '0',
    "request_price" TEXT NOT NULL DEFAULT '0',
    "audio_price" TEXT NOT NULL DEFAULT '0',
    "pricing_json" TEXT NOT NULL DEFAULT '{}',
    "input_modalities" TEXT NOT NULL DEFAULT '[]',
    "output_modalities" TEXT NOT NULL DEFAULT '[]',
    "supported_parameters" TEXT NOT NULL DEFAULT '[]',
    "expiration_date" TEXT,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_prompt_versions" (
    "id" TEXT NOT NULL,
    "template_key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "system_prompt" TEXT NOT NULL,
    "user_prompt" TEXT NOT NULL,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activated_at" TIMESTAMP(3),

    CONSTRAINT "ai_prompt_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_requests" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT,
    "user_id" TEXT,
    "feature" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "template_key" TEXT,
    "template_version" INTEGER,
    "requested_model" TEXT,
    "model" TEXT,
    "provider" TEXT,
    "generation_id" TEXT,
    "key_source" TEXT NOT NULL DEFAULT 'PLATFORM',
    "status" TEXT NOT NULL,
    "error_code" TEXT,
    "error_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "fallback_used" BOOLEAN NOT NULL DEFAULT false,
    "cache_hit" BOOLEAN NOT NULL DEFAULT false,
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "reasoning_tokens" INTEGER NOT NULL DEFAULT 0,
    "cached_tokens" INTEGER NOT NULL DEFAULT 0,
    "audio_seconds" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cost_nanos" BIGINT NOT NULL DEFAULT 0,
    "estimated_cost_nanos" BIGINT NOT NULL DEFAULT 0,
    "cost_source" TEXT NOT NULL DEFAULT 'NONE',
    "latency_ms" INTEGER,
    "input_chars" INTEGER NOT NULL DEFAULT 0,
    "input_bytes" INTEGER NOT NULL DEFAULT 0,
    "input_hash" TEXT,
    "language" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "ai_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_response_cache" (
    "cache_key" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "response_json" TEXT NOT NULL,
    "hit_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_response_cache_pkey" PRIMARY KEY ("cache_key")
);

-- CreateIndex
CREATE INDEX "ai_models_kind_is_available_idx" ON "ai_models"("kind", "is_available");

-- CreateIndex
CREATE INDEX "ai_prompt_versions_template_key_status_idx" ON "ai_prompt_versions"("template_key", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_prompt_versions_template_key_version_key" ON "ai_prompt_versions"("template_key", "version");

-- CreateIndex
CREATE INDEX "ai_requests_workspace_id_created_at_idx" ON "ai_requests"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_requests_workspace_id_user_id_created_at_idx" ON "ai_requests"("workspace_id", "user_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_requests_status_cost_source_idx" ON "ai_requests"("status", "cost_source");

-- CreateIndex
CREATE INDEX "ai_requests_created_at_idx" ON "ai_requests"("created_at");

-- CreateIndex
CREATE INDEX "ai_response_cache_workspace_id_idx" ON "ai_response_cache"("workspace_id");

-- CreateIndex
CREATE INDEX "ai_response_cache_expires_at_idx" ON "ai_response_cache"("expires_at");

-- AddForeignKey
ALTER TABLE "ai_workspace_settings" ADD CONSTRAINT "ai_workspace_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_response_cache" ADD CONSTRAINT "ai_response_cache_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Integrity rules the services rely on
ALTER TABLE "ai_platform_settings" ADD CONSTRAINT "ai_platform_settings_singleton" CHECK ("id" = 'platform');
ALTER TABLE "ai_models" ADD CONSTRAINT "ai_models_kind_check" CHECK ("kind" IN ('TEXT', 'TRANSCRIPTION'));
ALTER TABLE "ai_prompt_versions" ADD CONSTRAINT "ai_prompt_versions_status_check" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'RETIRED'));
ALTER TABLE "ai_prompt_versions" ADD CONSTRAINT "ai_prompt_versions_version_check" CHECK ("version" >= 1);
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_status_check" CHECK ("status" IN ('PENDING', 'SUCCESS', 'FAILED', 'CACHED', 'REJECTED'));
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_key_source_check" CHECK ("key_source" IN ('PLATFORM', 'WORKSPACE'));
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_cost_source_check" CHECK ("cost_source" IN ('PROVIDER', 'GENERATION', 'ESTIMATED', 'NONE'));
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_non_negative_check" CHECK (
  "cost_nanos" >= 0 AND "estimated_cost_nanos" >= 0 AND "prompt_tokens" >= 0 AND "completion_tokens" >= 0
  AND "reasoning_tokens" >= 0 AND "cached_tokens" >= 0 AND "audio_seconds" >= 0 AND "attempts" >= 0
);

-- At most one ACTIVE version per template
CREATE UNIQUE INDEX "ai_prompt_versions_one_active" ON "ai_prompt_versions"("template_key") WHERE "status" = 'ACTIVE';

-- The platform settings row always exists
INSERT INTO "ai_platform_settings" ("id", "config_json", "updated_at") VALUES ('platform', '{}', CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING;
