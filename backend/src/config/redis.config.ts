import { registerAs } from '@nestjs/config';

export const redisConfig = registerAs('redis', () => ({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD || undefined,
  db: parseInt(process.env.REDIS_DB || '0', 10),
  keyPrefix: process.env.REDIS_KEY_PREFIX || 'atmp:',
  retryBaseDelayMs: parseInt(process.env.REDIS_RETRY_BASE_MS || '200', 10),
  retryMaxDelayMs: parseInt(process.env.REDIS_RETRY_MAX_DELAY_MS || '30000', 10),
  connectTimeoutMs: parseInt(process.env.REDIS_CONNECT_TIMEOUT_MS || '5000', 10),
  commandTimeoutMs: parseInt(process.env.REDIS_COMMAND_TIMEOUT_MS || '3000', 10),
  healthTimeoutMs: parseInt(process.env.REDIS_HEALTH_TIMEOUT_MS || '1500', 10),
}));
