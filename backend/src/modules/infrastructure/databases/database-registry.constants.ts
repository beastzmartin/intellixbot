/** Multi-PostgreSQL Phase 1 vocabulary. Provider notes describe what is verified, not what is assumed. */
export const DATABASE_PROVIDERS = {
  VOROA: { name: 'Voroa', pooler: 'Pooled endpoint offered (port given by the provider); pooler mode not verified', backups: 'Provider-managed; not verified via API' },
  NEON: { name: 'Neon', pooler: 'PgBouncer transaction pooling on the -pooler host', backups: 'Provider point-in-time restore' },
  SUPABASE: { name: 'Supabase', pooler: 'Supavisor transaction pooling (port 6543)', backups: 'Provider daily backups / PITR add-on' },
  AWS_RDS: { name: 'AWS RDS', pooler: 'RDS Proxy (optional, separate endpoint)', backups: 'Automated snapshots and PITR' },
  GCP_CLOUD_SQL: { name: 'Google Cloud SQL', pooler: 'None built in', backups: 'Automated backups and PITR' },
  AZURE: { name: 'Azure PostgreSQL', pooler: 'Built-in PgBouncer on port 6432 (Flexible Server)', backups: 'Automated backups and PITR' },
  RAILWAY: { name: 'Railway', pooler: 'None built in', backups: 'Volume backups' },
  RENDER: { name: 'Render', pooler: 'None built in', backups: 'Provider daily backups / PITR on paid plans' },
  DIGITALOCEAN: { name: 'DigitalOcean', pooler: 'Connection pools (PgBouncer) configured per database', backups: 'Daily backups and PITR' },
  SELF_HOSTED: { name: 'Self-hosted', pooler: 'Whatever you run (e.g. PgBouncer)', backups: 'Your own (e.g. pg_dump, WAL archiving)' },
  CUSTOM: { name: 'Custom', pooler: 'Unknown', backups: 'Unknown' },
} as const;
export type DatabaseProvider = keyof typeof DATABASE_PROVIDERS;
export const PROVIDER_KEYS = Object.keys(DATABASE_PROVIDERS) as DatabaseProvider[];

export const DATABASE_PURPOSES = [
  'PRIMARY', 'WORKSPACE_SHARD', 'DEDICATED', 'READ_REPLICA', 'ANALYTICS', 'ARCHIVE', 'BACKUP',
] as const;
export type DatabasePurpose = (typeof DATABASE_PURPOSES)[number];

export const SSL_MODES = ['DISABLE', 'REQUIRE', 'VERIFY_FULL'] as const;
export type SslMode = (typeof SSL_MODES)[number];

export const POOLER_MODES = ['NONE', 'TRANSACTION', 'SESSION'] as const;
export type PoolerMode = (typeof POOLER_MODES)[number];

export const SERVER_STATUSES = ['ACTIVE', 'MAINTENANCE', 'DISABLED'] as const;
export type ServerStatus = (typeof SERVER_STATUSES)[number];

export type HealthStatus = 'UNKNOWN' | 'HEALTHY' | 'DEGRADED' | 'OFFLINE';
export type Endpoint = 'direct' | 'pooled';

export const AUDIT_TARGET = 'database_server';
