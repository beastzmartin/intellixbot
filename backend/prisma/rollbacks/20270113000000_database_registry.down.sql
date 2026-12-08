-- Rollback for 20270113000000_database_registry (Multi-PostgreSQL Phase 1).
-- Only after asking the owner: this removes the registry and its health history.
-- Stored database passwords are encrypted with DB_REGISTRY_ENCRYPTION_KEYS; export the registry first if it may be needed again:
--   COPY (SELECT * FROM database_servers) TO STDOUT WITH CSV HEADER;
-- No other table references these tables.
DROP TABLE IF EXISTS "database_health_samples";
DROP TABLE IF EXISTS "database_servers";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20270113000000_database_registry';
