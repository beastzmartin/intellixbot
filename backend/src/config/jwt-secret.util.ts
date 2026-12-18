import * as crypto from 'crypto';
import type { ConfigService } from '@nestjs/config';
import { isLocalRuntime } from './runtime-mode';

const KNOWN_INSECURE_SECRETS = new Set([
  'default_insecure_jwt_secret_for_dev_min32chars',
  'dev_test_jwt_access_token_secret_strictly_32_chars',
  'default_insecure_otp_secret_for_dev_min32chars',
]);

// Generated once per process strictly for local dev/test when env omits secrets,
// so tokens signed by SessionService verify cleanly without any hardcoded secret in git.
const PROCESS_LOCAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');
const PROCESS_LOCAL_OTP_SECRET = crypto.randomBytes(32).toString('hex');

export function isInsecureAuthSecret(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  return (
    trimmed.length < 32 ||
    trimmed.includes('default_insecure') ||
    KNOWN_INSECURE_SECRETS.has(trimmed)
  );
}

export function resolveJwtAccessSecret(configService?: Pick<ConfigService, 'get'>): string {
  const configured =
    configService?.get<string>('auth.jwtSecret') ?? process.env.AUTH_ACCESS_TOKEN_SECRET;

  if (!isLocalRuntime()) {
    if (isInsecureAuthSecret(configured)) {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: Missing or insecure AUTH_ACCESS_TOKEN_SECRET outside local development/test.',
      );
    }
    return String(configured).trim();
  }

  if (
    typeof configured === 'string' &&
    configured.length > 0 &&
    !KNOWN_INSECURE_SECRETS.has(configured)
  ) {
    return configured;
  }
  return PROCESS_LOCAL_JWT_SECRET;
}

export function resolveOtpHashSecret(envValue = process.env.OTP_HASH_SECRET): string {
  if (!isLocalRuntime()) {
    if (isInsecureAuthSecret(envValue)) {
      throw new Error(
        'SECURITY INVARIANT VIOLATION: Missing or insecure OTP_HASH_SECRET outside local development/test.',
      );
    }
    return String(envValue).trim();
  }

  if (
    typeof envValue === 'string' &&
    envValue.length > 0 &&
    !KNOWN_INSECURE_SECRETS.has(envValue)
  ) {
    return envValue;
  }
  return PROCESS_LOCAL_OTP_SECRET;
}
