-- Manual rollback for 20261230000000_automation_runtime_wallet_holds. Not run by Prisma.
-- Only when no wallet_holds row is HELD or COMMITTED with refunds pending; then:
-- DELETE FROM "_prisma_migrations" WHERE migration_name = '20261230000000_automation_runtime_wallet_holds';
DROP TABLE IF EXISTS "automation_step_attempts";
DROP TABLE IF EXISTS "automation_step_runs";
DROP TABLE IF EXISTS "automation_runs";
DROP TABLE IF EXISTS "automation_event_inbox";
DROP TABLE IF EXISTS "automation_schedules";
DROP TABLE IF EXISTS "automation_webhook_deliveries";
DROP TABLE IF EXISTS "automation_webhook_endpoints";
DROP TABLE IF EXISTS "wallet_holds";
DROP TABLE IF EXISTS "wallet_spend_controls";
