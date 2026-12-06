-- Automation Studio Part 2: durable runtime and central wallet holds (PROPOSED contract, DEC-230). Additive only.
-- CreateTable
CREATE TABLE "automation_runs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "version_id" TEXT NOT NULL,
    "execution_key" TEXT NOT NULL,
    "trigger_kind" TEXT NOT NULL,
    "trigger_node_id" TEXT NOT NULL,
    "source_event_id" TEXT,
    "source_event_type" TEXT,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "principal_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "billing_status" TEXT NOT NULL DEFAULT 'NONE',
    "correlation_id" TEXT NOT NULL,
    "causation_id" TEXT,
    "chain_depth" INTEGER NOT NULL DEFAULT 0,
    "parent_run_id" TEXT,
    "parent_step_id" TEXT,
    "envelope" JSONB NOT NULL,
    "context" JSONB NOT NULL DEFAULT '{}',
    "deadline_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "cancel_requested_at" TIMESTAMP(3),
    "cancelled_by_id" TEXT,
    "paused_reason" TEXT,
    "paused_at" TIMESTAMP(3),
    "failure_code" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_step_runs" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "node_id" TEXT NOT NULL,
    "iteration_key" TEXT NOT NULL DEFAULT '',
    "capability_key" TEXT NOT NULL,
    "capability_version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "due_at" TIMESTAMP(3),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "claimed_by" TEXT,
    "claim_expires_at" TIMESTAMP(3),
    "wait_kind" TEXT,
    "wait_key" TEXT,
    "wait_since" TIMESTAMP(3),
    "wait_deadline_at" TIMESTAMP(3),
    "satisfied_by_event_id" TEXT,
    "taken_port" TEXT,
    "held_reason" TEXT,
    "output" JSONB,
    "failure_code" TEXT,
    "operation_key" TEXT NOT NULL,
    "billing_state" TEXT NOT NULL DEFAULT 'NONE',
    "hold_reference" TEXT,
    "receipt" JSONB,
    "provider_dispatched_at" TIMESTAMP(3),
    "provider_operation_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "automation_step_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_step_attempts" (
    "id" TEXT NOT NULL,
    "step_run_id" TEXT NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "worker_id" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'RUNNING',
    "error_code" TEXT,
    "error_detail" TEXT,
    "provider_operation_id" TEXT,
    "financial_reference" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "automation_step_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_event_inbox" (
    "event_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "envelope" JSONB NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_event_inbox_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "automation_schedules" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "version_id" TEXT NOT NULL,
    "trigger_node_id" TEXT NOT NULL,
    "spec" JSONB NOT NULL,
    "timezone" TEXT NOT NULL,
    "next_fire_at" TIMESTAMP(3),
    "last_fire_at" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "claimed_by" TEXT,
    "claim_expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_webhook_endpoints" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "secret_sealed" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" TEXT NOT NULL,
    "rotated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_webhook_endpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_webhook_deliveries" (
    "id" TEXT NOT NULL,
    "endpoint_id" TEXT NOT NULL,
    "delivery_id" TEXT NOT NULL,
    "run_id" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_holds" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'AUTOMATION',
    "meter_key" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_minor" INTEGER NOT NULL,
    "unit_size" INTEGER NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'HELD',
    "committed_minor" INTEGER NOT NULL DEFAULT 0,
    "refunded_minor" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "settled_at" TIMESTAMP(3),
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallet_holds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_spend_controls" (
    "workspace_id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "paused_reason" TEXT,
    "monthly_budget_minor" INTEGER,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallet_spend_controls_pkey" PRIMARY KEY ("workspace_id","scope")
);

-- CreateIndex
CREATE UNIQUE INDEX "automation_runs_execution_key_key" ON "automation_runs"("execution_key");

-- CreateIndex
CREATE INDEX "automation_runs_workspace_id_status_created_at_idx" ON "automation_runs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "automation_runs_rule_id_created_at_idx" ON "automation_runs"("rule_id", "created_at");

-- CreateIndex
CREATE INDEX "automation_runs_status_deadline_at_idx" ON "automation_runs"("status", "deadline_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_step_runs_operation_key_key" ON "automation_step_runs"("operation_key");

-- CreateIndex
CREATE INDEX "automation_step_runs_status_due_at_idx" ON "automation_step_runs"("status", "due_at");

-- CreateIndex
CREATE INDEX "automation_step_runs_status_claim_expires_at_idx" ON "automation_step_runs"("status", "claim_expires_at");

-- CreateIndex
CREATE INDEX "automation_step_runs_wait_key_status_idx" ON "automation_step_runs"("wait_key", "status");

-- CreateIndex
CREATE UNIQUE INDEX "automation_step_runs_run_id_node_id_iteration_key_key" ON "automation_step_runs"("run_id", "node_id", "iteration_key");

-- CreateIndex
CREATE UNIQUE INDEX "automation_step_attempts_step_run_id_attempt_no_key" ON "automation_step_attempts"("step_run_id", "attempt_no");

-- CreateIndex
CREATE INDEX "automation_event_inbox_workspace_id_event_type_resource_id__idx" ON "automation_event_inbox"("workspace_id", "event_type", "resource_id", "occurred_at");

-- CreateIndex
CREATE INDEX "automation_event_inbox_received_at_idx" ON "automation_event_inbox"("received_at");

-- CreateIndex
CREATE INDEX "automation_schedules_status_next_fire_at_idx" ON "automation_schedules"("status", "next_fire_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_schedules_rule_id_trigger_node_id_key" ON "automation_schedules"("rule_id", "trigger_node_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_webhook_endpoints_rule_id_key" ON "automation_webhook_endpoints"("rule_id");

-- CreateIndex
CREATE INDEX "automation_webhook_endpoints_workspace_id_idx" ON "automation_webhook_endpoints"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_webhook_deliveries_endpoint_id_delivery_id_key" ON "automation_webhook_deliveries"("endpoint_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_holds_reference_key" ON "wallet_holds"("reference");

-- CreateIndex
CREATE INDEX "wallet_holds_workspace_id_status_idx" ON "wallet_holds"("workspace_id", "status");

-- CreateIndex
CREATE INDEX "wallet_holds_status_expires_at_idx" ON "wallet_holds"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "automation_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "automation_rule_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_step_runs" ADD CONSTRAINT "automation_step_runs_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "automation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_step_attempts" ADD CONSTRAINT "automation_step_attempts_step_run_id_fkey" FOREIGN KEY ("step_run_id") REFERENCES "automation_step_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Money invariants: holds never go negative, never settle above what was held, never refund above what was settled
ALTER TABLE "wallet_holds" ADD CONSTRAINT "chk_wallet_holds_amounts" CHECK (
  "amount_minor" > 0 AND "quantity" > 0 AND "unit_size" > 0 AND "unit_price_minor" >= 0
  AND "committed_minor" >= 0 AND "committed_minor" <= "amount_minor"
  AND "refunded_minor" >= 0 AND "refunded_minor" <= "committed_minor");
ALTER TABLE "wallet_holds" ADD CONSTRAINT "chk_wallet_holds_status" CHECK ("status" IN ('HELD', 'COMMITTED', 'RELEASED', 'EXPIRED'));
ALTER TABLE "wallet_spend_controls" ADD CONSTRAINT "chk_wallet_spend_controls_budget" CHECK ("monthly_budget_minor" IS NULL OR "monthly_budget_minor" >= 0);

ALTER TABLE "automation_runs" ADD CONSTRAINT "chk_automation_runs_status" CHECK ("status" IN ('QUEUED','RUNNING','WAITING','PAUSED','SUCCEEDED','FAILED','CANCELLED','EXPIRED'));
ALTER TABLE "automation_runs" ADD CONSTRAINT "chk_automation_runs_billing_status" CHECK ("billing_status" IN ('NONE','OPEN','SETTLED','REVIEW'));
ALTER TABLE "automation_step_runs" ADD CONSTRAINT "chk_automation_step_runs_status" CHECK ("status" IN ('PENDING','READY','RUNNING','WAITING','SUCCEEDED','FAILED','SKIPPED','CANCELLED','HELD','DEAD_LETTER'));
ALTER TABLE "automation_step_runs" ADD CONSTRAINT "chk_automation_step_runs_attempts" CHECK ("attempt_count" >= 0 AND "max_attempts" BETWEEN 1 AND 10);
