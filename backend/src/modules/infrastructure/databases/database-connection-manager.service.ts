import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import * as net from 'net';
import { buildPrismaUrl, ConnectionTarget, describeDbError } from './database-url.util';
import { openPinnedVerifyFullTunnel, PinnedTlsTunnel } from './database-tls-tunnel';

export interface SchemaReport {
  status: 'MATCHING' | 'BEHIND' | 'AHEAD' | 'DIVERGED' | 'EMPTY' | 'UNMANAGED';
  latest: string | null;
  appliedCount: number;
  /** Migrations the control plane has that this database lacks. */
  missing: number;
  /** Migrations this database has that the control plane does not know. */
  unknown: number;
  tableCount: number;
}

export interface ProbeResult {
  connectLatencyMs: number;
  queryLatencyMs: number;
  serverVersion: string;
  serverVersionNum: number;
  currentUser: string;
  isSuperuser: boolean;
  canCreateInDatabase: boolean;
  sizeBytes: number;
  inRecovery: boolean;
  replicationLagSeconds: number | null;
  maxConnections: number;
  activeConnections: number;
  idleConnections: number;
  waitingLocks: number;
  sslInUse: boolean | null;
  schema: SchemaReport;
  warnings: string[];
}

interface CachedClient {
  client: PrismaClient;
  lastUsed: number;
  inFlight: number;
  idleTimeoutMs: number;
  tunnel?: PinnedTlsTunnel;
}

interface Breaker {
  failures: number;
  openUntil: number;
}

const RETRYABLE = new Set(['P1001', 'P1002', 'P1017', 'TIMEOUT']);
const env = (k: string, d: number) => {
  const n = Number(process.env[k]);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/**
 * Owns every Prisma client opened against a registered (non-control-plane) database.
 * - Clients are created lazily, cached per server+endpoint+credential version, capped at
 *   DB_REGISTRY_MAX_CLIENTS (least recently used idle client is closed first), and closed after
 *   their idle timeout and on shutdown.
 * - A per-server circuit breaker stops hammering a database that keeps failing.
 * - Per-client in-flight limits (DB_REGISTRY_MAX_INFLIGHT) give backpressure instead of queueing forever.
 * - Only read-only work is retried (bounded, exponential backoff with jitter).
 * - Work that outlives its timeout is reported as a probable leak and its client is replaced.
 * The control-plane database keeps using PrismaService and never goes through this class.
 */
@Injectable()
export class DatabaseConnectionManager implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseConnectionManager.name);
  private readonly clients = new Map<string, CachedClient>();
  private readonly pendingClients = new Map<string, Promise<CachedClient>>();
  private readonly breakers = new Map<string, Breaker>();
  private sweeper: NodeJS.Timeout | null = null;

  readonly maxClients = env('DB_REGISTRY_MAX_CLIENTS', 8);
  readonly maxInFlight = env('DB_REGISTRY_MAX_INFLIGHT', 4);
  readonly breakerThreshold = env('DB_REGISTRY_BREAKER_THRESHOLD', 3);
  readonly breakerCooldownMs = env('DB_REGISTRY_BREAKER_COOLDOWN_MS', 120_000);

  /** Injectable for tests. */
  createClient: (url: string) => PrismaClient = (url) =>
    new PrismaClient({ datasourceUrl: url, log: [] });

  /** Optional TLS options (e.g., custom CA in controlled tests) for VERIFY_FULL pinned tunnels. */
  verifyFullTlsOptions?: { ca?: string | Buffer | Array<string | Buffer>; servername?: string };

  onModuleInit(): void {
    this.sweeper = setInterval(() => void this.sweepIdle(), 30_000);
    this.sweeper.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    await Promise.allSettled(
      [...this.clients.values()].map(async (c) => {
        await c.client.$disconnect().catch(() => undefined);
        await c.tunnel?.close().catch(() => undefined);
      }),
    );
    this.clients.clear();
  }

  stats(): { cachedClients: number; maxClients: number; inFlight: number; openBreakers: string[] } {
    const now = Date.now();
    return {
      cachedClients: this.clients.size,
      maxClients: this.maxClients,
      inFlight: [...this.clients.values()].reduce((s, c) => s + c.inFlight, 0),
      openBreakers: [...this.breakers.entries()].filter(([, b]) => b.openUntil > now).map(([k]) => k),
    };
  }

  breakerState(serverId: string): { open: boolean; failures: number; retryAt: Date | null } {
    const b = this.breakers.get(serverId);
    const open = Boolean(b && b.openUntil > Date.now());
    return { open, failures: b?.failures ?? 0, retryAt: open ? new Date(b!.openUntil) : null };
  }

  resetBreaker(serverId: string): void {
    this.breakers.delete(serverId);
  }

  /** Closes every cached client of a server, e.g. after its credentials or settings change. */
  async evictServer(serverId: string): Promise<void> {
    for (const [key, c] of this.clients) {
      if (key.startsWith(`${serverId}|`)) {
        this.clients.delete(key);
        await c.client.$disconnect().catch(() => undefined);
        await c.tunnel?.close().catch(() => undefined);
      }
    }
  }

  private recordFailure(serverId: string): void {
    const b = this.breakers.get(serverId) || { failures: 0, openUntil: 0 };
    b.failures += 1;
    if (b.failures >= this.breakerThreshold) {
      // Jitter spreads the next attempts of several instances apart
      b.openUntil = Date.now() + this.breakerCooldownMs * (0.8 + Math.random() * 0.4);
    }
    this.breakers.set(serverId, b);
  }

  private recordSuccess(serverId: string): void {
    this.breakers.delete(serverId);
  }

  private async sweepIdle(now = Date.now()): Promise<void> {
    for (const [key, c] of this.clients) {
      if (c.inFlight === 0 && now - c.lastUsed > c.idleTimeoutMs) {
        this.clients.delete(key);
        await c.client.$disconnect().catch(() => undefined);
        await c.tunnel?.close().catch(() => undefined);
      }
    }
  }

  private needsVerifyFullTunnel(target: ConnectionTarget, connectHost: string): boolean {
    return (
      target.sslMode === 'VERIFY_FULL' &&
      net.isIP(target.host) === 0 &&
      net.isIP(connectHost) !== 0
    );
  }

  private async openEndpointUrl(
    target: ConnectionTarget,
    connectHost: string,
  ): Promise<{ url: string; tunnel?: PinnedTlsTunnel }> {
    if (!this.needsVerifyFullTunnel(target, connectHost)) {
      return { url: buildPrismaUrl(target, connectHost) };
    }
    const tunnel = await openPinnedVerifyFullTunnel({
      host: target.host,
      pinnedIp: connectHost,
      port: target.port,
      connectTimeoutMs: target.connectTimeoutMs,
      tlsOptions: this.verifyFullTlsOptions,
    });
    const localTarget: ConnectionTarget = {
      ...target,
      port: tunnel.localPort,
      sslMode: 'DISABLE',
    };
    return { url: buildPrismaUrl(localTarget, tunnel.localHost), tunnel };
  }

  private async acquire(
    key: string,
    target: ConnectionTarget,
    connectHost: string,
    idleTimeoutMs: number,
  ): Promise<CachedClient> {
    let c = this.clients.get(key);
    if (!c) {
      let creating = this.pendingClients.get(key);
      if (!creating) {
        creating = (async (): Promise<CachedClient> => {
          if (this.clients.size >= this.maxClients) {
            const idle = [...this.clients.entries()]
              .filter(([, x]) => x.inFlight === 0)
              .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
            if (!idle) {
              throw new ServiceUnavailableException({
                code: 'DB_POOL_EXHAUSTED',
                message: 'All database connections are busy. Try again shortly.',
              });
            }
            this.clients.delete(idle[0]);
            await idle[1].client.$disconnect().catch(() => undefined);
            await idle[1].tunnel?.close().catch(() => undefined);
          }
          const endpoint = await this.openEndpointUrl(target, connectHost);
          const created: CachedClient = {
            client: this.createClient(endpoint.url),
            lastUsed: Date.now(),
            inFlight: 0,
            idleTimeoutMs,
            tunnel: endpoint.tunnel,
          };
          this.clients.set(key, created);
          return created;
        })().finally(() => {
          this.pendingClients.delete(key);
        });
        this.pendingClients.set(key, creating);
      }
      c = await creating;
    }
    if (c.inFlight >= this.maxInFlight) {
      throw new ServiceUnavailableException({
        code: 'DB_BACKPRESSURE',
        message: 'This database is handling too many requests from this server. Try again shortly.',
      });
    }
    return c;
  }

  /**
   * Runs read-only work against a registered database.
   * `serverId` null means an unsaved configuration (the wizard): a throwaway client is used.
   */
  async runReadOnly<T>(
    serverId: string | null,
    cacheKey: string,
    target: ConnectionTarget,
    connectHost: string,
    work: (client: PrismaClient) => Promise<T>,
    opts: { attempts?: number } = {},
  ): Promise<T> {
    if (serverId && this.breakerState(serverId).open) {
      throw new ServiceUnavailableException({
        code: 'DB_CIRCUIT_OPEN',
        message: 'This database failed several checks in a row; checks are paused for a short while.',
      });
    }
    const attempts = Math.max(1, Math.min(opts.attempts ?? 2, 3));
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const result = serverId
          ? await this.withCached(`${serverId}|${cacheKey}|${connectHost}`, target, connectHost, work)
          : await this.withThrowaway(target, connectHost, work);
        if (serverId) this.recordSuccess(serverId);
        return result;
      } catch (err) {
        lastError = err;
        if (err instanceof ServiceUnavailableException) throw err;
        const { code } = describeDbError(err);
        if (!RETRYABLE.has(code) || attempt === attempts) break;
        const delay = Math.min(4000, 250 * 2 ** (attempt - 1)) * (0.5 + Math.random());
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    if (serverId) this.recordFailure(serverId);
    throw lastError;
  }

  private async withCached<T>(
    key: string,
    t: ConnectionTarget,
    connectHost: string,
    work: (c: PrismaClient) => Promise<T>,
  ): Promise<T> {
    const c = await this.acquire(key, t, connectHost, t.idleTimeoutMs ?? env('DB_IDLE_TIMEOUT_MS', 30_000));
    c.inFlight++;
    c.lastUsed = Date.now();
    try {
      return await this.withTimeout(work(c.client), t.connectTimeoutMs * 3, async () => {
        this.logger.warn(`Database work on ${key.split('|')[0]} exceeded its time limit; replacing its client (possible leak).`);
        this.clients.delete(key);
        await c.client.$disconnect().catch(() => undefined);
        await c.tunnel?.close().catch(() => undefined);
      });
    } finally {
      c.inFlight = Math.max(0, c.inFlight - 1);
      c.lastUsed = Date.now();
    }
  }

  private async withThrowaway<T>(
    t: ConnectionTarget,
    connectHost: string,
    work: (c: PrismaClient) => Promise<T>,
  ): Promise<T> {
    const endpoint = await this.openEndpointUrl(t, connectHost);
    const client = this.createClient(endpoint.url);
    try {
      return await this.withTimeout(work(client), t.connectTimeoutMs * 3);
    } finally {
      await client.$disconnect().catch(() => undefined);
      await endpoint.tunnel?.close().catch(() => undefined);
    }
  }

  private async withTimeout<T>(p: Promise<T>, ms: number, onTimeout?: () => Promise<void>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        p,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            void onTimeout?.();
            reject(Object.assign(new Error('The database did not answer in time.'), { code: 'TIMEOUT' }));
          }, ms);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Read-only inspection. Runs inside a READ ONLY transaction, so it cannot change the database.
   * `expectedMigrations` is the control plane's applied migration list.
   */
  static async probe(client: PrismaClient, expectedMigrations: string[]): Promise<ProbeResult> {
    const t0 = Date.now();
    await client.$connect();
    const connectLatencyMs = Date.now() - t0;
    const q0 = Date.now();
    await client.$queryRaw`SELECT 1`;
    const queryLatencyMs = Date.now() - q0;

    return client.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        const [info] = await tx.$queryRaw<Array<{
          version: string; num: number; usr: string; su: boolean | null; can_create: boolean; size: bigint;
          rec: boolean; lag: number | null; maxc: number;
        }>>`
          SELECT version() AS version,
                 current_setting('server_version_num')::int AS num,
                 current_user::text AS usr,
                 (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su,
                 has_database_privilege(current_database(), 'CREATE') AS can_create,
                 pg_database_size(current_database())::bigint AS size,
                 pg_is_in_recovery() AS rec,
                 CASE WHEN pg_is_in_recovery()
                      THEN EXTRACT(EPOCH FROM now() - pg_last_xact_replay_timestamp())::float8 END AS lag,
                 current_setting('max_connections')::int AS maxc`;
        const [act] = await tx.$queryRaw<Array<{ active: number; idle: number; waiting: number }>>`
          SELECT (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state = 'active') AS active,
                 (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle%') AS idle,
                 (SELECT count(*)::int FROM pg_locks WHERE NOT granted) AS waiting`;
        let sslInUse: boolean | null = null;
        try {
          const [s] = await tx.$queryRaw<Array<{ ssl: boolean | null }>>`SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`;
          sslInUse = s?.ssl ?? null;
        } catch {
          sslInUse = null; // Some managed providers hide pg_stat_ssl
        }
        const [{ tables }] = await tx.$queryRaw<Array<{ tables: number }>>`
          SELECT count(*)::int AS tables FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
        const [{ managed }] = await tx.$queryRaw<Array<{ managed: boolean }>>`
          SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS managed`;
        let applied: string[] = [];
        if (managed) {
          applied = (
            await tx.$queryRaw<Array<{ migration_name: string }>>`
              SELECT migration_name FROM "_prisma_migrations"
              WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`
          ).map((r) => r.migration_name);
        }
        const schema = compareSchema(applied, expectedMigrations, managed, tables);
        const warnings: string[] = [];
        if (info.su) warnings.push('This account is a PostgreSQL superuser. Use a least-privilege role for application traffic.');
        if (sslInUse === false) warnings.push('This connection is not encrypted with TLS.');
        if (info.num < 140000) warnings.push('PostgreSQL 14 or newer is recommended; the application is tested on 16.');
        if (schema.status === 'DIVERGED' || schema.status === 'AHEAD') warnings.push('This database has migrations the application does not know.');
        if (schema.status === 'UNMANAGED') warnings.push('This database has tables but no Prisma migration history. Do not use it for workspaces without review.');
        return {
          connectLatencyMs,
          queryLatencyMs,
          serverVersion: info.version.split(' on ')[0],
          serverVersionNum: info.num,
          currentUser: info.usr,
          isSuperuser: Boolean(info.su),
          canCreateInDatabase: info.can_create,
          sizeBytes: Number(info.size),
          inRecovery: info.rec,
          replicationLagSeconds: info.lag === null ? null : Number(info.lag),
          maxConnections: info.maxc,
          activeConnections: act.active,
          idleConnections: act.idle,
          waitingLocks: act.waiting,
          sslInUse,
          schema,
          warnings,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15_000, maxWait: 10_000 },
    );
  }
}

export function compareSchema(applied: string[], expected: string[], managed: boolean, tableCount: number): SchemaReport {
  const have = new Set(applied);
  const want = new Set(expected);
  const missing = expected.filter((m) => !have.has(m)).length;
  const unknown = applied.filter((m) => !want.has(m)).length;
  const latest = applied.length ? applied[applied.length - 1] : null;
  let status: SchemaReport['status'];
  if (!managed) status = tableCount > 0 ? 'UNMANAGED' : 'EMPTY';
  else if (!missing && !unknown) status = 'MATCHING';
  else if (missing && !unknown) status = 'BEHIND';
  else if (!missing && unknown) status = 'AHEAD';
  else status = 'DIVERGED';
  return { status, latest, appliedCount: applied.length, missing, unknown, tableCount };
}
