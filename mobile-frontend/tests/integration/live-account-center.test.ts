/// <reference types="node" />
/**
 * Live checks for the Account & Security Center against an isolated backend.
 * Skipped unless set (never commit them):
 *   MOBILE_API_URL   isolated QA API (localhost only)
 *   MOBILE_QA_PHONE  fresh fictitious number that has never registered
 *   MOBILE_QA_PHONE_2 another unused fictitious number (number change)
 *   MOBILE_QA_OTP    the QA environment's test OTP
 */

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {AccountSecuritySchema, SessionsSchema} from '../../src/api/responses';
import {describeSession} from '../../src/features/account/logic';
import {ProfileSchema, SecurityEventsSchema} from '../../src/features/account/security';
import {IssuedChallengeSchema} from '../../src/features/auth/accountFlows/schemas';
import {parseAuthOutcome} from '../../src/features/auth/outcome';

const API = process.env.MOBILE_API_URL;
const PHONE = process.env.MOBILE_QA_PHONE;
const OTP = process.env.MOBILE_QA_OTP;
const PHONE_2 = process.env.MOBILE_QA_PHONE_2;
const d = API != null && PHONE != null && PHONE_2 != null && OTP != null && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API) ? describe : describe.skip;

interface Reply {status: number; data: unknown; code: string | undefined}

async function call(token: string | null, method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await fetch(`${API}/api/v1${path}`, {method, headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})}, ...(body != null ? {body: JSON.stringify(body)} : {})});
  const text = await res.text();
  const raw = text ? (JSON.parse(text) as {error?: {code?: string}}) : {};
  return {status: res.status, data: unwrapSuccessEnvelope(raw), code: raw.error?.code};
}

interface Session {access: string; refresh: string; id: string}

async function signIn(platform: 'IOS' | 'ANDROID' | 'API', first = false): Promise<Session> {
  const sent = first
    ? await call(null, 'POST', '/auth/register', {identifier: PHONE, displayName: 'Account Center QA', acceptTerms: true})
    : await call(null, 'POST', '/auth/otp/send', {phoneNumber: PHONE});
  const challenge = IssuedChallengeSchema.parse(sent.data);
  const verified = await call(null, 'POST', first ? '/auth/register/verify' : '/auth/otp/verify', {challengeId: challenge.challengeId, otp: OTP, clientPlatform: platform});
  const outcome = parseAuthOutcome(verified.data);
  if (outcome?.outcome !== 'SESSION') {
    throw new Error(`sign-in failed: ${verified.status} ${verified.code ?? ''}`);
  }
  const list = SessionsSchema.parse((await call(outcome.accessToken, 'GET', '/auth/sessions')).data);
  return {access: outcome.accessToken, refresh: outcome.refreshToken, id: list.find(s => s.isCurrent)?.id ?? ''};
}

d('live account & security center', () => {
  jest.setTimeout(240_000);
  let a: Session;
  let b: Session;
  let c: Session;

  const pause = (): Promise<void> => new Promise(r => setTimeout(r, 61_000)); // OTP resend cooldown

  it('refuses unauthenticated and forged requests', async () => {
    expect((await call(null, 'GET', '/account/security')).status).toBe(401);
    expect((await call('not-a-token', 'GET', '/auth/sessions')).status).toBe(401);
  });

  it('keeps concurrent sessions separate and revokes exactly one', async () => {
    a = await signIn('IOS', true);
    await pause();
    b = await signIn('ANDROID');
    const rows = SessionsSchema.parse((await call(a.access, 'GET', '/auth/sessions')).data);
    expect(rows.filter(s => s.isCurrent).map(s => s.id)).toEqual([a.id]);
    expect(rows.map(s => s.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(rows.map(s => describeSession(s).title).length).toBe(rows.length);

    expect((await call(a.access, 'DELETE', `/auth/sessions/${b.id}`)).status).toBe(200);
    // Replaying (as after a token refresh) is harmless.
    expect((await call(a.access, 'DELETE', `/auth/sessions/${b.id}`)).status).toBe(200);
    expect((await call(b.access, 'GET', '/account/security')).status).toBe(401);
    expect((await call(null, 'POST', '/auth/refresh', {refreshToken: b.refresh})).status).toBe(401);
    expect((await call(a.access, 'GET', '/account/security')).status).toBe(200);
  });

  it('overview, profile and history parse with the app schemas', async () => {
    const overview = AccountSecuritySchema.parse((await call(a.access, 'GET', '/account/security')).data);
    expect(overview.identities.phone.verified).toBe(true);
    expect(overview.providers?.passwordPolicy?.minLength).toBeGreaterThanOrEqual(8);
    const saved = ProfileSchema.parse((await call(a.access, 'PATCH', '/users/me', {displayName: 'Account Center Renamed', timezone: 'Europe/Berlin', locale: 'hi'})).data);
    expect(saved).toMatchObject({displayName: 'Account Center Renamed', timezone: 'Europe/Berlin', locale: 'hi'});
    const events = SecurityEventsSchema.parse((await call(a.access, 'GET', '/account/security-events?page=1&limit=20')).data);
    expect(events.items.map(e => e.type)).toContain('SESSION_REVOKED');
  });

  it('refuses removing the only sign-in identity and a wrong verification code', async () => {
    expect((await call(a.access, 'DELETE', '/account/identifiers/phone')).code).toMatch(/LAST_LOGIN_METHOD|PHONE_VERIFICATION_REQUIRED/);
    // This QA server has no email delivery: the server refuses and nothing is added.
    expect((await call(a.access, 'POST', '/account/identifiers', {type: 'EMAIL', value: `qa-${Date.now()}@example.test`})).status).toBeGreaterThanOrEqual(400);
    const overview = AccountSecuritySchema.parse((await call(a.access, 'GET', '/account/security')).data);
    expect(overview.identities.email.value ?? null).toBeNull();
  });

  it('password: policy refusal, set, change signs the other session out', async () => {
    expect((await call(a.access, 'PUT', '/account/password', {newPassword: 'short'})).status).toBe(400);
    const first = `Qa-${Date.now()}-harbor-lantern`;
    expect((await call(a.access, 'PUT', '/account/password', {newPassword: first})).status).toBe(200);
    await pause();
    c = await signIn('API');
    expect((await call(a.access, 'PUT', '/account/password', {currentPassword: first, newPassword: `${first}-2`})).status).toBe(200);
    expect((await call(c.access, 'GET', '/auth/sessions')).status).toBe(401);
  });

  it('revoke-others keeps this session; logout-all ends it', async () => {
    await pause();
    const other = await signIn('ANDROID');
    expect((await call(a.access, 'POST', '/auth/sessions/revoke-others')).status).toBe(200);
    expect((await call(other.access, 'GET', '/auth/sessions')).status).toBe(401);
    expect(SessionsSchema.parse((await call(a.access, 'GET', '/auth/sessions')).data).map(s => s.id)).toEqual([a.id]);

    // Mobile number change: a wrong code replaces nothing, the right one does.
    const next = PHONE_2 as string;
    const started = IssuedChallengeSchema.parse((await call(a.access, 'POST', '/account/identifiers', {type: 'PHONE', value: next})).data);
    expect((await call(a.access, 'POST', '/account/identifiers/verify', {challengeId: started.challengeId, otp: '000000'})).code).toBe('OTP_INVALID');
    const phone = async (): Promise<string | null | undefined> => AccountSecuritySchema.parse((await call(a.access, 'GET', '/account/security')).data).identities.phone.value;
    expect(await phone()).toBe(PHONE);
    expect((await call(a.access, 'POST', '/account/identifiers/verify', {challengeId: started.challengeId, otp: OTP})).status).toBe(200);
    expect(await phone()).toBe(next);

    expect((await call(a.access, 'POST', '/auth/logout-all')).status).toBe(200);
    expect((await call(a.access, 'GET', '/auth/sessions')).status).toBe(401);
    expect((await call(null, 'POST', '/auth/refresh', {refreshToken: a.refresh})).status).toBe(401);
  });
});
