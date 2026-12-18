import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import { RedisService } from './redis.service';

interface FallbackBucket {
  totalHits: number;
  expiresAtMs: number;
}

const MAX_FALLBACK_KEYS = 10_000;

/**
 * Shared Redis-backed NestJS ThrottlerStorage for multi-instance API deployments.
 * Degrades cleanly to bounded per-instance counters when Redis is temporarily unavailable
 * so transient Redis outages neither break API traffic nor bypass rate limits.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly memoryFallback = new Map<string, FallbackBucket>();
  private lastDegradedLogAt = 0;

  constructor(private readonly redis: RedisService) {}

  onModuleDestroy(): void {
    this.memoryFallback.clear();
  }

  async increment(key: string, ttl: number): Promise<ThrottlerStorageRecord> {
    const ttlMs = Math.max(1000, Number(ttl) || 60_000);
    const shared = await this.redis.incrementWindow(`throttle:${key}`, ttlMs);
    if (shared) {
      return {
        totalHits: shared.totalHits,
        timeToExpire: shared.ttlSeconds,
      };
    }

    const now = Date.now();
    if (now - this.lastDegradedLogAt >= 30_000) {
      this.lastDegradedLogAt = now;
      this.logger.warn(
        'Redis unavailable for shared API throttling; using bounded per-instance fallback.',
      );
    }

    if (this.memoryFallback.size >= MAX_FALLBACK_KEYS) {
      for (const [k, v] of this.memoryFallback) {
        if (now >= v.expiresAtMs) this.memoryFallback.delete(k);
      }
      if (this.memoryFallback.size >= MAX_FALLBACK_KEYS) {
        this.memoryFallback.clear();
      }
    }

    const existing = this.memoryFallback.get(key);
    if (!existing || now >= existing.expiresAtMs) {
      const expiresAtMs = now + ttlMs;
      this.memoryFallback.set(key, { totalHits: 1, expiresAtMs });
      return { totalHits: 1, timeToExpire: Math.max(1, Math.ceil(ttlMs / 1000)) };
    }

    existing.totalHits += 1;
    const remainingSec = Math.max(1, Math.ceil((existing.expiresAtMs - now) / 1000));
    return { totalHits: existing.totalHits, timeToExpire: remainingSec };
  }
}
