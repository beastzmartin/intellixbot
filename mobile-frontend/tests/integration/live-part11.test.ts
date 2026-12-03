/**
 * Live checks for repo unit 11 against an isolated backend. Skipped unless set
 * (never commit them):
 *   MOBILE_API_URL        the isolated QA API (localhost only unless MOBILE_QA_ALLOW_REMOTE=1)
 *   MOBILE_QA_PHONE       a fresh fictitious number: the OWNER / reviewer
 *   MOBILE_QA_PHONE_2     a second fresh fictitious number: the WORKER (joins by invitation)
 *   MOBILE_QA_OTP         the QA environment's test OTP
 *
 * Journey: recurrence round trip + explicit next occurrence; reminders with a
 * server re-read; template create → resolve → create once; checklist rename /
 * duplicate / reorder / archive / restore; worker hits a proof-required task,
 * submits proof, the OWNER reviews, readiness is re-read, the worker completes;
 * checklist proof reviewed separately; denied location → exception → decided by
 * the owner; approval requested from the task.
 */

import {randomUUID} from 'crypto';

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {CreateUnifiedResponseSchema} from '../../src/features/tasks/api/schemas';
import {
  ChecklistSubmissionsSchema,
  ChecklistsFullSchema,
  CompletionProofsSchema,
  CompletionReadinessSchema,
  CreatedApprovalRequestSchema,
  LocationVerificationSchema,
  LocationVerificationsSchema,
  MaybeRecurrenceSchema,
  RecurrenceRuleSchema,
  RemindersWithLogsSchema,
  ReminderLogsSchema,
  ResolvedTemplateSchema,
  ReviewQueueSchema,
  TaskTemplateSchema,
  TaskTemplatesSchema,
} from '../../src/features/tasks/api/unit11Schemas';
import {checkProof, explainScheduled, proofRequirementFrom, remindersBody, stepsFromReadiness} from '../../src/features/tasks/collab/completionRules';
import {bodyFromForm, emptyForm, serverNextDates} from '../../src/features/tasks/collab/recurrenceForm';
import {verifyBodyFor} from '../../src/infrastructure/location/locationAdapter';

const API = process.env.MOBILE_API_URL;
const OWNER_PHONE = process.env.MOBILE_QA_PHONE;
const WORKER_PHONE = process.env.MOBILE_QA_PHONE_2;
const OTP = process.env.MOBILE_QA_OTP;
const localOnly = API == null || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API) || process.env.MOBILE_QA_ALLOW_REMOTE === '1';
const enabled = API != null && OWNER_PHONE != null && WORKER_PHONE != null && OTP != null && localOnly;
const d = enabled ? describe : describe.skip;

type Session = {token: string; userId: string};
let owner: Session = {token: '', userId: ''};
let worker: Session = {token: '', userId: ''};
let workspaceId = '';

async function call(who: Session | null, method: string, path: string, body?: unknown): Promise<{status: number; data: unknown; raw: unknown}> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {'Content-Type': 'application/json', ...(who?.token ? {Authorization: `Bearer ${who.token}`} : {})},
    ...(body != null ? {body: JSON.stringify(body)} : {}),
  });
  const text = await res.text();
  const raw = text ? (JSON.parse(text) as unknown) : {};
  return {status: res.status, data: unwrapSuccessEnvelope(raw), raw};
}

function code(raw: unknown): string | undefined {
  const e = (raw as {error?: {code?: unknown}}).error;
  return typeof e?.code === 'string' ? e.code : undefined;
}

async function signIn(phone: string): Promise<Session> {
  const sent = await call(null, 'POST', '/auth/otp/send', {phoneNumber: phone});
  expect(sent.status).toBe(200);
  const verified = await call(null, 'POST', '/auth/otp/verify', {challengeId: (sent.data as {challengeId: string}).challengeId, otp: OTP, clientPlatform: 'IOS'});
  expect(verified.status).toBe(200);
  const outcome = parseAuthOutcome(verified.data);
  if (outcome?.outcome !== 'SESSION') {
    throw new Error(`sign-in outcome ${outcome?.outcome ?? 'unknown'}`);
  }
  const s: Session = {token: outcome.accessToken, userId: ''};
  s.userId = ((await call(s, 'GET', '/me/context')).data as {user: {id: string}}).user.id;
  return s;
}

async function newTask(title: string): Promise<string> {
  const r = await call(owner, 'POST', `/workspaces/${workspaceId}/tasks/unified`, {title, idempotencyKey: randomUUID(), assigneeIds: [worker.userId]});
  expect(r.status).toBe(201);
  return CreateUnifiedResponseSchema.parse(r.data).primaryTask?.id as string;
}

async function readiness(who: Session, taskId: string) {
  const r = await call(who, 'GET', `/tasks/${taskId}/completion-readiness`);
  expect(r.status).toBe(200);
  return CompletionReadinessSchema.parse(r.data);
}

d('live repo unit 11', () => {
  jest.setTimeout(240_000);

  beforeAll(async () => {
    owner = await signIn(OWNER_PHONE as string);
    worker = await signIn(WORKER_PHONE as string);
    const ws = await call(owner, 'POST', '/workspaces', {name: 'Mobile QA Part 11'});
    expect(ws.status).toBe(201);
    workspaceId = (ws.data as {id: string}).id;
    expect((await call(owner, 'POST', '/me/context/switch-workspace', {workspaceId})).status).toBe(200);
    const inv = await call(owner, 'POST', `/workspaces/${workspaceId}/invitations`, {
      recipientPhoneNumber: WORKER_PHONE,
      invitationType: 'EMPLOYEE',
      assignDirectlyIfExisting: false,
      sendViaWhatsapp: false,
    });
    expect([200, 201]).toContain(inv.status);
    const mine = (await call(worker, 'GET', '/me/invitations')).data as Array<{id: string; workspaceId?: string; workspace?: {id: string}}>;
    const invite = mine.find(i => (i.workspaceId ?? i.workspace?.id) === workspaceId);
    expect(invite).toBeDefined();
    expect([200, 201]).toContain((await call(worker, 'POST', `/invitations/${invite?.id}/accept`, {})).status);
    const sw = await call(worker, 'POST', '/me/context/switch-workspace', {workspaceId});
    expect(sw.status).toBe(200);
    const grants = new Set((sw.data as {effectivePermissions: string[]}).effectivePermissions);
    expect(grants.has('task.update')).toBe(true);
    expect(grants.has('task.approve')).toBe(false); // the worker cannot review their own proof
  });

  afterAll(async () => {
    for (const s of [owner, worker]) {
      if (s.token) {
        await call(s, 'POST', '/auth/logout');
      }
    }
  });

  it('recurrence round trip; next date comes from the server; "next" only on request', async () => {
    const taskId = await newTask('QA recurring');
    expect(MaybeRecurrenceSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/recurrence`)).data)).toBeNull();
    const body = bodyFromForm({...emptyForm(), recurrenceType: 'WEEKLY', frequency: '1', daysOfWeek: ['MON', 'THU'], endMode: 'COUNT', maxOccurrences: '5'}, 'Asia/Kolkata');
    const put = await call(owner, 'PUT', `/tasks/${taskId}/recurrence`, body);
    expect(put.status).toBe(200);
    const got = RecurrenceRuleSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/recurrence`)).data);
    expect(got).toMatchObject({recurrenceType: 'WEEKLY', daysOfWeek: 'MON,THU', endMode: 'COUNT', maxOccurrences: 5, status: 'ACTIVE'});
    expect(serverNextDates(got).length).toBeLessThanOrEqual(1);
    const beforeCount = got.occurrenceCount ?? 0;
    // Reading twice must not advance anything.
    expect(RecurrenceRuleSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/recurrence`)).data).occurrenceCount ?? 0).toBe(beforeCount);
    const invalid = await call(owner, 'PUT', `/tasks/${taskId}/recurrence`, {...body, frequency: 0});
    expect(invalid.status).toBe(400);
    expect((await call(owner, 'PATCH', `/tasks/${taskId}/recurrence`, {status: 'PAUSED'})).status).toBe(200);
    expect(RecurrenceRuleSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/recurrence`)).data).status).toBe('PAUSED');
    expect((await call(owner, 'PATCH', `/tasks/${taskId}/recurrence`, {status: 'ACTIVE'})).status).toBe(200);
    const next = await call(owner, 'POST', `/tasks/${taskId}/recurrence/next`);
    expect([201, 400, 409]).toContain(next.status);
    if (next.status === 201) {
      expect(RecurrenceRuleSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/recurrence`)).data).occurrenceCount ?? 0).toBeGreaterThan(beforeCount);
    }
    expect((await call(owner, 'DELETE', `/tasks/${taskId}/recurrence`)).status).toBe(200);
    expect(MaybeRecurrenceSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/recurrence`)).data)).toBeNull();
  });

  it('reminders: validation, server re-read, delivery logs', async () => {
    const taskId = await newTask('QA reminders');
    const due = new Date(Date.now() + 3 * 86_400_000).toISOString();
    expect((await call(owner, 'PATCH', `/tasks/${taskId}`, {dueDate: due, isAllDay: false, hasExplicitTime: true, dueTimezone: 'UTC'})).status).toBe(200);
    // MOB11-003: PUT /reminders takes an unvalidated inline body, so the server accepts an
    // out-of-range offset. The app never sends one: remindersBody() drops it.
    expect(remindersBody([99_999])).toEqual([]);
    const requested = [0, 60, 1440];
    expect((await call(owner, 'PUT', `/tasks/${taskId}/reminders`, {reminders: remindersBody(requested)})).status).toBe(200);
    const got = RemindersWithLogsSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/reminders`)).data);
    // Reminders go to the assignee (the worker), never silently to someone else.
    expect(got.reminders.every(r => r.userId === worker.userId)).toBe(true);
    const offsets = new Set(got.reminders.filter(r => r.status === 'PENDING').map(r => r.offsetMinutes));
    const explanation = explainScheduled(requested, got.reminders, true);
    if (offsets.size === requested.length) {
      expect(explanation).toBeNull();
    } else {
      // The workspace maximum applied: the app says how many were kept instead of pretending all were.
      expect(offsets.size).toBeLessThan(requested.length);
      expect(explanation).toMatch(new RegExp(`kept ${offsets.size} of ${requested.length}`));
    }
    expect(ReminderLogsSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/reminders/logs`)).data)).toEqual(expect.any(Array));
  });

  it('templates: create → resolve → create once with the template', async () => {
    const created = await call(owner, 'POST', `/workspaces/${workspaceId}/task-templates`, {
      name: 'QA site visit',
      scopeType: 'WORKSPACE',
      templateData: {title: 'Site visit', description: 'Check the meter', priority: 'HIGH', checklists: [{title: 'Visit', items: [{title: 'Photo of meter'}]}]},
    });
    expect(created.status).toBe(201);
    const tpl = TaskTemplateSchema.parse(created.data);
    expect(TaskTemplatesSchema.parse((await call(owner, 'GET', `/workspaces/${workspaceId}/task-templates`)).data).some(t => t.id === tpl.id)).toBe(true);
    const resolved = ResolvedTemplateSchema.parse((await call(owner, 'POST', `/workspaces/${workspaceId}/task-templates/${tpl.id}/resolve`, {projectId: null})).data);
    expect(resolved.resolvedFields).toMatchObject({title: 'Site visit', priority: 'HIGH'});
    const key = randomUUID();
    const body = {title: `${resolved.resolvedFields.title} (edited)`, priority: resolved.resolvedFields.priority, templateId: tpl.id, checklists: resolved.resolvedFields.checklists, idempotencyKey: key};
    const made = await call(owner, 'POST', `/workspaces/${workspaceId}/tasks/unified`, body);
    expect(made.status).toBe(201);
    const id = CreateUnifiedResponseSchema.parse(made.data).primaryTask?.id as string;
    const again = await call(owner, 'POST', `/workspaces/${workspaceId}/tasks/unified`, body);
    expect([200, 201, 409]).toContain(again.status);
    if (again.status !== 409) {
      expect(CreateUnifiedResponseSchema.parse(again.data).primaryTask?.id).toBe(id);
    }
    const lists = ChecklistsFullSchema.parse((await call(owner, 'GET', `/tasks/${id}/checklists`)).data);
    expect(lists.some(c => c.items.some(i => i.title === 'Photo of meter'))).toBe(true);
    expect((await call(owner, 'PATCH', `/task-templates/${tpl.id}`, {name: 'QA site visit v2'})).status).toBe(200);
    expect((await call(owner, 'DELETE', `/task-templates/${tpl.id}`)).status).toBe(200);
  });

  it('checklists: rename, duplicate, reorder items and lists, archive / restore', async () => {
    const taskId = await newTask('QA checklist ops');
    const made = await call(owner, 'POST', `/tasks/${taskId}/checklists`, {title: 'Steps', items: [{title: 'A'}, {title: 'B'}, {title: 'C'}]});
    expect(made.status).toBe(201);
    let lists = ChecklistsFullSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/checklists`)).data);
    const c = lists[0];
    expect(c).toBeDefined();
    const ids = (c?.items ?? []).map(i => i.id);
    expect((await call(owner, 'PATCH', `/checklists/${c?.id}`, {title: 'Steps (renamed)'})).status).toBe(200);
    expect((await call(owner, 'PATCH', `/checklists/${c?.id}/items/reorder`, {orderedItemIds: [ids[2], ids[0], ids[1]]})).status).toBe(200);
    lists = ChecklistsFullSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/checklists`)).data);
    expect(lists[0]?.title).toBe('Steps (renamed)');
    expect(lists[0]?.items.map(i => i.title)).toEqual(['C', 'A', 'B']);
    expect((await call(owner, 'POST', `/checklist-items/${ids[1]}/archive`)).status).toBeLessThan(300);
    const withArchived = ChecklistsFullSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/checklists?includeArchived=true`)).data);
    expect(withArchived[0]?.items.find(i => i.id === ids[1])?.isArchived).toBe(true);
    expect((await call(owner, 'POST', `/checklist-items/${ids[1]}/restore`)).status).toBeLessThan(300);
    expect((await call(owner, 'POST', `/checklist-items/${ids[0]}/duplicate`)).status).toBeLessThan(300);
    expect((await call(owner, 'POST', `/checklists/${c?.id}/duplicate`)).status).toBeLessThan(300);
    lists = ChecklistsFullSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/checklists`)).data);
    expect(lists.length).toBe(2);
    const order = lists.map(l => l.id).reverse();
    expect((await call(owner, 'PATCH', `/tasks/${taskId}/checklists/reorder`, {orderedChecklistIds: order})).status).toBe(200);
    expect((await call(worker, 'PATCH', `/checklist-items/${ids[0]}`, {isCompleted: true})).status).toBe(200);
  });

  it('proof-required task: blocked → proof → owner review → readiness → complete', async () => {
    const taskId = await newTask('QA proof task');
    expect((await call(owner, 'PATCH', `/tasks/${taskId}`, {requiresCompletionProof: true, completionProofTypes: ['COMMENT'], completionProofPrompt: 'Describe the fix'})).status).toBe(200);

    let r = await readiness(worker, taskId);
    const steps = stepsFromReadiness(r);
    const proofStep = steps.find(s => s.kind === 'submit_proof');
    expect(proofStep).toBeDefined();
    const attempt = await call(worker, 'POST', `/tasks/${taskId}/complete`);
    expect(attempt.status).toBeGreaterThanOrEqual(400);

    const sub = {notes: 'Replaced the valve and tested the pressure.', externalUrl: '', attachments: []};
    if (proofStep?.kind === 'submit_proof') {
      expect(checkProof(proofRequirementFrom(proofStep.blocker), sub)).toBeNull();
    }
    expect((await call(worker, 'POST', `/tasks/${taskId}/completion-proof`, {notes: sub.notes})).status).toBe(200);
    const proofs = CompletionProofsSchema.parse((await call(worker, 'GET', `/tasks/${taskId}/completion-proofs`)).data);
    expect(proofs[0]?.status).toBe('SUBMITTED');

    const selfReview = await call(worker, 'POST', `/tasks/${taskId}/completion-proofs/review`, {decision: 'APPROVE'});
    expect(selfReview.status).toBe(403);
    expect((await call(owner, 'POST', `/tasks/${taskId}/completion-proofs/review`, {decision: 'REJECT'})).status).toBe(400); // reason required
    expect((await call(owner, 'POST', `/tasks/${taskId}/completion-proofs/review`, {decision: 'APPROVE', comment: 'Looks good'})).status).toBe(200);
    expect(CompletionProofsSchema.parse((await call(worker, 'GET', `/tasks/${taskId}/completion-proofs`)).data)[0]?.status).toBe('APPROVED');

    r = await readiness(worker, taskId);
    expect(r.summary.proofSatisfied).toBe(true);
    expect(r.canComplete).toBe(true);
    expect((await call(worker, 'POST', `/tasks/${taskId}/complete`)).status).toBe(200);
  });

  it('checklist proof is reviewed separately (queue → review → submissions)', async () => {
    const taskId = await newTask('QA checklist proof');
    expect(
      (await call(owner, 'POST', `/tasks/${taskId}/checklists`, {title: 'Evidence', items: [{title: 'Meter reading', proofRequired: true, approvalRequired: true, proofType: 'COMMENT'}]})).status,
    ).toBe(201);
    const item = ChecklistsFullSchema.parse((await call(worker, 'GET', `/tasks/${taskId}/checklists`)).data)[0]?.items[0];
    expect(item).toBeDefined();
    expect(item?.approvalStatus).not.toBe('SUBMITTED_FOR_REVIEW');
    const submitted = await call(worker, 'POST', `/checklist-items/${item?.id}/submit-proof`, {proofType: 'COMMENT', comment: 'Reading 1432', submitForReview: true});
    expect([200, 201]).toContain(submitted.status);
    const after = ChecklistsFullSchema.parse((await call(worker, 'GET', `/tasks/${taskId}/checklists`)).data)[0]?.items[0];
    expect(after?.approvalStatus).toBe('SUBMITTED_FOR_REVIEW');
    const queue = ReviewQueueSchema.parse((await call(owner, 'GET', `/workspaces/${workspaceId}/checklists/review-queue?status=SUBMITTED_FOR_REVIEW`)).data);
    expect(queue.items.some(i => i.id === item?.id)).toBe(true);
    expect((await call(owner, 'POST', `/checklist-items/${item?.id}/review`, {decision: 'REQUEST_CHANGES'})).status).toBe(400); // reason required
    expect((await call(owner, 'POST', `/checklist-items/${item?.id}/review`, {decision: 'APPROVE', comment: 'ok'})).status).toBeLessThan(300);
    const subs = ChecklistSubmissionsSchema.parse((await call(worker, 'GET', `/checklist-items/${item?.id}/submissions`)).data);
    expect(subs[0]?.status).toBe('APPROVED');
  });

  it('denied location → exception → owner decision → readiness', async () => {
    const taskId = await newTask('QA on-site');
    expect(
      (await call(owner, 'PATCH', `/tasks/${taskId}`, {requiresLocationVerification: true, locationVerificationConfig: {latitude: 12.9716, longitude: 77.5946, radiusMeters: 100, locationName: 'QA site'}})).status,
    ).toBe(200);
    let r = await readiness(worker, taskId);
    expect(stepsFromReadiness(r).some(s => s.kind === 'verify_location')).toBe(true);
    const denied = await call(worker, 'POST', `/tasks/${taskId}/location/verify`, verifyBodyFor({kind: 'denied'}));
    expect(denied.status).toBe(200);
    expect(LocationVerificationSchema.parse(denied.data).status).toBe('PERMISSION_DENIED');
    const unsupported = await call(worker, 'POST', `/tasks/${taskId}/location/verify`, verifyBodyFor({kind: 'unavailable', reason: 'Device location is not available in this app build.'}));
    expect(LocationVerificationSchema.parse(unsupported.data).status).toBe('FAILED');
    expect((await call(worker, 'POST', `/tasks/${taskId}/location/exception`, {reason: 'Phone has no location access on site.'})).status).toBe(200);
    r = await readiness(worker, taskId);
    expect(stepsFromReadiness(r).some(s => s.kind === 'await_location_exception')).toBe(true); // pending, not verified
    expect((await call(worker, 'POST', `/tasks/${taskId}/location/exception/review`, {decision: 'APPROVE'})).status).toBe(403);
    expect((await call(owner, 'POST', `/tasks/${taskId}/location/exception/review`, {decision: 'APPROVE', note: 'Confirmed by phone'})).status).toBe(200);
    const list = LocationVerificationsSchema.parse((await call(owner, 'GET', `/tasks/${taskId}/location/verifications`)).data);
    expect(list.some(v => v.status === 'EXCEPTION_APPROVED')).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/Latitude|Longitude/);
    r = await readiness(worker, taskId);
    expect(r.summary.locationVerified).toBe(true);
  });

  it('approval requested from the task lands in the inbox', async () => {
    const taskId = await newTask('QA approval');
    expect((await call(owner, 'PATCH', `/tasks/${taskId}`, {requiresApproval: true})).status).toBe(200);
    const r = await readiness(worker, taskId);
    const kinds = stepsFromReadiness(r).map(s => s.kind);
    expect(kinds.includes('request_approval') || kinds.includes('await_approval')).toBe(true);
    const key = randomUUID();
    const req = await call(worker, 'POST', `/tasks/${taskId}/approval-requests`, {notes: 'Ready for sign-off', idempotencyKey: key});
    if (req.status === 201) {
      const created = CreatedApprovalRequestSchema.parse(req.data);
      const again = await call(worker, 'POST', `/tasks/${taskId}/approval-requests`, {notes: 'Ready for sign-off', idempotencyKey: key});
      expect([200, 201, 409]).toContain(again.status);
      const inbox = await call(owner, 'GET', `/workspaces/${workspaceId}/approvals`);
      expect(inbox.status).toBe(200);
      expect(JSON.stringify(inbox.data)).toContain(created.id);
    } else {
      // Recorded as evidence: the engine may refuse (e.g. no eligible approver) with a structured code.
      expect(code(req.raw)).toEqual(expect.any(String));
    }
  });
});
