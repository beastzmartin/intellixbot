/**
 * Maps the server's sign-in responses onto the coordinator's outcome union.
 *
 * Verified response variants (backend source, no response schema in the contract):
 *  - LoginSuccess          login.service.ts        { user, session:{id}, tokens }
 *  - LoginMfaRequired      login.service.ts        { mfaRequired:true, mfaToken, mfaMethods }
 *  - LoginPhoneGateRequired login.service.ts       { phoneVerificationRequired:true, phoneVerificationToken, ... }
 *  - RegistrationRequired  auth.service.ts         { registrationRequired:true, registrationToken, ... }
 *  - Google native         google.controller.ts    LoginResult | { kind:'LINK_REQUIRED', linkToken, ... } | { kind:'REGISTER', ... }
 *
 * Tokens stay inside this union and the coordinator's private fields; screens
 * only ever see AuthCoordinatorState.
 */

import {
  GoogleLinkRequiredSchema,
  GoogleRegisterSchema,
  LoginMfaSchema,
  LoginPhoneGateSchema,
  LoginSuccessSchema,
  RegistrationRequiredSchema,
} from '../../api/responses';

export type MfaFactor = 'totp' | 'recovery_code';

export type AuthOutcome =
  | {
      outcome: 'SESSION';
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      sessionId: string;
      userId: string;
      phone: string | null;
    }
  | {outcome: 'MFA_REQUIRED'; mfaToken: string; factors: MfaFactor[]}
  | {
      outcome: 'PHONE_VERIFY_GATE';
      phoneVerificationToken: string;
      maskedPhone: string | null;
      hasPhoneOnFile: boolean;
    }
  | {
      outcome: 'OAUTH_LINK_CHALLENGE';
      linkToken: string;
      maskedExistingIdentifier: string;
      requiredProof: 'password' | 'otp';
      otpChannel: 'WHATSAPP' | 'EMAIL' | null;
    }
  | {outcome: 'REGISTRATION_REQUIRED'; maskedIdentifier: string | null}
  /** Server signed in but returned no refresh token (e.g. clientPlatform missing). */
  | {outcome: 'SESSION_WITHOUT_REFRESH'};

export function parseAuthOutcome(data: unknown): AuthOutcome | null {
  const success = LoginSuccessSchema.safeParse(data);
  if (success.success) {
    const {tokens, session, user} = success.data;
    if (tokens.refreshToken == null || tokens.refreshToken === '') {
      return {outcome: 'SESSION_WITHOUT_REFRESH'};
    }
    return {
      outcome: 'SESSION',
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresInSeconds,
      sessionId: session.id,
      userId: user.id,
      phone: user.phoneNumber ?? null,
    };
  }

  const mfa = LoginMfaSchema.safeParse(data);
  if (mfa.success) {
    return {
      outcome: 'MFA_REQUIRED',
      mfaToken: mfa.data.mfaToken,
      factors: mfa.data.mfaMethods.map(m => (m === 'TOTP' ? 'totp' : 'recovery_code')),
    };
  }

  const gate = LoginPhoneGateSchema.safeParse(data);
  if (gate.success) {
    return {
      outcome: 'PHONE_VERIFY_GATE',
      phoneVerificationToken: gate.data.phoneVerificationToken,
      maskedPhone: gate.data.maskedPhoneNumber ?? null,
      hasPhoneOnFile: gate.data.hasPhoneOnFile,
    };
  }

  const link = GoogleLinkRequiredSchema.safeParse(data);
  if (link.success) {
    const methods = link.data.availableMethods;
    const otpChannel = methods.includes('WHATSAPP_OTP')
      ? 'WHATSAPP'
      : methods.includes('EMAIL_OTP')
        ? 'EMAIL'
        : null;
    return {
      outcome: 'OAUTH_LINK_CHALLENGE',
      linkToken: link.data.linkToken,
      maskedExistingIdentifier: link.data.maskedPhoneNumber ?? link.data.maskedEmail,
      requiredProof: otpChannel != null ? 'otp' : 'password',
      otpChannel,
    };
  }

  const registration = RegistrationRequiredSchema.safeParse(data);
  if (registration.success) {
    return {
      outcome: 'REGISTRATION_REQUIRED',
      maskedIdentifier: registration.data.maskedIdentifier ?? null,
    };
  }
  if (GoogleRegisterSchema.safeParse(data).success) {
    return {outcome: 'REGISTRATION_REQUIRED', maskedIdentifier: null};
  }

  return null;
}
