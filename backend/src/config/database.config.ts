import { registerAs } from '@nestjs/config';

export interface PoolConfigSummary {
  connectionLimit: number;
  poolTimeoutSeconds: number;
  connectTimeoutSeconds: number;
  statementTimeoutMs: number | null;
  source: 'url' | 'env_default';
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function resolvePoolSettings(rawUrl = process.env.DATABASE_URL): PoolConfigSummary {
  const defaultLimit = process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging' ? 20 : 25;
  const envLimit = parsePositiveInt(process.env.DB_POOL_SIZE, defaultLimit, 2, 100);
  const envPoolTimeout = parsePositiveInt(process.env.DB_POOL_TIMEOUT_SECONDS, 15, 1, 120);
  const envConnectTimeout = parsePositiveInt(process.env.DB_CONNECT_TIMEOUT_SECONDS, 10, 1, 60);
  const rawStmt = Number(process.env.DB_STATEMENT_TIMEOUT_MS);
  const statementTimeoutMs =
    Number.isFinite(rawStmt) && rawStmt >= 1000 ? Math.min(300_000, Math.floor(rawStmt)) : null;

  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const urlLimit = Number(parsed.searchParams.get('connection_limit'));
      const urlPoolTimeout = Number(parsed.searchParams.get('pool_timeout'));
      const urlConnectTimeout = Number(parsed.searchParams.get('connect_timeout'));
      if (Number.isFinite(urlLimit) && urlLimit > 0) {
        return {
          connectionLimit: Math.floor(urlLimit),
          poolTimeoutSeconds: Number.isFinite(urlPoolTimeout) && urlPoolTimeout > 0 ? Math.floor(urlPoolTimeout) : envPoolTimeout,
          connectTimeoutSeconds: Number.isFinite(urlConnectTimeout) && urlConnectTimeout > 0 ? Math.floor(urlConnectTimeout) : envConnectTimeout,
          statementTimeoutMs,
          source: 'url',
        };
      }
    } catch {
      /* ignore unparseable URL during unit tests */
    }
  }

  return {
    connectionLimit: envLimit,
    poolTimeoutSeconds: envPoolTimeout,
    connectTimeoutSeconds: envConnectTimeout,
    statementTimeoutMs,
    source: 'env_default',
  };
}

export function buildControlPlaneDatabaseUrl(rawUrl = process.env.DATABASE_URL): string | undefined {
  if (!rawUrl || !rawUrl.trim()) return undefined;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') return rawUrl;
    const pool = resolvePoolSettings(rawUrl);
    if (!u.searchParams.has('connection_limit')) {
      u.searchParams.set('connection_limit', String(pool.connectionLimit));
    }
    if (!u.searchParams.has('pool_timeout')) {
      u.searchParams.set('pool_timeout', String(pool.poolTimeoutSeconds));
    }
    if (!u.searchParams.has('connect_timeout')) {
      u.searchParams.set('connect_timeout', String(pool.connectTimeoutSeconds));
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export const databaseConfig = registerAs('database', () => ({
  url: buildControlPlaneDatabaseUrl(process.env.DATABASE_URL) || process.env.DATABASE_URL,
  pool: resolvePoolSettings(process.env.DATABASE_URL),
}));
