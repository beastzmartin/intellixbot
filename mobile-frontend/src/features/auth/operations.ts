/**
 * Sign-in operation bindings, verified against ../contracts/api/openapi.json.
 *
 * Paths are relative to /api/v1 (resolved once in config/api.ts). Request
 * bodies follow the generated DTO types; responses are validated at runtime
 * (api/responses.ts, features/auth/outcome.ts). Native clients always send
 * clientPlatform so the server returns the refresh token in the body.
 */

import {rawRequest} from '../../api/client';
import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {mapResult, parseResult} from '../../api/parse';
import {
  ChallengeSchema,
  GoogleNativeStartSchema,
  ProvidersSchema,
  type Challenge,
  type GoogleNativeStart,
  type Providers,
} from '../../api/responses';
import {API_PATHS, getClientPlatform} from '../../config/api';

import {parseAuthOutcome, type AuthOutcome} from './outcome';

/** GET /auth/providers — AuthController_providers */
export async function fetchProviders(signal?: AbortSignal): Promise<ApiResult<Providers>> {
  const result = await rawRequest<unknown>(API_PATHS.AUTH_PROVIDERS, {method: 'GET', signal});
  return parseResult(result, ProvidersSchema);
}

/** POST /auth/otp/send — AuthController_sendOtp (SendOtpDto) */
export async function requestOtp(
  phoneNumber: string,
  signal?: AbortSignal,
): Promise<ApiResult<Challenge>> {
  const body: Schemas['SendOtpDto'] = {phoneNumber};
  const result = await rawRequest<unknown>(API_PATHS.AUTH_OTP_SEND, {method: 'POST', body, signal});
  return parseResult(result, ChallengeSchema);
}

/** POST /auth/otp/resend — AuthController_resendOtp (ResendOtpDto) */
export async function resendOtp(
  challengeId: string,
  signal?: AbortSignal,
): Promise<ApiResult<Challenge>> {
  const body: Schemas['ResendOtpDto'] = {challengeId};
  const result = await rawRequest<unknown>(API_PATHS.AUTH_OTP_RESEND, {method: 'POST', body, signal});
  return parseResult(result, ChallengeSchema);
}

/**
 * POST /auth/otp/verify — AuthController_verifyOtp (VerifyOtpDto).
 * Verifies both WhatsApp and email challenges (the challenge carries the channel).
 */
export async function verifyOtp(
  challengeId: string,
  otp: string,
  signal?: AbortSignal,
): Promise<ApiResult<AuthOutcome>> {
  const body: Schemas['VerifyOtpDto'] = {challengeId, otp, clientPlatform: getClientPlatform()};
  const result = await rawRequest<unknown>(API_PATHS.AUTH_OTP_VERIFY, {method: 'POST', body, signal});
  return mapResult(result, parseAuthOutcome);
}

/** POST /auth/login/password — AuthController_loginWithPassword (PasswordLoginDto) */
export async function loginWithPassword(
  identifier: string,
  password: string,
  signal?: AbortSignal,
): Promise<ApiResult<AuthOutcome>> {
  const body: Schemas['PasswordLoginDto'] = {
    identifier,
    password,
    clientPlatform: getClientPlatform(),
  };
  const result = await rawRequest<unknown>(API_PATHS.AUTH_LOGIN_PASSWORD, {
    method: 'POST',
    body,
    signal,
  });
  return mapResult(result, parseAuthOutcome);
}

/** POST /auth/email-otp/send — AuthController_sendEmailOtp (SendEmailOtpDto) */
export async function requestEmailOtp(
  email: string,
  signal?: AbortSignal,
): Promise<ApiResult<Challenge>> {
  const body: Schemas['SendEmailOtpDto'] = {email};
  const result = await rawRequest<unknown>(API_PATHS.AUTH_EMAIL_OTP_SEND, {
    method: 'POST',
    body,
    signal,
  });
  return parseResult(result, ChallengeSchema);
}

/** POST /auth/google/native/start — GoogleController_startNative */
export async function startGoogleNativeChallenge(
  signal?: AbortSignal,
): Promise<ApiResult<GoogleNativeStart>> {
  const result = await rawRequest<unknown>(API_PATHS.AUTH_GOOGLE_NATIVE_START, {
    method: 'POST',
    body: {},
    signal,
  });
  return parseResult(result, GoogleNativeStartSchema);
}

/** POST /auth/google/native — GoogleController_nativeLogin (GoogleNativeDto) */
export async function loginWithGoogleIdToken(
  idToken: string,
  challengeToken?: string,
  signal?: AbortSignal,
): Promise<ApiResult<AuthOutcome>> {
  const body: Schemas['GoogleNativeDto'] = {
    idToken,
    ...(challengeToken != null ? {challengeToken} : {}),
    clientPlatform: getClientPlatform(),
  };
  const result = await rawRequest<unknown>(API_PATHS.AUTH_GOOGLE_NATIVE, {
    method: 'POST',
    body,
    signal,
  });
  return mapResult(result, parseAuthOutcome);
}

/** POST /auth/google/link/challenge — GoogleController_sendLinkChallenge (GoogleLinkChallengeDto) */
export async function sendGoogleLinkChallenge(
  linkToken: string,
  channel: 'WHATSAPP' | 'EMAIL',
  signal?: AbortSignal,
): Promise<ApiResult<Challenge>> {
  const body: Schemas['GoogleLinkChallengeDto'] = {linkToken, channel};
  const result = await rawRequest<unknown>(API_PATHS.AUTH_GOOGLE_LINK_CHALLENGE, {
    method: 'POST',
    body,
    signal,
  });
  return parseResult(result, ChallengeSchema);
}

/** POST /auth/google/link/confirm — GoogleController_confirmLink (GoogleLinkConfirmDto) */
export async function confirmGoogleLink(
  linkToken: string,
  proof: {password: string} | {challengeId: string; otp: string},
  signal?: AbortSignal,
): Promise<ApiResult<AuthOutcome>> {
  const body: Schemas['GoogleLinkConfirmDto'] = {
    linkToken,
    clientPlatform: getClientPlatform(),
    ...proof,
  };
  const result = await rawRequest<unknown>(API_PATHS.AUTH_GOOGLE_LINK_CONFIRM, {
    method: 'POST',
    body,
    signal,
  });
  return mapResult(result, parseAuthOutcome);
}

/** POST /auth/phone-gate/send — AuthController_sendPhoneGateOtp (PhoneGateSendDto) */
export async function sendPhoneGateOtp(
  phoneVerificationToken: string,
  phoneNumber?: string,
  signal?: AbortSignal,
): Promise<ApiResult<Challenge>> {
  const body: Schemas['PhoneGateSendDto'] = {
    phoneVerificationToken,
    ...(phoneNumber != null ? {phoneNumber} : {}),
  };
  const result = await rawRequest<unknown>(API_PATHS.AUTH_PHONE_GATE_SEND, {
    method: 'POST',
    body,
    signal,
  });
  return parseResult(result, ChallengeSchema);
}

/** POST /auth/phone-gate/verify — AuthController_verifyPhoneGateOtp (PhoneGateVerifyDto) */
export async function verifyPhoneGateOtp(
  phoneVerificationToken: string,
  challengeId: string,
  otp: string,
  signal?: AbortSignal,
): Promise<ApiResult<AuthOutcome>> {
  const body: Schemas['PhoneGateVerifyDto'] = {
    phoneVerificationToken,
    challengeId,
    otp,
    clientPlatform: getClientPlatform(),
  };
  const result = await rawRequest<unknown>(API_PATHS.AUTH_PHONE_GATE_VERIFY, {
    method: 'POST',
    body,
    signal,
  });
  return mapResult(result, parseAuthOutcome);
}

/** POST /auth/mfa/verify — AuthController_verifyMfa (MfaLoginDto) */
export async function verifyMfa(
  mfaToken: string,
  factor: 'totp' | 'recovery_code',
  code: string,
  signal?: AbortSignal,
): Promise<ApiResult<AuthOutcome>> {
  const body: Schemas['MfaLoginDto'] =
    factor === 'totp' ? {mfaToken, code} : {mfaToken, recoveryCode: code};
  const result = await rawRequest<unknown>(API_PATHS.AUTH_MFA_VERIFY, {method: 'POST', body, signal});
  return mapResult(result, parseAuthOutcome);
}
