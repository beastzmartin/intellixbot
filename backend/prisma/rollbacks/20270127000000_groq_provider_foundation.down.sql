-- Manual rollback for 20270127000000_groq_provider_foundation. NOT run automatically.
-- Running it discards per-attempt records. Back up first (pg_dump). Rows recorded with cost_source 'UNKNOWN'
-- must be changed (e.g. to 'NONE') before the original cost_source check can be restored.
DROP TABLE IF EXISTS "ai_request_attempts";
ALTER TABLE "ai_requests" DROP CONSTRAINT IF EXISTS "ai_requests_transport_provider_check";
ALTER TABLE "ai_requests" DROP CONSTRAINT IF EXISTS "ai_requests_uncertain_cost_non_negative_check";
ALTER TABLE "ai_models" DROP CONSTRAINT IF EXISTS "ai_models_provider_check";
-- Columns are left in place on purpose: the previous application version ignores them, and dropping them
-- would lose Groq credentials metadata, provider attribution and price provenance.
