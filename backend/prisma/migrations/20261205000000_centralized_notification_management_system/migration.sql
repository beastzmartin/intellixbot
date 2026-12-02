-- AlterTable
ALTER TABLE "notification_preferences" ADD COLUMN     "delivery_frequency" TEXT NOT NULL DEFAULT 'INSTANT',
ADD COLUMN     "event_key" TEXT,
ADD COLUMN     "sound_enabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "notification_quiet_hours" ADD COLUMN     "allowed_urgent_categories" TEXT NOT NULL DEFAULT '["SECURITY","APPROVAL","ESCALATION"]',
ADD COLUMN     "digest_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "digest_frequency" TEXT NOT NULL DEFAULT 'DAILY',
ADD COLUMN     "digest_time" TEXT NOT NULL DEFAULT '09:00',
ADD COLUMN     "digest_weekday" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "holiday_calendar_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sound_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "weekend_days" TEXT NOT NULL DEFAULT '6,7',
ADD COLUMN     "weekend_preference" TEXT NOT NULL DEFAULT 'NONE';

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "actor_name" TEXT,
ADD COLUMN     "channel" TEXT NOT NULL DEFAULT 'IN_APP',
ADD COLUMN     "deep_link" TEXT,
ADD COLUMN     "escalation_id" TEXT,
ADD COLUMN     "event_key" TEXT,
ADD COLUMN     "expires_at" TIMESTAMP(3),
ADD COLUMN     "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rule_id" TEXT,
ADD COLUMN     "source_module" TEXT;

-- AlterTable
ALTER TABLE "task_reminders" ADD COLUMN     "is_overdue_reminder" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "is_recurring_reminder" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "repeat_interval_minutes" INTEGER,
ADD COLUMN     "template_id" TEXT;

-- CreateTable
CREATE TABLE "notification_events" (
    "id" TEXT NOT NULL,
    "event_key" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "default_priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "available_channels" TEXT NOT NULL DEFAULT '["IN_APP","EMAIL","WHATSAPP","WEB_PUSH","MOBILE_PUSH"]',
    "default_channels" TEXT NOT NULL DEFAULT '["IN_APP"]',
    "default_recipients" TEXT NOT NULL DEFAULT '[]',
    "available_variables" TEXT NOT NULL DEFAULT '[]',
    "classification" TEXT NOT NULL DEFAULT 'OPTIONAL',
    "default_enabled" BOOLEAN NOT NULL DEFAULT true,
    "supported_options" TEXT NOT NULL DEFAULT '{}',
    "is_platform_enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_platform_mandatory" BOOLEAN NOT NULL DEFAULT false,
    "is_implemented" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_providers" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "provider_type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "is_configured" BOOLEAN NOT NULL DEFAULT false,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "is_fallback" BOOLEAN NOT NULL DEFAULT false,
    "priority_order" INTEGER NOT NULL DEFAULT 100,
    "status" TEXT NOT NULL DEFAULT 'DISABLED',
    "config_json" TEXT NOT NULL DEFAULT '{}',
    "credentials_encrypted" TEXT,
    "credential_hints_json" TEXT NOT NULL DEFAULT '{}',
    "credential_version" INTEGER NOT NULL DEFAULT 1,
    "rate_limit_per_minute" INTEGER NOT NULL DEFAULT 120,
    "daily_limit" INTEGER NOT NULL DEFAULT 10000,
    "sent_today_count" INTEGER NOT NULL DEFAULT 0,
    "sent_today_date" TEXT,
    "last_tested_at" TIMESTAMP(3),
    "last_connected_at" TIMESTAMP(3),
    "last_test_status" TEXT,
    "last_error" TEXT,
    "last_failure_at" TIMESTAMP(3),
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_channel_configs" (
    "id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "channel" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_forced_disabled" BOOLEAN NOT NULL DEFAULT false,
    "is_available_to_workspace" BOOLEAN NOT NULL DEFAULT true,
    "daily_limit" INTEGER,
    "monthly_limit" INTEGER,
    "rate_limit_per_minute" INTEGER,
    "quota_warning_threshold_pct" INTEGER NOT NULL DEFAULT 80,
    "quota_exhausted_action" TEXT NOT NULL DEFAULT 'BLOCK',
    "routing_mode" TEXT NOT NULL DEFAULT 'ALL_SELECTED',
    "primary_channel" TEXT,
    "fallback_channel" TEXT,
    "mandatory_categories_json" TEXT NOT NULL DEFAULT '["SECURITY"]',
    "config_json" TEXT NOT NULL DEFAULT '{}',
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_channel_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "event_key" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "name" TEXT NOT NULL,
    "active_version" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_locked" BOOLEAN NOT NULL DEFAULT false,
    "subject" TEXT,
    "html_body" TEXT,
    "text_body" TEXT,
    "title_template" TEXT,
    "body_template" TEXT,
    "action_label" TEXT,
    "deep_link_template" TEXT,
    "icon" TEXT,
    "priority_override" TEXT,
    "provider_template_name" TEXT,
    "provider_category" TEXT,
    "provider_approval_status" TEXT,
    "header_params_json" TEXT,
    "body_params_json" TEXT,
    "button_params_json" TEXT,
    "branding_config_json" TEXT,
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_template_versions" (
    "id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot_json" TEXT NOT NULL,
    "variables_used_json" TEXT NOT NULL DEFAULT '[]',
    "change_reason" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_workspace_settings" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "suppress_self_notifications" BOOLEAN NOT NULL DEFAULT true,
    "default_routing_mode" TEXT NOT NULL DEFAULT 'ALL_SELECTED',
    "primary_channel" TEXT NOT NULL DEFAULT 'IN_APP',
    "fallback_channel" TEXT,
    "default_recipients_json" TEXT NOT NULL DEFAULT '["TASK_ASSIGNEE"]',
    "default_timing_mode" TEXT NOT NULL DEFAULT 'IMMEDIATE',
    "quiet_hours_enabled" BOOLEAN NOT NULL DEFAULT false,
    "quiet_start_time" TEXT NOT NULL DEFAULT '22:00',
    "quiet_end_time" TEXT NOT NULL DEFAULT '08:00',
    "quiet_working_days" TEXT NOT NULL DEFAULT '1,2,3,4,5',
    "quiet_weekend_policy" TEXT NOT NULL DEFAULT 'NONE',
    "quiet_timezone" TEXT NOT NULL DEFAULT 'UTC',
    "holiday_calendar_enabled" BOOLEAN NOT NULL DEFAULT false,
    "allowed_urgent_categories_json" TEXT NOT NULL DEFAULT '["SECURITY","APPROVAL","ESCALATION"]',
    "digest_enabled" BOOLEAN NOT NULL DEFAULT false,
    "digest_frequency" TEXT NOT NULL DEFAULT 'DAILY',
    "digest_time" TEXT NOT NULL DEFAULT '09:00',
    "branding_from_name" TEXT,
    "branding_reply_to" TEXT,
    "branding_logo_url" TEXT,
    "branding_accent_color" TEXT,
    "branding_footer_text" TEXT,
    "retention_days" INTEGER NOT NULL DEFAULT 90,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_workspace_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_workspace_event_configs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "event_key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "in_app_enabled" BOOLEAN NOT NULL DEFAULT true,
    "email_enabled" BOOLEAN NOT NULL DEFAULT true,
    "whatsapp_enabled" BOOLEAN NOT NULL DEFAULT false,
    "push_enabled" BOOLEAN NOT NULL DEFAULT false,
    "recipient_types_json" TEXT NOT NULL DEFAULT '[]',
    "specific_user_ids_json" TEXT NOT NULL DEFAULT '[]',
    "specific_role_keys_json" TEXT NOT NULL DEFAULT '[]',
    "delivery_timing" TEXT NOT NULL DEFAULT 'IMMEDIATE',
    "delay_minutes" INTEGER NOT NULL DEFAULT 0,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
    "scope_id" TEXT,
    "classification" TEXT NOT NULL DEFAULT 'OPTIONAL',
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_workspace_event_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_user_preferences" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "event_key" TEXT NOT NULL DEFAULT '*',
    "category" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "delivery_frequency" TEXT NOT NULL DEFAULT 'INSTANT',
    "sound_enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_user_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_rules" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "event_key" TEXT NOT NULL,
    "logical_operator" TEXT NOT NULL DEFAULT 'AND',
    "priority_order" INTEGER NOT NULL DEFAULT 100,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "scope_type" TEXT NOT NULL DEFAULT 'WORKSPACE',
    "scope_id" TEXT,
    "suppress_self" BOOLEAN NOT NULL DEFAULT true,
    "stop_on_match" BOOLEAN NOT NULL DEFAULT false,
    "created_by" TEXT,
    "updated_by" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_rule_conditions" (
    "id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "operator" TEXT NOT NULL,
    "value_json" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_rule_conditions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_rule_actions" (
    "id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "recipient_types_json" TEXT NOT NULL DEFAULT '[]',
    "specific_user_ids_json" TEXT NOT NULL DEFAULT '[]',
    "specific_role_keys_json" TEXT NOT NULL DEFAULT '[]',
    "channels_json" TEXT NOT NULL DEFAULT '["IN_APP"]',
    "delivery_timing" TEXT NOT NULL DEFAULT 'IMMEDIATE',
    "delay_minutes" INTEGER NOT NULL DEFAULT 0,
    "target_local_time" TEXT,
    "template_id" TEXT,
    "priority_override" TEXT,
    "routing_mode" TEXT NOT NULL DEFAULT 'ALL_SELECTED',
    "fallback_channel" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_rule_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" TEXT NOT NULL,
    "notification_id" TEXT,
    "workspace_id" TEXT,
    "user_id" TEXT,
    "event_key" TEXT NOT NULL,
    "event_id" TEXT,
    "correlation_id" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "rule_id" TEXT,
    "escalation_id" TEXT,
    "channel" TEXT NOT NULL,
    "provider_id" TEXT,
    "provider_key" TEXT,
    "template_id" TEXT,
    "template_version" INTEGER,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "recipient_masked" TEXT NOT NULL,
    "recipient_address_encrypted" TEXT,
    "subject" TEXT,
    "payload_json" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "scheduled_for" TIMESTAMP(3),
    "locked_by" TEXT,
    "locked_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "read_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 4,
    "next_retry_at" TIMESTAMP(3),
    "provider_message_id" TEXT,
    "error_category" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "fallback_from_delivery_id" TEXT,
    "is_failover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_delivery_attempts" (
    "id" TEXT NOT NULL,
    "delivery_id" TEXT NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "provider_id" TEXT,
    "provider_key" TEXT,
    "status" TEXT NOT NULL,
    "provider_message_id" TEXT,
    "response_code" TEXT,
    "error_category" TEXT,
    "error_message" TEXT,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_delivery_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_schedules" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT,
    "user_id" TEXT,
    "schedule_type" TEXT NOT NULL,
    "event_key" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id" TEXT,
    "delivery_id" TEXT,
    "escalation_state_id" TEXT,
    "payload_json" TEXT NOT NULL,
    "run_at" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "locked_by" TEXT,
    "locked_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_escalations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "event_key" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "conditions_json" TEXT NOT NULL DEFAULT '{}',
    "levels_json" TEXT NOT NULL DEFAULT '[]',
    "stop_conditions_json" TEXT NOT NULL DEFAULT '["COMPLETED","CANCELLED","ARCHIVED","APPROVED","REJECTED"]',
    "created_by" TEXT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_escalation_states" (
    "id" TEXT NOT NULL,
    "policy_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "current_level" INTEGER NOT NULL DEFAULT 0,
    "attempts_at_level" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "next_trigger_at" TIMESTAMP(3),
    "resolved_reason" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_escalation_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_webhook_events" (
    "id" TEXT NOT NULL,
    "provider_key" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "external_event_id" TEXT,
    "provider_message_id" TEXT,
    "event_type" TEXT NOT NULL,
    "status" TEXT,
    "signature_valid" BOOLEAN NOT NULL DEFAULT false,
    "processing_status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "payload_json" TEXT NOT NULL,
    "error_message" TEXT,
    "occurred_at" TIMESTAMP(3),
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_usage" (
    "id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "period_type" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "sent_count" INTEGER NOT NULL DEFAULT 0,
    "delivered_count" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "suppressed_count" INTEGER NOT NULL DEFAULT 0,
    "limit_value" INTEGER,
    "alerted_80_at" TIMESTAMP(3),
    "alerted_100_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_consents" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "channel" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'ALL',
    "status" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'USER_SETTINGS',
    "consented_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_device_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "session_id" TEXT,
    "platform" TEXT NOT NULL,
    "provider_type" TEXT NOT NULL DEFAULT 'FCM',
    "token" TEXT NOT NULL,
    "endpoint" TEXT,
    "p256dh" TEXT,
    "auth_secret" TEXT,
    "device_name" TEXT,
    "device_model" TEXT,
    "os_version" TEXT,
    "app_version" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_device_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_audit_logs" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "workspace_id" TEXT,
    "actor_user_id" TEXT,
    "actor_label" TEXT,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "before_json" TEXT,
    "after_json" TEXT,
    "reason" TEXT,
    "ip_address" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_events_event_key_key" ON "notification_events"("event_key");

-- CreateIndex
CREATE INDEX "notification_events_module_is_active_idx" ON "notification_events"("module", "is_active");

-- CreateIndex
CREATE INDEX "notification_events_category_idx" ON "notification_events"("category");

-- CreateIndex
CREATE UNIQUE INDEX "notification_providers_key_key" ON "notification_providers"("key");

-- CreateIndex
CREATE INDEX "notification_providers_channel_is_enabled_is_primary_is_fal_idx" ON "notification_providers"("channel", "is_enabled", "is_primary", "is_fallback");

-- CreateIndex
CREATE INDEX "notification_providers_status_idx" ON "notification_providers"("status");

-- CreateIndex
CREATE INDEX "notification_channel_configs_workspace_id_idx" ON "notification_channel_configs"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_channel_configs_scope_key_channel_key" ON "notification_channel_configs"("scope_key", "channel");

-- CreateIndex
CREATE INDEX "notification_templates_workspace_id_event_key_idx" ON "notification_templates"("workspace_id", "event_key");

-- CreateIndex
CREATE INDEX "notification_templates_channel_provider_template_name_idx" ON "notification_templates"("channel", "provider_template_name");

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_scope_key_event_key_channel_language_key" ON "notification_templates"("scope_key", "event_key", "channel", "language");

-- CreateIndex
CREATE UNIQUE INDEX "notification_template_versions_template_id_version_key" ON "notification_template_versions"("template_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "notification_workspace_settings_workspace_id_key" ON "notification_workspace_settings"("workspace_id");

-- CreateIndex
CREATE INDEX "notification_workspace_event_configs_workspace_id_enabled_idx" ON "notification_workspace_event_configs"("workspace_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "notification_workspace_event_configs_workspace_id_event_key_key" ON "notification_workspace_event_configs"("workspace_id", "event_key");

-- CreateIndex
CREATE INDEX "notification_user_preferences_user_id_workspace_id_idx" ON "notification_user_preferences"("user_id", "workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_user_preferences_user_id_scope_key_channel_cat_key" ON "notification_user_preferences"("user_id", "scope_key", "channel", "category", "event_key");

-- CreateIndex
CREATE INDEX "notification_rules_workspace_id_event_key_status_priority_o_idx" ON "notification_rules"("workspace_id", "event_key", "status", "priority_order");

-- CreateIndex
CREATE INDEX "notification_rule_conditions_rule_id_sort_order_idx" ON "notification_rule_conditions"("rule_id", "sort_order");

-- CreateIndex
CREATE INDEX "notification_rule_actions_rule_id_sort_order_idx" ON "notification_rule_actions"("rule_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "notification_deliveries_idempotency_key_key" ON "notification_deliveries"("idempotency_key");

-- CreateIndex
CREATE INDEX "notification_deliveries_status_scheduled_for_next_retry_at_idx" ON "notification_deliveries"("status", "scheduled_for", "next_retry_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_workspace_id_created_at_idx" ON "notification_deliveries"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_user_id_created_at_idx" ON "notification_deliveries"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_channel_status_created_at_idx" ON "notification_deliveries"("channel", "status", "created_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_provider_message_id_idx" ON "notification_deliveries"("provider_message_id");

-- CreateIndex
CREATE INDEX "notification_deliveries_event_key_created_at_idx" ON "notification_deliveries"("event_key", "created_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_correlation_id_idx" ON "notification_deliveries"("correlation_id");

-- CreateIndex
CREATE INDEX "notification_delivery_attempts_delivery_id_attempt_number_idx" ON "notification_delivery_attempts"("delivery_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "notification_schedules_idempotency_key_key" ON "notification_schedules"("idempotency_key");

-- CreateIndex
CREATE INDEX "notification_schedules_status_run_at_idx" ON "notification_schedules"("status", "run_at");

-- CreateIndex
CREATE INDEX "notification_schedules_workspace_id_resource_type_resource__idx" ON "notification_schedules"("workspace_id", "resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "notification_escalations_workspace_id_event_key_is_enabled_idx" ON "notification_escalations"("workspace_id", "event_key", "is_enabled");

-- CreateIndex
CREATE UNIQUE INDEX "notification_escalation_states_idempotency_key_key" ON "notification_escalation_states"("idempotency_key");

-- CreateIndex
CREATE INDEX "notification_escalation_states_status_next_trigger_at_idx" ON "notification_escalation_states"("status", "next_trigger_at");

-- CreateIndex
CREATE INDEX "notification_escalation_states_workspace_id_resource_type_r_idx" ON "notification_escalation_states"("workspace_id", "resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "notification_webhook_events_provider_message_id_idx" ON "notification_webhook_events"("provider_message_id");

-- CreateIndex
CREATE INDEX "notification_webhook_events_channel_created_at_idx" ON "notification_webhook_events"("channel", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_webhook_events_provider_key_external_event_id_key" ON "notification_webhook_events"("provider_key", "external_event_id");

-- CreateIndex
CREATE INDEX "notification_usage_workspace_id_period_type_period_key_idx" ON "notification_usage"("workspace_id", "period_type", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "notification_usage_scope_key_period_type_period_key_channel_key" ON "notification_usage"("scope_key", "period_type", "period_key", "channel");

-- CreateIndex
CREATE INDEX "notification_consents_user_id_channel_status_idx" ON "notification_consents"("user_id", "channel", "status");

-- CreateIndex
CREATE UNIQUE INDEX "notification_consents_user_id_scope_key_channel_category_key" ON "notification_consents"("user_id", "scope_key", "channel", "category");

-- CreateIndex
CREATE UNIQUE INDEX "notification_device_tokens_token_key" ON "notification_device_tokens"("token");

-- CreateIndex
CREATE INDEX "notification_device_tokens_user_id_status_platform_idx" ON "notification_device_tokens"("user_id", "status", "platform");

-- CreateIndex
CREATE INDEX "notification_audit_logs_scope_workspace_id_created_at_idx" ON "notification_audit_logs"("scope", "workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_audit_logs_target_type_target_id_idx" ON "notification_audit_logs"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "notifications_recipient_user_id_category_created_at_idx" ON "notifications"("recipient_user_id", "category", "created_at");

-- CreateIndex
CREATE INDEX "notifications_recipient_user_id_priority_read_at_idx" ON "notifications"("recipient_user_id", "priority", "read_at");

-- CreateIndex
CREATE INDEX "notifications_workspace_id_event_key_created_at_idx" ON "notifications"("workspace_id", "event_key", "created_at");

-- AddForeignKey
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_template_versions" ADD CONSTRAINT "notification_template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "notification_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_workspace_settings" ADD CONSTRAINT "notification_workspace_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_workspace_event_configs" ADD CONSTRAINT "notification_workspace_event_configs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_user_preferences" ADD CONSTRAINT "notification_user_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rules" ADD CONSTRAINT "notification_rules_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_conditions" ADD CONSTRAINT "notification_rule_conditions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_rule_actions" ADD CONSTRAINT "notification_rule_actions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "notification_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "notification_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_escalations" ADD CONSTRAINT "notification_escalations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_escalation_states" ADD CONSTRAINT "notification_escalation_states_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "notification_escalations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_usage" ADD CONSTRAINT "notification_usage_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_consents" ADD CONSTRAINT "notification_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_device_tokens" ADD CONSTRAINT "notification_device_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

