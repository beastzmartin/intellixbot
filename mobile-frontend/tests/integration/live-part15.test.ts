/// <reference types="node" />
/**
 * Live checks for repo unit 15 (registration, onboarding, profile, account
 * security) against an isolated backend. Skipped unless set (never commit them):
 *   MOBILE_API_URL      isolated QA API (localhost only unless MOBILE_QA_ALLOW_REMOTE=1)
 *   MOBILE_QA_REG_PHONE fresh fictitious number that has never registered
 *   MOBILE_QA_OTP       the QA environment's test OTP
 *
 * Journey: register a fresh identity (wrong code first) → onboarding, then a
 * new sign-in ("app restart") resumes from the server state and saved draft →
 * finish → profile → TOTP on with one-time recovery codes → TOTP off → security
 * history → sign out everywhere.
 */

import crypto from 'crypto';

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {initialMfa, mfaReducer} from '../../src/features/account/mfaFlow';
import {ProfileSchema, RecoveryCodesSchema, SecurityEventsSchema, TotpConfirmSchema, TotpSetupSchema} from '../../src/features/account/security';
import {challengeClock, registrationVariants} from '../../src/features/auth/accountFlows/logic';
import {ChallengeStatusSchema, IssuedChallengeSchema, ProviderPolicySchema} from '../../src/features/auth/accountFlows/schemas';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {ChecklistSchema, WizardStateSchema} from '../../src/features/onboarding/schemas';
import {draftFor, wizardView} from '../../src/features/onboarding/wizard';

const API = process.env.MOBILE_API_URL;
const PHONE = process.env.MOBILE_QA_REG_PHONE;
const OTP = process.env.MOBILE_QA_OTP;
const localOnly = API == null || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API) || process.env.MOBILE_QA_ALLOW_REMOTE === '1';
const d = API != null && PHONE != null && OTP != null && localOnly ? describe : describe.skip;

let token = '';

async function call(t: string | null, method: string, path: string, body?: unknown): Promise<{status: number; data: unknown; code: string | undefined}> {
  const res = await fetch(`${API}/api/v1${path}`, {method, headers: {'Content-Type': 'application/json', ...(t ? {Authorization: `Bearer ${t}`} : {})}, ...(body != null ? {body: JSON.stringify(body)} : {})});
  const text = await res.text();
  const raw = text ? (JSON.parse(text) as {error?: {code?: string}}) : {};
  return {status: res.status, data: unwrapSuccessEnvelope(raw), code: raw.error?.code};
}

function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/=+$/, '')) {
    bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = crypto.createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const o = (h[h.length - 1] as number) & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

async function signInByOtp(): Promise<string> {
  const sent = IssuedChallengeSchema.parse((await call(null, 'POST', '/auth/otp/send', {phoneNumber: PHONE})).data);
  const o = parseAuthOutcome((await call(null, 'POST', '/auth/otp/verify', {challengeId: sent.challengeId, otp: OTP, clientPlatform: 'IOS'})).data);
  if (o?.outcome !== 'SESSION') {
    throw new Error('sign-in failed');
  }
  return o.accessToken;
}

d('live repo unit 15', () => {
  jest.setTimeout(240_000);

  afterAll(async () => {
    if (token) {
      await call(token, 'POST', '/auth/logout');
    }
  });

  it('registers a fresh identity with server-driven deadlines', async () => {
    const policy = ProviderPolicySchema.parse((await call(null, 'GET', '/auth/providers')).data);
    expect(registrationVariants(policy).phone).toBe(true);
    const started = await call(null, 'POST', '/auth/register', {identifier: PHONE, displayName: 'Mobile QA Registrant', acceptTerms: true});
    expect(started.status).toBe(200);
    const challenge = IssuedChallengeSchema.parse(started.data);
    const status = ChallengeStatusSchema.parse((await call(null, 'GET', `/auth/challenges/${challenge.challengeId}`)).data);
    const issued = {expiresAt: Date.now() + challenge.expiresIn * 1000, resendAvailableAt: Date.now() + challenge.resendAvailableIn * 1000};
    expect(challengeClock(issued, status, Date.now()).dead).toBe(false);
    const wrong = await call(null, 'POST', '/auth/register/verify', {challengeId: challenge.challengeId, otp: '000000', clientPlatform: 'IOS'});
    expect(wrong.code).toBe('OTP_INVALID');
    const after = ChallengeStatusSchema.parse((await call(null, 'GET', `/auth/challenges/${challenge.challengeId}`)).data);
    expect(after.attemptsRemaining).toBe(status.attemptsRemaining - 1);
    const verified = parseAuthOutcome((await call(null, 'POST', '/auth/register/verify', {challengeId: challenge.challengeId, otp: OTP, clientPlatform: 'IOS'})).data);
    expect(verified?.outcome).toBe('SESSION');
    token = verified?.outcome === 'SESSION' ? verified.accessToken : '';
    expect(verified?.outcome === 'SESSION' && verified.refreshToken.length > 0).toBe(true);
  });

  it('onboarding resumes after a restart from the server state and saved draft', async () => {
    let state = WizardStateSchema.parse((await call(token, 'GET', '/me/onboarding')).data);
    expect(wizardView(state)).toMatchObject({kind: 'step', step: 'WELCOME'});
    state = WizardStateSchema.parse((await call(token, 'POST', '/me/onboarding/welcome', {displayName: 'Mobile QA Registrant', timezone: 'Asia/Kolkata', startOwn: true})).data);
    expect(wizardView(state)).toMatchObject({step: 'WORKSPACE'});
    await call(token, 'PATCH', '/me/onboarding', {draftStep: 'WORKSPACE', draft: {name: 'QA Draft Space'}}); // the app's saveDraft body
    // "Restart": a new sign-in, nothing local survives; the server state decides.
    await call(token, 'POST', '/auth/logout');
    token = await signInByOtp();
    state = WizardStateSchema.parse((await call(token, 'GET', '/me/onboarding')).data);
    expect(wizardView(state)).toMatchObject({step: 'WORKSPACE'});
    expect(draftFor(state, 'WORKSPACE')).toEqual({name: 'QA Draft Space'});
    expect((await call(token, 'POST', '/me/onboarding/skip', {step: 'WELCOME'})).code).toBe('ONBOARDING_STEP_REQUIRED');
    state = WizardStateSchema.parse((await call(token, 'POST', '/me/onboarding/workspace', {name: 'Mobile QA Part 15'})).data);
    const workspaceId = state.workspace?.id ?? '';
    for (let guard = 0; guard < 6 && wizardView(state).kind === 'step'; guard++) {
      const v = wizardView(state);
      if (v.kind !== 'step') {
        break;
      }
      const r =
        v.step === 'BUSINESS'
          ? await call(token, 'POST', '/me/onboarding/business', {businessName: 'QA Biz', timezone: 'Asia/Kolkata', teamSize: '1-10'})
          : v.step === 'FIRST_ACTION'
            ? await call(token, 'POST', '/me/onboarding/first-action', {type: 'TASK', title: 'First QA task'})
            : await call(token, 'POST', '/me/onboarding/skip', {step: v.step});
      state = WizardStateSchema.parse(r.data);
    }
    expect(wizardView(state)).toEqual({kind: 'done'});
    expect(WizardStateSchema.parse((await call(token, 'GET', '/me/onboarding')).data).required).toBe(false);
    expect(ChecklistSchema.safeParse((await call(token, 'GET', `/me/onboarding/checklist?workspaceId=${workspaceId}`)).data).success).toBe(true);
  });

  it('edits the profile; an unknown time zone is refused', async () => {
    const saved = ProfileSchema.parse((await call(token, 'PATCH', '/users/me', {displayName: 'Mobile QA Renamed', timezone: 'Asia/Kolkata', locale: 'en', timeFormat: '24H'})).data);
    expect(saved).toMatchObject({displayName: 'Mobile QA Renamed', timeFormat: '24H'});
    expect(ProfileSchema.parse((await call(token, 'GET', '/users/me')).data).displayName).toBe('Mobile QA Renamed');
    expect((await call(token, 'PATCH', '/users/me', {timezone: 'Nowhere/Land'})).code).toBe('INVALID_TIMEZONE');
  });

  it('turns TOTP on (codes shown once) and off again', async () => {
    const setup = TotpSetupSchema.parse((await call(token, 'POST', '/account/mfa/totp')).data);
    let flow = mfaReducer(initialMfa(false), {type: 'began', secret: setup.secret, otpauthUrl: setup.otpauthUrl});
    expect((await call(token, 'POST', '/account/mfa/totp/confirm', {code: '000000'})).code).toBe('MFA_CODE_INVALID');
    const confirmed = TotpConfirmSchema.parse((await call(token, 'POST', '/account/mfa/totp/confirm', {code: totp(setup.secret)})).data);
    flow = mfaReducer(flow, {type: 'confirmed', recoveryCodes: confirmed.recoveryCodes});
    expect(flow.kind).toBe('codes');
    flow = mfaReducer(flow, {type: 'acknowledged'});
    expect(flow).toEqual({kind: 'on'});
    const regenerated = RecoveryCodesSchema.parse((await call(token, 'POST', '/account/mfa/recovery-codes')).data);
    expect(regenerated.recoveryCodes.some(c => confirmed.recoveryCodes.includes(c))).toBe(false);
    // Turn off with a one-time recovery code (no need to wait for the next TOTP window).
    const off = await call(token, 'POST', '/account/mfa/totp/disable', {recoveryCode: regenerated.recoveryCodes[0]});
    expect(off.status).toBe(200);
    expect(mfaReducer({kind: 'on'}, {type: 'disabled'})).toEqual({kind: 'off'});
    const overview = (await call(token, 'GET', '/account/security')).data as {mfa: {enabled: boolean}};
    expect(overview.mfa.enabled).toBe(false);
  });

  it('security history lists the account’s own events; the last sign-in method is protected', async () => {
    const events = SecurityEventsSchema.parse((await call(token, 'GET', '/account/security-events?page=1&limit=20')).data);
    expect(events.items.length).toBeGreaterThan(0);
    expect((await call(token, 'DELETE', '/account/identifiers/phone')).code).toBe('LAST_LOGIN_METHOD');
  });

  it('sign out everywhere ends this session too', async () => {
    expect((await call(token, 'POST', '/auth/logout-all')).status).toBe(200);
    expect((await call(token, 'GET', '/auth/me')).status).toBe(401);
    token = '';
  });
});
