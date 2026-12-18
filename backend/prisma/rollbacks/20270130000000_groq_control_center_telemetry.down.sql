-- Manual rollback for 20270130000000_groq_control_center_telemetry. NOT run automatically.
-- Preserves all historical usage and billing rows: additive columns are left in place so no recorded
-- speech synthesis units, provider timings, routing strategies or key events are lost.
-- Note: if any ai_limit_policies rows use metric = 'SPEECH_CHARS', update or deactivate them before
-- restoring the narrower ai_limit_policies_check constraint.
ALTER TABLE "ai_requests" DROP CONSTRAINT IF EXISTS "ai_requests_telemetry_non_negative_check";
ALTER TABLE "ai_request_attempts" DROP CONSTRAINT IF EXISTS "ai_request_attempts_telemetry_non_negative_check";
ALTER TABLE "ai_feature_routes" DROP CONSTRAINT IF EXISTS "ai_feature_routes_selection_strategy_check";
ALTER TABLE "ai_key_events" DROP CONSTRAINT IF EXISTS "ai_key_events_provider_check";
DROP INDEX IF EXISTS "ai_request_attempts_model_status_created_at_idx";
DROP INDEX IF EXISTS "ai_key_events_provider_scope_created_at_idx";
