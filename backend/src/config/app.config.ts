import { registerAs } from '@nestjs/config';
import { getReleaseMetadata } from './release-metadata';
import { parseCorsAllowedOrigins } from './cors-policy.util';
import { isLocalRuntime } from './runtime-mode';

export const appConfig = registerAs('app', () => {
  const release = getReleaseMetadata();
  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    name: process.env.APP_NAME || 'task-management-backend',
    host: process.env.APP_HOST || '0.0.0.0',
    port: parseInt(process.env.APP_PORT || '4000', 10),
    apiPrefix: process.env.API_PREFIX || 'api',
    apiVersion: process.env.API_VERSION || 'v1',
    release,
    cors: {
      allowedOrigins: parseCorsAllowedOrigins(
        process.env.CORS_ALLOWED_ORIGINS !== undefined
          ? process.env.CORS_ALLOWED_ORIGINS
          : isLocalRuntime()
            ? 'http://localhost:3000'
            : '',
        { throwOnInvalid: !isLocalRuntime() },
      ),
      credentials: process.env.CORS_CREDENTIALS !== 'false',
    },
    throttle: {
      // THROTTLE_TTL is in seconds; the installed throttler (v5) counts in milliseconds.
      ttlMs: parseInt(process.env.THROTTLE_TTL || '60', 10) * 1000,
      limit: parseInt(process.env.THROTTLE_LIMIT || '120', 10),
    },
    swagger: {
      enabled: process.env.SWAGGER_ENABLED !== 'false',
      path: process.env.SWAGGER_PATH || '/api/docs',
    },
  };
});
