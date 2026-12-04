/// <reference types="node" />
/**
 * Repo unit 15 contract verification: every bound method + path exists in
 * contracts/api/openapi.json, one binding per operation, pre-session paths
 * never carry a token, and skipped legacy aliases stay unbound.
 */
import * as fs from 'fs';
import * as path from 'path';

import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PATHS, API_PREFIX, PRE_SESSION_PATHS, apiPaths} from '../../../src/config/api';

const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8')) as {paths: Record<string, Record<string, unknown>>};

export const PART15_BINDINGS: ReadonlyArray<[string, string]> = [
  ['post', API_PATHS.AUTH_REGISTER],
  ['post', API_PATHS.AUTH_REGISTER_VERIFY],
  ['post', API_PATHS.AUTH_REGISTER_COMPLETE],
  ['post', API_PATHS.AUTH_REGISTER_EMAIL_START],
  ['post', API_PATHS.AUTH_REGISTER_EMAIL_VERIFY],
  ['post', API_PATHS.AUTH_REGISTER_PHONE_SEND],
  ['post', API_PATHS.AUTH_REGISTER_PHONE_VERIFY],
  ['post', API_PATHS.AUTH_PASSWORD_FORGOT],
  ['post', API_PATHS.AUTH_PASSWORD_FORGOT_VERIFY],
  ['post', API_PATHS.AUTH_PASSWORD_RESET],
  ['post', API_PATHS.AUTH_LOGOUT_ALL],
  ['get', API_PATHS.AUTH_ME],
  ['get', apiPaths.authChallenge('{challengeId}')],
  ['post', API_PATHS.ACTIVATION_PREVIEW],
  ['post', API_PATHS.ACTIVATION_START],
  ['post', API_PATHS.ACTIVATION_VERIFY],
  ['get', API_PATHS.USERS_ME],
  ['patch', API_PATHS.USERS_ME],
  ['post', API_PATHS.USERS_ME_AVATAR],
  ['post', API_PATHS.USERS_ME_ONBOARDING],
  ['get', API_PATHS.ME_ONBOARDING],
  ['patch', API_PATHS.ME_ONBOARDING],
  ['post', apiPaths.onboardingStep('welcome')],
  ['post', apiPaths.onboardingStep('workspace')],
  ['post', apiPaths.onboardingStep('join')],
  ['post', apiPaths.onboardingStep('business')],
  ['post', apiPaths.onboardingStep('profile')],
  ['post', apiPaths.onboardingStep('team')],
  ['post', apiPaths.onboardingStep('first-action')],
  ['post', apiPaths.onboardingStep('skip')],
  ['get', API_PATHS.ME_ONBOARDING_CHECKLIST],
  ['post', API_PATHS.ME_ONBOARDING_CHECKLIST_DISMISS],
  ['get', API_PATHS.ACCOUNT_SECURITY_EVENTS],
  ['post', API_PATHS.ACCOUNT_IDENTIFIERS_RESOLVE],
  ['delete', '/account/identifiers/{type}'],
  ['patch', '/account/login-methods/{method}'],
  ['delete', API_PATHS.ACCOUNT_GOOGLE],
  ['post', API_PATHS.ACCOUNT_MFA_TOTP],
  ['post', API_PATHS.ACCOUNT_MFA_TOTP_CONFIRM],
  ['post', API_PATHS.ACCOUNT_MFA_TOTP_DISABLE],
  ['post', API_PATHS.ACCOUNT_MFA_RECOVERY_CODES],
];

describe('repo unit 15 contract bindings', () => {
  it.each(PART15_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]).toBeDefined();
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('binds each operation once', () => {
    const keys = PART15_BINDINGS.map(([v, p]) => `${v} ${p}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('builds parameterised paths that match the contract templates', () => {
    expect(apiPaths.accountIdentifier('email')).toBe('/account/identifiers/email');
    expect(apiPaths.accountLoginMethod('EMAIL_OTP')).toBe('/account/login-methods/EMAIL_OTP');
    expect(apiPaths.invitationByToken('a/b')).toBe('/invitations/token/a%2Fb');
  });

  it('treats every pre-session flow as public (no bearer token)', () => {
    for (const p of [API_PATHS.AUTH_REGISTER, API_PATHS.AUTH_PASSWORD_FORGOT, API_PATHS.AUTH_PASSWORD_RESET, API_PATHS.AUTH_CHALLENGES, API_PATHS.ACTIVATION_PREVIEW, API_PATHS.ACTIVATION_START, API_PATHS.ACTIVATION_VERIFY, API_PATHS.INVITATION_TOKEN]) {
      expect(PRE_SESSION_PATHS.has(p)).toBe(true);
    }
    expect(PRE_SESSION_PATHS.has(API_PATHS.AUTH_LOGOUT_ALL)).toBe(false);
  });

  it('does not bind the legacy aliases or web-only redirects', () => {
    const src = ['features/auth/operations.ts', 'features/auth/accountFlows/api.ts', 'config/api.ts'].map(f => fs.readFileSync(path.resolve(__dirname, '../../../src', f), 'utf8')).join('\n');
    for (const skipped of ['/auth/send-otp', '/auth/verify-otp', '/auth/resend-otp', '/auth/google/start', '/auth/google/callback', '/auth/google/link/start']) {
      expect(src).not.toContain(`'${skipped}'`);
    }
  });
});
