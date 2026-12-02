import { apiClient } from './client';
import { AuthProviders, Challenge, LoginMethodKey } from './auth.api';

export type ReauthOption =
  | { type: 'PASSWORD' }
  | { type: 'TOTP' }
  | { type: 'OTP'; channel: 'WHATSAPP' | 'EMAIL'; masked: string };

export interface AccountSecurity {
  identities: {
    email: { value: string | null; verified: boolean };
    phone: { value: string | null; verified: boolean; required?: boolean };
  };
  methods: Array<{
    method: LoginMethodKey;
    configured: boolean;
    enabled: boolean;
    availableOnServer: boolean;
    usable: boolean;
    lastUsedAt: string | null;
  }>;
  password: { set: boolean; changedAt: string | null };
  google: {
    configuredOnServer: boolean;
    connected: boolean;
    email: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    connectedAt: string | null;
  };
  mfa: { enabled: boolean; enabledAt: string | null; recoveryCodesRemaining: number };
  recentAuth: { satisfied: boolean; expiresAt: string | null; options: ReauthOption[] };
  providers: AuthProviders;
}

export interface SecurityEventItem {
  id: string;
  type: string;
  label: string;
  result: 'SUCCESS' | 'FAILURE';
  ipAddress: string | null;
  browser: string;
  os: string;
  createdAt: string;
}

export interface WorkspaceAuthPolicy {
  allowedMethods: LoginMethodKey[] | null;
  privilegedAllowedMethods: LoginMethodKey[] | null;
  requireVerifiedEmail: boolean;
  requireVerifiedPhone: boolean;
  requireMfa: boolean;
  requireMfaForPrivileged: boolean;
  sessionMaxAgeMinutes: number | null;
  invitationExpiryDays: number | null;
  guestAccessDays: number | null;
}

export interface PolicyRequirement {
  code:
  | 'VERIFIED_EMAIL_REQUIRED'
  | 'VERIFIED_PHONE_REQUIRED'
  | 'MFA_REQUIRED'
  | 'LOGIN_METHOD_NOT_ALLOWED'
  | 'REAUTHENTICATION_REQUIRED';
  message: string;
  allowedMethods?: LoginMethodKey[];
}

const send = <T>(method: string, path: string, body?: object) =>
  apiClient<T>(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

export const accountApi = {
  security: () => apiClient<AccountSecurity>('/account/security'),
  securityEvents: (page = 1) =>
    apiClient<{ items: SecurityEventItem[]; page: number; hasMore: boolean }>(
      `/account/security-events?page=${page}&limit=20`,
    ),

  sendStepUpOtp: (channel: 'WHATSAPP' | 'EMAIL') =>
    send<Challenge>('POST', '/account/reauthenticate/otp', { channel }),
  reauthenticate: (b: {
    password?: string;
    challengeId?: string;
    otp?: string;
    code?: string;
    recoveryCode?: string;
  }) => send<AccountSecurity['recentAuth']>('POST', '/account/reauthenticate', b),

  startIdentifier: (type: 'EMAIL' | 'PHONE', value: string) =>
    send<Challenge>('POST', '/account/identifiers', { type, value }),
  verifyIdentifier: (challengeId: string, otp: string) =>
    send<{ verified: true; value: string }>('POST', '/account/identifiers/verify', { challengeId, otp }),
  resolveIdentifier: (b: { resolutionToken: string; mfaCode?: string; recoveryCode?: string }) =>
    send<{ verified: true }>('POST', '/account/identifiers/resolve', b),
  removeIdentifier: (type: 'EMAIL' | 'PHONE') =>
    send<{ removed: true }>('DELETE', `/account/identifiers/${type.toLowerCase()}`),

  setMethod: (method: LoginMethodKey, enabled: boolean) =>
    send('PATCH', `/account/login-methods/${method}`, { enabled }),
  setPassword: (b: { currentPassword?: string; newPassword: string }) =>
    send<{ message: string }>('PUT', '/account/password', b),
  removePassword: () => send<{ message: string }>('DELETE', '/account/password'),
  disconnectGoogle: () => send<{ message: string }>('DELETE', '/account/google'),

  beginTotp: () => send<{ secret: string; otpauthUrl: string }>('POST', '/account/mfa/totp'),
  confirmTotp: (code: string) =>
    send<{ enabled: true; recoveryCodes: string[] }>('POST', '/account/mfa/totp/confirm', { code }),
  disableTotp: (b: { code?: string; recoveryCode?: string }) =>
    send('POST', '/account/mfa/totp/disable', b),
  regenerateRecoveryCodes: () =>
    send<{ recoveryCodes: string[] }>('POST', '/account/mfa/recovery-codes'),

  getWorkspacePolicy: (ws: string) => apiClient<WorkspaceAuthPolicy>(`/workspaces/${ws}/auth-policy`),
  updateWorkspacePolicy: (ws: string, b: Partial<WorkspaceAuthPolicy>) =>
    send<WorkspaceAuthPolicy>('PUT', `/workspaces/${ws}/auth-policy`, b),
};
