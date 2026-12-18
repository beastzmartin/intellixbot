/**
 * Auth coordinator — verified bindings (Part 2 rebinding).
 * Network is mocked at the operations boundary; outcome shapes come from outcome.ts.
 */

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {configure: jest.fn(), signIn: jest.fn(), signOut: jest.fn().mockResolvedValue(undefined)},
}));
jest.mock('../../src/features/auth/operations', () => ({
  fetchProviders: jest.fn(),
  requestOtp: jest.fn(),
  resendOtp: jest.fn(),
  verifyOtp: jest.fn(),
  loginWithPassword: jest.fn(),
  requestEmailOtp: jest.fn(),
  startGoogleNativeChallenge: jest.fn(),
  loginWithGoogleIdToken: jest.fn(),
  sendGoogleLinkChallenge: jest.fn(),
  confirmGoogleLink: jest.fn(),
  sendPhoneGateOtp: jest.fn(),
  verifyPhoneGateOtp: jest.fn(),
  verifyMfa: jest.fn(),
}));
jest.mock('../../src/session', () => ({
  sessionEntryPoints: {acceptAuthResponse: jest.fn().mockResolvedValue(undefined)},
}));
jest.mock('../../src/config/environment', () => ({
  getEnvironment: () => ({googleWebClientId: 'web-client', googleIosClientId: null}),
}));

import {authCoordinator} from '../../src/features/auth/coordinator';
import * as ops from '../../src/features/auth/operations';
import type {AuthOutcome} from '../../src/features/auth/outcome';
import {setGoogleIdentityAdapter} from '../../src/infrastructure/auth/googleIdentity';
import {sessionEntryPoints} from '../../src/session';

const m = ops as jest.Mocked<typeof ops>;
const googleIdentity = {isAvailable: () => true, signInWithNonce: jest.fn<Promise<string | null>, [{webClientId: string; iosClientId: string | null; nonce: string}]>()};
setGoogleIdentityAdapter(googleIdentity);
const jwtWithNonce = (nonce: string): string => {
  const b64 = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({alg: 'RS256'})}.${b64({nonce, sub: 'g'})}.sig`;
};
const accept = sessionEntryPoints.acceptAuthResponse as jest.Mock;

const CHALLENGE = {challengeId: 'c1', expiresIn: 300, resendAvailableIn: 60, maskedIdentifier: '+91******01'};
const SESSION: AuthOutcome = {
  outcome: 'SESSION',
  accessToken: 'at',
  refreshToken: 'rt',
  expiresIn: 900,
  sessionId: 's1',
  userId: 'u1',
  phone: '+919800000001',
};
const ok = <T,>(data: T) => ({ok: true as const, status: 200, data});
const fail = (status: number, code?: string, detail?: string) => ({
  ok: false as const,
  status,
  problem: {type: 'about:blank', title: 'Error', status, code, detail},
  isNetworkError: false,
  isCancelled: false,
});

beforeEach(() => {
  jest.clearAllMocks();
  authCoordinator.reset();
});

describe('AuthCoordinator', () => {
  it('shows only the methods the server confirms', async () => {
    m.fetchProviders.mockResolvedValueOnce(ok({password: false, whatsappOtp: true, emailOtp: false, google: true}));
    await authCoordinator.loadProviders();
    const s = authCoordinator.getState();
    expect(s.phase).toBe('method-picker');
    expect(s.providers?.filter(p => p.enabled).map(p => p.id)).toEqual(['whatsapp_otp', 'google']);
    expect(s.registrationEnabled).toBe(true);
  });

  it('tracks disabled registration when server sets registration or registrationEnabled false', async () => {
    m.fetchProviders.mockResolvedValueOnce(
      ok({password: true, whatsappOtp: true, emailOtp: false, google: false, registration: false}),
    );
    await authCoordinator.loadProviders();
    expect(authCoordinator.getState().registrationEnabled).toBe(false);

    m.fetchProviders.mockResolvedValueOnce(
      ok({password: true, whatsappOtp: true, emailOtp: false, google: false, registration: true, registrationEnabled: false}),
    );
    await authCoordinator.loadProviders();
    expect(authCoordinator.getState().registrationEnabled).toBe(false);
  });

  it('hides every method when provider discovery fails', async () => {
    m.fetchProviders.mockResolvedValueOnce(fail(503, undefined, 'Try later'));
    await authCoordinator.loadProviders();
    expect(authCoordinator.getState().providers).toEqual([]);
    expect(authCoordinator.getState().error).toBe('Try later');
  });

  it('runs WhatsApp OTP send → verify → session', async () => {
    m.requestOtp.mockResolvedValueOnce(ok(CHALLENGE));
    await authCoordinator.submitPhone('+919800000001');
    expect(authCoordinator.getState().phase).toBe('otp-verify');
    expect(authCoordinator.getState().maskedDestination).toBe('+91******01');
    expect(JSON.stringify(authCoordinator.getState())).not.toContain('c1');

    m.verifyOtp.mockResolvedValueOnce(ok(SESSION));
    await authCoordinator.submitOtp('123456');
    expect(m.verifyOtp).toHaveBeenCalledWith('c1', '123456');
    expect(accept).toHaveBeenCalledWith(expect.objectContaining({refreshToken: 'rt', sessionId: 's1', userId: 'u1'}));
    expect(authCoordinator.getState().phase).toBe('idle');
  });

  it('resends through the challenge id', async () => {
    m.requestOtp.mockResolvedValueOnce(ok(CHALLENGE));
    await authCoordinator.submitPhone('+919800000001');
    m.resendOtp.mockResolvedValueOnce(ok({...CHALLENGE, challengeId: 'c2'}));
    await authCoordinator.resendOtp();
    expect(m.resendOtp).toHaveBeenCalledWith('c1');
    m.verifyOtp.mockResolvedValueOnce(ok(SESSION));
    await authCoordinator.submitOtp('111111');
    expect(m.verifyOtp).toHaveBeenCalledWith('c2', '111111');
  });

  it('MFA: sends mfaToken with the chosen factor', async () => {
    m.requestOtp.mockResolvedValueOnce(ok(CHALLENGE));
    await authCoordinator.submitPhone('+919800000001');
    m.verifyOtp.mockResolvedValueOnce(ok({outcome: 'MFA_REQUIRED', mfaToken: 'mfa1', factors: ['totp', 'recovery_code']}));
    await authCoordinator.submitOtp('123456');
    expect(authCoordinator.getState().phase).toBe('mfa-verify');
    expect(authCoordinator.getState().mfaFactors).toEqual(['totp', 'recovery_code']);
    m.verifyMfa.mockResolvedValueOnce(ok(SESSION));
    await authCoordinator.submitMfa('recovery_code', 'ABCD-EFGH');
    expect(m.verifyMfa).toHaveBeenCalledWith('mfa1', 'recovery_code', 'ABCD-EFGH');
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it('phone gate: sends the verification token, then verifies', async () => {
    m.loginWithPassword.mockResolvedValueOnce(
      ok({outcome: 'PHONE_VERIFY_GATE', phoneVerificationToken: 'pvt', maskedPhone: '+91****01', hasPhoneOnFile: true}),
    );
    m.sendPhoneGateOtp.mockResolvedValueOnce(ok({...CHALLENGE, challengeId: 'g1'}));
    await authCoordinator.submitEmailPassword('sam@example.com', 'pw');
    expect(m.sendPhoneGateOtp).toHaveBeenCalledWith('pvt');
    expect(authCoordinator.getState().phase).toBe('phone-gate-verify');
    m.verifyPhoneGateOtp.mockResolvedValueOnce(ok(SESSION));
    await authCoordinator.submitPhoneGateOtp('222222');
    expect(m.verifyPhoneGateOtp).toHaveBeenCalledWith('pvt', 'g1', '222222');
    expect(accept).toHaveBeenCalled();
  });

  it('registration-required is reported, never turned into a session', async () => {
    m.requestOtp.mockResolvedValueOnce(ok(CHALLENGE));
    await authCoordinator.submitPhone('+919800000001');
    m.verifyOtp.mockResolvedValueOnce(ok({outcome: 'REGISTRATION_REQUIRED', maskedIdentifier: null}));
    await authCoordinator.submitOtp('123456');
    expect(accept).not.toHaveBeenCalled();
    expect(authCoordinator.getState().error).toMatch(/Choose “Create account” to sign up/);
  });

  it('Google link: OTP proof uses the link token and the issued challenge', async () => {
    m.startGoogleNativeChallenge.mockResolvedValueOnce(
      ok({challengeToken: 'ct-1', nonce: 'nonce-1', expiresIn: 600}),
    );
    const idt = jwtWithNonce('nonce-1');
    googleIdentity.signInWithNonce.mockResolvedValueOnce(idt);
    m.loginWithGoogleIdToken.mockResolvedValueOnce(
      ok({outcome: 'OAUTH_LINK_CHALLENGE', linkToken: 'lt', maskedExistingIdentifier: 's***@x.com', requiredProof: 'otp', otpChannel: 'WHATSAPP'}),
    );
    await authCoordinator.signInWithGoogle();
    expect(googleIdentity.signInWithNonce).toHaveBeenCalledWith({webClientId: 'web-client', iosClientId: null, nonce: 'nonce-1'});
    expect(m.loginWithGoogleIdToken).toHaveBeenCalledWith(idt, 'ct-1');
    expect(authCoordinator.getState().phase).toBe('link-consent');
    m.sendGoogleLinkChallenge.mockResolvedValueOnce(ok({...CHALLENGE, challengeId: 'l1'}));
    await authCoordinator.confirmLink();
    expect(m.sendGoogleLinkChallenge).toHaveBeenCalledWith('lt', 'WHATSAPP');
    m.confirmGoogleLink.mockResolvedValueOnce(ok(SESSION));
    await authCoordinator.submitLinkProof({otpCode: '333333'});
    expect(m.confirmGoogleLink).toHaveBeenCalledWith('lt', {challengeId: 'l1', otp: '333333'});
    expect(accept).toHaveBeenCalled();
  });

  it('discards a superseded response', async () => {
    let release: (v: unknown) => void = () => undefined;
    m.requestOtp.mockImplementationOnce(() => new Promise(r => (release = r as (v: unknown) => void)) as never);
    const pending = authCoordinator.submitPhone('+919800000001');
    authCoordinator.goBackToMethodPicker();
    release(ok(CHALLENGE));
    await pending;
    expect(authCoordinator.getState().phase).toBe('method-picker');
  });

  // MOB-AUTH-001: "Continue with Email" must reach the password screen.
  it('email + password: e-mail screen advances to the password screen, then signs in', async () => {
    authCoordinator.selectEmailPassword();
    expect(authCoordinator.getState()).toMatchObject({phase: 'email-input', emailMethod: 'password'});

    await authCoordinator.submitEmail('  demo@example.com ');
    expect(authCoordinator.getState()).toMatchObject({phase: 'password-input', currentEmail: 'demo@example.com', error: null});
    expect(m.loginWithPassword).not.toHaveBeenCalled();
    expect(m.requestEmailOtp).not.toHaveBeenCalled();

    m.loginWithPassword.mockResolvedValueOnce(ok(SESSION));
    await authCoordinator.submitEmailPassword('demo@example.com', 'pw');
    expect(m.loginWithPassword).toHaveBeenCalledWith('demo@example.com', 'pw');
    expect(accept).toHaveBeenCalledWith(expect.objectContaining({sessionId: 's1'}));
    expect(authCoordinator.getState().phase).toBe('idle');
  });

  it('email + password: a wrong password stays on the password screen with the error', async () => {
    authCoordinator.selectEmailPassword();
    await authCoordinator.submitEmail('demo@example.com');
    m.loginWithPassword.mockResolvedValueOnce(fail(401, 'INVALID_CREDENTIALS', 'Wrong e-mail or password.'));
    await authCoordinator.submitEmailPassword('demo@example.com', 'bad');
    expect(authCoordinator.getState()).toMatchObject({
      phase: 'password-input',
      currentEmail: 'demo@example.com',
      error: 'Wrong e-mail or password.',
      submitting: false,
    });
    expect(accept).not.toHaveBeenCalled();
  });

  it('email + password: back from the password screen keeps the typed address', async () => {
    authCoordinator.selectEmailPassword();
    await authCoordinator.submitEmail('demo@example.com');
    authCoordinator.goBackToEmailInput();
    expect(authCoordinator.getState()).toMatchObject({phase: 'email-input', currentEmail: 'demo@example.com', emailMethod: 'password'});
  });

  it('email code: the e-mail screen requests an e-mail OTP and verifies it', async () => {
    authCoordinator.selectEmailOtp();
    expect(authCoordinator.getState().emailMethod).toBe('otp');
    m.requestEmailOtp.mockResolvedValueOnce(ok({...CHALLENGE, challengeId: 'e1', maskedIdentifier: 'd***@example.com'}));
    await authCoordinator.submitEmail('demo@example.com');
    expect(m.requestEmailOtp).toHaveBeenCalledWith('demo@example.com');
    expect(authCoordinator.getState()).toMatchObject({phase: 'email-otp-verify', otpChannel: 'email', maskedDestination: 'd***@example.com'});

    m.verifyOtp.mockResolvedValueOnce(ok(SESSION));
    await authCoordinator.submitEmailOtp('333333');
    expect(m.verifyOtp).toHaveBeenCalledWith('e1', '333333');
    expect(accept).toHaveBeenCalled();
  });

  it('submitEmail ignores a blank address', async () => {
    authCoordinator.selectEmailPassword();
    await authCoordinator.submitEmail('   ');
    expect(authCoordinator.getState().phase).toBe('email-input');
  });
});
