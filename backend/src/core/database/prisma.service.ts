import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  buildControlPlaneDatabaseUrl,
  PoolConfigSummary,
  resolvePoolSettings,
} from '../../config/database.config';

export interface DatabaseTelemetry {
  status: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN';
  latencyMs: number | null;
  sizeBytes: number | null;
  maxConnections: number | null;
  activeConnections: number | null;
  idleConnections: number | null;
  idleInTransactionConnections: number | null;
  waitingConnections: number | null;
  utilizationPercent: number | null;
  cacheHitRatio: number | null;
  deadTuples: number | null;
  slowQueryMonitorState: 'AVAILABLE' | 'UNAVAILABLE' | 'UNKNOWN';
  slowQueries: Array<{ calls: number; meanMs: number; maxMs: number; rows: number; query: string }>;
  poolConfig: PoolConfigSummary;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly poolSummary: PoolConfigSummary;

  /** True once PostgreSQL has answered. From then on it is the only source of truth. */
  connected = false;

  constructor() {
    const datasourceUrl = buildControlPlaneDatabaseUrl(process.env.DATABASE_URL);
    super(datasourceUrl ? { datasources: { db: { url: datasourceUrl } } } : undefined);
    this.poolSummary = resolvePoolSettings(process.env.DATABASE_URL);
  }

  getPoolConfig(): PoolConfigSummary {
    return this.poolSummary;
  }

  async onModuleInit() {
    try {
      await this.$connect();
      this.connected = true;
      this.logger.log(
        `PostgreSQL connection initialized (pool limit=${this.poolSummary.connectionLimit}, poolTimeout=${this.poolSummary.poolTimeoutSeconds}s, source=${this.poolSummary.source}).`,
      );
    } catch (error) {
      this.logger.warn(
        `Database connection could not be established at initialization: ${(error as Error).message}. Will retry on demand.`,
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
    this.logger.log('PostgreSQL database connection gracefully closed.');
  }

  /**
   * Performs an active bounded health query against PostgreSQL.
   */
  async checkHealth(
    timeoutMs = 2000,
  ): Promise<{ isHealthy: boolean; latencyMs?: number; error?: string }> {
    const start = Date.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.$queryRaw`SELECT 1`,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Database health check timed out after ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
      this.connected = true;
      return {
        isHealthy: true,
        latencyMs: Date.now() - start,
      };
    } catch (error) {
      this.connected = false;
      return {
        isHealthy: false,
        latencyMs: Date.now() - start,
        error: (error as Error).message,
      };
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /** Collects live PostgreSQL capacity, connection utilization, cache hit ratio, and dead tuple telemetry. */
  async collectTelemetry(timeoutMs = 3000): Promise<DatabaseTelemetry> {
    const health = await this.checkHealth(timeoutMs);
    if (!health.isHealthy) {
      return {
        status: 'UNAVAILABLE',
        latencyMs: health.latencyMs ?? null,
        sizeBytes: null,
        maxConnections: null,
        activeConnections: null,
        idleConnections: null,
        idleInTransactionConnections: null,
        waitingConnections: null,
        utilizationPercent: null,
        cacheHitRatio: null,
        deadTuples: null,
        slowQueryMonitorState: 'UNKNOWN',
        slowQueries: [],
        poolConfig: this.poolSummary,
      };
    }

    try {
      const [statsRows, dbStatsRows, deadRows] = await Promise.all([
        this.$queryRaw<
          Array<{
            size_bytes: bigint;
            max_connections: number;
            active_connections: number;
            idle_connections: number;
            idle_in_tx: number;
            waiting_connections: number;
          }>
        >`
          SELECT
            pg_database_size(current_database())::bigint AS size_bytes,
            current_setting('max_connections')::int AS max_connections,
            (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state = 'active') AS active_connections,
            (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle') AS idle_connections,
            (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%') AS idle_in_tx,
            (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type IS NOT NULL AND state = 'active') AS waiting_connections
        `,
        this.$queryRaw<Array<{ hit_ratio: number | null }>>`
          SELECT
            CASE
              WHEN (blks_hit + blks_read) > 0
              THEN ROUND((blks_hit::numeric * 100.0) / (blks_hit + blks_read), 2)::float8
              ELSE NULL
            END AS hit_ratio
          FROM pg_stat_database
          WHERE datname = current_database()
        `.catch(() => []),
        this.$queryRaw<Array<{ dead_tuples: bigint }>>`
          SELECT COALESCE(SUM(n_dead_tup), 0)::bigint AS dead_tuples FROM pg_stat_user_tables
        `.catch(() => []),
      ]);

      let slowQueryMonitorState: DatabaseTelemetry['slowQueryMonitorState'] = 'UNAVAILABLE';
      let slowQueries: DatabaseTelemetry['slowQueries'] = [];
      try {
        const ext = await this.$queryRaw<Array<{ extname: string }>>`
          SELECT extname FROM pg_extension WHERE extname = 'pg_stat_statements'
        `;
        if (ext.length > 0) {
          const slow = await this.$queryRaw<
            Array<{
              calls: bigint;
              mean_ms: number;
              max_ms: number;
              rows: bigint;
              query: string;
            }>
          >`
            SELECT
              calls::bigint AS calls,
              ROUND(mean_exec_time::numeric, 2)::float8 AS mean_ms,
              ROUND(max_exec_time::numeric, 2)::float8 AS max_ms,
              rows::bigint AS rows,
              LEFT(REGEXP_REPLACE(query, '\s+', ' ', 'g'), 160) AS query
            FROM pg_stat_statements
            WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
            ORDER BY mean_exec_time DESC
            LIMIT 5
          `;
          slowQueryMonitorState = 'AVAILABLE';
          slowQueries = slow.map((s) => ({
            calls: Number(s.calls),
            meanMs: s.mean_ms,
            maxMs: s.max_ms,
            rows: Number(s.rows),
            query: s.query,
          }));
        }
      } catch {
        slowQueryMonitorState = 'UNKNOWN';
      }

      const row = statsRows[0];
      const maxConnections = row ? Number(row.max_connections) : null;
      const activeConnections = row ? Number(row.active_connections) : null;
      const idleConnections = row ? Number(row.idle_connections) : null;
      const idleInTx = row ? Number(row.idle_in_tx) : null;
      const waitingConnections = row ? Number(row.waiting_connections) : null;
      const totalOpen =
        activeConnections !== null && idleConnections !== null && idleInTx !== null
          ? activeConnections + idleConnections + idleInTx
          : null;
      const utilizationPercent =
        maxConnections && totalOpen !== null
          ? Number(((totalOpen / maxConnections) * 100).toFixed(1))
          : null;

      const degraded =
        (utilizationPercent !== null && utilizationPercent >= 80) ||
        (waitingConnections !== null && waitingConnections >= 15) ||
        (health.latencyMs !== undefined && health.latencyMs >= 500);

      return {
        status: degraded ? 'DEGRADED' : 'HEALTHY',
        latencyMs: health.latencyMs ?? null,
        sizeBytes: row ? Number(row.size_bytes) : null,
        maxConnections,
        activeConnections,
        idleConnections,
        idleInTransactionConnections: idleInTx,
        waitingConnections,
        utilizationPercent,
        cacheHitRatio: dbStatsRows[0]?.hit_ratio ?? null,
        deadTuples: deadRows[0] ? Number(deadRows[0].dead_tuples) : null,
        slowQueryMonitorState,
        slowQueries,
        poolConfig: this.poolSummary,
      };
    } catch {
      return {
        status: 'DEGRADED',
        latencyMs: health.latencyMs ?? null,
        sizeBytes: null,
        maxConnections: null,
        activeConnections: null,
        idleConnections: null,
        idleInTransactionConnections: null,
        waitingConnections: null,
        utilizationPercent: null,
        cacheHitRatio: null,
        deadTuples: null,
        slowQueryMonitorState: 'UNKNOWN',
        slowQueries: [],
        poolConfig: this.poolSummary,
      };
    }
  }
}
