-- AI Management & Control Center.
-- Additive only: new ai_* tables and one nullable column on ai_platform_settings. Existing AI Engine data is
-- untouched; a workspace without rows here behaves exactly as before (budget mode, no extra policies).

-- AlterTable
ALTER TABLE "ai_platform_settings" ADD COLUMN     "api_key_disabled_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ai_control_settings" (
    "id" TEXT NOT NULL DEFAULT 'platform',
    "config_json" TEXT NOT NULL DEFAULT '{}',
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_control_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_feature_policies" (
    "id" TEXT NOT NULL,
    "owner_type" TEXT NOT NULL,
    "workspace_id" TEXT,
    "feature_rule" TEXT NOT NULL,
    "scope_type" TEXT NOT NULL,
    "scope_id" TEXT,
    "effect" TEXT NOT NULL,
    "reason" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_feature_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_limit_policies" (
    "id" TEXT NOT NULL,
    "owner_type" TEXT NOT NULL,
    "workspace_id" TEXT,
    "name" TEXT NOT NULL,
    "feature_rule" TEXT,
    "scope_type" TEXT NOT NULL,
    "scope_id" TEXT,
    "metric" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "per_member" BOOLEAN NOT NULL DEFAULT false,
    "limit_value" DECIMAL(20,6) NOT NULL,
    "enforcement" TEXT NOT NULL DEFAULT 'HARD',
    "alert_at_pct" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_limit_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_feature_routes" (
    "feature" TEXT NOT NULL,
    "primary_model" TEXT,
    "fallback_models" TEXT NOT NULL DEFAULT '[]',
    "profile" TEXT NOT NULL DEFAULT 'BALANCED',
    "max_prompt_per_million" DECIMAL(14,6),
    "max_output_per_million" DECIMAL(14,6),
    "max_output_tokens" INTEGER,
    "provider_only" TEXT NOT NULL DEFAULT '[]',
    "provider_ignore" TEXT NOT NULL DEFAULT '[]',
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_feature_routes_pkey" PRIMARY KEY ("feature")
);

-- CreateTable
CREATE TABLE "ai_model_overrides" (
    "model_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "label" TEXT,
    "tier" TEXT,
    "notes" TEXT,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_model_overrides_pkey" PRIMARY KEY ("model_id")
);

-- CreateTable
CREATE TABLE "ai_price_snapshots" (
    "id" TEXT NOT NULL,
    "model_id" TEXT NOT NULL,
    "prompt_price" TEXT NOT NULL,
    "completion_price" TEXT NOT NULL,
    "request_price" TEXT NOT NULL,
    "audio_price" TEXT NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_price_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_fx_rates" (
    "id" TEXT NOT NULL,
    "quote" TEXT NOT NULL DEFAULT 'INR',
    "rate" DECIMAL(14,6) NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_fx_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_plan_allowances" (
    "plan_code" TEXT NOT NULL,
    "monthly_included_nanos" BIGINT NOT NULL DEFAULT 0,
    "trial_nanos" BIGINT NOT NULL DEFAULT 0,
    "trial_days" INTEGER NOT NULL DEFAULT 14,
    "enforce_credits" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_plan_allowances_pkey" PRIMARY KEY ("plan_code")
);

-- CreateTable
CREATE TABLE "ai_credit_accounts" (
    "workspace_id" TEXT NOT NULL,
    "included_nanos" BIGINT NOT NULL DEFAULT 0,
    "included_period" TEXT,
    "trial_nanos" BIGINT NOT NULL DEFAULT 0,
    "trial_expires_at" TIMESTAMP(3),
    "trial_granted_at" TIMESTAMP(3),
    "purchased_nanos" BIGINT NOT NULL DEFAULT 0,
    "mode_override" TEXT,
    "low_balance_nanos" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_credit_accounts_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateTable
CREATE TABLE "ai_credit_entries" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "entry_type" TEXT NOT NULL,
    "amount_nanos" BIGINT NOT NULL,
    "bucket" TEXT NOT NULL,
    "balance_after_nanos" BIGINT NOT NULL,
    "request_id" TEXT,
    "cost_nanos" BIGINT,
    "markup_bps" INTEGER,
    "idempotency_key" TEXT,
    "reference" TEXT,
    "reason" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_credit_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_addon_plans" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "credits_nanos" BIGINT NOT NULL,
    "price_minor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "markup_bps" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_addon_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_addon_orders" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "addon_plan_id" TEXT NOT NULL,
    "plan_code" TEXT NOT NULL,
    "plan_name" TEXT NOT NULL,
    "credits_nanos" BIGINT NOT NULL,
    "price_minor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "requested_by" TEXT NOT NULL,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_addon_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_alerts" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "workspace_id" TEXT,
    "dedupe_key" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "data_json" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "acknowledged_by" TEXT,
    "acknowledged_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_key_events" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "scope_id" TEXT,
    "action" TEXT NOT NULL,
    "hint" TEXT,
    "outcome" TEXT,
    "actor_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_key_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_request_payloads" (
    "request_id" TEXT NOT NULL,
    "workspace_id" TEXT,
    "input_preview" TEXT,
    "output_preview" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_request_payloads_pkey" PRIMARY KEY ("request_id")
);

-- CreateTable
CREATE TABLE "ai_test_runs" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "results_json" TEXT NOT NULL,
    "cost_nanos" BIGINT NOT NULL DEFAULT 0,
    "started_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_test_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_feature_policies_workspace_id_idx" ON "ai_feature_policies"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_feature_policies_owner_type_workspace_id_feature_rule_sc_key" ON "ai_feature_policies"("owner_type", "workspace_id", "feature_rule", "scope_type", "scope_id");

-- CreateIndex
CREATE INDEX "ai_limit_policies_owner_type_is_active_idx" ON "ai_limit_policies"("owner_type", "is_active");

-- CreateIndex
CREATE INDEX "ai_limit_policies_workspace_id_idx" ON "ai_limit_policies"("workspace_id");

-- CreateIndex
CREATE INDEX "ai_price_snapshots_model_id_captured_at_idx" ON "ai_price_snapshots"("model_id", "captured_at");

-- CreateIndex
CREATE INDEX "ai_fx_rates_quote_effective_from_idx" ON "ai_fx_rates"("quote", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "ai_credit_entries_request_id_key" ON "ai_credit_entries"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_credit_entries_idempotency_key_key" ON "ai_credit_entries"("idempotency_key");

-- CreateIndex
CREATE INDEX "ai_credit_entries_workspace_id_created_at_idx" ON "ai_credit_entries"("workspace_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_addon_plans_code_key" ON "ai_addon_plans"("code");

-- CreateIndex
CREATE INDEX "ai_addon_orders_status_created_at_idx" ON "ai_addon_orders"("status", "created_at");

-- CreateIndex
CREATE INDEX "ai_addon_orders_workspace_id_created_at_idx" ON "ai_addon_orders"("workspace_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_alerts_dedupe_key_key" ON "ai_alerts"("dedupe_key");

-- CreateIndex
CREATE INDEX "ai_alerts_status_created_at_idx" ON "ai_alerts"("status", "created_at");

-- CreateIndex
CREATE INDEX "ai_alerts_workspace_id_status_idx" ON "ai_alerts"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "ai_key_events_scope_created_at_idx" ON "ai_key_events"("scope", "created_at");

-- CreateIndex
CREATE INDEX "ai_request_payloads_expires_at_idx" ON "ai_request_payloads"("expires_at");

-- CreateIndex
CREATE INDEX "ai_test_runs_kind_created_at_idx" ON "ai_test_runs"("kind", "created_at");

-- AddForeignKey
ALTER TABLE "ai_feature_policies" ADD CONSTRAINT "ai_feature_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_limit_policies" ADD CONSTRAINT "ai_limit_policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_credit_accounts" ADD CONSTRAINT "ai_credit_accounts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_credit_entries" ADD CONSTRAINT "ai_credit_entries_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_addon_orders" ADD CONSTRAINT "ai_addon_orders_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rules with no workspace or scope id must still be unique (NULLs are distinct in a plain unique index)
CREATE UNIQUE INDEX "ai_feature_policies_rule_key" ON "ai_feature_policies" ("owner_type", COALESCE("workspace_id", ''), "feature_rule", "scope_type", COALESCE("scope_id", ''));

-- Balances never go below zero and the ledger only holds known entry types
ALTER TABLE "ai_credit_accounts" ADD CONSTRAINT "ai_credit_accounts_non_negative" CHECK ("included_nanos" >= 0 AND "trial_nanos" >= 0 AND "purchased_nanos" >= 0);
ALTER TABLE "ai_credit_entries" ADD CONSTRAINT "ai_credit_entries_type_check" CHECK ("entry_type" IN ('INCLUDED_GRANT','INCLUDED_EXPIRY','TRIAL_GRANT','TRIAL_EXPIRY','ADDON_GRANT','ADJUSTMENT','USAGE'));
ALTER TABLE "ai_credit_entries" ADD CONSTRAINT "ai_credit_entries_usage_sign" CHECK ("entry_type" <> 'USAGE' OR "amount_nanos" <= 0);
ALTER TABLE "ai_limit_policies" ADD CONSTRAINT "ai_limit_policies_check" CHECK ("limit_value" >= 0 AND "metric" IN ('REQUESTS','COST_USD','TOKENS','AUDIO_MINUTES') AND "period" IN ('DAY','MONTH') AND "enforcement" IN ('HARD','SOFT'));
ALTER TABLE "ai_feature_policies" ADD CONSTRAINT "ai_feature_policies_check" CHECK ("effect" IN ('ALLOW','DENY') AND "owner_type" IN ('PLATFORM','WORKSPACE'));
ALTER TABLE "ai_addon_orders" ADD CONSTRAINT "ai_addon_orders_status_check" CHECK ("status" IN ('PENDING','APPROVED','REJECTED','CANCELLED'));
ALTER TABLE "ai_fx_rates" ADD CONSTRAINT "ai_fx_rates_positive" CHECK ("rate" > 0);

-- Rollback (drops only what this migration added):
-- DROP TABLE IF EXISTS "ai_test_runs","ai_request_payloads","ai_key_events","ai_alerts","ai_addon_orders","ai_addon_plans","ai_credit_entries","ai_credit_accounts","ai_plan_allowances","ai_fx_rates","ai_price_snapshots","ai_model_overrides","ai_feature_routes","ai_limit_policies","ai_feature_policies","ai_control_settings";
-- ALTER TABLE "ai_platform_settings" DROP COLUMN IF EXISTS "api_key_disabled_at";
