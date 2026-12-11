/**
 * Auth feature domain types.
 *
 * These are the ONLY types screens may read from the coordinator.
 * No sensitive tokens (challengeId, mfaToken, phoneVerificationToken, linkToken, idToken) appear here.
 * The coordinator holds those in private fields.
 */

import type {MfaFactor} from './outcome';

/** A sign-in method the server reports as available (GET /auth/providers). */
export interface AuthProvider {
  id: 'whatsapp_otp' | 'email_password' | 'email_otp' | 'google';
  enabled: boolean;
}

export type OtpChannel = 'whatsapp' | 'email';

/** Which e-mail sign-in method the user picked on the method picker. */
export type EmailMethod = 'password' | 'otp';

export type AuthPhase =
  | 'idle'
  | 'loading-providers'
  | 'method-picker'
  | 'phone-input'
  | 'otp-sending'
  | 'otp-verify'
  | 'email-input'
  | 'password-input'
  | 'password-sending'
  | 'email-otp-sending'
  | 'email-otp-verify'
  | 'google-signing'
  | 'link-consent'
  | 'link-verify'
  | 'phone-gate-sending'
  | 'phone-gate-verify'
  | 'mfa-verify'
  | 'completing';

/** Display-only link challenge info. The actual challenge token stays private. */
export interface LinkChallengeDisplay {
  maskedExistingIdentifier: string;
  requiredProof: 'password' | 'otp' | 'unknown';
  providerLabel: string;
}

/** All fields are display-safe — no tokens, no challengeIds. */
export interface AuthCoordinatorState {
  readonly phase: AuthPhase;
  readonly providers: ReadonlyArray<AuthProvider> | null;
  readonly registrationEnabled?: boolean | undefined;
  readonly maskedDestination: string | null;
  readonly otpChannel: OtpChannel | null;
  readonly otpExpiresAt: number | null;
  readonly resendAvailableAt: number | null;
  readonly currentEmail: string | null;
  /** Set by selectEmailPassword / selectEmailOtp; decides what submitEmail does. */
  readonly emailMethod: EmailMethod | null;
  readonly linkChallengeDisplay: LinkChallengeDisplay | null;
  readonly mfaFactors: ReadonlyArray<MfaFactor> | null;
  readonly error: string | null;
  readonly submitting: boolean;
}

export type AuthCoordinatorListener = (state: AuthCoordinatorState) => void;
