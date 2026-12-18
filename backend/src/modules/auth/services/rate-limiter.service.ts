import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { isLocalDevEnvironment } from '../auth.constants';
import { RedisService } from '../../../core/cache/redis.service';

interface MemoryBucket {
  count: number;
  resetAt: number;
}

@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name);
  private readonly memoryStore = new Map<string, MemoryBucket>();

  private readonly phoneMaxPerHour: number;
  private readonly phoneMaxPerDay: number;
  private readonly ipMaxPerHour: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly redisService: RedisService,
  ) {
    this.phoneMaxPerHour = this.configService.get<number>('auth.rateLimits.phoneMaxPerHour', 5);
    this.phoneMaxPerDay = this.configService.get<number>('auth.rateLimits.phoneMaxPerDay', 15);
    this.ipMaxPerHour = this.configService.get<number>('auth.rateLimits.ipMaxPerHour', 30);
  }

  /**
   * Counts one event against a limit. Identifiers are hashed so PII never becomes a cache key.
   */
  async consume(
    scope: string,
    subject: string,
    limit: number,
    ttlSeconds: number,
    message = 'Too many attempts. Please wait a few minutes and try again.',
  ): Promise<void> {
    await this.incrementAndCheck(this.key(scope, subject), limit, ttlSeconds, message);
  }

  /** Throws when a failure counter has already reached its limit, without counting a new event. */
  async assertBelow(
    scope: string,
    subject: string,
    limit: number,
    message?: string,
  ): Promise<void> {
    const key = this.key(scope, subject);
    let count = 0;
    let ttl = 60;
    const redis = this.redisService.getClient();
    if (redis && redis.status === 'ready' && typeof redis.get === 'function') {
      try {
        count = Number((await redis.get(key)) || 0);
        if (count >= limit) ttl = await redis.ttl(key);
      } catch (err) {
        this.logger.warn(`Redis rate limit read failed: ${(err as Error).message}`);
      }
    }
    const entry = this.memoryStore.get(key);
    if (entry && entry.resetAt > Date.now() && entry.count > count) {
      count = entry.count;
      ttl = Math.ceil((entry.resetAt - Date.now()) / 1000);
    }
    if (count >= limit) {
      throw new HttpException(
        {
          code: 'AUTH_RATE_LIMITED',
          message: message || 'Too many attempts. Please wait a few minutes and try again.',
          retryAfterSeconds: Math.max(ttl, 1),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async reset(scope: string, subject: string): Promise<void> {
    const key = this.key(scope, subject);
    this.memoryStore.delete(key);
    const redis = this.redisService.getClient();
    if (redis && redis.status === 'ready' && typeof redis.del === 'function') {
      await redis.del(key).catch(() => undefined);
    }
  }

  private key(scope: string, subject: string): string {
    const digest = crypto.createHash('sha256').update(subject).digest('hex').slice(0, 32);
    return `rate:${scope}:${digest}`;
  }

  /**
   * Checks whether the phone number or IP address exceeds abuse rate limits.
   * Throws HTTP 429 Too Many Requests if exceeded.
   */
  async checkOtpRequestRateLimits(phoneNumber: string, ipAddress: string): Promise<void> {
    if (
      isLocalDevEnvironment() &&
      process.env.ADMIN_PHONE_NUMBER &&
      phoneNumber === process.env.ADMIN_PHONE_NUMBER
    ) {
      return;
    }

    // 1. Check IP hourly ceiling
    const ipKey = `rate:ip:hour:${ipAddress}`;
    await this.incrementAndCheck(
      ipKey,
      this.ipMaxPerHour,
      3600,
      'Too many requests from this network. Please try again later.',
    );

    // 2. Check Phone hourly ceiling
    const phoneHourKey = this.key('otp:hour', phoneNumber);
    await this.incrementAndCheck(
      phoneHourKey,
      this.phoneMaxPerHour,
      3600,
      'Too many codes were requested. Please try again in an hour.',
    );

    // 3. Check Phone daily ceiling
    const phoneDayKey = this.key('otp:day', phoneNumber);
    await this.incrementAndCheck(
      phoneDayKey,
      this.phoneMaxPerDay,
      86400,
      'Too many codes were requested today. Please try again tomorrow.',
    );
  }

  private async incrementAndCheck(
    key: string,
    limit: number,
    ttlSeconds: number,
    errorMessage: string,
  ): Promise<void> {
    if (typeof (this.redisService as any).incrementWindow === 'function') {
      const atomic = await (this.redisService as any).incrementWindow(key, ttlSeconds * 1000);
      if (atomic) {
        if (atomic.totalHits > limit) {
          throw new HttpException(
            {
              code: 'AUTH_RATE_LIMITED',
              message: errorMessage,
              retryAfterSeconds: Math.max(atomic.ttlSeconds, 1),
            },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        return;
      }
    }

    const redis = this.redisService.getClient();

    if (redis && redis.status === 'ready') {
      try {
        const count = await redis.incr(key);
        let ttl = typeof redis.ttl === 'function' ? await redis.ttl(key) : ttlSeconds;
        if (count === 1 || ttl < 0) {
          await redis.expire(key, ttlSeconds);
          ttl = ttlSeconds;
        }
        if (count > limit) {
          throw new HttpException(
            {
              code: 'AUTH_RATE_LIMITED',
              message: errorMessage,
              retryAfterSeconds: Math.max(ttl, 1),
            },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }
        return;
      } catch (err) {
        if (err instanceof HttpException) throw err;
        this.logger.warn(`Redis rate limit check fallback to memory: ${(err as Error).message}`);
      }
    }

    // Degraded in-memory fallback preserves auth protection during transient Redis outages.
    const now = Date.now();
    const entry = this.memoryStore.get(key);

    if (this.memoryStore.size > 20000) {
      for (const [k, v] of this.memoryStore) if (now > v.resetAt) this.memoryStore.delete(k);
    }

    if (!entry || now > entry.resetAt) {
      this.memoryStore.set(key, { count: 1, resetAt: now + ttlSeconds * 1000 });
    } else {
      entry.count += 1;
      if (entry.count > limit) {
        const remainingSeconds = Math.ceil((entry.resetAt - now) / 1000);
        throw new HttpException(
          {
            code: 'AUTH_RATE_LIMITED',
            message: errorMessage,
            retryAfterSeconds: remainingSeconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
  }
}
