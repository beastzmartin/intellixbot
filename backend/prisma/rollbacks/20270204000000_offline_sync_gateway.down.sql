-- Rollback for 20270204000000_offline_sync_gateway. Drops the sync outcome log only;
-- every business record those commands created stays (they live in their own tables).
DROP TABLE IF EXISTS "sync_operations";
