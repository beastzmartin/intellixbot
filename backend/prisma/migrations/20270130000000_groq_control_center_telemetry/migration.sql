-- Groq integration, Part 04: Enterprise AI Control Center, Intelligent Routing, Telemetry and Observability.
-- ADDITIVE ONLY: no column, table or row is dropped or rewritten. Missing provider timings remain NULL (never 0).

-- Request ledger: speech synthesis character count and nullable verified provider timing phases
ALTER TABLE "ai_requests"
  ADD COLUMN IF NOT EXISTS "speech_chars" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "queue_ms" INTEGER,
  ADD COLUMN IF NOT EXISTS "prompt_ms" INTEGER,
  ADD COLUMN IF NOT EXISTS "completion_ms" INTEGER,
  ADD COLUMN IF NOT EXISTS "provider_total_ms" INTEGER;

DO $$ BEGIN
  ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_telemetry_non_negative_check" CHECK (
    "speech_chars" >= 0
    AND ("queue_ms" IS NULL OR "queue_ms" >= 0)
    AND ("prompt_ms" IS NULL OR "prompt_ms" >= 0)
    AND ("completion_ms" IS NULL OR "completion_ms" >= 0)
    AND ("provider_total_ms" IS NULL OR "provider_total_ms" >= 0)
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Per-attempt telemetry: audio/speech units, nullable verified provider timings, and latency lookup index
ALTER TABLE "ai_request_attempts"
  ADD COLUMN IF NOT EXISTS "audio_seconds" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "speech_chars" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "queue_ms" INTEGER,
  ADD COLUMN IF NOT EXISTS "prompt_ms" INTEGER,
  ADD COLUMN IF NOT EXISTS "completion_ms" INTEGER,
  ADD COLUMN IF NOT EXISTS "provider_total_ms" INTEGER;

CREATE INDEX IF NOT EXISTS "ai_request_attempts_model_status_created_at_idx"
  ON "ai_request_attempts"("model", "status", "created_at");

DO $$ BEGIN
  ALTER TABLE "ai_request_attempts" ADD CONSTRAINT "ai_request_attempts_telemetry_non_negative_check" CHECK (
    "audio_seconds" >= 0
    AND "speech_chars" >= 0
    AND ("queue_ms" IS NULL OR "queue_ms" >= 0)
    AND ("prompt_ms" IS NULL OR "prompt_ms" >= 0)
    AND ("completion_ms" IS NULL OR "completion_ms" >= 0)
    AND ("provider_total_ms" IS NULL OR "provider_total_ms" >= 0)
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Feature routes: intelligent candidate ordering strategy (PRIMARY_WITH_FALLBACK, COST_FIRST, LATENCY_FIRST)
ALTER TABLE "ai_feature_routes"
  ADD COLUMN IF NOT EXISTS "selection_strategy" TEXT NOT NULL DEFAULT 'PRIMARY_WITH_FALLBACK';

DO $$ BEGIN
  ALTER TABLE "ai_feature_routes" ADD CONSTRAINT "ai_feature_routes_selection_strategy_check"
    CHECK ("selection_strategy" IN ('PRIMARY_WITH_FALLBACK', 'COST_FIRST', 'LATENCY_FIRST'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Key lifecycle audit events: transport provider ownership
ALTER TABLE "ai_key_events"
  ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'OPENROUTER';

CREATE INDEX IF NOT EXISTS "ai_key_events_provider_scope_created_at_idx"
  ON "ai_key_events"("provider", "scope", "created_at");

DO $$ BEGIN
  ALTER TABLE "ai_key_events" ADD CONSTRAINT "ai_key_events_provider_check"
    CHECK ("provider" IN ('OPENROUTER', 'GROQ'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Quotas: widen metric check to support SPEECH_CHARS (speech synthesis character caps)
ALTER TABLE "ai_limit_policies" DROP CONSTRAINT IF EXISTS "ai_limit_policies_check";
ALTER TABLE "ai_limit_policies" ADD CONSTRAINT "ai_limit_policies_check" CHECK (
  "limit_value" >= 0
  AND "metric" IN (
    'REQUESTS',
    'COST_USD',
    'CHARGE_USD',
    'TOKENS',
    'INPUT_TOKENS',
    'OUTPUT_TOKENS',
    'AUDIO_MINUTES',
    'SPEECH_CHARS'
  )
  AND "period" IN ('DAY', 'WEEK', 'MONTH', 'YEAR')
  AND "enforcement" IN ('HARD', 'SOFT')
  AND ("reset_anchor_day" IS NULL OR ("period" = 'MONTH' AND "reset_anchor_day" BETWEEN 1 AND 28))
);
