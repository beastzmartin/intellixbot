import { apiClient, setAccessToken } from './client';

export type LoginMethodKey = 'PASSWORD' | 'WHATSAPP_OTP' | 'EMAIL_OTP' | 'GOOGLE';

export interface PasswordPolicyInfo {
  minLength: number;
  maxLength: number;
  requireUppercase: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
}

export interface AuthProviders {
  password: boolean;
  whatsappOtp: boolean;
  emailOtp: boolean;
  google: boolean;
  registration: boolean;
  registrationEnabled?: boolean;
  requirePhoneVerification?: boolean;
  requireEmailVerification?: boolean;
  passwordPolicy?: PasswordPolicyInfo;
  otpPolicy?: {
    expirySeconds: number;
    resendCooldownSeconds: number;
    maxAttempts: number;
  };
  termsUrl?: string;
  privacyUrl?: string;
  passkeys: boolean;
}

export interface Challenge {
  challengeId: string;
  expiresIn: number;
  resendAvailableIn: number;
  deliveryChannel: 'whatsapp' | 'email';
  submissionStatus: 'accepted' | 'unknown' | 'dev_test_mode';
  maskedIdentifier: string;
  maskedEmail?: string;
  maskedPhoneNumber?: string;
}

export interface AuthUser {
  id: string;
  phoneNumber: string | null;
  email: string | null;
  displayName: string | null;
  avatarUrl?: string | null;
  status: string;
  phoneVerified: boolean;
  emailVerified: boolean;
  onboardingCompleted: boolean;
}

export interface LoginSuccess {
  mfaRequired: false;
  user: AuthUser;
  isNewUser: boolean;
  accountAlreadyExisted: boolean;
  onboardingRequired: boolean;
  session: { id: string };
  tokens: { accessToken: string; expiresInSeconds: number };
}

export interface LoginMfa {
  mfaRequired: true;
  mfaToken: string;
  expiresIn: number;
}

export interface LoginPhoneGate {
  mfaRequired: false;
  phoneVerificationRequired: true;
  phoneVerificationToken: string;
  hasPhoneOnFile: boolean;
  maskedPhoneNumber?: string;
  userPreview: {
    displayName: string | null;
    email: string | null;
    avatarUrl: string | null;
  };
  expiresIn: number;
}

export interface LoginRegistration {
  registrationRequired: true;
  registrationToken: string;
  nextStep?: 'VERIFY_PHONE_OTP' | 'COMPLETE';
  email?: string;
  phoneNumber?: string;
  maskedEmail?: string;
  maskedPhoneNumber?: string;
  maskedIdentifier?: string;
  emailVerified?: boolean;
  displayName?: string;
  challenge?: Challenge;
}

export type LoginOutcome = LoginSuccess | LoginMfa | LoginPhoneGate | LoginRegistration;

export const isSuccess = (r: LoginOutcome): r is LoginSuccess => 'tokens' in r;
export const isMfa = (r: LoginOutcome): r is LoginMfa => 'mfaToken' in r;
export const isPhoneGate = (r: LoginOutcome): r is LoginPhoneGate =>
  'phoneVerificationRequired' in r && Boolean(r.phoneVerificationRequired);
export const isRegistration = (r: LoginOutcome): r is LoginRegistration =>
  'registrationRequired' in r && Boolean(r.registrationRequired);

export interface ActiveSession {
  id: string;
  clientPlatform: string;
  browser: string;
  os: string;
  deviceName: string;
  authMethods: LoginMethodKey[];
  mfaVerified: boolean;
  ipAddress: string | null;
  createdAt: string;
  lastActivityAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

const post = <T>(path: string, body: object = {}) =>
  apiClient<T>(path, { method: 'POST', body: JSON.stringify(body) });

async function login(path: string, body: object): Promise<LoginOutcome> {
  const res = await post<LoginOutcome>(path, body);
  if (isSuccess(res)) setAccessToken(res.tokens.accessToken, res.tokens.expiresInSeconds);
  return res;
}

export const authApi = {
  providers: () => apiClient<AuthProviders>('/auth/providers'),

  sendOtp: (phoneNumber: string) => post<Challenge>('/auth/send-otp', { phoneNumber }),
  sendEmailOtp: (email: string) => post<Challenge>('/auth/email-otp/send', { email }),
  resendOtp: (challengeId: string) => post<Challenge>('/auth/resend-otp', { challengeId }),
  verifyOtp: (b: { challengeId: string; otp: string; rememberMe?: boolean }) =>
    login('/auth/verify-otp', { ...b, clientPlatform: 'WEB' }),

  loginWithPassword: (b: { identifier: string; password: string; rememberMe: boolean }) =>
    login('/auth/login/password', { ...b, clientPlatform: 'WEB' }),
  verifyMfa: (b: { mfaToken: string; code?: string; recoveryCode?: string }) =>
    login('/auth/mfa/verify', b),

  register: (b: { identifier: string; displayName: string; password?: string; acceptTerms: boolean }) =>
    post<Challenge>('/auth/register', b),
  verifyRegistration: (b: { challengeId: string; otp: string }) =>
    login('/auth/register/verify', { ...b, clientPlatform: 'WEB' }),
  completeRegistration: (b: {
    registrationToken: string;
    displayName: string;
    password?: string;
    acceptTerms: boolean;
  }) => login('/auth/register/complete', { ...b, clientPlatform: 'WEB' }),

  startEmailRegistration: (b: {
    fullName: string;
    email: string;
    phoneNumber: string;
    defaultCountryCode?: string;
    password: string;
    confirmPassword?: string;
    acceptTerms: boolean;
  }) =>
    post<
      Challenge & {
        nextStep: 'VERIFY_EMAIL_OTP';
        email: string;
        phoneNumber: string;
        maskedPhoneNumber: string;
      }
    >('/auth/register/email-start', b),
  verifyEmailRegistration: (b: { challengeId: string; otp: string }) =>
    post<LoginRegistration>('/auth/register/email-verify', b),
  sendRegistrationPhoneOtp: (b: {
    registrationToken: string;
    phoneNumber: string;
    defaultCountryCode?: string;
    displayName?: string;
  }) => post<Challenge>('/auth/register/phone-send', b),
  verifyRegistrationPhoneOtp: (b: {
    registrationToken: string;
    challengeId: string;
    otp: string;
    displayName?: string;
    password?: string;
    acceptTerms?: boolean;
    mfaCode?: string;
    recoveryCode?: string;
    rememberMe?: boolean;
  }) => login('/auth/register/phone-verify', { ...b, clientPlatform: 'WEB' }),

  sendPhoneGateOtp: (b: {
    phoneVerificationToken: string;
    phoneNumber?: string;
    defaultCountryCode?: string;
  }) => post<Challenge & { phoneNumber: string }>('/auth/phone-gate/send', b),
  verifyPhoneGateOtp: (b: {
    phoneVerificationToken: string;
    challengeId: string;
    otp: string;
    resolutionToken?: string;
    mfaCode?: string;
    recoveryCode?: string;
    rememberMe?: boolean;
  }) => login('/auth/phone-gate/verify', { ...b, clientPlatform: 'WEB' }),

  sendGoogleLinkChallenge: (b: { linkToken: string; channel: 'WHATSAPP' | 'EMAIL' }) =>
    post<Challenge>('/auth/google/link/challenge', b),
  confirmGoogleLink: (b: {
    linkToken: string;
    password?: string;
    challengeId?: string;
    otp?: string;
    mfaCode?: string;
    recoveryCode?: string;
    rememberMe?: boolean;
  }) => login('/auth/google/link/confirm', { ...b, clientPlatform: 'WEB' }) as Promise<LoginOutcome & { redirect?: string | null }>,

  startActivation: (b: { token: string; channel: 'WHATSAPP' | 'EMAIL' }) =>
    post<Challenge>('/account-activation/start', b),
  verifyActivation: (b: {
    token: string;
    challengeId: string;
    otp: string;
    displayName?: string;
    acceptTerms?: boolean;
    rememberMe?: boolean;
  }) => login('/account-activation/verify', b),

  forgotPassword: (identifier: string) =>
    post<Challenge & { message: string }>('/auth/password/forgot', { identifier }),
  verifyForgotPassword: (b: { challengeId: string; otp: string }) =>
    post<{
      resetToken: string;
      additionalVerification: 'NONE' | 'MFA' | 'SECOND_CHANNEL';
      secondChallenge: Challenge | null;
    }>('/auth/password/forgot/verify', b),
  resetPassword: (b: {
    resetToken: string;
    newPassword: string;
    mfaCode?: string;
    recoveryCode?: string;
    secondOtp?: string;
    secondChallengeId?: string;
  }) => post<{ message: string }>('/auth/password/reset', b),

  startGoogle: (redirect?: string | null) =>
    post<{ authorizationUrl: string }>('/auth/google/start', redirect ? { redirect } : {}),
  exchangeGoogleCode: async (code: string): Promise<{ accessToken: string; expiresInSeconds: number }> => {
    const res = await post<{ tokens: { accessToken: string; expiresInSeconds: number } }>(
      '/auth/google/exchange',
      { code },
    );
    setAccessToken(res.tokens.accessToken, res.tokens.expiresInSeconds);
    return res.tokens;
  },
  linkGoogle: () => post<{ authorizationUrl: string }>('/auth/google/link/start'),

  logout: async (): Promise<void> => {
    try {
      await post('/auth/logout');
    } finally {
      setAccessToken(null);
    }
  },
  logoutAll: async (): Promise<void> => {
    await post('/auth/logout-all');
    setAccessToken(null);
  },

  getSessions: () => apiClient<ActiveSession[]>('/auth/sessions'),
  revokeSession: (id: string) => apiClient<{ message: string }>(`/auth/sessions/${id}`, { method: 'DELETE' }),
  revokeOtherSessions: () => post<{ message: string }>('/auth/sessions/revoke-others'),
};
