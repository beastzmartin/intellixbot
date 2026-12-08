-- Owner decision (2026-12-07, DEC-273): the Automations module is removed, with its data.
-- The deploy script backs up the database before this runs. This cannot be undone without that backup.
DROP TABLE IF EXISTS "automation_step_attempts" CASCADE;
DROP TABLE IF EXISTS "automation_step_runs" CASCADE;
DROP TABLE IF EXISTS "automation_runs" CASCADE;
DROP TABLE IF EXISTS "automation_action_executions" CASCADE;
DROP TABLE IF EXISTS "automation_executions" CASCADE;
DROP TABLE IF EXISTS "automation_rule_versions" CASCADE;
DROP TABLE IF EXISTS "automation_schedules" CASCADE;
DROP TABLE IF EXISTS "automation_event_inbox" CASCADE;
DROP TABLE IF EXISTS "automation_webhook_deliveries" CASCADE;
DROP TABLE IF EXISTS "automation_webhook_endpoints" CASCADE;
DROP TABLE IF EXISTS "automation_controls" CASCADE;
DROP TABLE IF EXISTS "automation_templates" CASCADE;
DROP TABLE IF EXISTS "automation_rules" CASCADE;

-- Billing rows that only existed for automations
DELETE FROM "usage_rates" WHERE "metric" IN ('automation_runs', 'attendance_automation_actions');
DELETE FROM "usage_counters" WHERE "metric" IN ('automation_runs', 'attendance_automation_actions');
DELETE FROM "wallet_spend_controls" WHERE "scope" = 'AUTOMATION';
