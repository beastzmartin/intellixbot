-- Unified commerce foundation (Master Prompt 01, Phase A "expand"; DEC-491..489).
-- Additive only: new nullable/defaulted columns, new tables, checks and triggers. No row is deleted or rewritten,
-- except setting the NEW column billing_modules.price_configured for modules that are already on sale.

-- Base plan + modules can coexist; each workspace switches engine on its own after validation.
ALTER TABLE "workspace_subscriptions"
  ADD COLUMN "entitlement_engine" TEXT NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN "base_plan_terms" TEXT,
  ADD COLUMN "commerce_backfill_version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "workspace_subscriptions" ADD CONSTRAINT "workspace_subscriptions_entitlement_engine_check"
  CHECK ("entitlement_engine" IN ('LEGACY', 'UNIFIED'));

-- Provenance and own validity for each module source.
ALTER TABLE "subscription_items"
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'PAID_ADDON',
  ADD COLUMN "anchor" TEXT NOT NULL DEFAULT 'SUBSCRIPTION',
  ADD COLUMN "starts_at" TIMESTAMP(3),
  ADD COLUMN "ends_at" TIMESTAMP(3),
  ADD COLUMN "removal_at" TIMESTAMP(3),
  ADD COLUMN "bundle_code" TEXT,
  ADD COLUMN "granted_by" TEXT,
  ADD COLUMN "grant_reason" TEXT;
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_source_check"
  CHECK ("source" IN ('PAID_ADDON', 'BUNDLE', 'COMPLIMENTARY_GRANT', 'TRIAL'));
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_anchor_check"
  CHECK ("anchor" IN ('SUBSCRIPTION', 'OWN'));
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_validity_check"
  CHECK ("ends_at" IS NULL OR "starts_at" IS NULL OR "ends_at" > "starts_at");
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_seats_non_negative" CHECK ("seats" >= 0);

-- A zero price only counts as a price once an administrator saved it.
ALTER TABLE "billing_modules" ADD COLUMN "price_configured" BOOLEAN NOT NULL DEFAULT false;
UPDATE "billing_modules" SET "price_configured" = true
  WHERE "status" = 'PUBLISHED' OR "base_monthly_minor" > 0 OR "base_yearly_minor" > 0
     OR "seat_monthly_minor" > 0 OR "seat_yearly_minor" > 0;

-- Unified ledger metadata on the existing append-only wallet ledger (adding columns fires no row trigger).
ALTER TABLE "wallet_transactions"
  ADD COLUMN "currency" TEXT,
  ADD COLUMN "operation_type" TEXT,
  ADD COLUMN "spend_category" TEXT,
  ADD COLUMN "correlation_id" TEXT,
  ADD COLUMN "related_type" TEXT,
  ADD COLUMN "related_id" TEXT,
  ADD COLUMN "billing_owner_id" TEXT,
  ADD COLUMN "attributed_workspace_id" TEXT;
CREATE INDEX "wallet_transactions_attributed_workspace_id_created_at_idx"
  ON "wallet_transactions"("attributed_workspace_id", "created_at");

CREATE TABLE "commerce_mutations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "intent" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'APPLIED',
    "result" JSONB NOT NULL DEFAULT '{}',
    "actor_id" TEXT,
    "source" TEXT NOT NULL,
    "reason" TEXT,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "commerce_mutations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "commerce_mutations_idempotency_key_key" ON "commerce_mutations"("idempotency_key");
CREATE INDEX "commerce_mutations_workspace_id_created_at_idx" ON "commerce_mutations"("workspace_id", "created_at");
ALTER TABLE "commerce_mutations" ADD CONSTRAINT "commerce_mutations_workspace_id_fkey"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "entitlement_grant_events" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "mutation_id" TEXT,
    "source_type" TEXT NOT NULL,
    "source_ref" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "actor_id" TEXT,
    "origin" TEXT NOT NULL,
    "reason" TEXT,
    "correlation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "entitlement_grant_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "entitlement_grant_events_workspace_id_created_at_idx" ON "entitlement_grant_events"("workspace_id", "created_at");
CREATE TRIGGER "entitlement_grant_events_append_only" BEFORE UPDATE OR DELETE ON "entitlement_grant_events"
  FOR EACH ROW EXECUTE FUNCTION "saas_reject_mutation"();

CREATE TABLE "commerce_migration_runs" (
    "id" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "dry_run" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "cursor" TEXT,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "changed" INTEGER NOT NULL DEFAULT 0,
    "exception_count" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "started_by" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    CONSTRAINT "commerce_migration_runs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "commerce_migration_runs_job_started_at_idx" ON "commerce_migration_runs"("job", "started_at");

CREATE TABLE "commerce_migration_exceptions" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "workspace_id" TEXT,
    "kind" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'ERROR',
    "detail" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "commerce_migration_exceptions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "commerce_migration_exceptions_run_id_severity_idx" ON "commerce_migration_exceptions"("run_id", "severity");
CREATE INDEX "commerce_migration_exceptions_workspace_id_idx" ON "commerce_migration_exceptions"("workspace_id");
ALTER TABLE "commerce_migration_exceptions" ADD CONSTRAINT "commerce_migration_exceptions_run_id_fkey"
  FOREIGN KEY ("run_id") REFERENCES "commerce_migration_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "wallet_spend_delegations" (
    "id" TEXT NOT NULL,
    "owner_workspace_id" TEXT NOT NULL,
    "spender_workspace_id" TEXT NOT NULL,
    "billing_customer_id" TEXT NOT NULL,
    "categories" JSONB NOT NULL DEFAULT '[]',
    "monthly_limit_minor" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "revoked_by" TEXT,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "wallet_spend_delegations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "wallet_spend_delegations_distinct" CHECK ("owner_workspace_id" <> "spender_workspace_id"),
    CONSTRAINT "wallet_spend_delegations_limit_positive" CHECK ("monthly_limit_minor" > 0),
    CONSTRAINT "wallet_spend_delegations_status_check" CHECK ("status" IN ('ACTIVE', 'REVOKED'))
);
CREATE INDEX "wallet_spend_delegations_spender_workspace_id_status_idx" ON "wallet_spend_delegations"("spender_workspace_id", "status");
CREATE INDEX "wallet_spend_delegations_owner_workspace_id_status_idx" ON "wallet_spend_delegations"("owner_workspace_id", "status");
CREATE UNIQUE INDEX "wallet_spend_delegations_one_active"
  ON "wallet_spend_delegations"("owner_workspace_id", "spender_workspace_id") WHERE "status" = 'ACTIVE';
ALTER TABLE "wallet_spend_delegations" ADD CONSTRAINT "wallet_spend_delegations_owner_fkey"
  FOREIGN KEY ("owner_workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "wallet_spend_delegations" ADD CONSTRAINT "wallet_spend_delegations_spender_fkey"
  FOREIGN KEY ("spender_workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "wallet_spend_delegations" ADD CONSTRAINT "wallet_spend_delegations_customer_fkey"
  FOREIGN KEY ("billing_customer_id") REFERENCES "billing_customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
