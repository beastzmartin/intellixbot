-- Groq integration, Part 01: multi-provider AI foundation.
-- ADDITIVE ONLY: no column, table or row is dropped or rewritten. Every new column is nullable or has a default
-- that keeps the meaning of existing rows (all historical AI traffic went through OpenRouter).

-- Platform settings: OpenRouter key rotation time, independent Groq credential and Groq catalog sync state
ALTER TABLE "ai_platform_settings"
  ADD COLUMN IF NOT EXISTS "api_key_rotated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_key_encrypted" TEXT,
  ADD COLUMN IF NOT EXISTS "groq_key_hint" TEXT,
  ADD COLUMN IF NOT EXISTS "groq_key_status" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "groq_key_verified_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_key_last_error" TEXT,
  ADD COLUMN IF NOT EXISTS "groq_key_disabled_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_key_rotated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_key_updated_by" TEXT,
  ADD COLUMN IF NOT EXISTS "groq_catalog_refreshed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_catalog_error" TEXT;

-- Workspace settings: disable/rotation metadata for the OpenRouter BYOK key and an independent Groq BYOK key
ALTER TABLE "ai_workspace_settings"
  ADD COLUMN IF NOT EXISTS "api_key_disabled_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "api_key_rotated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_key_encrypted" TEXT,
  ADD COLUMN IF NOT EXISTS "groq_key_hint" TEXT,
  ADD COLUMN IF NOT EXISTS "groq_key_status" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "groq_key_verified_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_key_last_error" TEXT,
  ADD COLUMN IF NOT EXISTS "groq_key_disabled_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_key_rotated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "groq_key_updated_by" TEXT;

-- Model catalog: provider identity, price provenance and capability metadata
ALTER TABLE "ai_models"
  ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'OPENROUTER',
  ADD COLUMN IF NOT EXISTS "provider_model_id" TEXT,
  ADD COLUMN IF NOT EXISTS "price_status" TEXT NOT NULL DEFAULT 'PUBLISHED',
  ADD COLUMN IF NOT EXISTS "price_source" TEXT,
  ADD COLUMN IF NOT EXISTS "price_verified_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "capabilities_json" TEXT NOT NULL DEFAULT '{}';
-- Existing rows are OpenRouter models whose catalog id is the provider id
UPDATE "ai_models" SET "provider_model_id" = "id" WHERE "provider_model_id" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "ai_models_provider_provider_model_id_key" ON "ai_models"("provider", "provider_model_id");
CREATE INDEX IF NOT EXISTS "ai_models_provider_kind_is_available_idx" ON "ai_models"("provider", "kind", "is_available");

-- Request ledger: transport provider, provider request id, uncertain-cost exposure
ALTER TABLE "ai_requests"
  ADD COLUMN IF NOT EXISTS "transport_provider" TEXT NOT NULL DEFAULT 'OPENROUTER',
  ADD COLUMN IF NOT EXISTS "provider_request_id" TEXT,
  ADD COLUMN IF NOT EXISTS "uncertain_cost_nanos" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "usage_uncertain" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "ai_requests_transport_provider_created_at_idx" ON "ai_requests"("transport_provider", "created_at");

-- Per-attempt attribution
CREATE TABLE IF NOT EXISTS "ai_request_attempts" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "workspace_id" TEXT,
    "feature" TEXT NOT NULL,
    "transport_provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "key_source" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error_code" TEXT,
    "provider_request_id" TEXT,
    "usage_known" BOOLEAN NOT NULL DEFAULT true,
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "reasoning_tokens" INTEGER NOT NULL DEFAULT 0,
    "cached_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_nanos" BIGINT NOT NULL DEFAULT 0,
    "uncertain_cost_nanos" BIGINT NOT NULL DEFAULT 0,
    "cost_source" TEXT NOT NULL DEFAULT 'NONE',
    "price_snapshot_id" TEXT,
    "latency_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_request_attempts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ai_request_attempts_request_id_attempt_no_key" ON "ai_request_attempts"("request_id", "attempt_no");
CREATE INDEX IF NOT EXISTS "ai_request_attempts_workspace_id_created_at_idx" ON "ai_request_attempts"("workspace_id", "created_at");
CREATE INDEX IF NOT EXISTS "ai_request_attempts_transport_provider_created_at_idx" ON "ai_request_attempts"("transport_provider", "created_at");
DO $$ BEGIN
  ALTER TABLE "ai_request_attempts" ADD CONSTRAINT "ai_request_attempts_request_id_fkey"
    FOREIGN KEY ("request_id") REFERENCES "ai_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Feature routes: provider routing strategy and cross-provider fallback (null follows the platform)
ALTER TABLE "ai_feature_routes"
  ADD COLUMN IF NOT EXISTS "routing_strategy" TEXT,
  ADD COLUMN IF NOT EXISTS "cross_provider_fallback" BOOLEAN;

-- Price history: provider and provenance
ALTER TABLE "ai_price_snapshots"
  ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'OPENROUTER',
  ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'CATALOG',
  ADD COLUMN IF NOT EXISTS "source_note" TEXT;

-- Diagnostics: provider tested
ALTER TABLE "ai_test_runs" ADD COLUMN IF NOT EXISTS "provider" TEXT;

-- Integrity checks. The original cost_source check is widened (never narrowed) to allow UNKNOWN: a provider that
-- reports usage but no price, or no usage at all, is recorded as UNKNOWN instead of an invented cost.
ALTER TABLE "ai_requests" DROP CONSTRAINT IF EXISTS "ai_requests_cost_source_check";
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_cost_source_check"
  CHECK ("cost_source" IN ('PROVIDER', 'GENERATION', 'ESTIMATED', 'UNKNOWN', 'NONE'));
DO $$ BEGIN
  ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_transport_provider_check"
    CHECK ("transport_provider" IN ('OPENROUTER', 'GROQ'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_uncertain_cost_non_negative_check"
    CHECK ("uncertain_cost_nanos" >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ai_request_attempts" ADD CONSTRAINT "ai_request_attempts_values_check" CHECK (
    "transport_provider" IN ('OPENROUTER', 'GROQ')
    AND "key_source" IN ('PLATFORM', 'WORKSPACE')
    AND "status" IN ('SUCCESS', 'FAILED', 'UNCERTAIN')
    AND "attempt_no" >= 1
    AND "prompt_tokens" >= 0 AND "completion_tokens" >= 0
    AND "reasoning_tokens" >= 0 AND "cached_tokens" >= 0
    AND "cost_nanos" >= 0 AND "uncertain_cost_nanos" >= 0
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ai_models" ADD CONSTRAINT "ai_models_provider_check"
    CHECK ("provider" IN ('OPENROUTER', 'GROQ') AND "price_status" IN ('PUBLISHED', 'ADMIN', 'UNKNOWN'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
