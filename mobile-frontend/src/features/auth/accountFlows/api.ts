/**
 * Repo unit 15 — pre-session bindings (verified in ../contracts/api/openapi.json).
 *
 *   POST /auth/register                RegisterDto {identifier, displayName, acceptTerms, password?, defaultCountryCode?}
 *   POST /auth/register/verify         VerifyRegistrationDto {challengeId, otp, clientPlatform}
 *   POST /auth/register/complete       CompleteRegistrationDto {registrationToken, displayName, acceptTerms, password?, clientPlatform}
 *   POST /auth/register/email-start    EmailRegisterStartDto {fullName, email, phoneNumber, password, confirmPassword?, acceptTerms}
 *   POST /auth/register/email-verify   VerifyRegistrationDto {challengeId, otp}
 *   POST /auth/register/phone-send     RegistrationPhoneSendDto {registrationToken, phoneNumber}
 *   POST /auth/register/phone-verify   RegistrationPhoneVerifyDto {registrationToken, challengeId, otp, acceptTerms, clientPlatform}
 *   POST /auth/password/forgot         ForgotPasswordDto {identifier}
 *   POST /auth/password/forgot/verify  ChallengeProofDto {challengeId, otp}
 *   POST /auth/password/reset          ResetPasswordDto {resetToken, newPassword, mfaCode?, recoveryCode?, secondOtp?, secondChallengeId?}
 *   GET  /auth/challenges/{id}         challenge status (polling)
 *   POST /account-activation/preview|start|verify
 *   GET  /invitations/token/{token}    public invitation preview
 *
 * Every call here is pre-session (rawRequest, no Authorization header) except
 * acceptActivatedInvitation, which uses the one-off activation access token.
 * Tokens travel only in bodies; nothing here logs or stores them.
 */

import {rawRequest, type ApiResult} from '../../../api/client';
import type {Schemas} from '../../../api/generated';
import {mapResult, parseResult} from '../../../api/parse';
import {API_PATHS, apiPaths, getClientPlatform} from '../../../config/api';
import {parseAuthOutcome, type AuthOutcome} from '../outcome';

import {
  ActivationPreviewSchema,
  ActivationVerifyResultSchema,
  ChallengeStatusSchema,
  EmailRegistrationStartSchema,
  InvitationPreviewSchema,
  IssuedChallengeSchema,
  MessageOnlySchema,
  ProviderPolicySchema,
  RegistrationTicketSchema,
  ResetTicketSchema,
  type ActivationPreview,
  type ActivationVerifyResult,
  type ChallengeStatus,
  type InvitationPreview,
  type IssuedChallenge,
  type ProviderPolicy,
  type RegistrationTicket,
  type ResetTicket,
} from './schemas';

const post = (path: string, body: unknown, signal?: AbortSignal): Promise<ApiResult<unknown>> =>
  rawRequest<unknown>(path, {method: 'POST', body, ...(signal != null ? {signal} : {})});

export async function fetchProviderPolicy(signal?: AbortSignal): Promise<ApiResult<ProviderPolicy>> {
  return parseResult(await rawRequest<unknown>(API_PATHS.AUTH_PROVIDERS, {method: 'GET', ...(signal != null ? {signal} : {})}), ProviderPolicySchema);
}

export async function fetchChallengeStatus(challengeId: string, signal?: AbortSignal): Promise<ApiResult<ChallengeStatus>> {
  return parseResult(await rawRequest<unknown>(apiPaths.authChallenge(challengeId), {method: 'GET', ...(signal != null ? {signal} : {})}), ChallengeStatusSchema);
}

// ------------------------------------------------------------ registration

export interface RegisterInput {
  identifier: string;
  displayName: string;
  password?: string | undefined;
  acceptTerms: true;
}

export async function startRegistration(input: RegisterInput): Promise<ApiResult<IssuedChallenge>> {
  const body: Schemas['RegisterDto'] = {
    identifier: input.identifier,
    displayName: input.displayName.trim(),
    acceptTerms: input.acceptTerms,
    ...(input.password != null && input.password !== '' ? {password: input.password} : {}),
  };
  return parseResult(await post(API_PATHS.AUTH_REGISTER, body), IssuedChallengeSchema);
}

/** Session, MFA, or (email that still needs a phone) a registration ticket. */
export type RegistrationVerifyResult = {kind: 'auth'; outcome: AuthOutcome} | {kind: 'ticket'; ticket: RegistrationTicket};

function parseVerifyResult(data: unknown): RegistrationVerifyResult | null {
  const ticket = RegistrationTicketSchema.safeParse(data);
  if (ticket.success) {
    return {kind: 'ticket', ticket: ticket.data};
  }
  const outcome = parseAuthOutcome(data);
  return outcome == null ? null : {kind: 'auth', outcome};
}

export async function verifyRegistration(challengeId: string, otp: string): Promise<ApiResult<RegistrationVerifyResult>> {
  const body: Schemas['VerifyRegistrationDto'] = {challengeId, otp, clientPlatform: getClientPlatform()};
  return mapResult(await post(API_PATHS.AUTH_REGISTER_VERIFY, body), parseVerifyResult);
}

export interface EmailRegisterInput {
  fullName: string;
  email: string;
  phoneNumber: string;
  password: string;
  acceptTerms: true;
}

export async function startEmailRegistration(input: EmailRegisterInput): Promise<ApiResult<IssuedChallenge>> {
  const body: Schemas['EmailRegisterStartDto'] = {
    fullName: input.fullName.trim(),
    email: input.email.trim(),
    phoneNumber: input.phoneNumber,
    password: input.password,
    confirmPassword: input.password,
    acceptTerms: input.acceptTerms,
  };
  return parseResult(await post(API_PATHS.AUTH_REGISTER_EMAIL_START, body), EmailRegistrationStartSchema);
}

export async function verifyEmailRegistration(challengeId: string, otp: string): Promise<ApiResult<RegistrationTicket>> {
  const body: Schemas['VerifyRegistrationDto'] = {challengeId, otp};
  return parseResult(await post(API_PATHS.AUTH_REGISTER_EMAIL_VERIFY, body), RegistrationTicketSchema);
}

export async function sendRegistrationPhoneOtp(registrationToken: string, phoneNumber: string): Promise<ApiResult<IssuedChallenge>> {
  const body: Schemas['RegistrationPhoneSendDto'] = {registrationToken, phoneNumber};
  return parseResult(await post(API_PATHS.AUTH_REGISTER_PHONE_SEND, body), IssuedChallengeSchema);
}

export async function verifyRegistrationPhoneOtp(registrationToken: string, challengeId: string, otp: string): Promise<ApiResult<AuthOutcome>> {
  const body: Schemas['RegistrationPhoneVerifyDto'] = {registrationToken, challengeId, otp, acceptTerms: true, clientPlatform: getClientPlatform()};
  return mapResult(await post(API_PATHS.AUTH_REGISTER_PHONE_VERIFY, body), parseAuthOutcome);
}

export async function completeRegistration(registrationToken: string, displayName: string, password?: string): Promise<ApiResult<AuthOutcome>> {
  const body: Schemas['CompleteRegistrationDto'] = {
    registrationToken,
    displayName: displayName.trim(),
    acceptTerms: true,
    clientPlatform: getClientPlatform(),
    ...(password != null && password !== '' ? {password} : {}),
  };
  return mapResult(await post(API_PATHS.AUTH_REGISTER_COMPLETE, body), parseAuthOutcome);
}

// ------------------------------------------------------------ password recovery

export async function startPasswordRecovery(identifier: string): Promise<ApiResult<IssuedChallenge>> {
  const body: Schemas['ForgotPasswordDto'] = {identifier};
  return parseResult(await post(API_PATHS.AUTH_PASSWORD_FORGOT, body), IssuedChallengeSchema);
}

export async function verifyPasswordRecovery(challengeId: string, otp: string): Promise<ApiResult<ResetTicket>> {
  const body: Schemas['ChallengeProofDto'] = {challengeId, otp};
  return parseResult(await post(API_PATHS.AUTH_PASSWORD_FORGOT_VERIFY, body), ResetTicketSchema);
}

export type ResetProof = {mfaCode: string} | {recoveryCode: string} | {secondOtp: string; secondChallengeId: string} | Record<string, never>;

export async function resetPassword(resetToken: string, newPassword: string, proof: ResetProof): Promise<ApiResult<unknown>> {
  const body: Schemas['ResetPasswordDto'] = {resetToken, newPassword, ...proof};
  return parseResult(await post(API_PATHS.AUTH_PASSWORD_RESET, body), MessageOnlySchema);
}

// ------------------------------------------------------------ activation (admin-created accounts)

export async function previewActivation(token: string): Promise<ApiResult<ActivationPreview>> {
  return parseResult(await post(API_PATHS.ACTIVATION_PREVIEW, {token}), ActivationPreviewSchema);
}

export async function startActivation(token: string, channel: 'WHATSAPP' | 'EMAIL'): Promise<ApiResult<IssuedChallenge>> {
  const body: Schemas['StartActivationDto'] = {token, channel};
  return parseResult(await post(API_PATHS.ACTIVATION_START, body), IssuedChallengeSchema);
}

export async function verifyActivation(token: string, challengeId: string, otp: string, displayName?: string): Promise<ApiResult<ActivationVerifyResult>> {
  const body: Schemas['VerifyActivationDto'] = {
    token,
    challengeId,
    otp,
    acceptTerms: true,
    rememberMe: false,
    ...(displayName != null && displayName.trim() !== '' ? {displayName: displayName.trim()} : {}),
  };
  return parseResult(await post(API_PATHS.ACTIVATION_VERIFY, body), ActivationVerifyResultSchema);
}

/**
 * Uses the activation access token exactly once: accept the invitation that
 * activation names, then end that browser-style session. The token is never stored.
 */
export async function acceptActivatedInvitation(accessToken: string, invitationId: string): Promise<ApiResult<unknown>> {
  const body: Schemas['AcceptInvitationDto'] = {};
  const accepted = await rawRequest<unknown>(apiPaths.invitationAccept(invitationId), {method: 'POST', body}, accessToken);
  await rawRequest<unknown>(API_PATHS.AUTH_LOGOUT, {method: 'POST'}, accessToken).catch(() => undefined);
  return parseResult(accepted, MessageOnlySchema);
}

export async function previewInvitationToken(token: string, signal?: AbortSignal): Promise<ApiResult<InvitationPreview>> {
  return parseResult(await rawRequest<unknown>(apiPaths.invitationByToken(token), {method: 'GET', ...(signal != null ? {signal} : {})}), InvitationPreviewSchema);
}
