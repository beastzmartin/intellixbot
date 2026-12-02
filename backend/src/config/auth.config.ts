import { registerAs } from '@nestjs/config';

export const authConfig = registerAs('auth', () => ({
  jwtSecret:
    process.env.AUTH_ACCESS_TOKEN_SECRET || 'default_insecure_jwt_secret_for_dev_min32chars',
  jwtTtlSeconds: parseInt(process.env.AUTH_ACCESS_TOKEN_TTL_SECONDS || '900', 10),
  refreshTokenTtlSeconds: parseInt(process.env.AUTH_REFRESH_TOKEN_TTL_SECONDS || '2592000', 10),
  otp: {
    length: parseInt(process.env.OTP_LENGTH || '6', 10),
    expirySeconds: parseInt(process.env.OTP_EXPIRY_SECONDS || '300', 10),
    resendSeconds: parseInt(process.env.OTP_RESEND_SECONDS || '60', 10),
    maxAttempts: parseInt(process.env.OTP_MAX_ATTEMPTS || '5', 10),
    hashSecret: process.env.OTP_HASH_SECRET || 'default_insecure_otp_secret_for_dev_min32chars',
  },
  rateLimits: {
    phoneMaxPerHour: parseInt(process.env.OTP_PHONE_MAX_REQUESTS_PER_HOUR || '5', 10),
    phoneMaxPerDay: parseInt(process.env.OTP_PHONE_MAX_REQUESTS_PER_DAY || '15', 10),
    ipMaxPerHour: parseInt(process.env.OTP_IP_MAX_REQUESTS_PER_HOUR || '30', 10),
  },
  // Never implied: the local test code exists only when a developer sets it explicitly.
  defaultTestOtp: process.env.DEFAULT_TEST_OTP || '',
  shortSessionTtlSeconds: parseInt(process.env.AUTH_SHORT_SESSION_TTL_SECONDS || '43200', 10),
  sessionAbsoluteTtlSeconds: parseInt(process.env.AUTH_SESSION_ABSOLUTE_TTL_SECONDS || '7776000', 10),
  encryptionKey: process.env.AUTH_ENCRYPTION_KEY || '',
  mfaIssuer: process.env.AUTH_MFA_ISSUER || 'IntellixBot',
  password: { breachCheckEnabled: process.env.AUTH_PASSWORD_BREACH_CHECK === 'true' },
  google: {
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI || '',
  },
  admin: {
    phoneNumber: process.env.ADMIN_PHONE_NUMBER || '',
    displayName: process.env.ADMIN_DISPLAY_NAME || 'System Administrator',
  },
}));
