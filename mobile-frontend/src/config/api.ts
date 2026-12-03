/**
 * API prefix and verified REST paths.
 *
 * The `/api/v1` prefix is resolved exactly once, here, by getApiBase().
 * Every path below is RELATIVE to that base and verified against
 * ../contracts/api/openapi.json (operation IDs are listed in the mobile README).
 * Callers never include `/api/v1` themselves; the transport rejects it.
 */

import {Platform} from 'react-native';

import {getEnvironment} from './environment';

export const API_PREFIX = '/api/v1';

export function getApiBase(): string {
  const {apiOrigin} = getEnvironment();
  return `${apiOrigin}${API_PREFIX}`;
}

/**
 * The contract's `clientPlatform` enum is WEB | ANDROID | IOS | API. Native
 * clients must send ANDROID or IOS so the server returns the refresh token in
 * the response body instead of only as an HttpOnly cookie (backend `publicTokens`).
 */
export type ClientPlatform = 'ANDROID' | 'IOS';

export function getClientPlatform(): ClientPlatform {
  return Platform.OS === 'ios' ? 'IOS' : 'ANDROID';
}

const enc = encodeURIComponent;

/** Static paths (no parameters). */
export const API_PATHS = {
  PUBLIC_SITE: '/public/site',
  AUTH_PROVIDERS: '/auth/providers',
  AUTH_OTP_SEND: '/auth/otp/send',
  AUTH_OTP_VERIFY: '/auth/otp/verify',
  AUTH_OTP_RESEND: '/auth/otp/resend',
  AUTH_EMAIL_OTP_SEND: '/auth/email-otp/send',
  AUTH_LOGIN_PASSWORD: '/auth/login/password',
  AUTH_MFA_VERIFY: '/auth/mfa/verify',
  AUTH_PHONE_GATE_SEND: '/auth/phone-gate/send',
  AUTH_PHONE_GATE_VERIFY: '/auth/phone-gate/verify',
  AUTH_GOOGLE_NATIVE: '/auth/google/native',
  AUTH_GOOGLE_LINK_CHALLENGE: '/auth/google/link/challenge',
  AUTH_GOOGLE_LINK_CONFIRM: '/auth/google/link/confirm',
  AUTH_REFRESH: '/auth/refresh',
  AUTH_LOGOUT: '/auth/logout',
  AUTH_SESSIONS: '/auth/sessions',
  AUTH_SESSIONS_REVOKE_OTHERS: '/auth/sessions/revoke-others',
  ME_ONBOARDING: '/me/onboarding',
  ME_CONTEXT: '/me/context',
  ME_CONTEXT_SWITCH: '/me/context/switch-workspace',
  ME_INVITATIONS: '/me/invitations',
  ACCOUNT_SECURITY: '/account/security',
  ACCOUNT_REAUTH_OTP: '/account/reauthenticate/otp',
  ACCOUNT_REAUTH: '/account/reauthenticate',
  ACCOUNT_IDENTIFIERS: '/account/identifiers',
  ACCOUNT_IDENTIFIERS_VERIFY: '/account/identifiers/verify',
  ACCOUNT_PASSWORD: '/account/password',
} as const;

export type StaticApiPath = (typeof API_PATHS)[keyof typeof API_PATHS];

/** Paths that are called before a session exists; the interceptor never adds a token. */
export const PRE_SESSION_PATHS: ReadonlySet<string> = new Set<string>([
  API_PATHS.PUBLIC_SITE,
  API_PATHS.AUTH_PROVIDERS,
  API_PATHS.AUTH_OTP_SEND,
  API_PATHS.AUTH_OTP_VERIFY,
  API_PATHS.AUTH_OTP_RESEND,
  API_PATHS.AUTH_EMAIL_OTP_SEND,
  API_PATHS.AUTH_LOGIN_PASSWORD,
  API_PATHS.AUTH_MFA_VERIFY,
  API_PATHS.AUTH_PHONE_GATE_SEND,
  API_PATHS.AUTH_PHONE_GATE_VERIFY,
  API_PATHS.AUTH_GOOGLE_NATIVE,
  API_PATHS.AUTH_GOOGLE_LINK_CHALLENGE,
  API_PATHS.AUTH_GOOGLE_LINK_CONFIRM,
  API_PATHS.AUTH_REFRESH,
]);

/** Parameterised paths. Scope travels only in the path, as the contract declares. */
export const apiPaths = {
  authSession: (sessionId: string): string => `/auth/sessions/${enc(sessionId)}`,
  workspacePeople: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/people`,
  workspacePerson: (workspaceId: string, memberId: string): string =>
    `/workspaces/${enc(workspaceId)}/people/${enc(memberId)}`,
  workspaceDepartments: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/departments`,
  department: (departmentId: string): string => `/departments/${enc(departmentId)}`,
  departmentMembers: (departmentId: string): string =>
    `/departments/${enc(departmentId)}/members`,
  organizationTeams: (organizationId: string): string =>
    `/organizations/${enc(organizationId)}/teams`,
  team: (teamId: string): string => `/teams/${enc(teamId)}`,
  workspaceInvitations: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/invitations`,
  workspaceRoles: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/roles`,
  workspacePermissions: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/permissions`,
  invitationAccept: (invitationId: string): string =>
    `/invitations/${enc(invitationId)}/accept`,
  invitationDecline: (invitationId: string): string =>
    `/invitations/${enc(invitationId)}/decline`,
  invitationResend: (invitationId: string): string =>
    `/invitations/${enc(invitationId)}/resend`,
  invitationRevoke: (invitationId: string): string =>
    `/invitations/${enc(invitationId)}/revoke`,
} as const;
