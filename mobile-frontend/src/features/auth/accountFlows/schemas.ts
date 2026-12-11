/**
 * Repo unit 15 — pre-session response schemas (registration, recovery,
 * activation, invitation preview, challenge status, provider policy).
 *
 * Shapes were confirmed against an isolated live API (DB *_test) before
 * writing; sources: auth.service.ts, recovery.service.ts, challenge.service.ts
 * status(), account-security.service.ts providers(), account-activation.service.ts,
 * invitations.service.ts verifyInvitationToken().
 *
 * Secrets (registrationToken, resetToken, challengeId) are parsed here so the
 * coordinator can hold them privately; they never reach screen state.
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();

/** GET /auth/providers — the fields Part 5 adds to the Part 2 binding. */
export const ProviderPolicySchema = z.object({
  password: z.boolean(),
  whatsappOtp: z.boolean(),
  emailOtp: z.boolean(),
  google: z.boolean(),
  registration: z.boolean().optional(),
  registrationEnabled: z.boolean().optional(),
  requirePhoneVerification: z.boolean().optional(),
  requireEmailVerification: z.boolean().optional(),
  passwordPolicy: z
    .object({
      minLength: z.number(),
      maxLength: z.number(),
      requireUppercase: z.boolean(),
      requireNumber: z.boolean(),
      requireSpecial: z.boolean(),
    })
    .optional(),
  otpPolicy: z
    .object({expirySeconds: z.number(), resendCooldownSeconds: z.number(), maxAttempts: z.number()})
    .optional(),
  termsUrl: nstr,
  privacyUrl: nstr,
});
export type ProviderPolicy = z.infer<typeof ProviderPolicySchema>;

/** challenge.service.ts issue() — also returned by register, forgot, activation start. */
export const IssuedChallengeSchema = z.object({
  challengeId: str,
  expiresIn: z.number(),
  resendAvailableIn: z.number(),
  deliveryChannel: z.string().optional(),
  submissionStatus: z.string().optional(),
  maskedIdentifier: nstr,
  maskedPhoneNumber: nstr,
  maskedEmail: nstr,
});
export type IssuedChallenge = z.infer<typeof IssuedChallengeSchema>;

/** GET /auth/challenges/{id} — server-driven deadlines for polling. */
export const ChallengeStatusSchema = z.object({
  challengeId: str,
  status: str,
  channel: str,
  expiresAt: str,
  resendAvailableAt: nstr,
  attemptsRemaining: z.number(),
});
export type ChallengeStatus = z.infer<typeof ChallengeStatusSchema>;

/** POST /auth/register/email-start. */
export const EmailRegistrationStartSchema = IssuedChallengeSchema.extend({
  nextStep: z.literal('VERIFY_EMAIL_OTP'),
});

/** auth.service.ts RegistrationRequired (email verified; phone still to prove). */
export const RegistrationTicketSchema = z.object({
  registrationRequired: z.literal(true),
  registrationToken: str,
  nextStep: z.enum(['VERIFY_PHONE_OTP', 'COMPLETE']).optional(),
  maskedIdentifier: nstr,
  maskedEmail: nstr,
  maskedPhoneNumber: nstr,
  displayName: nstr,
  challenge: IssuedChallengeSchema.nullable().optional(),
});
export type RegistrationTicket = z.infer<typeof RegistrationTicketSchema>;

/** POST /auth/password/forgot/verify. */
export const ResetTicketSchema = z.object({
  resetToken: str,
  expiresIn: z.number(),
  additionalVerification: z.enum(['NONE', 'MFA', 'SECOND_CHANNEL']),
  secondChallenge: IssuedChallengeSchema.nullable().optional(),
});
export type ResetTicket = z.infer<typeof ResetTicketSchema>;

export const MessageOnlySchema = z.object({message: nstr}).passthrough();

/** POST /account-activation/preview — display data only (no contact values, only masked). */
export const ActivationPreviewSchema = z.object({
  invitationId: str,
  fullName: nstr,
  workspace: z.object({name: str, logoUrl: nstr, brandName: nstr, brandColor: nstr, status: nstr}).nullable(),
  role: str,
  inviter: nstr,
  personalMessage: nstr,
  designation: nstr,
  expiresAt: str,
  setupPassword: z.boolean(),
  channels: z.array(z.object({channel: z.enum(['WHATSAPP', 'EMAIL']), masked: str, available: z.boolean()})),
});
export type ActivationPreview = z.infer<typeof ActivationPreviewSchema>;

/**
 * POST /account-activation/verify. The controller calls publicTokens() without
 * a client platform, so a native caller receives an access token but no refresh
 * token (KNOWN_ISSUES MOB15-001). The app uses that access token once, to accept
 * the invitation, then asks the person to sign in normally.
 */
export const ActivationVerifySchema = z.object({
  invitationId: str,
  tokens: z.object({accessToken: str, expiresInSeconds: z.number(), refreshToken: z.string().optional()}),
  session: z.object({id: str}).optional(),
  user: z.object({id: str}).passthrough().optional(),
});
export type ActivationVerify = z.infer<typeof ActivationVerifySchema>;

/**
 * The contact was proven, but the account still has a sign-in step to finish (the platform's
 * mobile-verification gate, or two-factor). No token is issued; the person completes it in the
 * normal sign-in, then joins from Received invitations (P0-1).
 */
export const ActivationPendingSignInSchema = z
  .object({
    invitationId: str,
    phoneVerificationRequired: z.boolean().optional(),
    mfaRequired: z.boolean().optional(),
  })
  .passthrough()
  .refine(v => v.phoneVerificationRequired === true || v.mfaRequired === true);
export const ActivationVerifyResultSchema = z.union([ActivationVerifySchema, ActivationPendingSignInSchema]);
export type ActivationVerifyResult = z.infer<typeof ActivationVerifyResultSchema>;

export function activationNeedsSignIn(r: ActivationVerifyResult): r is z.infer<typeof ActivationPendingSignInSchema> {
  return !('tokens' in r);
}

/** GET /invitations/token/{token} — public preview (invitations.service.ts verifyInvitationToken). */
export const InvitationPreviewSchema = z.object({
  id: str,
  status: str,
  invitationType: str,
  kind: nstr,
  expiresAt: str,
  fullName: nstr,
  designation: nstr,
  personalMessage: nstr,
  isReusableLink: z.boolean().optional(),
  maskedPhone: nstr,
  workspace: z.object({id: str, name: str, logoUrl: nstr}).nullable().optional(),
  organization: z.object({id: str, name: str}).nullable().optional(),
  role: z.object({id: str, name: str}).nullable().optional(),
  inviter: z.object({displayName: nstr}).nullable().optional(),
  projects: z.array(z.object({id: str, name: str})).optional(),
  departments: z.array(z.object({id: str, name: str})).optional(),
});
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;
