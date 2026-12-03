-- AI Pricing & Billing Engine (additive): per-feature generation settings, more quota metrics and reset cycles,
-- workspace pricing and unlimited plans, customer charges on every request, refunds, workspace billing requests,
-- AI invoices and an append-only credit ledger.

-- Per-feature generation settings (null: engine defaults)
ALTER TABLE "ai_feature_routes" ADD COLUMN "temperature" DECIMAL(4,2);
ALTER TABLE "ai_feature_routes" ADD COLUMN "reasoning_effort" TEXT;
ALTER TABLE "ai_feature_routes" ADD COLUMN "timeout_ms" INTEGER;
ALTER TABLE "ai_feature_routes" ADD COLUMN "max_retries" INTEGER;
ALTER TABLE "ai_feature_routes" ADD CONSTRAINT "ai_feature_routes_settings_check" CHECK (
  ("temperature" IS NULL OR ("temperature" >= 0 AND "temperature" <= 1.5))
  AND ("reasoning_effort" IS NULL OR "reasoning_effort" IN ('NONE','LOW','MEDIUM','HIGH'))
  AND ("timeout_ms" IS NULL OR ("timeout_ms" >= 2000 AND "timeout_ms" <= 180000))
  AND ("max_retries" IS NULL OR ("max_retries" >= 0 AND "max_retries" <= 5)));

-- Quotas: input/output tokens, weekly and yearly cycles, a monthly reset day
ALTER TABLE "ai_limit_policies" ADD COLUMN "reset_anchor_day" INTEGER;
ALTER TABLE "ai_limit_policies" DROP CONSTRAINT "ai_limit_policies_check";
ALTER TABLE "ai_limit_policies" ADD CONSTRAINT "ai_limit_policies_check" CHECK (
  "limit_value" >= 0
  AND "metric" IN ('REQUESTS','COST_USD','CHARGE_USD','TOKENS','INPUT_TOKENS','OUTPUT_TOKENS','AUDIO_MINUTES')
  AND "period" IN ('DAY','WEEK','MONTH','YEAR')
  AND "enforcement" IN ('HARD','SOFT')
  AND ("reset_anchor_day" IS NULL OR ("period" = 'MONTH' AND "reset_anchor_day" BETWEEN 1 AND 28)));

-- Workspace pricing: billing mode, unlimited use, custom markup and feature rates
ALTER TABLE "ai_credit_accounts" ADD COLUMN "unlimited" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ai_credit_accounts" ADD COLUMN "markup_bps_override" INTEGER;
ALTER TABLE "ai_credit_accounts" ADD COLUMN "fixed_fee_nanos_override" BIGINT;
ALTER TABLE "ai_credit_accounts" ADD COLUMN "feature_rates_json" TEXT NOT NULL DEFAULT '{}';
ALTER TABLE "ai_credit_accounts" ADD COLUMN "pricing_note" TEXT;
ALTER TABLE "ai_credit_accounts" ADD CONSTRAINT "ai_credit_accounts_pricing_check" CHECK (
  ("mode_override" IS NULL OR "mode_override" IN ('CREDITS','BUDGET','USAGE','FREE'))
  AND ("markup_bps_override" IS NULL OR "markup_bps_override" BETWEEN 0 AND 100000)
  AND ("fixed_fee_nanos_override" IS NULL OR "fixed_fee_nanos_override" >= 0));

-- Customer-facing charge per request (provider cost stays in cost_nanos)
ALTER TABLE "ai_requests" ADD COLUMN "charged_nanos" BIGINT;
ALTER TABLE "ai_requests" ADD COLUMN "billing_mode" TEXT;

-- Ledger: refunds and the pricing rule each entry used
ALTER TABLE "ai_credit_entries" ADD COLUMN "fixed_fee_nanos" BIGINT;
ALTER TABLE "ai_credit_entries" ADD COLUMN "rate_bps" INTEGER;
ALTER TABLE "ai_credit_entries" ADD COLUMN "refund_of" TEXT;
ALTER TABLE "ai_credit_entries" DROP CONSTRAINT "ai_credit_entries_type_check";
ALTER TABLE "ai_credit_entries" ADD CONSTRAINT "ai_credit_entries_type_check" CHECK ("entry_type" IN ('INCLUDED_GRANT','INCLUDED_EXPIRY','TRIAL_GRANT','TRIAL_EXPIRY','ADDON_GRANT','ADJUSTMENT','USAGE','REFUND','REQUEST_GRANT'));
ALTER TABLE "ai_credit_entries" ADD CONSTRAINT "ai_credit_entries_refund_sign" CHECK ("entry_type" <> 'REFUND' OR "amount_nanos" > 0);
CREATE UNIQUE INDEX "ai_credit_entries_refund_of_key" ON "ai_credit_entries" ("refund_of");

-- The ledger is append-only: entries are never changed or removed (workspace deletion cascades are allowed)
CREATE OR REPLACE FUNCTION ai_credit_entries_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'ai_credit_entries is append-only';
  END IF;
  IF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = OLD."workspace_id") THEN
    RAISE EXCEPTION 'ai_credit_entries is append-only';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ai_credit_entries_guard" BEFORE UPDATE OR DELETE ON "ai_credit_entries"
  FOR EACH ROW EXECUTE FUNCTION ai_credit_entries_guard();

-- Add-on orders can carry the invoice issued on approval
ALTER TABLE "ai_addon_orders" ADD COLUMN "invoice_id" TEXT;

-- Workspace requests for more credits or a higher limit, decided by a platform administrator
CREATE TABLE "ai_billing_requests" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requested_credits_nanos" BIGINT,
    "limit_id" TEXT,
    "requested_limit_value" DECIMAL(20,6),
    "price_minor" INTEGER,
    "currency" TEXT,
    "payment_reference" TEXT,
    "message" TEXT NOT NULL,
    "requested_by" TEXT NOT NULL,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "granted_credits_nanos" BIGINT,
    "granted_limit_id" TEXT,
    "invoice_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_billing_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_billing_requests_check" CHECK (
      "kind" IN ('CREDITS','LIMIT_INCREASE')
      AND "status" IN ('PENDING','APPROVED','REJECTED','CANCELLED')
      AND ("requested_credits_nanos" IS NULL OR "requested_credits_nanos" > 0)
      AND ("price_minor" IS NULL OR "price_minor" >= 0))
);
CREATE INDEX "ai_billing_requests_status_created_at_idx" ON "ai_billing_requests"("status", "created_at");
CREATE INDEX "ai_billing_requests_workspace_id_created_at_idx" ON "ai_billing_requests"("workspace_id", "created_at");
ALTER TABLE "ai_billing_requests" ADD CONSTRAINT "ai_billing_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rollback (drops only what this migration added):
-- DROP TABLE IF EXISTS "ai_billing_requests";
-- DROP TRIGGER IF EXISTS "ai_credit_entries_guard" ON "ai_credit_entries"; DROP FUNCTION IF EXISTS ai_credit_entries_guard();
-- DROP INDEX IF EXISTS "ai_credit_entries_refund_of_key";
-- ALTER TABLE "ai_credit_entries" DROP CONSTRAINT "ai_credit_entries_refund_sign", DROP COLUMN "fixed_fee_nanos", DROP COLUMN "rate_bps", DROP COLUMN "refund_of";
-- ALTER TABLE "ai_requests" DROP COLUMN "charged_nanos", DROP COLUMN "billing_mode";
-- ALTER TABLE "ai_credit_accounts" DROP CONSTRAINT "ai_credit_accounts_pricing_check", DROP COLUMN "unlimited", DROP COLUMN "markup_bps_override", DROP COLUMN "fixed_fee_nanos_override", DROP COLUMN "feature_rates_json", DROP COLUMN "pricing_note";
-- ALTER TABLE "ai_limit_policies" DROP COLUMN "reset_anchor_day";  (then restore the previous ai_limit_policies_check)
-- ALTER TABLE "ai_feature_routes" DROP CONSTRAINT "ai_feature_routes_settings_check", DROP COLUMN "temperature", DROP COLUMN "reasoning_effort", DROP COLUMN "timeout_ms", DROP COLUMN "max_retries";
-- ALTER TABLE "ai_addon_orders" DROP COLUMN "invoice_id";
