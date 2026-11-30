import { apiClient, setAccessToken } from './client';

export type LoginMethodKey = 'PASSWORD' | 'WHATSAPP_OTP' | 'EMAIL_OTP' | 'GOOGLE';

export interface AuthProviders {
  password: boolean;
  whatsappOtp: boolean;
  emailOtp: boolean;
  google: boolean;
  registration: boolean;
  passkeys: boolean;
}

export interface Challenge {
  challengeId: string;
  expiresIn: number;
  resendAvailableIn: number;
  deliveryChannel: 'whatsapp' | 'email';
  submissionStatus: 'accepted' | 'unknown' | 'dev_test_mode';
  maskedIdentifier: string;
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

export interface LoginRegistration {
  registrationRequired: true;
  registrationToken: string;
}

export type LoginOutcome = LoginSuccess | LoginMfa | LoginRegistration;

export const isSuccess = (r: LoginOutcome): r is LoginSuccess => 'tokens' in r;
export const isMfa = (r: LoginOutcome): r is LoginMfa => 'mfaToken' in r;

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
