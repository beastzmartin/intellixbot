-- Integrations Hub: Google Calendar sync, workspace-owned WhatsApp and SMTP, MCP connections and the Intellix MCP server.
-- Additive only: new tables, indexes, constraints and seed rows. No existing table is changed except for new foreign keys from new tables.

-- CreateTable
CREATE TABLE "integration_provider_policies" (
    "id" TEXT NOT NULL,
    "provider_key" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "allow_workspace_connections" BOOLEAN NOT NULL DEFAULT true,
    "fallback_policy" TEXT NOT NULL DEFAULT 'WORKSPACE_CHOICE',
    "require_own_credentials" BOOLEAN NOT NULL DEFAULT false,
    "max_connections_per_workspace" INTEGER NOT NULL DEFAULT 10,
    "monthly_call_limit" INTEGER,
    "unit_cost_micros" INTEGER NOT NULL DEFAULT 0,
    "cost_currency" TEXT NOT NULL DEFAULT 'INR',
    "allowed_plan_codes" TEXT NOT NULL DEFAULT '[]',
    "required_module" TEXT,
    "config_json" TEXT NOT NULL DEFAULT '{}',
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_provider_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_connections" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "provider_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "user_id" TEXT,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "external_account" TEXT,
    "config_json" TEXT NOT NULL DEFAULT '{}',
    "credentials_encrypted" TEXT,
    "credential_hints_json" TEXT NOT NULL DEFAULT '{}',
    "credential_version" INTEGER NOT NULL DEFAULT 1,
    "token_expires_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "last_success_at" TIMESTAMP(3),
    "last_sync_at" TIMESTAMP(3),
    "last_error" TEXT,
    "last_error_at" TIMESTAMP(3),
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "created_by" TEXT,
    "updated_by" TEXT,
    "disconnected_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_activity_logs" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT,
    "provider_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "user_id" TEXT,
    "actor_label" TEXT,
    "action" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "summary" TEXT NOT NULL,
    "detail_json" TEXT,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_activity_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_usage_daily" (
    "id" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "provider_key" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "workspace_id" TEXT,
    "user_id" TEXT,
    "metric" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "error_count" INTEGER NOT NULL DEFAULT 0,
    "cost_micros" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_usage_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_jobs" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "connection_id" TEXT,
    "workspace_id" TEXT,
    "dedupe_key" TEXT,
    "payload_json" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 6,
    "run_after" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" TEXT,
    "locked_at" TIMESTAMP(3),
    "last_error" TEXT,
    "result_json" TEXT,
    "created_by" TEXT,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_oauth_states" (
    "id" TEXT NOT NULL,
    "state_hash" TEXT NOT NULL,
    "provider_key" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "workspace_id" TEXT,
    "connection_id" TEXT,
    "verifier_encrypted" TEXT,
    "return_path" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_oauth_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_event_links" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "task_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "calendar_id" TEXT NOT NULL,
    "external_id" TEXT,
    "content_hash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "last_synced_at" TIMESTAMP(3),
    "last_error" TEXT,
    "failure_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "calendar_event_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_whatsapp_templates" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "external_id" TEXT,
    "name" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "category" TEXT,
    "status" TEXT NOT NULL,
    "components_json" TEXT NOT NULL DEFAULT '[]',
    "body_param_count" INTEGER NOT NULL DEFAULT 0,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_whatsapp_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_message_logs" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT,
    "workspace_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "delivery_id" TEXT,
    "recipient_masked" TEXT NOT NULL,
    "subject" TEXT,
    "template_name" TEXT,
    "status" TEXT NOT NULL,
    "provider_message_id" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_message_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mcp_capabilities" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "schema_json" TEXT NOT NULL DEFAULT '{}',
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "access_level" TEXT NOT NULL DEFAULT 'WRITE',
    "requires_approval" BOOLEAN NOT NULL DEFAULT true,
    "allow_ai" BOOLEAN NOT NULL DEFAULT false,
    "allowed_role_keys" TEXT NOT NULL DEFAULT '[]',
    "rate_limit_per_minute" INTEGER NOT NULL DEFAULT 30,
    "is_present" BOOLEAN NOT NULL DEFAULT true,
    "discovered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mcp_capabilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mcp_tool_executions" (
    "id" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "connection_id" TEXT,
    "token_id" TEXT,
    "capability_id" TEXT,
    "tool_name" TEXT NOT NULL,
    "requested_by" TEXT,
    "requested_via" TEXT NOT NULL DEFAULT 'USER',
    "arguments_json" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL,
    "result_json" TEXT,
    "error_message" TEXT,
    "approved_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mcp_tool_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mcp_server_tokens" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "token_prefix" TEXT NOT NULL,
    "access_level" TEXT NOT NULL DEFAULT 'READ',
    "allowed_tools" TEXT NOT NULL DEFAULT '[]',
    "rate_limit_per_minute" INTEGER NOT NULL DEFAULT 60,
    "expires_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_server_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_provider_policies_provider_key_key" ON "integration_provider_policies"("provider_key");

-- CreateIndex
CREATE INDEX "integration_connections_workspace_id_provider_key_status_idx" ON "integration_connections"("workspace_id", "provider_key", "status");

-- CreateIndex
CREATE INDEX "integration_connections_user_id_provider_key_idx" ON "integration_connections"("user_id", "provider_key");

-- CreateIndex
CREATE INDEX "integration_connections_provider_key_status_idx" ON "integration_connections"("provider_key", "status");

-- CreateIndex
CREATE INDEX "integration_activity_logs_workspace_id_created_at_idx" ON "integration_activity_logs"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_activity_logs_user_id_created_at_idx" ON "integration_activity_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_activity_logs_connection_id_created_at_idx" ON "integration_activity_logs"("connection_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_activity_logs_provider_key_status_created_at_idx" ON "integration_activity_logs"("provider_key", "status", "created_at");

-- CreateIndex
CREATE INDEX "integration_usage_daily_provider_key_day_idx" ON "integration_usage_daily"("provider_key", "day");

-- CreateIndex
CREATE INDEX "integration_usage_daily_workspace_id_day_idx" ON "integration_usage_daily"("workspace_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "integration_usage_daily_day_connection_id_metric_key" ON "integration_usage_daily"("day", "connection_id", "metric");

-- CreateIndex
CREATE INDEX "integration_jobs_status_run_after_idx" ON "integration_jobs"("status", "run_after");

-- CreateIndex
CREATE INDEX "integration_jobs_connection_id_created_at_idx" ON "integration_jobs"("connection_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_jobs_kind_status_idx" ON "integration_jobs"("kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "integration_oauth_states_state_hash_key" ON "integration_oauth_states"("state_hash");

-- CreateIndex
CREATE INDEX "integration_oauth_states_expires_at_idx" ON "integration_oauth_states"("expires_at");

-- CreateIndex
CREATE INDEX "calendar_event_links_task_id_idx" ON "calendar_event_links"("task_id");

-- CreateIndex
CREATE INDEX "calendar_event_links_connection_id_status_idx" ON "calendar_event_links"("connection_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "calendar_event_links_connection_id_task_id_key" ON "calendar_event_links"("connection_id", "task_id");

-- CreateIndex
CREATE INDEX "integration_whatsapp_templates_workspace_id_idx" ON "integration_whatsapp_templates"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "integration_whatsapp_templates_connection_id_name_language_key" ON "integration_whatsapp_templates"("connection_id", "name", "language");

-- CreateIndex
CREATE INDEX "integration_message_logs_workspace_id_created_at_idx" ON "integration_message_logs"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_message_logs_connection_id_created_at_idx" ON "integration_message_logs"("connection_id", "created_at");

-- CreateIndex
CREATE INDEX "integration_message_logs_provider_message_id_idx" ON "integration_message_logs"("provider_message_id");

-- CreateIndex
CREATE INDEX "mcp_capabilities_workspace_id_kind_idx" ON "mcp_capabilities"("workspace_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_capabilities_connection_id_kind_name_key" ON "mcp_capabilities"("connection_id", "kind", "name");

-- CreateIndex
CREATE INDEX "mcp_tool_executions_workspace_id_created_at_idx" ON "mcp_tool_executions"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "mcp_tool_executions_connection_id_created_at_idx" ON "mcp_tool_executions"("connection_id", "created_at");

-- CreateIndex
CREATE INDEX "mcp_tool_executions_status_idx" ON "mcp_tool_executions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "mcp_server_tokens_token_hash_key" ON "mcp_server_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "mcp_server_tokens_workspace_id_idx" ON "mcp_server_tokens"("workspace_id");

-- CreateIndex
CREATE INDEX "mcp_server_tokens_user_id_idx" ON "mcp_server_tokens"("user_id");

-- AddForeignKey
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_event_links" ADD CONSTRAINT "calendar_event_links_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "integration_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integration_whatsapp_templates" ADD CONSTRAINT "integration_whatsapp_templates_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "integration_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_capabilities" ADD CONSTRAINT "mcp_capabilities_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "integration_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_server_tokens" ADD CONSTRAINT "mcp_server_tokens_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_server_tokens" ADD CONSTRAINT "mcp_server_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One live connection per user for personal Google Calendar, one live SMTP and WhatsApp channel per workspace
CREATE UNIQUE INDEX "integration_connections_personal_live_key"
  ON "integration_connections" ("user_id", "provider_key")
  WHERE "scope" = 'PERSONAL' AND "status" <> 'DISCONNECTED';
CREATE UNIQUE INDEX "integration_connections_workspace_channel_live_key"
  ON "integration_connections" ("workspace_id", "provider_key")
  WHERE "scope" = 'WORKSPACE' AND "provider_key" IN ('SMTP', 'WHATSAPP_CLOUD') AND "status" <> 'DISCONNECTED';

-- At most one waiting job per idempotency key; a running job may be followed by one new waiting job
CREATE UNIQUE INDEX "integration_jobs_pending_dedupe_key"
  ON "integration_jobs" ("dedupe_key")
  WHERE "status" = 'PENDING' AND "dedupe_key" IS NOT NULL;

ALTER TABLE "integration_connections"
  ADD CONSTRAINT "integration_connections_scope_check" CHECK (
    ("scope" = 'PERSONAL' AND "user_id" IS NOT NULL) OR ("scope" = 'WORKSPACE' AND "workspace_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "integration_connections_status_check" CHECK (
    "status" IN ('PENDING', 'CONNECTED', 'ERROR', 'NEEDS_REAUTH', 'DISABLED', 'DISCONNECTED')
  );
ALTER TABLE "integration_provider_policies"
  ADD CONSTRAINT "integration_provider_policies_fallback_check" CHECK (
    "fallback_policy" IN ('ALWAYS_FALLBACK', 'WORKSPACE_CHOICE', 'NEVER_FALLBACK')
  );
ALTER TABLE "mcp_server_tokens"
  ADD CONSTRAINT "mcp_server_tokens_access_check" CHECK ("access_level" IN ('READ', 'READ_WRITE'));
ALTER TABLE "mcp_capabilities"
  ADD CONSTRAINT "mcp_capabilities_access_check" CHECK ("access_level" IN ('READ', 'WRITE'));

-- Default platform policies
INSERT INTO "integration_provider_policies" ("id", "provider_key", "is_enabled", "allow_workspace_connections", "fallback_policy", "required_module", "max_connections_per_workspace", "updated_at")
VALUES
  (gen_random_uuid()::text, 'GOOGLE_CALENDAR', true, true, 'NEVER_FALLBACK', NULL, 1, now()),
  (gen_random_uuid()::text, 'WHATSAPP_CLOUD', true, true, 'WORKSPACE_CHOICE', 'integrations', 1, now()),
  (gen_random_uuid()::text, 'SMTP', true, true, 'WORKSPACE_CHOICE', 'integrations', 1, now()),
  (gen_random_uuid()::text, 'MCP_CLIENT', true, true, 'NEVER_FALLBACK', 'integrations', 10, now()),
  (gen_random_uuid()::text, 'MCP_SERVER', true, true, 'NEVER_FALLBACK', 'integrations', 20, now())
ON CONFLICT ("provider_key") DO NOTHING;
