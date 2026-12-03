/**
 * Live contract checks against a real backend (local QA instance or staging).
 *
 * Skipped unless these are set (never commit them):
 *   MOBILE_API_URL   e.g. http://localhost:4310   (scripts/qa-backend.sh) or the staging origin
 *   MOBILE_QA_PHONE  an approved QA account's E.164 number
 *   MOBILE_QA_OTP    the QA environment's test OTP (local dev: DEFAULT_TEST_OTP)
 *
 * It signs in as a native client, then validates every Part 3 response
 * against the runtime schemas the app uses, and checks that a workspace-A
 * read can never be confused with workspace B.
 */

import {
  AccountSecuritySchema,
  DepartmentsListSchema,
  MeContextSchema,
  PeopleListSchema,
  PendingInvitationsSchema,
  SessionsSchema,
  SwitchWorkspaceSchema,
} from '../../src/api/responses';
import {parseAuthOutcome} from '../../src/features/auth/outcome';

const API = process.env.MOBILE_API_URL;
const PHONE = process.env.MOBILE_QA_PHONE;
const OTP = process.env.MOBILE_QA_OTP;
const enabled = API != null && PHONE != null && OTP != null;
const d = enabled ? describe : describe.skip;

let token = '';

async function call(method: string, path: string, body?: unknown): Promise<{status: number; json: unknown}> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
    ...(body != null ? {body: JSON.stringify(body)} : {}),
  });
  const text = await res.text();
  return {status: res.status, json: text ? JSON.parse(text) : {}};
}

d('live contract (Part 3)', () => {
  jest.setTimeout(60_000);

  beforeAll(async () => {
    const sent = await call('POST', '/auth/otp/send', {phoneNumber: PHONE});
    expect(sent.status).toBe(200);
    const challengeId = (sent.json as {challengeId: string}).challengeId;
    const verified = await call('POST', '/auth/otp/verify', {challengeId, otp: OTP, clientPlatform: 'IOS'});
    expect(verified.status).toBe(200);
    const outcome = parseAuthOutcome(verified.json);
    expect(outcome?.outcome).toBe('SESSION');
    if (outcome?.outcome === 'SESSION') {
      token = outcome.accessToken;
      expect(outcome.refreshToken.length).toBeGreaterThan(0);
    }
  });

  afterAll(async () => {
    if (token) await call('POST', '/auth/logout');
  });

  it('GET /me/context matches the context schema', async () => {
    const r = await call('GET', '/me/context');
    expect(r.status).toBe(200);
    expect(MeContextSchema.safeParse(r.json).success).toBe(true);
  });

  it('switch, then scoped directory reads, per workspace', async () => {
    const ctx = MeContextSchema.parse((await call('GET', '/me/context')).json);
    const usable = ctx.workspaces.filter(w => w.status === 'ACTIVE' && (w.signInRequirements ?? []).length === 0);
    for (const w of usable.slice(0, 3)) {
      const s = await call('POST', '/me/context/switch-workspace', {workspaceId: w.id});
      expect(s.status).toBe(200);
      const sw = SwitchWorkspaceSchema.parse(s.json);
      expect(sw.activeWorkspaceId).toBe(w.id);
      const grants = new Set(sw.effectivePermissions);
      const people = await call('GET', `/workspaces/${w.id}/people?tab=all&page=1&limit=5`);
      if (grants.has('employees.view') && grants.has('workspace.members.read')) {
        expect(people.status).toBe(200);
        expect(PeopleListSchema.safeParse(people.json).success).toBe(true);
      } else {
        expect(people.status).toBe(403);
      }
      const depts = await call('GET', `/workspaces/${w.id}/departments?limit=5&offset=0`);
      if (grants.has('departments.view')) {
        expect(DepartmentsListSchema.safeParse(depts.json).success).toBe(true);
      } else {
        expect([403, 404]).toContain(depts.status);
      }
    }
  });

  it('account-level reads match their schemas', async () => {
    expect(PendingInvitationsSchema.safeParse((await call('GET', '/me/invitations')).json).success).toBe(true);
    expect(AccountSecuritySchema.safeParse((await call('GET', '/account/security')).json).success).toBe(true);
    const sessions = SessionsSchema.parse((await call('GET', '/auth/sessions')).json);
    expect(sessions.filter(s => s.isCurrent)).toHaveLength(1);
  });

  it('password change without recent auth is a 403 REAUTH_REQUIRED or succeeds within the window', async () => {
    // Uses an obviously invalid body so nothing changes if recent auth is satisfied.
    const r = await call('PUT', '/account/password', {newPassword: ''});
    expect([400, 403]).toContain(r.status);
    if (r.status === 403) {
      expect((r.json as {code?: string}).code).toBe('REAUTH_REQUIRED');
    }
  });
});

if (!enabled) {
  // eslint-disable-next-line no-console
  console.warn('[live-contract] skipped: set MOBILE_API_URL, MOBILE_QA_PHONE and MOBILE_QA_OTP to run.');
}
