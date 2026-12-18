import * as crypto from 'crypto';
import * as fs from 'fs';
import * as net from 'node:net';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { buildControlPlaneDatabaseUrl, resolvePoolSettings } from '../../src/config/database.config';
import { getReleaseMetadata } from '../../src/config/release-metadata';
import { RedisService } from '../../src/core/cache/redis.service';
import { assessBackupHealth, BackupStatus } from '../../src/modules/backups/backup-status';
import { HealthController } from '../../src/modules/health/health.controller';
import { OperationsService } from '../../src/modules/saas/platform/operations.service';
import { CentralWalletService } from '../../src/modules/saas/core/central-wallet.service';
import { AutomationRuntimeService } from '../../src/modules/automations/services/automation-runtime.service';
import { WhatsAppAssistantReplyService } from '../../src/modules/integrations-hub/messaging/whatsapp-assistant-reply.service';
import {
  filterUnexpectedSchemaDrift,
  validateMigrationsOnDisk,
} from '../../src/scripts/check-migrations';

class LockRespServer {
  private server: net.Server;
  private sockets = new Set<net.Socket>();
  private kv = new Map<string, string>();
  private ttls = new Map<string, number>();

  constructor() {
    this.server = net.createServer((sock) => {
      this.sockets.add(sock);
      sock.on('close', () => this.sockets.delete(sock));
      this.handle(sock);
    });
  }

  async start(): Promise<number> {
    await new Promise<void>((res) => this.server.listen(0, '127.0.0.1', res));
    return (this.server.address() as net.AddressInfo).port;
  }

  async stop(): Promise<void> {
    for (const sock of this.sockets) sock.destroy();
    this.sockets.clear();
    await new Promise<void>((res) => this.server.close(() => res()));
  }

  private handle(sock: net.Socket) {
    let buf = '';
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        const parsed = this.parse(buf);
        if (!parsed) break;
        buf = parsed.rest;
        const args = parsed.args;
        if (!args.length) continue;
        const cmd = args[0].toUpperCase();
        if (cmd === 'PING') sock.write('+PONG\r\n');
        else if (cmd === 'HELLO') sock.write('-ERR unknown command\r\n');
        else if (cmd === 'CLIENT' || cmd === 'SELECT' || cmd === 'QUIT') {
          sock.write('+OK\r\n');
          if (cmd === 'QUIT') sock.end();
        } else if (cmd === 'INFO') {
          const info =
            '# Server\r\nredis_version:7.2.0\r\n# Memory\r\nused_memory:2048000\r\nmaxmemory:268435456\r\nmaxmemory_policy:volatile-lru\r\n# Stats\r\nevicted_keys:3\r\nkeyspace_hits:80\r\nkeyspace_misses:20\r\n# Clients\r\nconnected_clients:2\r\n';
          sock.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`);
        } else if (cmd === 'CONFIG' && args[1]?.toUpperCase() === 'GET') {
          sock.write('*2\r\n$16\r\nmaxmemory-policy\r\n$12\r\nvolatile-lru\r\n');
        } else if (cmd === 'SET') {
          const [key, val, ...opts] = args.slice(1);
          const nx = opts.map((x) => x.toUpperCase()).includes('NX');
          const exIdx = opts.map((x) => x.toUpperCase()).indexOf('EX');
          if (nx && this.kv.has(key)) {
            sock.write('$-1\r\n');
          } else {
            this.kv.set(key, val);
            if (exIdx >= 0) this.ttls.set(key, Number(opts[exIdx + 1]) * 1000);
            sock.write('+OK\r\n');
          }
        } else if (cmd === 'GET') {
          const v = this.kv.get(args[1]);
          sock.write(v === undefined ? '$-1\r\n' : `$${Buffer.byteLength(v)}\r\n${v}\r\n`);
        } else if (cmd === 'DEL') {
          const existed = this.kv.delete(args[1]);
          this.ttls.delete(args[1]);
          sock.write(`:${existed ? 1 : 0}\r\n`);
        } else if (cmd === 'EVAL') {
          const script = args[1];
          const key = args[3];
          if (script.includes("redis.call('DEL'")) {
            const expected = args[4];
            if (this.kv.get(key) === expected) {
              this.kv.delete(key);
              sock.write(':1\r\n');
            } else {
              sock.write(':0\r\n');
            }
          } else if (script.includes("redis.call('SET'")) {
            const [, , , , expected, nextVal] = args;
            if (this.kv.get(key) === expected) {
              this.kv.set(key, nextVal);
              sock.write(':1\r\n');
            } else {
              sock.write(':0\r\n');
            }
          } else if (script.includes("redis.call('INCR'")) {
            const next = Number(this.kv.get(key) || '0') + 1;
            this.kv.set(key, String(next));
            sock.write(`*2\r\n:${next}\r\n:${Number(args[4] || 1000)}\r\n`);
          } else {
            sock.write(':0\r\n');
          }
        } else {
          sock.write('+OK\r\n');
        }
      }
    });
  }

  private parse(input: string): { args: string[]; rest: string } | null {
    if (!input.startsWith('*')) {
      const nl = input.indexOf('\r\n');
      if (nl === -1) return null;
      return { args: input.slice(0, nl).trim().split(/\s+/).filter(Boolean), rest: input.slice(nl + 2) };
    }
    const first = input.indexOf('\r\n');
    if (first === -1) return null;
    const count = parseInt(input.slice(1, first), 10);
    if (!Number.isFinite(count) || count < 0) return null;
    let offset = first + 2;
    const args: string[] = [];
    for (let i = 0; i < count; i++) {
      if (offset >= input.length || input[offset] !== '$') return null;
      const lb = input.indexOf('\r\n', offset);
      if (lb === -1) return null;
      const len = parseInt(input.slice(offset + 1, lb), 10);
      const start = lb + 2;
      const end = start + len;
      if (input.length < end + 2) return null;
      args.push(input.slice(start, end));
      offset = end + 2;
    }
    return { args, rest: input.slice(offset) };
  }
}

describe('Part 9 Infrastructure, Migrations, Health, Redis, DR & Deploy Hardening', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('bounds control-plane Prisma pool URL without overriding explicit URL parameters', () => {
    process.env.NODE_ENV = 'production';
    process.env.DB_POOL_SIZE = '14';
    process.env.DB_POOL_TIMEOUT_SECONDS = '12';
    process.env.DB_CONNECT_TIMEOUT_SECONDS = '8';

    const built = buildControlPlaneDatabaseUrl('postgresql://u:p@db.internal:5432/app?schema=public');
    const parsed = new URL(built!);
    expect(parsed.searchParams.get('connection_limit')).toBe('14');
    expect(parsed.searchParams.get('pool_timeout')).toBe('12');
    expect(parsed.searchParams.get('connect_timeout')).toBe('8');

    const explicit = resolvePoolSettings('postgresql://u:p@db.internal:5432/app?connection_limit=7&pool_timeout=5');
    expect(explicit.connectionLimit).toBe(7);
    expect(explicit.poolTimeoutSeconds).toBe(5);
    expect(explicit.source).toBe('url');
  });

  it('validates repo migration history and rejects new duplicate timestamps or unguarded destructive DDL', () => {
    const repoMigrations = path.resolve(__dirname, '../../prisma/migrations');
    const res = validateMigrationsOnDisk(repoMigrations);
    expect(res.errors).toEqual([]);
    expect(res.frozenDuplicateTimestamps).toHaveLength(7);
    expect(res.migrationCount).toBeGreaterThanOrEqual(95);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'part9-mig-check-'));
    try {
      fs.cpSync(repoMigrations, tmpDir, { recursive: true });
      fs.mkdirSync(path.join(tmpDir, '20270209000000_dup_a'));
      fs.writeFileSync(path.join(tmpDir, '20270209000000_dup_a', 'migration.sql'), 'SELECT 1;');
      fs.mkdirSync(path.join(tmpDir, '20270209000000_dup_b'));
      fs.writeFileSync(
        path.join(tmpDir, '20270209000000_dup_b', 'migration.sql'),
        'ALTER TABLE "tasks" DROP COLUMN "title";',
      );
      const bad = validateMigrationsOnDisk(tmpDir);
      expect(bad.newDuplicateTimestamps).toHaveLength(1);
      expect(bad.unguardedDestructiveNewMigrations).toEqual(['20270209000000_dup_b']);
      expect(bad.errors.length).toBeGreaterThanOrEqual(2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    expect(
      filterUnexpectedSchemaDrift(
        '-- comment\nALTER TABLE "departments" DROP CONSTRAINT "fk_dept_parent_same_ws";\nCREATE TABLE "rogue" ("id" TEXT);',
      ),
    ).toEqual(['CREATE TABLE "rogue" ("id" TEXT);']);
  });

  it('separates liveness vs readiness, handles degraded Redis mode, and strips internal errors publicly', async () => {
    const prisma = { checkHealth: jest.fn() };
    const redis = { checkHealth: jest.fn() };
    const controller = new HealthController(prisma as any, redis as any);

    const live = controller.getLiveness();
    expect(live.status).toBe('alive');
    expect(prisma.checkHealth).not.toHaveBeenCalled();

    prisma.checkHealth.mockResolvedValue({ isHealthy: true, latencyMs: 4 });
    redis.checkHealth.mockResolvedValue({
      isHealthy: false,
      latencyMs: 1200,
      status: 'reconnecting',
      reconnectAttempts: 3,
      error: 'ECONNREFUSED secret-redis.internal:6379 password=abc',
    });

    const mkRes = () => {
      const json = jest.fn();
      const status = jest.fn().mockReturnValue({ json });
      return { res: { status } as unknown as Response, status, json };
    };

    // Strict mode (default REDIS_REQUIRED=true): 503 with zero secret/error leak
    delete process.env.REDIS_REQUIRED;
    const strict = mkRes();
    await controller.getReadiness(strict.res);
    expect(strict.status).toHaveBeenCalledWith(503);
    const strictBody = JSON.stringify(strict.json.mock.calls[0][0]);
    expect(strictBody).not.toContain('secret-redis.internal');
    expect(strictBody).not.toContain('password=abc');

    // Non-critical single-node degraded mode (REDIS_REQUIRED=false): 200 degraded so traffic & container stay up
    process.env.REDIS_REQUIRED = 'false';
    const degraded = mkRes();
    await controller.getReadiness(degraded.res);
    expect(degraded.status).toHaveBeenCalledWith(200);
    expect(degraded.json.mock.calls[0][0].data.status).toBe('degraded');
    expect(degraded.json.mock.calls[0][0].data.checks.redis.status).toBe('degraded');
  });

  it('resolves commitSha from DEPLOYED_COMMIT metadata file when env var is absent', () => {
    delete process.env.APP_COMMIT_SHA;
    delete process.env.GIT_COMMIT;
    delete process.env.DEPLOYED_COMMIT;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'part9-rel-'));
    const origCwd = process.cwd();
    try {
      fs.writeFileSync(path.join(tmpDir, 'DEPLOYED_COMMIT'), 'main deadbeef12345678\n');
      process.chdir(tmpDir);
      const rel = getReleaseMetadata();
      expect(rel.commitSha).toBe('deadbeef12345678');
    } finally {
      process.chdir(origCwd);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces token-owned atomic lock release & Redis telemetry', async () => {
    const server = new LockRespServer();
    const port = await server.start();
    const cfg = new ConfigService({
      redis: { host: '127.0.0.1', port, keyPrefix: 'p9:', db: 0 },
    });
    const redis = new RedisService(cfg);
    redis.onModuleInit();
    await new Promise<void>((res, rej) => {
      const start = Date.now();
      const iv = setInterval(() => {
        if (redis.isReady()) {
          clearInterval(iv);
          res();
        } else if (Date.now() - start > 3000) {
          clearInterval(iv);
          rej(new Error('Fake Redis did not become ready'));
        }
      }, 20);
    });

    try {
      const c1 = await redis.acquireLock('lock:job1', 'tok-1', 60);
      expect(c1.acquired).toBe(true);
      const c2 = await redis.acquireLock('lock:job1', 'tok-2', 60);
      expect(c2.acquired).toBe(false);
      // Stale worker with wrong token CANNOT delete active lock!
      expect(await redis.releaseLock('lock:job1', 'tok-stale')).toBe(false);
      expect(await redis.get('lock:job1')).toBe('tok-1');
      // Only owner can transition or release
      expect(await redis.replaceLockValue('lock:job1', 'tok-stale', 'done', 60)).toBe(false);
      expect(await redis.replaceLockValue('lock:job1', 'tok-1', 'done', 60)).toBe(true);
      expect(await redis.releaseLock('lock:job1', 'done')).toBe(true);
      expect(await redis.get('lock:job1')).toBeNull();

      const tele = await redis.getTelemetry();
      expect(tele.status).toBe('HEALTHY');
      expect(tele.usedMemoryBytes).toBe(2048000);
      expect(tele.maxmemoryPolicy).toBe('volatile-lru');
      expect(tele.hitRatePercent).toBe(80);
    } finally {
      await redis.onModuleDestroy();
      await server.stop();
    }
  });

  it('WhatsAppAssistantReplyService prevents a slow/wrong caller from releasing or overwriting another claim', async () => {
    const store = new Map<string, string>();
    const mockRedis: Partial<RedisService> = {
      isReady: () => true,
      acquireLock: jest.fn(async (k: string, val: string) => {
        if (store.has(k)) return { acquired: false, existingValue: store.get(k), redisAvailable: true };
        store.set(k, val);
        return { acquired: true, redisAvailable: true };
      }),
      releaseLock: jest.fn(async (k: string, token: string) => {
        if (store.get(k) !== token) return false;
        store.delete(k);
        return true;
      }),
      replaceLockValue: jest.fn(async (k: string, expected: string, nextVal: string) => {
        if (store.get(k) !== expected) return false;
        store.set(k, nextVal);
        return true;
      }),
    };
    const svc = new WhatsAppAssistantReplyService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      mockRedis as RedisService,
    );
    const acq = await (svc as any).acquireReplyClaim('key-1');
    expect(acq.duplicate).toBe(false);
    // Simulate Worker B taking over after TTL expiry
    const rawKey = Array.from(store.keys())[0];
    store.set(rawKey, JSON.stringify({ status: 'IN_FLIGHT', claimToken: 'worker-b-token' }));
    // Worker A tries to release -> blocked because stored token differs
    await (svc as any).releaseReplyClaim('key-1', acq.claimToken);
    expect(store.get(rawKey)).toContain('worker-b-token');
  });

  it('CentralWalletService.reconcile batches wallet & hold ledger lookups instead of N+1 loops', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      { walletId: 'w1', direction: 'CREDIT', _sum: { amountMinor: 500 } },
      { walletId: 'w1', direction: 'DEBIT', _sum: { amountMinor: 200 } },
    ]);
    const txFindMany = jest.fn().mockResolvedValue([
      { reference: 'hold:h1:capture', direction: 'DEBIT', amountMinor: 100 },
    ]);
    const mockPrisma: any = {
      wallet: { findMany: jest.fn().mockResolvedValue([{ id: 'w1', workspaceId: 'ws1', balanceMinor: 300 }, { id: 'w2', workspaceId: 'ws1', balanceMinor: 0 }]) },
      walletTransaction: { groupBy, findMany: txFindMany },
      walletHold: {
        findMany: jest.fn().mockResolvedValue([
          { workspaceId: 'ws1', reference: 'h1', status: 'COMMITTED', amountMinor: 100, committedMinor: 100, refundedMinor: 0, metadata: {} },
          { workspaceId: 'ws1', reference: 'h2', status: 'COMMITTED', amountMinor: 50, committedMinor: 50, refundedMinor: 0, metadata: {} },
        ]),
      },
    };
    const svc = new CentralWalletService(mockPrisma, {} as any, {} as any);
    const issues = await svc.reconcile('ws1');
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(txFindMany).toHaveBeenCalledTimes(1);
    expect(issues.some((i) => i.reference === 'h2' && i.kind === 'HOLD_DEBIT_MISMATCH')).toBe(true);
  });

  it('AutomationRuntimeService batches rule versions and uses isArchived=false in sweepDueDates', async () => {
    const taskFindMany = jest.fn().mockResolvedValue([]);
    const versionFindMany = jest.fn().mockResolvedValue([
      {
        id: 'ver-1',
        definition: { trigger: { config: { dueSoonHours: 12 } }, conditions: [], actions: [] },
      },
    ]);
    const mockPrisma: any = {
      automationRule: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'r1', workspaceId: 'ws1', name: 'Overdue', status: 'ACTIVE', ownerId: 'u1', publishedVersionId: 'ver-1', triggerKey: 'task.overdue' },
          { id: 'r2', workspaceId: 'ws1', name: 'DueSoon', status: 'ACTIVE', ownerId: 'u1', publishedVersionId: 'ver-1', triggerKey: 'task.due_soon' },
        ]),
      },
      automationRuleVersion: { findMany: versionFindMany, findUnique: jest.fn() },
      task: { findMany: taskFindMany },
    };
    const svc = new AutomationRuntimeService(mockPrisma, {} as any, {} as any, {} as any, {} as any, {} as any);
    await svc.sweepDueDates();
    expect(versionFindMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.automationRuleVersion.findUnique).not.toHaveBeenCalled();
    expect(taskFindMany.mock.calls[0][0].where).toMatchObject({ isArchived: false, deletedAt: null });
  });

  it('never marks backups verifiedRecoverable until a fresh passing isolated restore drill exists', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    const base: BackupStatus = {
      lastSuccess: {
        kind: 'db',
        status: 'SUCCESS',
        startedAt: '2026-12-18T02:30:00Z',
        finishedAt: '2026-12-18T02:35:00Z',
      },
      recentRuns: [],
    };
    const noDrill = assessBackupHealth(base, now);
    expect(noDrill.state).toBe('OK');
    expect(noDrill.verifiedRecoverable).toBe(false);
    expect(noDrill.drillFreshness).toBe('NOT_RUN');

    const failedDrill = assessBackupHealth(
      { ...base, lastRestoreDrill: { status: 'FAILED', at: '2026-12-18T04:00:00Z', detail: 'checksum fail' } },
      now,
    );
    expect(failedDrill.verifiedRecoverable).toBe(false);
    expect(failedDrill.drillFreshness).toBe('FAILED');

    const verified = assessBackupHealth(
      { ...base, lastRestoreDrill: { status: 'PASSED', at: '2026-12-10T04:00:00Z', detail: 'verified' } },
      now,
    );
    expect(verified.verifiedRecoverable).toBe(true);
    expect(verified.drillFreshness).toBe('VERIFIED');
    expect(verified.rpoTargetHours).toBe(24);
    expect(verified.rtoTargetMinutes).toBe(45);
  });

  it('validates deploy-backend.sh bash syntax and simulates safe vs destructive migration rollback logic', () => {
    const scriptPath = path.resolve(__dirname, '../../../infrastructure/deploy/deploy-backend.sh');
    execFileSync('bash', ['-n', scriptPath]);

    // Extract scan_destructive_migrations & compute_new_migrations cleanly and verify behavior on scratch dirs
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'part9-deploy-sim-'));
    try {
      fs.mkdirSync(path.join(tmpDir, 'backend/prisma/migrations/20270205000000_safe'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'backend/prisma/migrations/20270205000000_safe/migration.sql'),
        'CREATE INDEX "x" ON "tasks"("id");\n',
      );
      fs.mkdirSync(path.join(tmpDir, 'backend/prisma/migrations/20270206000000_destructive'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'backend/prisma/migrations/20270206000000_destructive/migration.sql'),
        'ALTER TABLE "tasks" DROP COLUMN "legacy";\n',
      );
      const scriptSrc = fs.readFileSync(scriptPath, 'utf8');
      const fnMatch = scriptSrc.match(
        /scan_destructive_migrations\(\) \{[\s\S]*?\n\}\n\ncompute_new_migrations\(\) \{[\s\S]*?\n\}/,
      );
      expect(fnMatch).toBeTruthy();
      const out = execFileSync(
        'bash',
        [
          '-c',
          `cd "${tmpDir}" && ${fnMatch![0]}
NEW_M="$(compute_new_migrations "20270204000000_old" $'20270204000000_old\\n20270205000000_safe\\n20270206000000_destructive')"
DEST="$(scan_destructive_migrations "$NEW_M")"
printf 'NEW=%s|DEST=%s' "$(echo "$NEW_M" | tr '\\n' ',')" "$(echo "$DEST" | tr '\\n' ',')"
`,
        ],
        { encoding: 'utf8' },
      );
      expect(out).toBe('NEW=20270205000000_safe,20270206000000_destructive,|DEST=20270206000000_destructive,');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('OperationsService.health exposes honest states, zero secrets, and audits recoverStaleClaims', async () => {
    const auditLog = jest.fn().mockResolvedValue(undefined);
    const mockPrisma: any = {
      collectTelemetry: jest.fn().mockResolvedValue({
        status: 'DEGRADED',
        latencyMs: 12,
        sizeBytes: 102400,
        maxConnections: 100,
        activeConnections: 10,
        idleConnections: 75,
        idleInTransactionConnections: 0,
        waitingConnections: 0,
        utilizationPercent: 85.0,
        cacheHitRatio: 99.4,
        deadTuples: 120,
        slowQueryMonitorState: 'UNAVAILABLE',
        slowQueries: [],
        poolConfig: { connectionLimit: 12, poolTimeoutSeconds: 10, connectTimeoutSeconds: 10, statementTimeoutMs: null, source: 'env_default' },
      }),
      outboxEvent: { groupBy: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(2), updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      messageDelivery: { groupBy: jest.fn().mockResolvedValue([]) },
      paymentEvent: { groupBy: jest.fn().mockResolvedValue([]) },
      taskReminder: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      reportScheduleDelivery: { groupBy: jest.fn().mockResolvedValue([]) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      notificationEscalationState: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      notificationDelivery: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      automationRun: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      notificationSchedule: { count: jest.fn().mockResolvedValue(1), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      taskAttachment: { aggregate: jest.fn().mockResolvedValue({ _sum: { sizeBytes: 4096 } }) },
      projectAttachment: { aggregate: jest.fn().mockResolvedValue({ _sum: { sizeBytes: 2048 } }) },
    };
    const mockRedis: any = {
      getTelemetry: jest.fn().mockResolvedValue({
        status: 'HEALTHY',
        connectionState: 'ready',
        reconnectAttempts: 0,
        latencyMs: 2,
        usedMemoryBytes: 1024,
        maxMemoryBytes: 268435456,
        maxmemoryPolicy: 'volatile-lru',
        evictedKeys: 0,
        connectedClients: 3,
        keyspaceHits: 10,
        keyspaceMisses: 2,
        hitRatePercent: 83.3,
        lastError: null,
      }),
    };
    const ops = new OperationsService(
      mockPrisma,
      mockRedis,
      { log: auditLog } as any,
      {} as any,
      { providers: () => [] } as any,
      { isOtpDeliveryConfigured: () => false } as any,
      { isConfigured: () => false } as any,
    );
    process.env.DATABASE_URL = 'postgresql://supersecret:password123@pg.internal:5432/prod';
    const health = await ops.health();
    expect(health.status).toBe('DEGRADED');
    expect(health.database.utilizationPercent).toBe(85);
    expect(health.alerts.some((a: any) => a.code === 'DATABASE_DEGRADED')).toBe(true);
    expect(health.alerts.some((a: any) => a.code === 'STALE_WORKER_CLAIMS')).toBe(true);
    expect(JSON.stringify(health)).not.toContain('password123');

    const rec = await ops.recoverStaleClaims({ userId: 'adm-1', label: 'Owner' } as any, 'Stuck worker cleanup');
    expect(rec.total).toBe(3);
    expect(auditLog).toHaveBeenCalledTimes(1);
    expect(auditLog.mock.calls[0][1].action).toBe('health.stale_claims_recovered');
  });
});
