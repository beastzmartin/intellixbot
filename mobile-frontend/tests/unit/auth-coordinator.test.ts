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
import {sessionEntryPoints} from '../../src/session';

const m = ops as jest.Mocked<typeof ops>;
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
    const {GoogleSignin} = jest.requireMock('@react-native-google-signin/google-signin');
    GoogleSignin.signIn.mockResolvedValueOnce({type: 'success', data: {idToken: 'idt'}});
    m.loginWithGoogleIdToken.mockResolvedValueOnce(
      ok({outcome: 'OAUTH_LINK_CHALLENGE', linkToken: 'lt', maskedExistingIdentifier: 's***@x.com', requiredProof: 'otp', otpChannel: 'WHATSAPP'}),
    );
    await authCoordinator.signInWithGoogle();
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
});
