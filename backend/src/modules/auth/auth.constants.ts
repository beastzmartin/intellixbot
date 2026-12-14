import { isLocalRuntime } from '../../config/runtime-mode';

export enum LoginMethod {
  PASSWORD = 'PASSWORD',
  WHATSAPP_OTP = 'WHATSAPP_OTP',
  EMAIL_OTP = 'EMAIL_OTP',
  GOOGLE = 'GOOGLE',
}

export const LOGIN_METHODS = Object.values(LoginMethod);

export enum ChallengePurpose {
  LOGIN = 'LOGIN',
  REGISTER = 'REGISTER',
  PASSWORD_RESET = 'PASSWORD_RESET',
  VERIFY_IDENTIFIER = 'VERIFY_IDENTIFIER',
  STEP_UP = 'STEP_UP',
  ACTIVATION = 'ACTIVATION',
}

export type ChallengeChannel = 'WHATSAPP' | 'EMAIL';

export enum TicketType {
  MFA_LOGIN = 'MFA_LOGIN',
  PASSWORD_RESET = 'PASSWORD_RESET',
  REGISTRATION = 'REGISTRATION',
  OAUTH_STATE = 'OAUTH_STATE',
  OAUTH_NATIVE_NONCE = 'OAUTH_NATIVE_NONCE',
  IDENTIFIER_CONFLICT = 'IDENTIFIER_CONFLICT',
  PHONE_VERIFY_GATE = 'PHONE_VERIFY_GATE',
  OAUTH_LINK_CHALLENGE = 'OAUTH_LINK_CHALLENGE',
}

export enum SecurityEventType {
  LOGIN_SUCCESS = 'LOGIN_SUCCESS',
  LOGIN_FAILED = 'LOGIN_FAILED',
  LOGOUT = 'LOGOUT',
  NEW_DEVICE_LOGIN = 'NEW_DEVICE_LOGIN',
  ACCOUNT_CREATED = 'ACCOUNT_CREATED',
  PASSWORD_CREATED = 'PASSWORD_CREATED',
  PASSWORD_CHANGED = 'PASSWORD_CHANGED',
  PASSWORD_REMOVED = 'PASSWORD_REMOVED',
  PASSWORD_RESET = 'PASSWORD_RESET',
  EMAIL_ADDED = 'EMAIL_ADDED',
  EMAIL_CHANGED = 'EMAIL_CHANGED',
  EMAIL_REMOVED = 'EMAIL_REMOVED',
  PHONE_ADDED = 'PHONE_ADDED',
  PHONE_CHANGED = 'PHONE_CHANGED',
  PHONE_REMOVED = 'PHONE_REMOVED',
  IDENTIFIER_MOVED_AWAY = 'IDENTIFIER_MOVED_AWAY',
  LOGIN_METHOD_ENABLED = 'LOGIN_METHOD_ENABLED',
  LOGIN_METHOD_DISABLED = 'LOGIN_METHOD_DISABLED',
  GOOGLE_CONNECTED = 'GOOGLE_CONNECTED',
  GOOGLE_DISCONNECTED = 'GOOGLE_DISCONNECTED',
  PHONE_GATE_VERIFIED = 'PHONE_GATE_VERIFIED',
  REGISTRATION_PHONE_VERIFIED = 'REGISTRATION_PHONE_VERIFIED',
  SUSPICIOUS_LOGIN_BLOCKED = 'SUSPICIOUS_LOGIN_BLOCKED',
  MFA_ENABLED = 'MFA_ENABLED',
  MFA_DISABLED = 'MFA_DISABLED',
  MFA_FAILED = 'MFA_FAILED',
  RECOVERY_CODE_USED = 'RECOVERY_CODE_USED',
  RECOVERY_CODES_REGENERATED = 'RECOVERY_CODES_REGENERATED',
  SESSION_REVOKED = 'SESSION_REVOKED',
  ALL_SESSIONS_REVOKED = 'ALL_SESSIONS_REVOKED',
  REFRESH_TOKEN_REUSE = 'REFRESH_TOKEN_REUSE',
  INVITATION_ACCEPTED = 'INVITATION_ACCEPTED',
  /** A platform administrator signed in as this user ("log in as"). */
  SUPPORT_SIGN_IN = 'SUPPORT_SIGN_IN',
  SUPPORT_SIGN_IN_ENDED = 'SUPPORT_SIGN_IN_ENDED',
}

/** Sensitive account operations require a credential proven within this window. */
export const RECENT_AUTH_WINDOW_MS = 10 * 60 * 1000;

/** In-memory fallbacks are restricted to local development and automated tests (never staging). */
export function isLocalDevEnvironment(): boolean {
  return isLocalRuntime();
}

export function isDatabaseConnectionError(err: unknown): boolean {
  const e = err as { message?: string; code?: string; errorCode?: string } | undefined;
  const code = e?.code || e?.errorCode || '';
  const msg = e?.message || '';
  return (
    ['P1001', 'P1002', 'P1003'].includes(code) ||
    msg.includes("Can't reach database server") ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('Connection terminated') ||
    msg.includes('connect ETIMEDOUT')
  );
}

/** Account lifecycle keys an authenticated client may read about itself. */
export interface RequestMeta {
  ipAddress: string;
  userAgent: string;
  requestId?: string;
  deviceToken?: string;
}
