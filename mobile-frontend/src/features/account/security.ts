/**
 * Repo unit 15 — profile and Account Security bindings (signed-in account only).
 *
 *   GET/PATCH /users/me                       UpdateProfileDto {displayName, locale, timezone, timeFormat}
 *   POST      /users/me/avatar/upload         multipart "file" (image/*, ≤10 MB)
 *   GET       /account/security-events        ?page&limit -> {items, page, hasMore}
 *   POST      /account/identifiers/resolve    ResolveIdentifierDto {resolutionToken, mfaCode?, recoveryCode?}   recent auth
 *   DELETE    /account/identifiers/{email|phone}                                                            recent auth
 *   PATCH     /account/login-methods/{method} SetMethodDto {enabled}                                         recent auth
 *   DELETE    /account/google                                                                                recent auth
 *   POST      /account/mfa/totp               -> {secret, otpauthUrl}                                        recent auth
 *   POST      /account/mfa/totp/confirm       TotpCodeDto {code} -> {enabled, recoveryCodes}                 recent auth
 *   POST      /account/mfa/totp/disable       MfaProofDto {code | recoveryCode}
 *   POST      /account/mfa/recovery-codes     -> {recoveryCodes}
 *   POST      /auth/logout-all                every session, this one included
 *
 * The TOTP secret, otpauth URL and recovery codes are returned to the caller
 * and held only in component state while their screen is open.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {parseResult} from '../../api/parse';
import {API_PATHS, apiPaths} from '../../config/api';
import {sessionManager} from '../../session';

const str = z.string();
const nstr = z.string().nullable().optional();

export const ProfileSchema = z.object({
  id: str,
  displayName: nstr,
  avatarUrl: nstr,
  locale: nstr,
  timezone: nstr,
  timeFormat: z.enum(['12H', '24H']).nullable().optional(),
  email: nstr,
  phoneNumber: nstr,
});
export type Profile = z.infer<typeof ProfileSchema>;

export const SecurityEventsSchema = z.object({
  items: z.array(
    z.object({
      id: str,
      type: str,
      label: str,
      result: nstr,
      ipAddress: nstr,
      browser: nstr,
      os: nstr,
      metadata: z.record(z.unknown()).nullable().optional(),
      createdAt: str,
    }),
  ),
  page: z.number(),
  hasMore: z.boolean(),
});
export type SecurityEvents = z.infer<typeof SecurityEventsSchema>;

export const TotpSetupSchema = z.object({secret: str, otpauthUrl: str});
export type TotpSetup = z.infer<typeof TotpSetupSchema>;
export const TotpConfirmSchema = z.object({enabled: z.literal(true), recoveryCodes: z.array(str)});
export const RecoveryCodesSchema = z.object({recoveryCodes: z.array(str)});
const AnySchema = z.unknown();

/** 409 IDENTIFIER_BELONGS_TO_ANOTHER_ACCOUNT body (account-security.service.ts conflict()). */
export const IdentifierConflictSchema = z.object({
  resolutionToken: z.string().nullable(),
  requiresMfa: z.boolean().optional(),
  otherAccount: z.object({displayName: nstr, createdAt: nstr}).optional(),
});
export type IdentifierConflict = z.infer<typeof IdentifierConflictSchema>;

const req = (path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT', body?: unknown): Promise<ApiResult<unknown>> =>
  sessionManager.performProtectedRequest<unknown>(path, {method, ...(body !== undefined ? {body} : {})});

export async function loadProfile(): Promise<ApiResult<Profile>> {
  return parseResult(await req(API_PATHS.USERS_ME, 'GET'), ProfileSchema);
}

export async function updateProfile(patch: {displayName?: string; timezone?: string; locale?: string; timeFormat?: '12H' | '24H'}): Promise<ApiResult<Profile>> {
  const body: Schemas['UpdateProfileDto'] = patch;
  return parseResult(await req(API_PATHS.USERS_ME, 'PATCH', body), ProfileSchema);
}

/** Avatar upload (multipart). Only offered when the device picker adapter exists (DEC-132). */
export async function uploadAvatar(file: {uri: string; name: string; type: string}): Promise<ApiResult<unknown>> {
  if (!file.type.startsWith('image/')) {
    return {ok: false, status: 400, problem: {type: 'about:blank', title: 'Choose an image', status: 400, code: 'INVALID_AVATAR_TYPE', detail: 'Profile pictures must be images.'}, isNetworkError: false, isCancelled: false};
  }
  const form = new FormData();
  // React Native's FormData accepts {uri, name, type} file parts.
  form.append('file', file as unknown as Blob);
  return parseResult(await req(API_PATHS.USERS_ME_AVATAR, 'POST', form), AnySchema);
}

export async function loadSecurityEvents(page: number): Promise<ApiResult<SecurityEvents>> {
  return parseResult(await req(`${API_PATHS.ACCOUNT_SECURITY_EVENTS}?page=${page}&limit=20`, 'GET'), SecurityEventsSchema);
}

export async function resolveIdentifierConflict(resolutionToken: string, proof: {mfaCode?: string; recoveryCode?: string}): Promise<ApiResult<unknown>> {
  const body: Schemas['ResolveIdentifierDto'] = {resolutionToken, ...proof};
  return parseResult(await req(API_PATHS.ACCOUNT_IDENTIFIERS_RESOLVE, 'POST', body), AnySchema);
}

export async function removeIdentifier(type: 'email' | 'phone'): Promise<ApiResult<unknown>> {
  return parseResult(await req(apiPaths.accountIdentifier(type), 'DELETE'), AnySchema);
}

export const LOGIN_METHODS = ['PASSWORD', 'WHATSAPP_OTP', 'EMAIL_OTP', 'GOOGLE'] as const;
export type LoginMethod = (typeof LOGIN_METHODS)[number];

export async function setLoginMethod(method: LoginMethod, enabled: boolean): Promise<ApiResult<unknown>> {
  const body: Schemas['SetMethodDto'] = {enabled};
  return parseResult(await req(apiPaths.accountLoginMethod(method), 'PATCH', body), AnySchema);
}

export async function unlinkGoogle(): Promise<ApiResult<unknown>> {
  return parseResult(await req(API_PATHS.ACCOUNT_GOOGLE, 'DELETE'), AnySchema);
}

export async function beginTotp(): Promise<ApiResult<TotpSetup>> {
  return parseResult(await req(API_PATHS.ACCOUNT_MFA_TOTP, 'POST'), TotpSetupSchema);
}

export async function confirmTotp(code: string): Promise<ApiResult<{recoveryCodes: string[]}>> {
  const body: Schemas['TotpCodeDto'] = {code};
  return parseResult(await req(API_PATHS.ACCOUNT_MFA_TOTP_CONFIRM, 'POST', body), TotpConfirmSchema);
}

export async function disableTotp(proof: {code: string} | {recoveryCode: string}): Promise<ApiResult<unknown>> {
  const body: Schemas['MfaProofDto'] = proof;
  return parseResult(await req(API_PATHS.ACCOUNT_MFA_TOTP_DISABLE, 'POST', body), AnySchema);
}

export async function regenerateRecoveryCodes(): Promise<ApiResult<{recoveryCodes: string[]}>> {
  return parseResult(await req(API_PATHS.ACCOUNT_MFA_RECOVERY_CODES, 'POST'), RecoveryCodesSchema);
}

/** Idempotent on the server, so it may be replayed once after an access-token refresh. */
export async function logoutEverywhere(): Promise<ApiResult<unknown>> {
  return parseResult(await sessionManager.performProtectedRequest<unknown>(API_PATHS.AUTH_LOGOUT_ALL, {method: 'POST', idempotencyKey: `logout-all-${Date.now()}`}), AnySchema);
}

export async function removePassword(): Promise<ApiResult<unknown>> {
  return parseResult(await req(API_PATHS.ACCOUNT_PASSWORD, 'DELETE'), AnySchema);
}

/** Copy for this module's server codes. */
export function securityError(code: string | undefined, detail: string | undefined): string {
  switch (code) {
    case 'LAST_LOGIN_METHOD':
      return 'This is your last way to sign in, so it can’t be removed. Add another first.';
    case 'PHONE_VERIFICATION_REQUIRED':
      return 'Your mobile number is required by this server and can’t be removed.';
    case 'LOGIN_METHOD_NOT_CONFIGURED':
      return 'Set this method up before turning it on.';
    case 'MFA_CODE_INVALID':
      return 'That code is not correct. Check the time on your phone and try again.';
    case 'MFA_ALREADY_ENABLED':
      return 'Two-factor authentication is already on.';
    case 'MFA_NOT_ENABLED':
      return 'Two-factor authentication is off.';
    case 'RESOLUTION_EXPIRED':
      return 'That request expired. Verify the contact again.';
    case 'IDENTIFIER_NOT_SET':
      return 'Nothing to remove.';
    case 'INVALID_TIMEZONE':
      return 'That time zone is not recognised.';
    case 'IDENTIFIER_UNCHANGED':
      return 'This is already verified on your account.';
    case 'IDENTIFIER_TAKEN':
      return 'Another account just claimed this contact. Try again.';
    case 'OTP_INVALID':
      return detail ?? 'That code is not correct.';
    case 'OTP_EXPIRED':
    case 'OTP_REPLACED':
    case 'OTP_ALREADY_USED':
      return 'That code is no longer valid. Request a new one.';
    case 'OTP_ATTEMPTS_EXCEEDED':
      return 'Too many wrong codes. Request a new one.';
    case 'INVALID_AVATAR_TYPE':
      return 'Profile pictures must be images.';
    case 'STORAGE_UNAVAILABLE':
      return 'Uploads are unavailable right now.';
    default:
      return detail ?? 'Something went wrong. Try again.';
  }
}
