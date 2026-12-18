import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { DatabaseServer } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformActor, PlatformAuditService, SYSTEM_ACTOR } from '../../saas/core/platform-audit.service';
import { DatabaseConnectionManager, ProbeResult } from './database-connection-manager.service';
import { validateDatabaseHost } from './database-host-guard';
import {
  AUDIT_TARGET, DATABASE_PROVIDERS, DatabaseProvider, Endpoint, HealthStatus, PoolerMode, ServerStatus, SslMode,
} from './database-registry.constants';
import { DatabaseSecretVault } from './database-secret-vault.service';
import { ConnectionTarget, describeDbError, maskedUrl, parseConnectionUrl } from './database-url.util';

export interface ConnectionInput {
  provider: DatabaseProvider;
  connectionUrl?: string;
  host?: string;
  directPort?: number;
  pooledPort?: number | null;
  poolerMode?: PoolerMode;
  databaseName?: string;
  username?: string;
  password?: string;
  sslMode?: SslMode;
  connectTimeoutMs?: number;
}

export interface RegisterInput extends ConnectionInput {
  name: string;
  purpose: string;
  region?: string | null;
  workspaceCapacity?: number | null;
  storageCapacityGb?: number | null;
  poolMaxConnections?: number;
  idleTimeoutMs?: number;
  reason: string;
}

export interface UpdateInput {
  name?: string;
  purpose?: string;
  region?: string | null;
  workspaceCapacity?: number | null;
  storageCapacityGb?: number | null;
  poolMaxConnections?: number;
  connectTimeoutMs?: number;
  idleTimeoutMs?: number;
  sslMode?: SslMode;
  pooledPort?: number | null;
  poolerMode?: PoolerMode;
  reason: string;
}

interface Resolved {
  host: string;
  directPort: number;
  pooledPort: number | null;
  poolerMode: PoolerMode;
  databaseName: string;
  username: string;
  password: string;
  sslMode: SslMode;
  connectTimeoutMs: number;
}

const GB = 1024 ** 3;
const DEGRADED = {
  poolRatio: 0.8,
  waitingLocks: 20,
  queryLatencyMs: 500,
  replicationLagSeconds: 60,
};
const SAMPLE_RETENTION_DAYS = 14;

/**
 * Multi-PostgreSQL Phase 1: the control-plane registry of PostgreSQL servers.
 * Registers, tests and monitors databases. It does not route workspace traffic yet: every
 * workspace still uses the control-plane database (PrismaService), and nothing here can change that.
 */
@Injectable()
export class DatabaseRegistryService {
  private readonly logger = new Logger(DatabaseRegistryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly vault: DatabaseSecretVault,
    private readonly connections: DatabaseConnectionManager,
  ) {}

  // ------------------------------------------------------------------ views

  /** Never includes the sealed secret or a full connection string. */
  view(s: DatabaseServer) {
    return {
      id: s.id,
      name: s.name,
      provider: s.provider,
      providerName: DATABASE_PROVIDERS[s.provider as DatabaseProvider]?.name ?? s.provider,
      purpose: s.purpose,
      region: s.region,
      host: s.host,
      directPort: s.directPort,
      pooledPort: s.pooledPort,
      poolerMode: s.poolerMode,
      databaseName: s.databaseName,
      username: s.username,
      maskedUrl: maskedUrl({ host: s.host, port: s.directPort, databaseName: s.databaseName, username: s.username }),
      sslMode: s.sslMode,
      poolMaxConnections: s.poolMaxConnections,
      connectTimeoutMs: s.connectTimeoutMs,
      idleTimeoutMs: s.idleTimeoutMs,
      workspaceCapacity: s.workspaceCapacity,
      storageCapacityBytes: s.storageCapacityBytes === null ? null : Number(s.storageCapacityBytes),
      // Routing is not active in Phase 1, so no workspace is assigned to a registered database
      assignedWorkspaces: 0,
      status: s.status,
      healthStatus: s.healthStatus,
      consecutiveFailures: s.consecutiveFailures,
      lastHealthCheckAt: s.lastHealthCheckAt,
      lastSuccessAt: s.lastSuccessAt,
      lastError: s.lastError,
      serverVersion: s.serverVersion,
      schemaVersion: s.schemaVersion,
      schemaStatus: s.schemaStatus,
      sizeBytes: s.sizeBytes === null ? null : Number(s.sizeBytes),
      secretVersion: s.secretVersion,
      secretKeyId: s.secretKeyId,
      secretKeyLoaded: this.vault.hasKey(s.secretKeyId),
      secretRotatedAt: s.secretRotatedAt,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      breaker: this.connections.breakerState(s.id),
    };
  }

  private async find(id: string): Promise<DatabaseServer> {
    const s = await this.prisma.databaseServer.findUnique({ where: { id } });
    if (!s) throw new NotFoundException({ code: 'DB_NOT_FOUND', message: 'That database is not registered.' });
    return s;
  }

  async controlPlane() {
    const health = await this.prisma.checkHealth();
    let info: { version: string; size: bigint; maxc: number; active: number; idle: number } | null = null;
    if (health.isHealthy) {
      try {
        [info] = await this.prisma.$queryRaw<Array<{ version: string; size: bigint; maxc: number; active: number; idle: number }>>`
          SELECT split_part(version(), ' on ', 1) AS version,
                 pg_database_size(current_database())::bigint AS size,
                 current_setting('max_connections')::int AS maxc,
                 (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state = 'active') AS active,
                 (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle%') AS idle`;
      } catch {
        info = null;
      }
    }
    let host = 'unknown';
    try {
      const u = new URL(process.env.DATABASE_URL || '');
      host = `${u.hostname}:${u.port || 5432}/${u.pathname.replace(/^\//, '')}`;
    } catch {
      /* keep unknown */
    }
    const workspaces = await this.prisma.workspace.count();
    return {
      provider: process.env.DATABASE_PROVIDER || 'unspecified',
      endpoint: host,
      healthy: health.isHealthy,
      latencyMs: health.latencyMs ?? null,
      serverVersion: info?.version ?? null,
      sizeBytes: info ? Number(info.size) : null,
      maxConnections: info?.maxc ?? null,
      activeConnections: info?.active ?? null,
      idleConnections: info?.idle ?? null,
      workspaces,
    };
  }

  async summary() {
    const [servers, controlPlane, latest] = await Promise.all([
      this.prisma.databaseServer.findMany({ orderBy: { createdAt: 'asc' } }),
      this.controlPlane(),
      this.latestSamples(),
    ]);
    const live = servers.filter((s) => s.status !== 'DISABLED');
    const okSamples = [...latest.values()].filter((x) => x.ok);
    const sum = (f: (x: (typeof okSamples)[number]) => number | null) => okSamples.reduce((a, x) => a + (f(x) ?? 0), 0);
    const latencies = okSamples.map((x) => x.queryLatencyMs).filter((x): x is number => x !== null);
    const maxTotal = sum((x) => x.maxConnections);
    const regions: Record<string, number> = {};
    for (const s of live) regions[s.region || 'Unspecified'] = (regions[s.region || 'Unspecified'] || 0) + 1;
    return {
      encryptionConfigured: this.vault.configured,
      routingActive: false,
      controlPlane,
      totals: {
        registered: servers.length,
        active: servers.filter((s) => s.status === 'ACTIVE').length,
        maintenance: servers.filter((s) => s.status === 'MAINTENANCE').length,
        disabled: servers.filter((s) => s.status === 'DISABLED').length,
        healthy: live.filter((s) => s.healthStatus === 'HEALTHY').length,
        degraded: live.filter((s) => s.healthStatus === 'DEGRADED').length,
        offline: live.filter((s) => s.healthStatus === 'OFFLINE').length,
        unknown: live.filter((s) => s.healthStatus === 'UNKNOWN').length,
        activeConnections: okSamples.length ? sum((x) => x.activeConnections) : null,
        storageBytes: live.some((s) => s.sizeBytes !== null) ? live.reduce((a, s) => a + Number(s.sizeBytes ?? 0), 0) : null,
        avgQueryLatencyMs: latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
        poolUtilization: maxTotal ? (sum((x) => x.activeConnections) + sum((x) => x.idleConnections)) / maxTotal : null,
        assignedWorkspaces: 0,
      },
      regions: Object.entries(regions).map(([name, value]) => ({ name, value })),
      clients: this.connections.stats(),
      servers: servers.map((s) => this.view(s)),
    };
  }

  private async latestSamples() {
    const rows = await this.prisma.$queryRaw<Array<{
      server_id: string; ok: boolean; query_latency_ms: number | null; active_connections: number | null;
      idle_connections: number | null; max_connections: number | null;
    }>>`
      SELECT DISTINCT ON (server_id) server_id, ok, query_latency_ms, active_connections, idle_connections, max_connections
      FROM database_health_samples
      WHERE checked_at > now() - interval '1 day'
      ORDER BY server_id, checked_at DESC`;
    return new Map(
      rows.map((r) => [
        r.server_id,
        {
          ok: r.ok,
          queryLatencyMs: r.query_latency_ms,
          activeConnections: r.active_connections,
          idleConnections: r.idle_connections,
          maxConnections: r.max_connections,
        },
      ]),
    );
  }

  async detail(id: string) {
    const s = await this.find(id);
    const [samples, history] = await Promise.all([
      this.prisma.databaseHealthSample.findMany({ where: { serverId: id }, orderBy: { checkedAt: 'desc' }, take: 96 }),
      this.auditHistory(id),
    ]);
    return {
      server: this.view(s),
      provider: DATABASE_PROVIDERS[s.provider as DatabaseProvider] ?? null,
      samples: samples.map((x) => ({ ...x, sizeBytes: x.sizeBytes === null ? null : Number(x.sizeBytes) })),
      audit: history,
    };
  }

  async auditHistory(id: string) {
    const rows = await this.prisma.platformAuditLog.findMany({
      where: { targetType: AUDIT_TARGET, targetId: id },
      orderBy: { sequence: 'desc' },
      take: 50,
      select: { id: true, action: true, adminLabel: true, reason: true, previous: true, updated: true, createdAt: true },
    });
    return rows;
  }

  // ------------------------------------------------------------------ connection testing

  private resolveInput(input: ConnectionInput): Resolved {
    const fromUrl = input.connectionUrl ? parseConnectionUrl(input.connectionUrl) : null;
    const host = (input.host || fromUrl?.host || '').trim();
    const databaseName = (input.databaseName || fromUrl?.databaseName || '').trim();
    const username = (input.username || fromUrl?.username || '').trim();
    const password = input.password || fromUrl?.password || '';
    const directPort = input.directPort ?? fromUrl?.port ?? 5432;
    if (!host || !databaseName || !username || !password) {
      throw new BadRequestException({
        code: 'DB_CONNECTION_INCOMPLETE',
        message: 'Host, database name, username and password are all required.',
      });
    }
    const sslMode = input.sslMode || fromUrl?.sslMode || 'REQUIRE';
    this.assertSslAllowed(sslMode);
    const pooledPort = input.pooledPort ?? null;
    return {
      host,
      directPort,
      pooledPort,
      poolerMode: pooledPort ? input.poolerMode || 'TRANSACTION' : 'NONE',
      databaseName,
      username,
      password,
      sslMode,
      connectTimeoutMs: input.connectTimeoutMs ?? 10_000,
    };
  }

  private assertSslAllowed(mode: SslMode): void {
    if (mode === 'DISABLE' && process.env.DB_REGISTRY_ALLOW_INSECURE_TLS !== 'true') {
      throw new BadRequestException({
        code: 'DB_TLS_REQUIRED',
        message: 'Database connections must use TLS. (Set DB_REGISTRY_ALLOW_INSECURE_TLS=true on the server only for private networks.)',
      });
    }
  }

  /** Applied migrations of the control plane: the schema every registered database is compared with. */
  async expectedMigrations(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`;
    return rows.map((r) => r.migration_name);
  }

  private target(r: Resolved, endpoint: Endpoint, connectionLimit = 1, idleTimeoutMs?: number): ConnectionTarget {
    const pooled = endpoint === 'pooled';
    return {
      host: r.host,
      port: pooled ? r.pooledPort! : r.directPort,
      databaseName: r.databaseName,
      username: r.username,
      password: r.password,
      sslMode: r.sslMode,
      poolerMode: pooled ? r.poolerMode : 'NONE',
      connectTimeoutMs: r.connectTimeoutMs,
      connectionLimit,
      idleTimeoutMs,
    };
  }

  /**
   * Always connect TCP to the address checked by validateDatabaseHost (prevents DNS rebinding TOCTOU).
   * For VERIFY_FULL with DNS hostnames, DatabaseConnectionManagerService tunnels TLS over the pinned IP
   * while verifying the server certificate against `target.host`.
   */
  private connectHost(_r: Resolved, pinned: string): string {
    return pinned;
  }

  /**
   * Connects to the direct endpoint (and the pooled one when given) and inspects the database inside
   * a READ ONLY transaction. Never runs migrations and never writes.
   */
  private async inspect(serverId: string | null, r: Resolved) {
    const direct = await validateDatabaseHost(r.host, r.directPort);
    if (r.pooledPort) await validateDatabaseHost(r.host, r.pooledPort);
    const expected = await this.expectedMigrations();
    const secrets = [r.password];
    let probe: ProbeResult;
    try {
      probe = await this.connections.runReadOnly(serverId, 'direct', this.target(r, 'direct'), this.connectHost(r, direct.pinned), (c) =>
        DatabaseConnectionManager.probe(c, expected),
      );
    } catch (err) {
      const e = describeDbError(err, secrets);
      return { ok: false as const, endpoint: 'direct' as const, error: e };
    }
    let pooled: { ok: boolean; latencyMs?: number; error?: { code: string; message: string } } | null = null;
    if (r.pooledPort) {
      const t0 = Date.now();
      try {
        await this.connections.runReadOnly(serverId, 'pooled', this.target(r, 'pooled'), this.connectHost(r, direct.pinned), async (c) => {
          await c.$queryRaw`SELECT 1`;
        });
        pooled = { ok: true, latencyMs: Date.now() - t0 };
      } catch (err) {
        pooled = { ok: false, error: describeDbError(err, secrets) };
      }
    }
    return { ok: true as const, probe, pooled, resolvedAddresses: direct.addresses.length };
  }

  /** Wizard step 4–5: tests an unsaved configuration. */
  async testConfiguration(input: ConnectionInput) {
    const r = this.resolveInput(input);
    const result = await this.inspect(null, r);
    return { ...result, target: maskedUrl({ host: r.host, port: r.directPort, databaseName: r.databaseName, username: r.username }) };
  }

  // ------------------------------------------------------------------ changes

  async register(actor: PlatformActor, input: RegisterInput) {
    this.vault.assertConfigured();
    const r = this.resolveInput(input);
    const dup = await this.prisma.databaseServer.findUnique({
      where: { host_directPort_databaseName: { host: r.host.toLowerCase(), directPort: r.directPort, databaseName: r.databaseName } },
    });
    if (dup) throw new ConflictException({ code: 'DB_ALREADY_REGISTERED', message: `This database is already registered as "${dup.name}".` });
    const test = await this.inspect(null, r);
    if (!test.ok) {
      throw new BadRequestException({ code: 'DB_TEST_FAILED', message: `The database could not be reached: ${test.error.message}` });
    }
    if (test.pooled && !test.pooled.ok) {
      throw new BadRequestException({ code: 'DB_POOLED_TEST_FAILED', message: `The pooled endpoint failed: ${test.pooled.error?.message}` });
    }
    const id = randomUUID();
    const { sealed, keyId } = this.vault.seal(r.password, id, 1);
    const p = test.probe;
    const created = await this.prisma.$transaction(async (tx) => {
      const s = await tx.databaseServer.create({
        data: {
          id,
          name: input.name.trim(),
          provider: input.provider,
          purpose: input.purpose,
          region: input.region?.trim() || null,
          host: r.host.toLowerCase(),
          directPort: r.directPort,
          pooledPort: r.pooledPort,
          poolerMode: r.poolerMode,
          databaseName: r.databaseName,
          username: r.username,
          sslMode: r.sslMode,
          poolMaxConnections: input.poolMaxConnections ?? 10,
          connectTimeoutMs: r.connectTimeoutMs,
          idleTimeoutMs: input.idleTimeoutMs ?? 30_000,
          workspaceCapacity: input.workspaceCapacity ?? null,
          storageCapacityBytes: input.storageCapacityGb ? BigInt(Math.round(input.storageCapacityGb * GB)) : null,
          sealedSecret: sealed,
          secretKeyId: keyId,
          secretVersion: 1,
          healthStatus: this.classify(p),
          lastHealthCheckAt: new Date(),
          lastSuccessAt: new Date(),
          serverVersion: p.serverVersion,
          schemaVersion: p.schema.latest,
          schemaStatus: p.schema.status,
          sizeBytes: BigInt(p.sizeBytes),
          createdById: actor.userId,
          updatedById: actor.userId,
        },
      });
      await tx.databaseHealthSample.create({ data: this.sample(id, p) });
      await this.audit.log(actor, {
        action: 'database.registered',
        targetType: AUDIT_TARGET,
        targetId: id,
        updated: this.auditView(s),
        reason: input.reason,
      }, tx);
      return s;
    });
    return { server: this.view(created), probe: p, pooled: test.pooled };
  }

  async update(actor: PlatformActor, id: string, input: UpdateInput) {
    const s = await this.find(id);
    const connectionChanged =
      (input.sslMode && input.sslMode !== s.sslMode) ||
      (input.pooledPort !== undefined && input.pooledPort !== s.pooledPort) ||
      (input.poolerMode && input.poolerMode !== s.poolerMode) ||
      (input.connectTimeoutMs && input.connectTimeoutMs !== s.connectTimeoutMs);
    const data = {
      name: input.name?.trim() ?? s.name,
      purpose: input.purpose ?? s.purpose,
      region: input.region === undefined ? s.region : input.region?.trim() || null,
      workspaceCapacity: input.workspaceCapacity === undefined ? s.workspaceCapacity : input.workspaceCapacity,
      storageCapacityBytes:
        input.storageCapacityGb === undefined
          ? s.storageCapacityBytes
          : input.storageCapacityGb === null ? null : BigInt(Math.round(input.storageCapacityGb * GB)),
      poolMaxConnections: input.poolMaxConnections ?? s.poolMaxConnections,
      connectTimeoutMs: input.connectTimeoutMs ?? s.connectTimeoutMs,
      idleTimeoutMs: input.idleTimeoutMs ?? s.idleTimeoutMs,
      sslMode: input.sslMode ?? s.sslMode,
      pooledPort: input.pooledPort === undefined ? s.pooledPort : input.pooledPort,
      poolerMode: (input.pooledPort === null ? 'NONE' : input.poolerMode ?? s.poolerMode) as PoolerMode,
    };
    if (connectionChanged) {
      const r = { ...this.resolvedFromServer(s), sslMode: data.sslMode as SslMode, pooledPort: data.pooledPort, poolerMode: data.poolerMode, connectTimeoutMs: data.connectTimeoutMs };
      this.assertSslAllowed(r.sslMode);
      const test = await this.inspect(null, r);
      if (!test.ok) throw new BadRequestException({ code: 'DB_TEST_FAILED', message: `The new settings do not connect: ${test.error.message}` });
      if (test.pooled && !test.pooled.ok) throw new BadRequestException({ code: 'DB_POOLED_TEST_FAILED', message: `The pooled endpoint failed: ${test.pooled.error?.message}` });
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.databaseServer.update({ where: { id }, data: { ...data, updatedById: actor.userId } });
      await this.audit.log(actor, { action: 'database.updated', targetType: AUDIT_TARGET, targetId: id, previous: this.auditView(s), updated: this.auditView(u), reason: input.reason }, tx);
      return u;
    });
    if (connectionChanged) await this.connections.evictServer(id);
    return this.view(updated);
  }

  /** New credentials are tested before they replace the old ones; the server id (and later its workspace mappings) never changes. */
  async rotateCredentials(actor: PlatformActor, id: string, input: { username?: string; password: string; reason: string }) {
    const s = await this.find(id);
    const r = { ...this.resolvedFromServer(s), username: input.username?.trim() || s.username, password: input.password };
    const test = await this.inspect(null, r);
    if (!test.ok) throw new BadRequestException({ code: 'DB_TEST_FAILED', message: `The new credentials do not work: ${test.error.message}` });
    const version = s.secretVersion + 1;
    const { sealed, keyId } = this.vault.seal(input.password, id, version);
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.databaseServer.update({
        where: { id },
        data: { username: r.username, sealedSecret: sealed, secretKeyId: keyId, secretVersion: version, secretRotatedAt: new Date(), updatedById: actor.userId },
      });
      await this.audit.log(actor, {
        action: 'database.credentials_rotated',
        targetType: AUDIT_TARGET,
        targetId: id,
        previous: { username: s.username, secretVersion: s.secretVersion },
        updated: { username: u.username, secretVersion: version, keyId },
        reason: input.reason,
      }, tx);
      return u;
    });
    await this.connections.evictServer(id);
    this.connections.resetBreaker(id);
    return this.view(updated);
  }

  async setStatus(actor: PlatformActor, id: string, status: ServerStatus, reason: string) {
    const s = await this.find(id);
    if (s.status === status) return this.view(s);
    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.databaseServer.update({ where: { id }, data: { status, updatedById: actor.userId } });
      await this.audit.log(actor, {
        action: `database.status_${status.toLowerCase()}`,
        targetType: AUDIT_TARGET,
        targetId: id,
        previous: { status: s.status },
        updated: { status },
        reason,
      }, tx);
      return u;
    });
    if (status === 'DISABLED') await this.connections.evictServer(id);
    return this.view(updated);
  }

  /** Re-seals every password with the active key, so an old key can be removed from the environment. */
  async resealAll(actor: PlatformActor, reason: string) {
    this.vault.assertConfigured();
    const stale = await this.prisma.databaseServer.findMany({ where: { secretKeyId: { not: this.vault.activeKeyId! } } });
    let resealed = 0;
    const failed: string[] = [];
    for (const s of stale) {
      try {
        const plain = this.vault.open(s.sealedSecret, s.secretKeyId, s.id, s.secretVersion);
        const { sealed, keyId } = this.vault.seal(plain, s.id, s.secretVersion);
        await this.prisma.databaseServer.update({ where: { id: s.id }, data: { sealedSecret: sealed, secretKeyId: keyId } });
        resealed++;
      } catch {
        failed.push(s.name);
      }
    }
    await this.audit.log(actor, {
      action: 'database.secrets_resealed',
      targetType: AUDIT_TARGET,
      updated: { activeKeyId: this.vault.activeKeyId, resealed, failed: failed.length },
      reason,
    });
    return { activeKeyId: this.vault.activeKeyId, resealed, failed };
  }

  // ------------------------------------------------------------------ health

  private resolvedFromServer(s: DatabaseServer): Resolved {
    return {
      host: s.host,
      directPort: s.directPort,
      pooledPort: s.pooledPort,
      poolerMode: s.poolerMode as PoolerMode,
      databaseName: s.databaseName,
      username: s.username,
      password: this.vault.open(s.sealedSecret, s.secretKeyId, s.id, s.secretVersion),
      sslMode: s.sslMode as SslMode,
      connectTimeoutMs: s.connectTimeoutMs,
    };
  }

  classify(p: ProbeResult): HealthStatus {
    const ratio = p.maxConnections ? (p.activeConnections + p.idleConnections) / p.maxConnections : 0;
    if (
      ratio >= DEGRADED.poolRatio ||
      p.waitingLocks >= DEGRADED.waitingLocks ||
      p.queryLatencyMs >= DEGRADED.queryLatencyMs ||
      (p.replicationLagSeconds ?? 0) >= DEGRADED.replicationLagSeconds
    ) return 'DEGRADED';
    return 'HEALTHY';
  }

  private sample(serverId: string, p: ProbeResult) {
    return {
      serverId,
      ok: true,
      connectLatencyMs: p.connectLatencyMs,
      queryLatencyMs: p.queryLatencyMs,
      activeConnections: p.activeConnections,
      idleConnections: p.idleConnections,
      maxConnections: p.maxConnections,
      waitingLocks: p.waitingLocks,
      sizeBytes: BigInt(p.sizeBytes),
      inRecovery: p.inRecovery,
      replicationLagSeconds: p.replicationLagSeconds,
    };
  }

  private auditView(s: DatabaseServer) {
    const { sealedSecret: _sealed, ...rest } = s;
    return { ...rest, storageCapacityBytes: rest.storageCapacityBytes?.toString() ?? null, sizeBytes: rest.sizeBytes?.toString() ?? null };
  }

  /** Probes one registered database and stores the result. Used by the monitor and "Check now". */
  async checkServer(id: string, expected?: string[]) {
    const s = await this.find(id);
    if (s.status === 'DISABLED') {
      throw new BadRequestException({ code: 'DB_DISABLED', message: 'Enable this database before checking it.' });
    }
    expected ??= await this.expectedMigrations();
    let r: Resolved;
    let error: { code: string; message: string } | null = null;
    let probe: ProbeResult | null = null;
    try {
      r = this.resolvedFromServer(s);
      const pinned = await validateDatabaseHost(r.host, r.directPort);
      probe = await this.connections.runReadOnly(
        s.id,
        `direct:v${s.secretVersion}`,
        { ...this.target(r, 'direct', 1, s.idleTimeoutMs) },
        this.connectHost(r, pinned.pinned),
        (c) => DatabaseConnectionManager.probe(c, expected!),
      );
    } catch (err) {
      const msg = (err as { response?: { message?: string } })?.response?.message;
      error = msg ? { code: 'CHECK_REFUSED', message: msg } : describeDbError(err, []);
    }
    const now = new Date();
    const next: HealthStatus = probe ? this.classify(probe) : 'OFFLINE';
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.databaseHealthSample.create({
        data: probe ? this.sample(s.id, probe) : { serverId: s.id, ok: false, error: error!.message },
      });
      const u = await tx.databaseServer.update({
        where: { id: s.id },
        data: probe
          ? {
              healthStatus: next,
              consecutiveFailures: 0,
              lastHealthCheckAt: now,
              lastSuccessAt: now,
              lastError: null,
              serverVersion: probe.serverVersion,
              schemaVersion: probe.schema.latest,
              schemaStatus: probe.schema.status,
              sizeBytes: BigInt(probe.sizeBytes),
            }
          : { healthStatus: next, consecutiveFailures: { increment: 1 }, lastHealthCheckAt: now, lastError: error!.message },
      });
      if (s.healthStatus !== next && s.healthStatus !== 'UNKNOWN') {
        await this.audit.log(SYSTEM_ACTOR, {
          action: 'database.health_changed',
          targetType: AUDIT_TARGET,
          targetId: s.id,
          previous: { healthStatus: s.healthStatus },
          updated: { healthStatus: next, error: error?.message ?? null },
        }, tx);
      }
      return u;
    });
    if (s.healthStatus !== next) {
      const line = `Database "${s.name}" is now ${next}${error ? `: ${error.message}` : ''}`;
      if (next === 'OFFLINE') this.logger.error(line);
      else this.logger.warn(line);
    }
    return { server: this.view(updated), probe, error };
  }

  async pruneSamples(): Promise<number> {
    const cutoff = new Date(Date.now() - SAMPLE_RETENTION_DAYS * 86_400_000);
    const { count } = await this.prisma.databaseHealthSample.deleteMany({ where: { checkedAt: { lt: cutoff } } });
    return count;
  }
}
