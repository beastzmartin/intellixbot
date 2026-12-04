/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-non-null-assertion */
/// <reference types="node" />
/**
 * Live checks of the mobile Approvals and Ideas contracts against an isolated
 * backend. Skipped unless set (never commit them): MOBILE_API_URL (localhost),
 * MOBILE_QA_APPROVAL_PHONES (four fresh fictitious numbers, comma separated:
 * owner, reviewer A, reviewer B, requester) and MOBILE_QA_OTP.
 *
 * Every response is parsed with the app's own schemas and read with its own
 * presentation rules.
 */

import {randomUUID} from 'crypto';

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {availableActions, classifyFailure, levelState, proposedChange, stageLine} from '../../src/features/approvals/logic';
import {ApprovalDashboardSchema, ApprovalDetailsSchema, ApprovalInboxResponseSchema, TaskApprovalSummarySchema} from '../../src/features/approvals/types';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {ideaQuery, NO_IDEA_FILTERS} from '../../src/features/ideas/logic';
import {
  IdeaActivitySchema,
  IdeaCommentsResponseSchema,
  IdeaHistorySchema,
  IdeaItemSchema,
  IdeaListResponseSchema,
  IdeaMetaSchema,
  IdeaVotersSchema,
} from '../../src/features/ideas/types';

const API = process.env.MOBILE_API_URL;
const PHONES = (process.env.MOBILE_QA_APPROVAL_PHONES ?? '').split(',').filter(Boolean);
const OTP = process.env.MOBILE_QA_OTP;
const local = API != null && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API);
const d = local && PHONES.length === 4 && OTP != null ? describe : describe.skip;

interface Who {
  token: string;
  id: string;
}

async function call(who: Who | null, method: string, path: string, body?: unknown) {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {'Content-Type': 'application/json', ...(who ? {Authorization: `Bearer ${who.token}`} : {})},
    ...(body != null ? {body: JSON.stringify(body)} : {}),
  });
  const text = await res.text();
  const raw = (text ? JSON.parse(text) : {}) as {error?: {code?: string; message?: string}; code?: string; detail?: string};
  return {status: res.status, data: unwrapSuccessEnvelope(raw) as any, code: raw.error?.code ?? raw.code, raw};
}

async function ok(who: Who | null, method: string, path: string, body?: unknown): Promise<any> {
  const r = await call(who, method, path, body);
  if (r.status >= 300) {
    throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.raw).slice(0, 400)}`);
  }
  return r.data;
}

const asError = (r: {status: number; code: string | undefined}) => ({ok: false as const, status: r.status, isNetworkError: false, problem: {code: r.code, detail: 'x'}}) as never;

async function register(phone: string, name: string): Promise<Who> {
  const c = await ok(null, 'POST', '/auth/register', {identifier: phone, displayName: name, acceptTerms: true});
  const o = parseAuthOutcome(await ok(null, 'POST', '/auth/register/verify', {challengeId: c.challengeId, otp: OTP, clientPlatform: 'IOS'}));
  if (o?.outcome !== 'SESSION') {
    throw new Error('registration failed');
  }
  const who = {token: o.accessToken, id: ''};
  who.id = (await ok(who, 'GET', '/auth/me')).id;
  return who;
}

let owner: Who;
let a: Who;
let b: Who;
let req: Who;
let ws = '';
let projectId = '';

const inbox = async (who: Who, tab: string, extra = '') => ApprovalInboxResponseSchema.parse(await ok(who, 'GET', `/workspaces/${ws}/approvals?tab=${tab}&page=1&limit=25${extra}`));
const detail = async (who: Who, id: string) => ApprovalDetailsSchema.parse(await ok(who, 'GET', `/approvals/${id}`));
const awaiting = async (who: Who) => ApprovalDashboardSchema.parse(await ok(who, 'GET', `/workspaces/${ws}/approval-dashboard`)).metrics.awaitingMyApproval;

async function submitTask(title: string): Promise<{taskId: string; requestId: string}> {
  const task = await ok(owner, 'POST', `/projects/${projectId}/tasks`, {title, description: 'QA description', assigneeIds: [req.id], idempotencyKey: randomUUID()});
  const submitted = await ok(req, 'POST', `/tasks/${task.id}/approval/submit`, {remarks: `Done: ${title}`, idempotencyKey: randomUUID()});
  return {taskId: task.id, requestId: submitted.id};
}

const decide = (who: Who, id: string, body: Record<string, unknown>) => call(who, 'POST', `/approvals/${id}/decisions`, {idempotencyKey: randomUUID(), ...body});

d('live approvals and ideas', () => {
  jest.setTimeout(300_000);

  beforeAll(async () => {
    owner = await register(PHONES[0] as string, 'QA Owner');
    await ok(owner, 'POST', '/me/onboarding/welcome', {displayName: 'QA Owner', timezone: 'UTC', startOwn: true});
    ws = (await ok(owner, 'POST', '/me/onboarding/workspace', {name: 'Mobile QA Approvals'})).workspace.id;
    await ok(owner, 'POST', '/me/onboarding/business', {businessName: 'QA', timezone: 'UTC'});
    await ok(owner, 'POST', '/me/onboarding/skip', {step: 'TEAM'});
    await ok(owner, 'POST', '/me/onboarding/skip', {step: 'FIRST_ACTION'});
    await ok(owner, 'POST', '/me/context/switch-workspace', {workspaceId: ws});
    const join = async (phone: string, name: string) => {
      const who = await register(phone, name);
      await ok(owner, 'POST', `/workspaces/${ws}/invitations`, {recipientPhoneNumber: phone, invitationType: 'EMPLOYEE', sendViaWhatsapp: false, assignDirectlyIfExisting: false});
      const inv = (await ok(who, 'GET', '/me/invitations'))[0];
      await ok(who, 'POST', `/invitations/${inv.id}/accept`, {});
      await ok(who, 'POST', '/me/context/switch-workspace', {workspaceId: ws});
      return who;
    };
    a = await join(PHONES[1] as string, 'QA Reviewer A');
    b = await join(PHONES[2] as string, 'QA Reviewer B');
    req = await join(PHONES[3] as string, 'QA Requester');
    const roles = await ok(owner, 'GET', `/workspaces/${ws}/roles`);
    const admin = (Array.isArray(roles) ? roles : roles.items).find((r: any) => r.key === 'ADMIN');
    const members = await ok(owner, 'GET', `/workspaces/${ws}/members`);
    for (const who of [a, b]) {
      const m = (Array.isArray(members) ? members : members.items).find((x: any) => x.userId === who.id);
      await ok(owner, 'PATCH', `/workspaces/${ws}/members/${m.id}/role`, {roleId: admin.id});
    }
    projectId = (await ok(owner, 'POST', `/workspaces/${ws}/projects`, {name: 'QA Approvals', identifierPrefix: 'QAP'})).id;
    await ok(owner, 'POST', `/projects/${projectId}/members`, {members: [a, b, req].map(w => ({userId: w.id, role: 'MEMBER'}))});
    const rule = await ok(owner, 'POST', `/workspaces/${ws}/approval-rules`, {
      name: 'QA two levels',
      definition: {
        trigger: {type: 'COMPLETION'},
        levels: [
          {id: 'l1', name: 'Peer review', approvers: [{type: 'MEMBER', userIds: [a.id, b.id]}], mode: 'ANY_ONE'},
          {id: 'l2', name: 'Owner sign-off', approvers: [{type: 'WORKSPACE_OWNER'}], mode: 'ANY_ONE'},
        ],
      },
    });
    await ok(owner, 'POST', `/approval-rules/${rule.id}/publish`, {});
  });

  it('routes a request to the inbox, keeps level 1 non-final, settles two reviewers once and finishes at level 2', async () => {
    const before = await awaiting(a);
    const {taskId, requestId} = await submitTask('QA multi stage');
    expect(await awaiting(a)).toBe(before + 1);
    const row = (await inbox(a, 'AWAITING_MY_APPROVAL')).items.find(i => i.id === requestId)!;
    expect(row.canDecide).toBe(true);
    expect(stageLine(row)).toBe('Level 1 of 2 · Waiting on you');
    expect((await inbox(req, 'SUBMITTED_BY_ME')).items.map(i => i.id)).toContain(requestId);
    expect((await inbox(a, 'AWAITING_MY_APPROVAL', '&search=multi%20stage')).items).toHaveLength(1);

    const seenA = await detail(a, requestId);
    const seenB = await detail(b, requestId);
    expect(availableActions(seenA).primary.map(x => x.key)).toEqual(['approve', 'requestChanges', 'reject']);
    expect(availableActions(await detail(req, requestId)).primary).toEqual([]);

    const first = await decide(a, requestId, {decision: 'APPROVE', stageId: seenA.actions.stageId, submissionVersion: seenA.submissionVersion});
    expect(first.status).toBe(200);
    const after = ApprovalDetailsSchema.parse(first.data);
    expect(after.status).not.toBe('APPROVED');
    expect(after.levels.map(l => levelState(l, after.status).phase)).toEqual(['done', 'current']);

    // B acts on the screen opened before A decided.
    const second = await decide(b, requestId, {decision: 'APPROVE', stageId: seenB.actions.stageId, submissionVersion: seenB.submissionVersion});
    expect(second.status).toBeGreaterThanOrEqual(400);
    expect(['conflict', 'denied']).toContain(classifyFailure(asError(second)).kind);
    expect((await detail(owner, requestId)).decisions).toHaveLength(1);

    const final = await detail(owner, requestId);
    const done = await decide(owner, requestId, {decision: 'APPROVE', stageId: final.actions.stageId, submissionVersion: final.submissionVersion});
    expect(ApprovalDetailsSchema.parse(done.data).status).toBe('APPROVED');
    const again = await decide(owner, requestId, {decision: 'APPROVE', submissionVersion: final.submissionVersion});
    expect(classifyFailure(asError(again)).kind).toBe('conflict');
    expect((await inbox(owner, 'HISTORY')).items.map(i => i.id)).toContain(requestId);
    expect(await awaiting(a)).toBe(before);
    const section = TaskApprovalSummarySchema.parse(await ok(req, 'GET', `/tasks/${taskId}/approval`));
    expect(section.request?.status).toBe('APPROVED');
    expect((await ok(req, 'GET', `/tasks/${taskId}`)).status.category).toBe('DONE');
  });

  it('requires reasons, returns work, resubmits with a new version, comments, rejects and withdraws', async () => {
    const {requestId} = await submitTask('QA changes');
    const noReason = await decide(a, requestId, {decision: 'REQUEST_CHANGES'});
    expect(noReason.code).toBe('REVISION_INSTRUCTIONS_REQUIRED');
    expect((await decide(a, requestId, {decision: 'REQUEST_CHANGES', comment: 'Add totals', revisionInstructions: 'Add totals'})).status).toBe(200);
    const mine = await detail(req, requestId);
    expect(mine.revisionNotes).toBe('Add totals');
    expect(availableActions(mine).primary.map(x => x.key)).toContain('resubmit');
    await ok(req, 'POST', `/approvals/${requestId}/resubmit`, {notes: 'Totals added'});
    const v2 = await detail(a, requestId);
    expect(v2.submissionVersion).toBe(2);
    expect(v2.submissions.length).toBe(2);
    const stale = await decide(a, requestId, {decision: 'APPROVE', submissionVersion: 1});
    expect(classifyFailure(asError(stale)).kind).toBe('conflict');
    await ok(a, 'POST', `/approvals/${requestId}/comments`, {content: 'Checked the totals'});
    expect((await detail(req, requestId)).comments.map(c => c.content)).toContain('Checked the totals');
    expect((await decide(a, requestId, {decision: 'REJECT'})).code).toBe('REJECTION_REASON_REQUIRED');
    expect((await decide(a, requestId, {decision: 'REJECT', comment: 'Out of scope', rejectionReason: 'Out of scope'})).status).toBe(200);
    const rejected = await detail(req, requestId);
    expect(rejected.rejectionReason).toBe('Out of scope');
    expect(rejected.timeline.length).toBeGreaterThan(3);
    expect((await inbox(a, 'REJECTED')).items.map(i => i.id)).toContain(requestId);

    const other = await submitTask('QA withdraw');
    expect(availableActions(await detail(req, other.requestId)).more.map(x => x.key)).toContain('withdraw');
    await ok(req, 'POST', `/approvals/${other.requestId}/withdraw`, {reason: 'Not needed'});
    expect((await detail(req, other.requestId)).status).toBe('WITHDRAWN');
  });

  it('cancels only as the server allows, and filters on the server', async () => {
    const {requestId} = await submitTask('QA handover');
    const d1 = await detail(a, requestId);
    expect(proposedChange(d1, {statusName: () => null, personName: () => null})).toBeNull();
    const o = await detail(owner, requestId);
    expect(o.actions.cancel).toBe(true);
    expect((await call(req, 'POST', `/approvals/${requestId}/cancel`, {reason: 'no'})).status).toBe(403);
    const byRequester = await inbox(owner, 'ALL', `&employeeId=${req.id}&sort=-requestedAt&status=PENDING,IN_REVIEW&projectId=${projectId}`);
    expect(byRequester.items.map(i => i.id)).toContain(requestId);
    await ok(owner, 'POST', `/approvals/${requestId}/cancel`, {reason: 'QA cleanup'});
    expect((await detail(req, requestId)).cancelledReason).toBe('QA cleanup');
  });

  it('hides a deleted task and a revoked reviewer safely, and refuses an expired session', async () => {
    const {taskId, requestId} = await submitTask('QA deleted');
    await ok(owner, 'DELETE', `/tasks/${taskId}`);
    const gone = await decide(a, requestId, {decision: 'APPROVE'});
    expect(gone.status).toBeGreaterThanOrEqual(400);
    expect(['conflict', 'gone']).toContain(classifyFailure(asError(gone)).kind);

    const next = await submitTask('QA revoked');
    const members = await ok(owner, 'GET', `/workspaces/${ws}/members`);
    const m = (Array.isArray(members) ? members : members.items).find((x: any) => x.userId === b.id);
    await ok(owner, 'DELETE', `/workspaces/${ws}/members/${m.id}`);
    const revoked = await decide(b, next.requestId, {decision: 'APPROVE'});
    expect([401, 403, 404]).toContain(revoked.status);
    expect([401, 403, 404]).toContain((await call(b, 'GET', `/approvals/${next.requestId}`)).status);

    const expired = await call({token: 'not-a-token', id: ''}, 'GET', `/workspaces/${ws}/approvals`);
    expect(classifyFailure(asError(expired)).kind).toBe('session');
  });

  it('runs the supported idea journey: capture, discuss, review once, move and convert', async () => {
    const meta = IdeaMetaSchema.parse(await ok(owner, 'GET', `/workspaces/${ws}/ideas/meta`));
    const idea = IdeaItemSchema.parse(await ok(req, 'POST', `/workspaces/${ws}/ideas`, {title: 'QA idea', description: 'Try it', visibility: 'WORKSPACE', priority: 'HIGH', tags: ['qa']}));
    const base = `/workspaces/${ws}/ideas/${idea.id}`;
    await ok(a, 'POST', `${base}/vote`, {});
    await ok(a, 'POST', `${base}/follow`, {});
    await ok(a, 'POST', `${base}/comments`, {body: 'I like it', kind: 'COMMENT'});
    await ok(a, 'POST', `${base}/comments`, {body: 'Also add export', kind: 'SUGGESTION'});
    let comments = IdeaCommentsResponseSchema.parse(await ok(req, 'GET', `${base}/comments?kind=COMMENT&page=1`));
    const root = comments.items[0]!;
    await ok(req, 'POST', `${base}/comments`, {body: 'Thanks', kind: 'COMMENT', parentId: root.id});
    await ok(req, 'POST', `${base}/reactions`, {targetId: root.id, emoji: meta.reactions[0]});
    comments = IdeaCommentsResponseSchema.parse(await ok(req, 'GET', `${base}/comments?kind=COMMENT&page=1`));
    expect(comments.items[0]?.replies).toHaveLength(1);
    expect(comments.items[0]?.reactions[0]?.mine).toBe(true);
    const suggestion = IdeaCommentsResponseSchema.parse(await ok(req, 'GET', `${base}/comments?kind=SUGGESTION&page=1`)).items[0]!;
    expect(suggestion.canResolve).toBe(true);
    await ok(req, 'PATCH', `${base}/comments/${suggestion.id}`, {suggestionStatus: 'ACCEPTED'});
    expect(IdeaVotersSchema.parse(await ok(req, 'GET', `${base}/voters`))).toHaveLength(1);

    await ok(req, 'POST', `${base}/review/submit`, {reviewerId: a.id, note: 'Please look'});
    const asReviewer = IdeaItemSchema.parse(await ok(a, 'GET', base));
    expect(asReviewer.capabilities?.review).toBe(true);
    const q = new URLSearchParams(JSON.parse(JSON.stringify(ideaQuery('review', NO_IDEA_FILTERS))) as Record<string, string>);
    expect(IdeaListResponseSchema.parse(await ok(a, 'GET', `/workspaces/${ws}/ideas?${q.toString()}`)).items.map(i => i.id)).toContain(idea.id);
    expect((await inbox(owner, 'ALL')).items.every(i => i.module !== 'IDEA')).toBe(true);
    expect((await call(a, 'POST', `${base}/review/decision`, {decision: 'REJECT'})).code).toBe('REVIEW_COMMENT_REQUIRED');
    await ok(a, 'POST', `${base}/review/decision`, {decision: 'APPROVE'});
    const twice = await call(owner, 'POST', `${base}/review/decision`, {decision: 'APPROVE'});
    expect(classifyFailure(asError(twice)).kind).toBe('conflict');
    expect(IdeaHistorySchema.parse(await ok(req, 'GET', `${base}/review/history`)).length).toBeGreaterThanOrEqual(2);

    const planned = meta.stages.find(s => s.kind === 'PLANNED')!;
    await ok(owner, 'POST', `${base}/move`, {stageId: planned.id});
    await ok(owner, 'PUT', `${base}/conversion`, {mode: 'AFTER_DAYS', afterDays: 5});
    await ok(owner, 'DELETE', `${base}/conversion`);
    const converted = await ok(owner, 'POST', `${base}/convert`, {task: {title: 'From QA idea', idempotencyKey: randomUUID()}});
    const linked = IdeaItemSchema.parse(await ok(owner, 'GET', base));
    expect(linked.linkedTask?.id).toBe(converted.taskId);
    expect(IdeaActivitySchema.parse(await ok(owner, 'GET', `${base}/activity`)).length).toBeGreaterThan(3);

    const temp = IdeaItemSchema.parse(await ok(req, 'POST', `/workspaces/${ws}/ideas`, {title: 'QA temp'}));
    await ok(req, 'POST', `/workspaces/${ws}/ideas/${temp.id}/archive`, {});
    await ok(req, 'POST', `/workspaces/${ws}/ideas/${temp.id}/restore`, {});
    expect((await call(a, 'GET', `/workspaces/${ws}/ideas/${temp.id}`)).status).toBeGreaterThanOrEqual(403);
    await ok(req, 'DELETE', `/workspaces/${ws}/ideas/${temp.id}`);
    expect((await call(req, 'GET', `/workspaces/${ws}/ideas/${temp.id}`)).status).toBe(404);
  });
});
