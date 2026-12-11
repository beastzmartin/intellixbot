/**
 * Repo unit 15 — registration, recovery and activation state transitions,
 * expired / exhausted codes, polling lifecycle and interrupted activation.
 * Network is mocked at the accountFlows/api boundary.
 */

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {configure: jest.fn(), signIn: jest.fn(), signOut: jest.fn().mockResolvedValue(undefined)},
}));
jest.mock('../../../src/features/auth/accountFlows/api', () => ({
  fetchProviderPolicy: jest.fn(),
  fetchChallengeStatus: jest.fn(),
  startRegistration: jest.fn(),
  verifyRegistration: jest.fn(),
  startEmailRegistration: jest.fn(),
  verifyEmailRegistration: jest.fn(),
  sendRegistrationPhoneOtp: jest.fn(),
  verifyRegistrationPhoneOtp: jest.fn(),
  completeRegistration: jest.fn(),
  startPasswordRecovery: jest.fn(),
  verifyPasswordRecovery: jest.fn(),
  resetPassword: jest.fn(),
  previewActivation: jest.fn(),
  startActivation: jest.fn(),
  verifyActivation: jest.fn(),
  acceptActivatedInvitation: jest.fn(),
  previewInvitationToken: jest.fn(),
}));
jest.mock('../../../src/features/auth/operations', () => ({resendOtp: jest.fn()}));
jest.mock('../../../src/features/auth/coordinator', () => ({authCoordinator: {continueWith: jest.fn().mockResolvedValue(undefined)}}));

import * as api from '../../../src/features/auth/accountFlows/api';
import {accountFlowCoordinator as flow} from '../../../src/features/auth/accountFlows/coordinator';
import {
  challengeClock,
  parseAccountLink,
  passwordProblems,
  registrationVariants,
  shouldPollChallenge,
  validateRegistration,
} from '../../../src/features/auth/accountFlows/logic';
import type {ProviderPolicy} from '../../../src/features/auth/accountFlows/schemas';
import {authCoordinator} from '../../../src/features/auth/coordinator';
import * as ops from '../../../src/features/auth/operations';

const m = api as jest.Mocked<typeof api>;
const ok = <T,>(data: T) => ({ok: true as const, status: 200, data});
const fail = (status: number, code?: string, detail?: string) => ({ok: false as const, status, problem: {type: 'about:blank', title: 'Error', status, code, detail}, isNetworkError: false, isCancelled: false});
const CHALLENGE = {challengeId: 'secret-challenge', expiresIn: 300, resendAvailableIn: 60, maskedIdentifier: '+1******61'};
const POLICY: ProviderPolicy = {
  password: true,
  whatsappOtp: true,
  emailOtp: true,
  google: false,
  registration: true,
  registrationEnabled: true,
  requirePhoneVerification: true,
  passwordPolicy: {minLength: 8, maxLength: 128, requireUppercase: true, requireNumber: true, requireSpecial: false},
};
const SESSION = {outcome: 'SESSION' as const, accessToken: 'at', refreshToken: 'rt', expiresIn: 900, sessionId: 's', userId: 'u', phone: null};

beforeEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
  flow.exit();
  m.fetchProviderPolicy.mockResolvedValue(ok(POLICY));
  m.fetchChallengeStatus.mockResolvedValue(ok({challengeId: 'secret-challenge', status: 'SENT', channel: 'WHATSAPP', expiresAt: new Date(Date.now() + 300_000).toISOString(), resendAvailableAt: null, attemptsRemaining: 5}));
});

const stateText = (): string => JSON.stringify(flow.getState());

describe('challenge clock and polling rules', () => {
  const issued = {expiresAt: 1_000_000, resendAvailableAt: 960_000};
  it('uses issued deadlines until the server reports status', () => {
    const c = challengeClock(issued, null, 900_000);
    expect(c).toMatchObject({expired: false, resendIn: 60, dead: false, attemptsRemaining: null});
  });
  it('server status wins and marks expiry', () => {
    const c = challengeClock(issued, {challengeId: 'x', status: 'EXPIRED', channel: 'WHATSAPP', expiresAt: new Date(2_000_000).toISOString(), resendAvailableAt: null, attemptsRemaining: 3}, 900_000);
    expect(c.expired).toBe(true);
    expect(c.dead).toBe(true);
  });
  it('time past expiry is expired even if the status still says SENT', () => {
    expect(challengeClock(issued, null, 1_000_001).expired).toBe(true);
  });
  it('no attempts left is dead', () => {
    expect(challengeClock(issued, {challengeId: 'x', status: 'SENT', channel: 'EMAIL', expiresAt: new Date(2e12).toISOString(), resendAvailableAt: null, attemptsRemaining: 0}, 0).dead).toBe(true);
  });
  it('a failed delivery stays resendable', () => {
    const c = challengeClock(issued, {challengeId: 'x', status: 'FAILED', channel: 'WHATSAPP', expiresAt: new Date(2e12).toISOString(), resendAvailableAt: null, attemptsRemaining: 5}, 0);
    expect(c.deliveryFailed).toBe(true);
    expect(c.dead).toBe(false);
  });
  it('polls only while visible, owned and alive', () => {
    const alive = challengeClock(issued, null, 0);
    expect(shouldPollChallenge({screenActive: true, ownsChallenge: true, clock: alive})).toBe(true);
    expect(shouldPollChallenge({screenActive: false, ownsChallenge: true, clock: alive})).toBe(false);
    expect(shouldPollChallenge({screenActive: true, ownsChallenge: false, clock: alive})).toBe(false);
    expect(shouldPollChallenge({screenActive: true, ownsChallenge: true, clock: challengeClock(issued, null, 2_000_000)})).toBe(false);
  });
});

describe('registration input rules', () => {
  it('offers only variants the server can perform', () => {
    expect(registrationVariants(POLICY)).toEqual({open: true, phone: true, email: true});
    expect(registrationVariants({...POLICY, registration: false})).toEqual({open: false, phone: false, email: false});
    expect(registrationVariants({...POLICY, whatsappOtp: false})).toMatchObject({phone: false, email: false});
    expect(registrationVariants({...POLICY, whatsappOtp: false, requirePhoneVerification: false})).toMatchObject({email: true});
    expect(registrationVariants(null).open).toBe(false);
  });
  it('validates against the server password policy', () => {
    expect(passwordProblems('short', POLICY.passwordPolicy)).toMatch(/8 characters/);
    expect(passwordProblems('longenough1', POLICY.passwordPolicy)).toMatch(/uppercase/);
    expect(passwordProblems('Longenough1', POLICY.passwordPolicy)).toBeNull();
  });
  it('requires consent, a name and a usable contact', () => {
    const e = validateRegistration({method: 'email', name: 'A', phoneE164: null, email: 'nope', password: 'x', acceptTerms: false}, POLICY);
    expect(Object.keys(e).sort()).toEqual(['email', 'name', 'password', 'phone', 'terms']);
    expect(validateRegistration({method: 'phone', name: 'Asha Rao', phoneE164: '+12025550161', email: '', password: '', acceptTerms: true}, POLICY)).toEqual({});
  });
});

describe('account links', () => {
  const token = 'Abcdefghijklmnop_1234-x';
  it('accepts activation and invitation links on allowed schemes and hosts', () => {
    expect(parseAccountLink(`atmp://activate?token=${token}`)).toEqual({kind: 'activate', token});
    expect(parseAccountLink(`https://app.atmp.io/activate?token=${token}`)).toEqual({kind: 'activate', token});
    expect(parseAccountLink(`https://app.atmp.io/invitations/accept?token=${token}`)).toEqual({kind: 'invite', token});
    expect(parseAccountLink(`atmp://invite?token=${token}`)).toEqual({kind: 'invite', token});
  });
  it('rejects other hosts, plain http, short or malformed tokens', () => {
    expect(parseAccountLink(`https://evil.example/activate?token=${token}`)).toBeNull();
    expect(parseAccountLink(`http://app.atmp.io/activate?token=${token}`)).toBeNull();
    expect(parseAccountLink('atmp://activate?token=short')).toBeNull();
    expect(parseAccountLink(`atmp://activate?token=${token}<script>`)).toBeNull();
    expect(parseAccountLink(`atmp://tasks/1?token=${token}`)).toBeNull();
  });
});

describe('phone registration', () => {
  it('form → code → session handed to the sign-in coordinator; secrets never in state', async () => {
    await flow.beginRegistration();
    expect(flow.getState()).toMatchObject({flow: 'register', step: 'register-form', policy: POLICY});
    m.startRegistration.mockResolvedValue(ok(CHALLENGE));
    await flow.submitPhoneRegistration({phoneE164: '+12025550161', displayName: ' Asha ', password: ''});
    expect(flow.getState()).toMatchObject({step: 'register-code', codeChannel: 'whatsapp', maskedDestination: '+1******61', displayName: 'Asha'});
    expect(stateText()).not.toContain('secret-challenge');
    m.verifyRegistration.mockResolvedValue(ok({kind: 'auth' as const, outcome: SESSION}));
    await flow.submitRegistrationCode('123456');
    expect(m.verifyRegistration).toHaveBeenCalledWith('secret-challenge', '123456');
    expect(authCoordinator.continueWith).toHaveBeenCalledWith(SESSION);
    expect(flow.getState().flow).toBeNull();
  });

  it('wrong code keeps the step and shows the server message', async () => {
    await flow.beginRegistration();
    m.startRegistration.mockResolvedValue(ok(CHALLENGE));
    await flow.submitPhoneRegistration({phoneE164: '+12025550161', displayName: 'Asha', password: ''});
    m.verifyRegistration.mockResolvedValue(fail(400, 'OTP_INVALID', 'That code is not correct. 4 attempts remaining.'));
    await flow.submitRegistrationCode('000000');
    expect(flow.getState()).toMatchObject({step: 'register-code', error: 'That code is not correct. 4 attempts remaining.'});
  });

  it('expired code: server status marks the challenge dead and resend replaces it', async () => {
    await flow.beginRegistration();
    m.startRegistration.mockResolvedValue(ok(CHALLENGE));
    await flow.submitPhoneRegistration({phoneE164: '+12025550161', displayName: 'Asha', password: ''});
    m.fetchChallengeStatus.mockResolvedValue(ok({challengeId: 'secret-challenge', status: 'EXPIRED', channel: 'WHATSAPP', expiresAt: new Date(Date.now() - 1000).toISOString(), resendAvailableAt: null, attemptsRemaining: 5}));
    flow.setCodeScreenActive(true);
    await new Promise(r => setTimeout(r, 20));
    const s = flow.getState();
    expect(s.challengeStatus?.status).toBe('EXPIRED');
    expect(challengeClock(s.issued as {expiresAt: number; resendAvailableAt: number}, s.challengeStatus as never, Date.now()).dead).toBe(true);
    (ops.resendOtp as jest.Mock).mockResolvedValue(ok({...CHALLENGE, challengeId: 'secret-2'}));
    await flow.resendCode();
    expect(ops.resendOtp).toHaveBeenCalledWith('secret-challenge');
    expect(flow.getState()).toMatchObject({step: 'register-code', challengeStatus: null, notice: 'A new code was sent.'});
    flow.setCodeScreenActive(false);
  });

  it('stops polling when the code screen closes or the flow exits', async () => {
    jest.useFakeTimers();
    await flow.beginRegistration();
    m.startRegistration.mockResolvedValue(ok(CHALLENGE));
    await flow.submitPhoneRegistration({phoneE164: '+12025550161', displayName: 'Asha', password: ''});
    flow.setCodeScreenActive(true);
    await jest.advanceTimersByTimeAsync(1);
    const calls = m.fetchChallengeStatus.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    flow.setCodeScreenActive(false);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(m.fetchChallengeStatus.mock.calls.length).toBe(calls);
    flow.setCodeScreenActive(true);
    flow.exit();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(m.fetchChallengeStatus.mock.calls.length).toBe(calls);
    jest.useRealTimers();
  });
});

describe('email registration with mandatory phone', () => {
  it('email code → phone code (sent by the server) → session', async () => {
    await flow.beginRegistration();
    m.startEmailRegistration.mockResolvedValue(ok(CHALLENGE));
    await flow.submitEmailRegistration({email: 'a@example.test', phoneE164: '+12025550161', displayName: 'Asha', password: 'Longenough1'});
    expect(flow.getState()).toMatchObject({step: 'register-code', codeChannel: 'email'});
    m.verifyEmailRegistration.mockResolvedValue(ok({registrationRequired: true as const, registrationToken: 'secret-ticket', nextStep: 'VERIFY_PHONE_OTP' as const, challenge: {...CHALLENGE, challengeId: 'secret-phone'}}));
    await flow.submitRegistrationCode('111111');
    expect(flow.getState()).toMatchObject({step: 'register-phone-code', codeChannel: 'whatsapp'});
    expect(stateText()).not.toContain('secret-ticket');
    m.verifyRegistrationPhoneOtp.mockResolvedValue(ok(SESSION));
    await flow.submitRegistrationPhoneCode('222222');
    expect(m.verifyRegistrationPhoneOtp).toHaveBeenCalledWith('secret-ticket', 'secret-phone', '222222');
    expect(authCoordinator.continueWith).toHaveBeenCalledWith(SESSION);
  });

  it('without a server-sent phone code, asks for the phone and sends one', async () => {
    await flow.beginRegistration();
    m.startEmailRegistration.mockResolvedValue(ok(CHALLENGE));
    await flow.submitEmailRegistration({email: 'a@example.test', phoneE164: '+12025550161', displayName: 'Asha', password: 'Longenough1'});
    m.verifyEmailRegistration.mockResolvedValue(ok({registrationRequired: true as const, registrationToken: 'secret-ticket', nextStep: 'VERIFY_PHONE_OTP' as const, challenge: null}));
    await flow.submitRegistrationCode('111111');
    expect(flow.getState().step).toBe('register-phone');
    m.sendRegistrationPhoneOtp.mockResolvedValue(ok(CHALLENGE));
    await flow.submitRegistrationPhone('+12025550162');
    expect(m.sendRegistrationPhoneOtp).toHaveBeenCalledWith('secret-ticket', '+12025550162');
    expect(flow.getState().step).toBe('register-phone-code');
  });
});

describe('password recovery', () => {
  it('identifier → code → new password with MFA proof → done (tokens cleared)', async () => {
    await flow.beginRecovery();
    m.startPasswordRecovery.mockResolvedValue(ok(CHALLENGE));
    await flow.submitRecoveryIdentifier('+12025550161');
    expect(flow.getState().step).toBe('recover-code');
    m.verifyPasswordRecovery.mockResolvedValue(ok({resetToken: 'secret-reset', expiresIn: 600, additionalVerification: 'MFA' as const, secondChallenge: null}));
    await flow.submitRecoveryCode('123456');
    expect(flow.getState()).toMatchObject({step: 'recover-password', resetExtra: 'MFA'});
    expect(stateText()).not.toContain('secret-reset');
    m.resetPassword.mockResolvedValue(ok({message: 'ok'}));
    await flow.submitNewPassword('Newpass12', {mfaCode: '654321'});
    expect(m.resetPassword).toHaveBeenCalledWith('secret-reset', 'Newpass12', {mfaCode: '654321'});
    expect(flow.getState().step).toBe('recover-done');
  });

  it('second-channel proof sends the current second challenge id', async () => {
    await flow.beginRecovery();
    m.startPasswordRecovery.mockResolvedValue(ok(CHALLENGE));
    await flow.submitRecoveryIdentifier('a@example.test');
    m.verifyPasswordRecovery.mockResolvedValue(ok({resetToken: 'secret-reset', expiresIn: 600, additionalVerification: 'SECOND_CHANNEL' as const, secondChallenge: {...CHALLENGE, challengeId: 'secret-second'}}));
    await flow.submitRecoveryCode('123456');
    m.resetPassword.mockResolvedValue(ok({message: 'ok'}));
    await flow.submitNewPassword('Newpass12', {secondOtp: '999999'});
    expect(m.resetPassword).toHaveBeenCalledWith('secret-reset', 'Newpass12', {secondOtp: '999999', secondChallengeId: 'secret-second'});
  });
});

describe('activation', () => {
  const PREVIEW = {invitationId: 'inv', fullName: 'Probe Member', workspace: {name: 'Ops', logoUrl: null}, role: 'Employee', inviter: 'Admin', personalMessage: null, designation: null, expiresAt: new Date(Date.now() + 864e5).toISOString(), setupPassword: false, channels: [{channel: 'WHATSAPP' as const, masked: '+1******62', available: true}]};

  it('preview → code → accept with the one-off token → sign-in prompt (no session stored)', async () => {
    m.previewActivation.mockResolvedValue(ok(PREVIEW));
    await flow.beginActivation('secret-link-token');
    expect(flow.getState()).toMatchObject({flow: 'activate', step: 'activate-preview', activation: PREVIEW});
    expect(stateText()).not.toContain('secret-link-token');
    m.startActivation.mockResolvedValue(ok(CHALLENGE));
    await flow.startActivationCode('WHATSAPP');
    expect(m.startActivation).toHaveBeenCalledWith('secret-link-token', 'WHATSAPP');
    m.verifyActivation.mockResolvedValue(ok({invitationId: 'inv', tokens: {accessToken: 'secret-access', expiresInSeconds: 900}}));
    m.acceptActivatedInvitation.mockResolvedValue(ok({message: 'ok'}));
    await flow.submitActivationCode('123456', 'Probe Member');
    expect(m.acceptActivatedInvitation).toHaveBeenCalledWith('secret-access', 'inv');
    expect(authCoordinator.continueWith).not.toHaveBeenCalled();
    expect(flow.getState().step).toBe('activate-done');
    expect(stateText()).not.toContain('secret-access');
  });

  it('interrupted activation: leaving drops the token and a late answer is ignored', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    m.previewActivation.mockReturnValue(new Promise(r => {resolve = r;}) as never);
    const pending = flow.beginActivation('secret-link-token');
    flow.exit();
    resolve(ok(PREVIEW));
    await pending;
    expect(flow.getState()).toMatchObject({flow: null, step: null, activation: null});
    m.startActivation.mockResolvedValue(ok(CHALLENGE));
    await flow.startActivationCode('WHATSAPP');
    expect(m.startActivation).not.toHaveBeenCalled();
  });

  it('a used or expired link explains what to do', async () => {
    m.previewActivation.mockResolvedValue(fail(400, 'ACTIVATION_EXPIRED'));
    await flow.beginActivation('secret-link-token');
    expect(flow.getState()).toMatchObject({step: 'activate-preview', activation: null, error: expect.stringMatching(/expired/)});
  });

  it('P0-1: email-only activation behind the phone gate finishes into a sign-in handoff, accepting nothing', async () => {
    m.previewActivation.mockResolvedValue(ok({...PREVIEW, channels: [{channel: 'EMAIL' as const, masked: 'pr***@example.test', available: true}]}));
    await flow.beginActivation('secret-link-token');
    m.startActivation.mockResolvedValue(ok(CHALLENGE));
    await flow.startActivationCode('EMAIL');
    m.verifyActivation.mockResolvedValue(ok({invitationId: 'inv', phoneVerificationRequired: true, phoneVerificationToken: 'secret-gate'}) as never);
    await flow.submitActivationCode('123456', 'Probe');
    expect(m.acceptActivatedInvitation).not.toHaveBeenCalled();
    expect(flow.getState()).toMatchObject({step: 'activate-done', error: null});
    expect(flow.getState().notice).toMatch(/verify a WhatsApp number/);
    expect(flow.getState().notice).toMatch(/Received invitations/);
    expect(stateText()).not.toContain('secret-gate');
  });

  it('activated but accept failed: tells the person how to join', async () => {
    m.previewActivation.mockResolvedValue(ok(PREVIEW));
    await flow.beginActivation('secret-link-token');
    m.startActivation.mockResolvedValue(ok(CHALLENGE));
    await flow.startActivationCode('WHATSAPP');
    m.verifyActivation.mockResolvedValue(ok({invitationId: 'inv', tokens: {accessToken: 'secret-access', expiresInSeconds: 900}}));
    m.acceptActivatedInvitation.mockResolvedValue(fail(400, 'INVITATION_EXPIRED'));
    await flow.submitActivationCode('123456', 'Probe');
    expect(flow.getState().notice).toMatch(/Received invitations/);
  });
});
