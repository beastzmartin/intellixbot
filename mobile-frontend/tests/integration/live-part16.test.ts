/// <reference types="node" />
/**
 * Live checks for repo unit 16 (people administration) against an isolated
 * backend, with separate administrator and member sessions. Skipped unless set
 * (never commit them):
 *   MOBILE_API_URL        isolated QA API (localhost only unless MOBILE_QA_ALLOW_REMOTE=1)
 *   MOBILE_QA_PHONE       fictitious number: workspace ADMIN (signs in or registers)
 *   MOBILE_QA_PHONE_2     fresh fictitious number: the person the admin creates
 *   MOBILE_QA_OTP         the QA environment's test OTP
 *
 * Journey: identity check → create account → activate (preview, code,
 * accept with the one-off token, normal sign-in) → limited-role checks →
 * assign department → impact preview → suspend (member denied mid-session) →
 * reactivate (access back) → org chart and reporting → invitation edit /
 * extend / retry / token preview / revoke → CSV and bulk dry run.
 */

import {randomUUID} from 'crypto';

import {evaluateCapability} from '../../src/access/capabilities';
import {unwrapSuccessEnvelope} from '../../src/api/client';
import {parseAccountLink} from '../../src/features/auth/accountFlows/logic';
import {ActivationPreviewSchema, ActivationVerifySchema, InvitationPreviewSchema, IssuedChallengeSchema} from '../../src/features/auth/accountFlows/schemas';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {buildOrgTree, flatOrgList, impactMatches, memberActions, parseCsv, toCsv} from '../../src/features/people/logic';
import {
  AdminInvitationSchema,
  AdminPersonSchema,
  BulkAccountsResultSchema,
  BulkInvitationsResultSchema,
  CreateAccountResultSchema,
  IdentityCheckSchema,
  MemberImpactSchema,
  OrgChartSchema,
  PresetsSchema,
  ReissuedInvitationSchema,
  ReportingSchema,
} from '../../src/features/people/schemas';
import type {ConfirmedScope} from '../../src/features/workspaces/types';

const API = process.env.MOBILE_API_URL;
const ADMIN = process.env.MOBILE_QA_PHONE;
const PERSON = process.env.MOBILE_QA_PHONE_2;
const OTP = process.env.MOBILE_QA_OTP;
const localOnly = API == null || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API) || process.env.MOBILE_QA_ALLOW_REMOTE === '1';
const d = API != null && ADMIN != null && PERSON != null && OTP != null && localOnly ? describe : describe.skip;

let admin = '';
let member = '';
let workspaceId = '';
let memberId = '';
let memberUserId = '';
let departmentId = '';

async function call(t: string | null, method: string, path: string, body?: unknown): Promise<{status: number; data: unknown; code: string | undefined}> {
  const res = await fetch(`${API}/api/v1${path}`, {method, headers: {'Content-Type': 'application/json', ...(t ? {Authorization: `Bearer ${t}`} : {})}, ...(body != null ? {body: JSON.stringify(body)} : {})});
  const text = await res.text();
  const raw = text ? (JSON.parse(text) as {error?: {code?: string}}) : {};
  return {status: res.status, data: unwrapSuccessEnvelope(raw), code: raw.error?.code};
}

async function signIn(phone: string): Promise<string> {
  const sent = IssuedChallengeSchema.parse((await call(null, 'POST', '/auth/otp/send', {phoneNumber: phone})).data);
  const o = parseAuthOutcome((await call(null, 'POST', '/auth/otp/verify', {challengeId: sent.challengeId, otp: OTP, clientPlatform: 'IOS'})).data);
  if (o?.outcome !== 'SESSION') {
    throw new Error('sign-in failed');
  }
  return o.accessToken;
}

/** The member's grants exactly as the server returns them, as a ConfirmedScope for capability checks. */
async function memberScope(): Promise<ConfirmedScope> {
  const switched = (await call(member, 'POST', '/me/context/switch-workspace', {workspaceId})).data as {effectivePermissions?: string[]};
  return {epoch: 1, accountId: memberUserId, workspaceId, workspaceName: 'QA', workspaceType: 'ORGANIZATION', isPersonal: false, isOwner: false, organizationId: null, organizationName: null, memberType: 'EMPLOYEE', roleName: null, grants: new Set(switched.effectivePermissions ?? []), confirmedAt: Date.now()};
}

d('live repo unit 16', () => {
  jest.setTimeout(240_000);

  beforeAll(async () => {
    admin = await signIn(ADMIN as string);
    // A business workspace (employees module on), created through the server's own onboarding when required.
    const onb = (await call(admin, 'GET', '/me/onboarding')).data as {required: boolean};
    if (onb.required) {
      await call(admin, 'POST', '/me/onboarding/welcome', {displayName: 'Mobile QA Admin', timezone: 'Asia/Kolkata', startOwn: true});
    }
    const created = await call(admin, 'POST', '/workspaces', {name: `Mobile QA Part 16 ${Date.now()}`, type: 'ORGANIZATION'});
    workspaceId = (created.data as {id: string}).id;
    expect((await call(admin, 'POST', '/me/context/switch-workspace', {workspaceId})).status).toBe(200);
  });

  afterAll(async () => {
    for (const t of [admin, member]) {
      if (t) {
        await call(t, 'POST', '/auth/logout');
      }
    }
  });

  it('checks the identity and creates an account to activate', async () => {
    const presets = PresetsSchema.parse((await call(admin, 'GET', `/workspaces/${workspaceId}/people/presets`)).data);
    expect(presets.find(p => p.type === 'EMPLOYEE')?.allowed).toBe(true);
    expect(IdentityCheckSchema.parse((await call(admin, 'POST', `/workspaces/${workspaceId}/people/check-identity`, {phoneNumber: PERSON})).data).result).toBe('AVAILABLE');
    const key = randomUUID();
    const body = {accountType: 'EMPLOYEE', fullName: 'Mobile QA Person', phoneNumber: PERSON, activationMethod: 'LINK', sendViaWhatsapp: false, sendViaEmail: false, idempotencyKey: key};
    const res = CreateAccountResultSchema.parse((await call(admin, 'POST', `/workspaces/${workspaceId}/people/accounts`, body)).data);
    expect(res.outcome).toBe('CREATED');
    // The same idempotency key never creates a second account.
    expect(CreateAccountResultSchema.parse((await call(admin, 'POST', `/workspaces/${workspaceId}/people/accounts`, body)).data).outcome).toBe('ALREADY_PROCESSED');
    memberId = res.memberId ?? '';
    const pending = AdminPersonSchema.parse((await call(admin, 'GET', `/workspaces/${workspaceId}/people/${memberId}`)).data);
    expect(pending.state).toBe('PENDING_VERIFICATION');
    memberUserId = pending.userId ?? '';
    expect(memberId).not.toBe(memberUserId); // two different ids, kept apart per route
    const grantsAll = {edit: true, departments: true, role: true, suspend: true, deactivate: true, remove: true, impact: true, moduleAccess: true, resendActivation: true, editPending: true, hierarchy: true};
    expect(memberActions(pending, grantsAll, 'someone-else')).toContain('resendActivation');

    // Activation on the phone: the link the admin shares opens the activation flow.
    const token = new URL(res.activationUrl ?? '').searchParams.get('token') ?? '';
    expect(parseAccountLink(`atmp://activate?token=${encodeURIComponent(token)}`)).toEqual({kind: 'activate', token});
    const preview = ActivationPreviewSchema.parse((await call(null, 'POST', '/account-activation/preview', {token})).data);
    expect(preview.channels.some(c => c.channel === 'WHATSAPP')).toBe(true);
    const challenge = IssuedChallengeSchema.parse((await call(null, 'POST', '/account-activation/start', {token, channel: 'WHATSAPP'})).data);
    const verified = ActivationVerifySchema.parse((await call(null, 'POST', '/account-activation/verify', {token, challengeId: challenge.challengeId, otp: OTP, acceptTerms: true, rememberMe: false})).data);
    expect(verified.tokens.refreshToken).toBeUndefined(); // MOB15-001: activation can't open a device session
    expect((await call(verified.tokens.accessToken, 'POST', `/invitations/${verified.invitationId}/accept`, {})).status).toBe(200);
    await call(verified.tokens.accessToken, 'POST', '/auth/logout');
    member = await signIn(PERSON as string);
    expect(AdminPersonSchema.parse((await call(admin, 'GET', `/workspaces/${workspaceId}/people/${memberId}`)).data).state).toBe('ACTIVE');
  });

  it('the member gets only what their role grants (UI capabilities and server agree)', async () => {
    const scope = await memberScope();
    for (const id of ['people.add', 'people.edit', 'people.suspend', 'hierarchy.read', 'directory.people'] as const) {
      expect(evaluateCapability(id, scope, new Map())).toBe('denied');
    }
    expect((await call(member, 'GET', `/workspaces/${workspaceId}/people/presets`)).status).toBe(403);
    expect((await call(member, 'GET', `/workspaces/${workspaceId}/members/${memberId}/impact`)).status).toBe(403);
    expect((await call(member, 'GET', `/workspaces/${workspaceId}/org-chart`)).status).toBe(403);
  });

  it('assigns a department and reads the structure', async () => {
    departmentId = ((await call(admin, 'POST', `/workspaces/${workspaceId}/departments`, {name: 'QA Operations'})).data as {id: string}).id;
    const after = AdminPersonSchema.parse((await call(admin, 'PUT', `/workspaces/${workspaceId}/people/${memberId}/departments`, {primaryDepartmentId: departmentId, departments: [{departmentId, role: 'MEMBER'}]})).data);
    expect(after.departments?.map(x => x.id)).toContain(departmentId);
    const members = (await call(admin, 'GET', `/departments/${departmentId}/members`)).data as Array<{userId: string}>;
    expect(members.map(x => x.userId)).toContain(memberUserId); // department routes use the account id
    const chart = OrgChartSchema.parse((await call(admin, 'GET', `/workspaces/${workspaceId}/org-chart`)).data);
    expect(buildOrgTree(chart).some(n => n.label === 'QA Operations')).toBe(true);
    expect(flatOrgList(chart).some(p => p.id === memberUserId && p.detail.includes('QA Operations'))).toBe(true);
    expect(ReportingSchema.parse((await call(admin, 'GET', `/workspaces/${workspaceId}/members/${memberUserId}/reporting`)).data).user.id).toBe(memberUserId);
  });

  it('suspend after an impact preview denies the member mid-session; reactivate restores access', async () => {
    const before = await call(member, 'GET', `/workspaces/${workspaceId}/projects`);
    expect(before.status).toBe(200);
    const person = AdminPersonSchema.parse((await call(admin, 'GET', `/workspaces/${workspaceId}/people/${memberId}`)).data);
    const impact = MemberImpactSchema.parse((await call(admin, 'GET', `/workspaces/${workspaceId}/members/${memberId}/impact`)).data);
    expect(impactMatches(impact, person)).toBe(true);
    expect(impact.impact.departmentMemberships).toBe(1);
    expect((await call(admin, 'POST', `/workspaces/${workspaceId}/members/${memberId}/suspend`)).status).toBe(200);
    const denied = await call(member, 'GET', `/workspaces/${workspaceId}/projects`);
    expect([401, 403]).toContain(denied.status);
    expect(AdminPersonSchema.parse((await call(admin, 'GET', `/workspaces/${workspaceId}/people/${memberId}`)).data).state).toBe('SUSPENDED');
    expect((await call(admin, 'POST', `/workspaces/${workspaceId}/members/${memberId}/reactivate`)).status).toBe(200);
    expect((await call(member, 'GET', `/workspaces/${workspaceId}/projects`)).status).toBe(200);
  });

  it('manages an invitation: edit, extend, retry, link preview, revoke', async () => {
    const created = (await call(admin, 'POST', `/workspaces/${workspaceId}/invitations`, {recipientEmail: 'qa.invitee@example.test', fullName: 'QA Invitee', invitationType: 'EMPLOYEE', sendViaEmail: false, assignDirectlyIfExisting: false})).data as {invitation: {id: string}; shareToken: string};
    const id = created.invitation.id;
    expect(AdminInvitationSchema.parse((await call(admin, 'PATCH', `/invitations/${id}`, {fullName: 'QA Invitee Renamed'})).data).fullName).toBe('QA Invitee Renamed');
    const extended = AdminInvitationSchema.parse((await call(admin, 'POST', `/invitations/${id}/extend`, {extendDays: 3})).data);
    expect(Date.parse(extended.expiresAt)).toBeGreaterThan(Date.now());
    const retried = ReissuedInvitationSchema.parse((await call(admin, 'POST', `/invitations/${id}/retry`)).data);
    expect(retried.invitation.id).toBe(id);
    const reissuedToken = new URL(retried.inviteUrl ?? '').searchParams.get('token') ?? '';
    const preview = InvitationPreviewSchema.parse((await call(null, 'GET', `/invitations/token/${encodeURIComponent(reissuedToken)}`)).data);
    expect(preview.fullName).toBe('QA Invitee Renamed');
    expect(JSON.stringify(preview)).not.toContain('qa.invitee@example.test');
    expect((await call(admin, 'POST', `/invitations/${id}/revoke`)).status).toBe(200);
    // Reissuing replaced the original link; the revoked one still previews, as no longer open.
    expect((await call(null, 'GET', `/invitations/token/${encodeURIComponent(created.shareToken)}`)).status).toBe(404);
    expect(InvitationPreviewSchema.parse((await call(null, 'GET', `/invitations/token/${encodeURIComponent(reissuedToken)}`)).data).status).toBe('REVOKED');
  });

  it('imports a CSV and dry-runs bulk accounts', async () => {
    const parsed = parseCsv('name,email\nQA Csv One,qa.csv.one@example.test\nBad Row,not-an-email');
    expect(parsed.ok).toBe(true);
    const csv = parsed.ok ? toCsv(parsed.rows) : '';
    const imported = BulkInvitationsResultSchema.parse((await call(admin, 'POST', `/workspaces/${workspaceId}/invitations/import-csv`, {csvContent: csv, sendViaEmail: false, sendViaWhatsapp: false})).data);
    expect(imported).toMatchObject({total: 1, succeeded: 1});
    const dry = BulkAccountsResultSchema.parse((await call(admin, 'POST', `/workspaces/${workspaceId}/people/accounts/bulk`, {rows: [{fullName: 'QA Bulk One', email: 'qa.bulk.one@example.test'}], common: {accountType: 'EMPLOYEE'}, dryRun: true, batchKey: randomUUID()})).data);
    expect(dry).toMatchObject({dryRun: true, total: 1});
  });
});
