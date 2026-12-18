import * as net from 'node:net';
import { ConfigService } from '@nestjs/config';
import { RedisService, computeRedisRetryDelay } from '../../src/core/cache/redis.service';

interface FakeRedisOptions {
  stallAfterReady?: boolean;
}

class FakeRespServer {
  private server: net.Server;
  private sockets = new Set<net.Socket>();
  private kv = new Map<string, string>();
  private stallAfterReady = false;
  public commandLog: string[] = [];

  constructor(
    private readonly port: number,
    options: FakeRedisOptions = {},
  ) {
    this.stallAfterReady = Boolean(options.stallAfterReady);
    this.server = net.createServer((socket) => this.handleSocket(socket));
  }

  async start(): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '127.0.0.1', () => {
        this.server.off('error', reject);
        resolve();
      });
    });
    const addr = this.server.address() as net.AddressInfo;
    return addr.port;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    this.sockets.clear();
    if (!this.server.listening) return;
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  setStallAfterReady(enabled: boolean) {
    this.stallAfterReady = enabled;
  }

  private handleSocket(socket: net.Socket) {
    this.sockets.add(socket);
    let buffer = '';
    let readySent = false;

    socket.on('close', () => {
      this.sockets.delete(socket);
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (buffer.length > 0) {
        const parsed = this.tryParseRespCommand(buffer);
        if (!parsed) break;
        buffer = parsed.rest;
        const args = parsed.args;
        if (args.length === 0) continue;

        const cmd = args[0].toUpperCase();
        this.commandLog.push(cmd);

        if (this.stallAfterReady && readySent && cmd === 'PING') {
          continue;
        }

        if (cmd === 'PING') {
          socket.write('+PONG\r\n');
        } else if (cmd === 'INFO') {
          readySent = true;
          const info = '# Server\r\nredis_version:7.2.0\r\n# Persistence\r\nloading:0\r\n';
          socket.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`);
        } else if (cmd === 'CLIENT' || cmd === 'SELECT' || cmd === 'HELLO') {
          if (cmd === 'HELLO') {
            socket.write('-ERR unknown command\r\n');
          } else {
            socket.write('+OK\r\n');
          }
        } else if (cmd === 'QUIT') {
          socket.write('+OK\r\n');
          socket.end();
        } else if (cmd === 'SET') {
          this.kv.set(args[1], args[2] ?? '');
          socket.write('+OK\r\n');
        } else if (cmd === 'GET') {
          const val = this.kv.get(args[1]);
          if (val === undefined) {
            socket.write('$-1\r\n');
          } else {
            socket.write(`$${Buffer.byteLength(val)}\r\n${val}\r\n`);
          }
        } else if (cmd === 'DEL') {
          let removed = 0;
          for (const k of args.slice(1)) {
            if (this.kv.delete(k)) removed += 1;
          }
          socket.write(`:${removed}\r\n`);
        } else {
          socket.write('+OK\r\n');
        }
      }
    });
  }

  private tryParseRespCommand(input: string): { args: string[]; rest: string } | null {
    if (!input.startsWith('*')) {
      const nl = input.indexOf('\r\n');
      if (nl === -1) return null;
      const line = input.slice(0, nl).trim();
      return {
        args: line ? line.split(/\s+/) : [],
        rest: input.slice(nl + 2),
      };
    }

    const firstBreak = input.indexOf('\r\n');
    if (firstBreak === -1) return null;
    const count = parseInt(input.slice(1, firstBreak), 10);
    if (!Number.isFinite(count) || count < 0) return null;

    let offset = firstBreak + 2;
    const args: string[] = [];
    for (let i = 0; i < count; i++) {
      if (offset >= input.length || input[offset] !== '$') return null;
      const lenBreak = input.indexOf('\r\n', offset);
      if (lenBreak === -1) return null;
      const byteLen = parseInt(input.slice(offset + 1, lenBreak), 10);
      if (!Number.isFinite(byteLen) || byteLen < 0) return null;
      const valStart = lenBreak + 2;
      const valEnd = valStart + byteLen;
      if (input.length < valEnd + 2) return null;
      args.push(input.slice(valStart, valEnd));
      offset = valEnd + 2;
    }

    return { args, rest: input.slice(offset) };
  }
}

async function allocateFreePort(): Promise<number> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', () => resolve()));
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

async function waitForCondition(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
  stepMs = 25,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

function makeConfigService(overrides: Record<string, unknown> = {}): ConfigService {
  const defaults: Record<string, unknown> = {
    'redis.host': '127.0.0.1',
    'redis.port': 6379,
    'redis.password': undefined,
    'redis.db': 0,
    'redis.keyPrefix': 'test:',
    'redis.retryBaseDelayMs': 50,
    'redis.retryMaxDelayMs': 250,
    'redis.connectTimeoutMs': 1000,
    'redis.commandTimeoutMs': 1000,
    'redis.healthTimeoutMs': 500,
    ...overrides,
  };
  return {
    get: <T = unknown>(key: string, fallback?: T): T =>
      key in defaults ? (defaults[key] as T) : (fallback as T),
  } as unknown as ConfigService;
}

describe('computeRedisRetryDelay', () => {
  it('uses capped exponential backoff with jitter and never disconnects permanently unless shutting down', () => {
    const min1 = computeRedisRetryDelay(1, {
      baseDelayMs: 200,
      maxDelayMs: 30_000,
      random: () => 0,
    });
    const max1 = computeRedisRetryDelay(1, {
      baseDelayMs: 200,
      maxDelayMs: 30_000,
      random: () => 1,
    });
    expect(min1).toBe(100);
    expect(max1).toBe(200);

    const attempt4 = computeRedisRetryDelay(4, {
      baseDelayMs: 200,
      maxDelayMs: 30_000,
      random: () => 1,
    });
    expect(attempt4).toBe(1600);

    // Explicitly prove attempts > 3 keep reconnecting (old bug killed Redis forever at attempt 4)
    for (const attempt of [4, 5, 10, 25, 100, 1000]) {
      const delay = computeRedisRetryDelay(attempt, {
        baseDelayMs: 200,
        maxDelayMs: 30_000,
        random: () => 0.5,
      });
      expect(delay).not.toBeNull();
      expect(delay!).toBeGreaterThanOrEqual(100);
      expect(delay!).toBeLessThanOrEqual(30_000);
    }

    const capped = computeRedisRetryDelay(50, {
      baseDelayMs: 200,
      maxDelayMs: 10_000,
      random: () => 1,
    });
    expect(capped).toBe(10_000);

    expect(computeRedisRetryDelay(1, { isShuttingDown: true })).toBeNull();
  });
});

describe('RedisService resilience & recovery', () => {
  let service: RedisService | undefined;
  let server: FakeRespServer | undefined;

  afterEach(async () => {
    await service?.onModuleDestroy();
    service = undefined;
    await server?.stop();
    server = undefined;
  });

  it('recovers cleanly when Redis starts unavailable, serves commands once ready, and survives >3 reconnect failures', async () => {
    const port = await allocateFreePort();
    service = new RedisService(
      makeConfigService({
        'redis.port': port,
        'redis.retryBaseDelayMs': 50,
        'redis.retryMaxDelayMs': 100,
      }),
    );

    service.onModuleInit();

    // While Redis is completely offline, checks and cache helpers fail fast without hanging
    expect(service.isReady()).toBe(false);
    const offlineHealth = await service.checkHealth();
    expect(offlineHealth.isHealthy).toBe(false);
    expect(await service.get('k1')).toBeNull();
    expect(await service.set('k1', 'v1', 60)).toBe(false);

    // Wait past >3 reconnect attempts while offline to confirm backoff never permanently abandons reconnection
    await waitForCondition(() => service!.getStatus().reconnectAttempts >= 4, 4000, 25);
    expect(service.getStatus().ready).toBe(false);

    // Bring Redis online -> service recovers automatically without restart
    server = new FakeRespServer(port);
    await server.start();

    await waitForCondition(() => service!.isReady(), 5000, 25);
    const recoveredHealth = await service.checkHealth();
    expect(recoveredHealth.isHealthy).toBe(true);
    expect(recoveredHealth.status).toBe('ready');
    expect(typeof recoveredHealth.latencyMs).toBe('number');

    expect(await service.set('alpha', 'beta', 30)).toBe(true);
    expect(await service.get('alpha')).toBe('beta');
    expect(await service.del('alpha')).toBe(true);
    expect(await service.get('alpha')).toBeNull();

    // Simulate sudden mid-flight Redis crash + >3 failed reconnect cycles + second recovery
    await server.stop();
    await waitForCondition(() => !service!.isReady(), 3000, 20);

    const midOutageHealth = await service.checkHealth();
    expect(midOutageHealth.isHealthy).toBe(false);

    await waitForCondition(() => service!.getStatus().reconnectAttempts >= 4, 4000, 25);

    server = new FakeRespServer(port);
    await server.start();
    await waitForCondition(() => service!.isReady(), 5000, 25);

    const secondRecovery = await service.checkHealth();
    expect(secondRecovery.isHealthy).toBe(true);
    expect(await service.set('recovered', 'yes')).toBe(true);
    expect(await service.get('recovered')).toBe('yes');
  });

  it('bounds checkHealth timeout when an active Redis socket stalls and shuts down gracefully', async () => {
    server = new FakeRespServer(0);
    const port = await server.start();
    service = new RedisService(
      makeConfigService({
        'redis.port': port,
        'redis.commandTimeoutMs': 2000,
        'redis.healthTimeoutMs': 120,
      }),
    );

    service.onModuleInit();
    await waitForCondition(() => service!.isReady(), 4000, 20);

    // Stall PING responses from server
    server.setStallAfterReady(true);
    const started = Date.now();
    const stalled = await service.checkHealth(100);
    const elapsed = Date.now() - started;

    expect(stalled.isHealthy).toBe(false);
    expect(stalled.error).toMatch(/timed out/i);
    expect(elapsed).toBeLessThan(1000);

    // Graceful shutdown must complete promptly and mark health unhealthy
    await service.onModuleDestroy();
    expect(service.isReady()).toBe(false);
    const afterShutdown = await service.checkHealth();
    expect(afterShutdown.isHealthy).toBe(false);
    expect(afterShutdown.error).toMatch(/shutting down/i);
  });
});
