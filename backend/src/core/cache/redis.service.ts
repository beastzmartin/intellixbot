import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

const ATOMIC_WINDOW_INCR_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if current == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

const ATOMIC_LOCK_RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const ATOMIC_LOCK_REPLACE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3]))
  return 1
end
return 0
`;

export interface RedisTelemetrySnapshot {
  status: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'UNKNOWN';
  connectionState: string;
  reconnectAttempts: number;
  latencyMs: number | null;
  usedMemoryBytes: number | null;
  maxMemoryBytes: number | null;
  maxmemoryPolicy: string | null;
  evictedKeys: number | null;
  connectedClients: number | null;
  keyspaceHits: number | null;
  keyspaceMisses: number | null;
  hitRatePercent: number | null;
  lastError: string | null;
}

export interface RedisRetryOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  random?: () => number;
  isShuttingDown?: boolean;
}

export interface RedisHealthResult {
  isHealthy: boolean;
  latencyMs?: number;
  status?: string;
  reconnectAttempts?: number;
  lastError?: string;
  error?: string;
}

export interface RedisStatusSnapshot {
  ready: boolean;
  status: string;
  reconnectAttempts: number;
  lastConnectedAt?: string;
  lastError?: string;
}

export function computeRedisRetryDelay(
  attempt: number,
  options: RedisRetryOptions = {},
): number | null {
  if (options.isShuttingDown) {
    return null;
  }

  const rawBase = Number.isFinite(options.baseDelayMs) ? Number(options.baseDelayMs) : 200;
  const baseDelayMs = Math.max(50, rawBase);
  const rawMax = Number.isFinite(options.maxDelayMs) ? Number(options.maxDelayMs) : 30_000;
  const maxDelayMs = Math.max(baseDelayMs, rawMax);

  const safeAttempt = Math.max(1, Math.floor(attempt));
  const exponent = Math.min(30, safeAttempt - 1);
  const exponentialDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, exponent));

  const randomFn = options.random ?? Math.random;
  const factor = Math.min(1, Math.max(0, randomFn()));
  // Equal jitter [exponentialDelay * 0.5, exponentialDelay] prevents busy-spin and retry storms.
  const delay = Math.round(exponentialDelay * 0.5 + factor * exponentialDelay * 0.5);
  return Math.max(1, Math.min(maxDelayMs, delay));
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client!: Redis;
  private isConnected = false;
  private isShuttingDown = false;
  private reconnectAttempts = 0;
  private healthTimeoutMs = 1500;
  private lastErrorMessage?: string;
  private lastLoggedErrorKey = '';
  private lastErrorLogAt = 0;
  private lastConnectedAt?: string;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit() {
    this.isShuttingDown = false;
    this.isConnected = false;
    this.reconnectAttempts = 0;

    const host = this.configService.get<string>('redis.host', 'localhost');
    const port = this.configService.get<number>('redis.port', 6379);
    const password = this.configService.get<string>('redis.password');
    const db = this.configService.get<number>('redis.db', 0);
    const keyPrefix = this.configService.get<string>('redis.keyPrefix', 'atmp:');
    const baseDelayMs = this.configService.get<number>('redis.retryBaseDelayMs', 200);
    const maxDelayMs = this.configService.get<number>('redis.retryMaxDelayMs', 30_000);
    const connectTimeout = Math.max(
      500,
      this.configService.get<number>('redis.connectTimeoutMs', 5000),
    );
    const commandTimeout = Math.max(
      250,
      this.configService.get<number>('redis.commandTimeoutMs', 3000),
    );
    this.healthTimeoutMs = Math.max(
      200,
      this.configService.get<number>('redis.healthTimeoutMs', 1500),
    );

    this.client = new Redis({
      host,
      port,
      password: password || undefined,
      db,
      keyPrefix,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout,
      commandTimeout,
      enableOfflineQueue: false,
      retryStrategy: (times) =>
        computeRedisRetryDelay(times, {
          baseDelayMs,
          maxDelayMs,
          isShuttingDown: this.isShuttingDown,
        }),
    });

    this.client.on('connect', () => {
      this.logger.log(JSON.stringify({ event: 'redis_connecting', host, port, db }));
    });

    this.client.on('ready', () => {
      const recovered = this.reconnectAttempts > 0;
      this.isConnected = true;
      this.reconnectAttempts = 0;
      this.lastErrorMessage = undefined;
      this.lastLoggedErrorKey = '';
      this.lastConnectedAt = new Date().toISOString();
      this.logger.log(
        JSON.stringify({
          event: recovered ? 'redis_recovered' : 'redis_ready',
          host,
          port,
          db,
        }),
      );
    });

    this.client.on('reconnecting', (delayMs: number) => {
      this.isConnected = false;
      this.reconnectAttempts += 1;
      if (this.reconnectAttempts <= 3 || this.reconnectAttempts % 5 === 0) {
        this.logger.warn(
          JSON.stringify({
            event: 'redis_reconnecting',
            host,
            port,
            db,
            attempt: this.reconnectAttempts,
            nextDelayMs: delayMs,
          }),
        );
      }
    });

    this.client.on('close', () => {
      const wasReady = this.isConnected;
      this.isConnected = false;
      if (wasReady && !this.isShuttingDown) {
        this.logger.warn(JSON.stringify({ event: 'redis_connection_closed', host, port, db }));
      }
    });

    this.client.on('end', () => {
      this.isConnected = false;
      this.logger.warn(
        JSON.stringify({
          event: 'redis_connection_ended',
          host,
          port,
          db,
          shuttingDown: this.isShuttingDown,
        }),
      );
    });

    this.client.on('error', (err) => {
      this.isConnected = false;
      const message = err?.message || 'Unknown Redis error';
      this.lastErrorMessage = message;
      const now = Date.now();
      if (message !== this.lastLoggedErrorKey || now - this.lastErrorLogAt >= 30_000) {
        this.lastLoggedErrorKey = message;
        this.lastErrorLogAt = now;
        this.logger.warn(
          JSON.stringify({
            event: 'redis_error',
            host,
            port,
            db,
            attempt: this.reconnectAttempts,
            message,
          }),
        );
      }
    });

    // Attempt non-blocking connection; retryStrategy handles recovery if Redis is unavailable at boot.
    this.client.connect().catch((err) => {
      this.logger.warn(
        JSON.stringify({
          event: 'redis_initial_connect_deferred',
          host,
          port,
          db,
          message: err?.message || 'Deferred initial connection',
        }),
      );
    });
  }

  async onModuleDestroy() {
    this.isShuttingDown = true;
    this.isConnected = false;

    if (!this.client) {
      return;
    }

    try {
      const status = this.client.status;
      if (status === 'ready' || status === 'connect' || status === 'connecting') {
        await withTimeout(this.client.quit(), 2000, 'Redis graceful quit timed out');
      }
    } catch {
      // Force socket teardown below if quit fails or times out during outage.
    } finally {
      try {
        this.client.disconnect();
      } catch {
        // Ignore teardown errors on already-closed sockets.
      }
      this.logger.log(JSON.stringify({ event: 'redis_client_closed' }));
    }
  }

  getClient(): Redis {
    return this.client;
  }

  isReady(): boolean {
    if (this.isShuttingDown || !this.isConnected || !this.client) {
      return false;
    }
    const status = this.client.status;
    return !status || status === 'ready';
  }

  getStatus(): RedisStatusSnapshot {
    return {
      ready: this.isReady(),
      status: this.client?.status ?? 'uninitialized',
      reconnectAttempts: this.reconnectAttempts,
      ...(this.lastConnectedAt ? { lastConnectedAt: this.lastConnectedAt } : {}),
      ...(this.lastErrorMessage ? { lastError: this.lastErrorMessage } : {}),
    };
  }

  async checkHealth(timeoutMs = this.healthTimeoutMs): Promise<RedisHealthResult> {
    if (!this.client || this.isShuttingDown) {
      return {
        isHealthy: false,
        status: this.client?.status ?? 'uninitialized',
        reconnectAttempts: this.reconnectAttempts,
        ...(this.lastErrorMessage ? { lastError: this.lastErrorMessage } : {}),
        error: 'Redis client shutting down',
      };
    }

    const status = this.client.status;
    if (status && status !== 'ready') {
      return {
        isHealthy: false,
        status,
        reconnectAttempts: this.reconnectAttempts,
        ...(this.lastErrorMessage ? { lastError: this.lastErrorMessage } : {}),
        error: this.lastErrorMessage
          ? `Redis not ready (${status}): ${this.lastErrorMessage}`
          : `Redis not ready (status: ${status})`,
      };
    }

    const start = Date.now();
    try {
      const response = await withTimeout(
        this.client.ping(),
        timeoutMs,
        `Redis ping timed out after ${timeoutMs}ms`,
      );
      const latencyMs = Date.now() - start;
      if (response === 'PONG') {
        return {
          isHealthy: true,
          latencyMs,
          status: this.client.status,
          reconnectAttempts: this.reconnectAttempts,
        };
      }
      return {
        isHealthy: false,
        latencyMs,
        status: this.client.status,
        reconnectAttempts: this.reconnectAttempts,
        error: `Unexpected ping response: ${response}`,
      };
    } catch (error) {
      return {
        isHealthy: false,
        latencyMs: Date.now() - start,
        status: this.client.status,
        reconnectAttempts: this.reconnectAttempts,
        ...(this.lastErrorMessage ? { lastError: this.lastErrorMessage } : {}),
        error: (error as Error).message,
      };
    }
  }

  /**
   * Atomically increments a fixed-window counter in Redis with millisecond TTL in a single Lua call,
   * ensuring crash recovery (no TTL-less orphaned lockout keys). Returns null when Redis is offline.
   */
  async incrementWindow(
    key: string,
    ttlMs: number,
  ): Promise<{ totalHits: number; ttlSeconds: number } | null> {
    if (!this.isReady() || ttlMs <= 0) {
      return null;
    }
    const safeTtlMs = Math.max(1000, Math.floor(ttlMs));
    try {
      const client: any = this.client;
      if (typeof client.eval === 'function') {
        const res = await client.eval(ATOMIC_WINDOW_INCR_SCRIPT, 1, key, String(safeTtlMs));
        if (Array.isArray(res) && res.length >= 2) {
          const totalHits = Math.max(1, Number(res[0]) || 1);
          const pttlMs = Math.max(1000, Number(res[1]) || safeTtlMs);
          return { totalHits, ttlSeconds: Math.max(1, Math.ceil(pttlMs / 1000)) };
        }
      }
      if (typeof client.multi === 'function') {
        const res = await client.multi().incr(key).pttl(key).exec();
        const totalHits = Math.max(1, Number(res?.[0]?.[1]) || 1);
        let pttlMs = Number(res?.[1]?.[1] ?? -1);
        if (totalHits === 1 || pttlMs < 0) {
          await client.pexpire(key, safeTtlMs);
          pttlMs = safeTtlMs;
        }
        return { totalHits, ttlSeconds: Math.max(1, Math.ceil(pttlMs / 1000)) };
      }
      return null;
    } catch {
      return null;
    }
  }

  async get(key: string): Promise<string | null> {
    if (!this.isReady()) {
      return null;
    }
    try {
      return await this.client.get(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<boolean> {
    if (!this.isReady()) {
      return false;
    }
    try {
      if (ttlSeconds && ttlSeconds > 0) {
        await this.client.set(key, value, 'EX', Math.ceil(ttlSeconds));
      } else {
        await this.client.set(key, value);
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Stores disposable cache payloads with mandatory bounded expiration (capped at 24 hours). */
  async setCache(key: string, value: string, ttlSeconds = 60): Promise<boolean> {
    const safeTtl = Math.max(1, Math.min(86_400, Math.floor(ttlSeconds)));
    return this.set(key, value, safeTtl);
  }

  /** Atomically acquires a lock key with token ownership and bounded TTL. */
  async acquireLock(
    key: string,
    token: string,
    ttlSeconds: number,
  ): Promise<{ acquired: boolean; existingValue?: string | null; redisAvailable: boolean }> {
    if (!this.isReady()) {
      return { acquired: false, redisAvailable: false };
    }
    const safeTtl = Math.max(1, Math.ceil(ttlSeconds));
    try {
      const res = await this.client.set(key, token, 'EX', safeTtl, 'NX');
      if (res === 'OK') {
        return { acquired: true, redisAvailable: true };
      }
      const existingValue = await this.client.get(key).catch(() => null);
      return { acquired: false, existingValue, redisAvailable: true };
    } catch {
      return { acquired: false, redisAvailable: false };
    }
  }

  /** Releases a distributed lock ONLY when the stored value matches the expected owner token. */
  async releaseLock(key: string, expectedToken: string): Promise<boolean> {
    if (!this.isReady()) {
      return false;
    }
    try {
      const client: any = this.client;
      if (typeof client.eval === 'function') {
        const res = await client.eval(ATOMIC_LOCK_RELEASE_SCRIPT, 1, key, expectedToken);
        return Number(res) === 1;
      }
      const current = await this.client.get(key);
      if (current === expectedToken) {
        await this.client.del(key);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  /** Atomically transitions an owned lock/claim value only if it still holds the expected value. */
  async replaceLockValue(
    key: string,
    expectedValue: string,
    nextValue: string,
    ttlSeconds: number,
  ): Promise<boolean> {
    if (!this.isReady()) {
      return false;
    }
    const safeTtl = Math.max(1, Math.ceil(ttlSeconds));
    try {
      const client: any = this.client;
      if (typeof client.eval === 'function') {
        const res = await client.eval(
          ATOMIC_LOCK_REPLACE_SCRIPT,
          1,
          key,
          expectedValue,
          nextValue,
          String(safeTtl),
        );
        return Number(res) === 1;
      }
      const current = await this.client.get(key);
      if (current === expectedValue) {
        await this.client.set(key, nextValue, 'EX', safeTtl);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  /** Atomically increments an integer epoch/counter key and ensures it carries a TTL. */
  async incrWithTtl(key: string, ttlSeconds: number): Promise<number | null> {
    const safeTtlMs = Math.max(1000, Math.floor(ttlSeconds * 1000));
    const windowRes = await this.incrementWindow(key, safeTtlMs);
    if (windowRes) return windowRes.totalHits;
    if (!this.isReady()) return null;
    try {
      const next = await this.client.incr(key);
      await this.client.expire(key, Math.max(1, Math.ceil(ttlSeconds))).catch(() => 0);
      return next;
    } catch {
      return null;
    }
  }

  async del(key: string): Promise<boolean> {
    if (!this.isReady()) {
      return false;
    }
    try {
      await this.client.del(key);
      return true;
    } catch {
      return false;
    }
  }

  /** Reads bounded Redis memory, eviction, client, and hit-rate metrics for Super Admin monitoring. */
  async getTelemetry(timeoutMs = this.healthTimeoutMs): Promise<RedisTelemetrySnapshot> {
    const health = await this.checkHealth(timeoutMs);
    if (!health.isHealthy) {
      return {
        status: health.status === 'reconnecting' || health.status === 'connecting' ? 'DEGRADED' : 'UNAVAILABLE',
        connectionState: health.status || 'disconnected',
        reconnectAttempts: health.reconnectAttempts ?? this.reconnectAttempts,
        latencyMs: health.latencyMs ?? null,
        usedMemoryBytes: null,
        maxMemoryBytes: null,
        maxmemoryPolicy: null,
        evictedKeys: null,
        connectedClients: null,
        keyspaceHits: null,
        keyspaceMisses: null,
        hitRatePercent: null,
        lastError: health.error || this.lastErrorMessage || null,
      };
    }

    const parseInfoNum = (raw: string, field: string): number | null => {
      const m = new RegExp(`^${field}:(\\d+)`, 'm').exec(raw);
      return m ? Number(m[1]) : null;
    };
    const parseInfoStr = (raw: string, field: string): string | null => {
      const m = new RegExp(`^${field}:([^\\r\\n]+)`, 'm').exec(raw);
      return m ? m[1].trim() : null;
    };

    try {
      const client: any = this.client;
      const [memoryInfo, statsInfo, clientsInfo, policyCfg] = await Promise.all([
        typeof client.info === 'function'
          ? withTimeout<string>(client.info('memory'), timeoutMs, 'Redis INFO memory timed out').catch(() => '')
          : Promise.resolve(''),
        typeof client.info === 'function'
          ? withTimeout<string>(client.info('stats'), timeoutMs, 'Redis INFO stats timed out').catch(() => '')
          : Promise.resolve(''),
        typeof client.info === 'function'
          ? withTimeout<string>(client.info('clients'), timeoutMs, 'Redis INFO clients timed out').catch(() => '')
          : Promise.resolve(''),
        typeof client.config === 'function'
          ? withTimeout<string[]>(client.config('GET', 'maxmemory-policy'), timeoutMs, 'Redis CONFIG timed out').catch(() => [])
          : Promise.resolve([]),
      ]);

      const usedMemoryBytes = parseInfoNum(memoryInfo, 'used_memory');
      const maxMemoryBytes = parseInfoNum(memoryInfo, 'maxmemory');
      const maxmemoryPolicy =
        (Array.isArray(policyCfg) && typeof policyCfg[1] === 'string' ? policyCfg[1] : null) ??
        parseInfoStr(memoryInfo, 'maxmemory_policy');
      const evictedKeys = parseInfoNum(statsInfo, 'evicted_keys');
      const keyspaceHits = parseInfoNum(statsInfo, 'keyspace_hits');
      const keyspaceMisses = parseInfoNum(statsInfo, 'keyspace_misses');
      const connectedClients = parseInfoNum(clientsInfo, 'connected_clients');
      const totalLookups =
        keyspaceHits !== null && keyspaceMisses !== null ? keyspaceHits + keyspaceMisses : 0;
      const hitRatePercent =
        totalLookups > 0 ? Number(((keyspaceHits! * 100) / totalLookups).toFixed(1)) : null;

      const memPressure =
        usedMemoryBytes !== null && maxMemoryBytes !== null && maxMemoryBytes > 0
          ? usedMemoryBytes / maxMemoryBytes >= 0.9
          : false;

      return {
        status: memPressure ? 'DEGRADED' : 'HEALTHY',
        connectionState: health.status || 'ready',
        reconnectAttempts: health.reconnectAttempts ?? this.reconnectAttempts,
        latencyMs: health.latencyMs ?? null,
        usedMemoryBytes,
        maxMemoryBytes,
        maxmemoryPolicy,
        evictedKeys,
        connectedClients,
        keyspaceHits,
        keyspaceMisses,
        hitRatePercent,
        lastError: null,
      };
    } catch {
      return {
        status: 'HEALTHY',
        connectionState: health.status || 'ready',
        reconnectAttempts: health.reconnectAttempts ?? this.reconnectAttempts,
        latencyMs: health.latencyMs ?? null,
        usedMemoryBytes: null,
        maxMemoryBytes: null,
        maxmemoryPolicy: null,
        evictedKeys: null,
        connectedClients: null,
        keyspaceHits: null,
        keyspaceMisses: null,
        hitRatePercent: null,
        lastError: null,
      };
    }
  }
}
