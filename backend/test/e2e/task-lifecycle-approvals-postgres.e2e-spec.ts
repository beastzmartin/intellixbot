/**
 * PHX-020 … PHX-023 over HTTP on a REAL PostgreSQL database with synthetic people: new work and its hold, completion
 * rules, client sign-off, checklist proof and review scope. TEST_DATABASE_URL must name a throwaway *_test database:
 * the test empties it.
 */
import * as request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { bootPostgresApp } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(180_000);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Who = 'owner' | 'mia' | 'hugo' | 'emma' | 'evan' | 'lena' | 'client' | 'client2';

/** As the rules are stored: a signature, and a supervisor who looks at the evidence. */
const EVIDENCE = { version: 1, location: null, photoSlots: [], signature: { required: true, label: 'Signature' }, formFields: [], maxCaptureAgeMinutes: 60, requireApproval: true, retentionDays: null };

describe('Task, evidence and approval lifecycle (PostgreSQL, HTTP)', () => {
  let app: any;
  let prisma: PrismaClient;
  let limiter: any;
  let badQueries: string[];
  const serverErrors: string[] = [];
  let ws: string;
  let project: string;
  let dept: string;
  let S: Record<string, string>;
  let outbox: any;
  const u = {} as Record<Who, { id: string; token: string }>;
  const clientIds: Record<string, string> = {};

  const call = async (who: Who, method: Method, path: string, body?: object): Promise<any> => {
    limiter.memoryStore.clear();
    let req = (request(app.getHttpServer()) as any)[method](`/api/v1${path}`).set('Authorization', `Bearer ${u[who].token}`);
    if (body) req = req.send(body);
    const res = await req;
    if (res.status >= 500) serverErrors.push(`${method} ${path} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    return res;
  };
  const ok = async (who: Who, method: Method, path: string, body?: object): Promise<any> => {
    const res = await call(who, method, path, body);
    if (res.status >= 400) throw new Error(`${who} ${method} ${path} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const answer = (res: any) => (res.status < 400 ? [res.status < 300 ? 200 : res.status] : [res.status, res.body?.error?.code]);
  const tried = async (who: Who, method: Method, path: string, body?: object) => answer(await call(who, method, path, body));

  const rule = async (name: string, type: string | null, extra: object = {}, approver: Who = 'hugo') => {
    const definition = {
      ...(type ? { trigger: { type, ...extra } } : {}),
      levels: [{ id: 'l1', name: 'Review', mode: 'ANY_ONE', approvers: [{ type: 'MEMBER', userIds: [u[approver].id] }] }],
    };
    const r = await ok('owner', 'post', `/workspaces/${ws}/approval-rules`, { name, definition });
    await ok('owner', 'post', `/approval-rules/${r.id}/publish`, {});
    return r.id as string;
  };
  const draft = (body: object = {}) => ({ title: 'Work', projectId: project, assigneeIds: [u.emma.id], ...body });
  const create = async (who: Who, body: object = {}) => (await ok(who, 'post', `/workspaces/${ws}/tasks/unified`, draft(body))).primaryTask;
  const row = (id: string) => prisma.task.findUniqueOrThrow({ where: { id }, include: { status: true, assignments: true } });
  const category = async (id: string) => (await row(id)).status.category;
  const requestsOf = (taskId: string) => prisma.approvalRequest.findMany({ where: { taskId }, orderBy: { requestedAt: 'asc' } });
  const decide = (who: Who, id: string, decision = 'APPROVE') =>
    call(who, 'post', `/approvals/${id}/decisions`, { decision, ...(decision === 'APPROVE' ? {} : { comment: 'Because' }) });
  const flush = async () => {
    for (let i = 0; i < 40 && (await outbox.processPendingEvents()) > 0; i++);
  };
  /** Everything one creation leaves behind. */
  const records = async (taskId: string) => {
    await flush();
    const events = await prisma.outboxEvent.findMany({ where: { aggregateId: taskId, eventType: 'task.assignee.added' } });
    const r = await requestsOf(taskId);
    return {
      hold: (await row(taskId)).approvalHold,
      requests: r.map((x) => `${x.checkpoint}:${x.status}`),
      created: await prisma.auditLog.count({ where: { resourceId: taskId, action: 'task.created' } }),
      requestAudit: await prisma.approvalAuditLog.count({ where: { requestId: { in: r.map((x) => x.id) }, action: 'REQUEST_CREATED' } }),
      assignmentEvents: events.length,
      assigneeNotified: await prisma.notification.count({ where: { recipientUserId: u.emma.id, resourceId: taskId } }),
    };
  };

  beforeAll(async () => {
    const boot = await bootPostgresApp(process.env.TEST_DATABASE_URL!);
    ({ app, prisma, limiter, badQueries } = boot as any);
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const { OutboxService } = await import('../../src/modules/events/services/outbox.service');
    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    outbox = app.get(OutboxService);
    const login = async (phoneNumber: string) => {
      limiter.memoryStore.clear();
      const c = (await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber })).body.data;
      limiter.memoryStore.clear();
      const s = (await request(app.getHttpServer()).post('/api/v1/auth/verify-otp').send({ challengeId: c.challengeId, otp: '246810' })).body.data;
      return { id: s.user.id, token: s.tokens.accessToken };
    };
    u.owner = await login('+14155610001');
    await ok('owner', 'post', '/users/me/onboarding', { displayName: 'Owner', workspaceName: 'Lifecycle Co', workspaceType: 'BUSINESS' });
    ws = (await ok('owner', 'get', '/me/context')).workspaces.find((w: any) => w.type !== 'PERSONAL').id;
    await prisma.workspaceSubscription.update({
      where: { workspaceId: ws },
      data: { overrides: JSON.stringify({ limits: { seats: null, workspaces: null }, features: { location_verification: true, completion_proof: true } }) },
    });
    app.get(EntitlementsService).invalidate(ws);
    await ok('owner', 'patch', `/workspaces/${ws}/settings`, {
      enabledModules: ['tasks', 'projects', 'clients', 'employees', 'departments', 'approvals', 'reports', 'activity', 'calendar', 'checklists', 'time_tracking'],
      acknowledgeDependencyWarnings: true,
    });
    project = (await ok('owner', 'post', `/workspaces/${ws}/projects`, { name: 'Alpha', identifierPrefix: 'ALP', visibility: 'PUBLIC' })).id;
    let n = 2;
    for (const [key, accountType] of [['mia', 'MANAGER'], ['hugo', 'MANAGER'], ['emma', 'EMPLOYEE'], ['evan', 'EMPLOYEE'], ['lena', 'EMPLOYEE']] as Array<[Who, string]>) {
      const phoneNumber = `+1415561000${n++}`;
      await ok('owner', 'post', `/workspaces/${ws}/people/accounts`, { accountType, fullName: `${key} person`, phoneNumber, activationMethod: 'DIRECT' });
      u[key] = await login(phoneNumber);
    }
    await prisma.projectMember.createMany({
      data: (['mia', 'hugo', 'emma', 'evan', 'lena'] as Who[]).map((k) => ({ workspaceId: ws, projectId: project, userId: u[k].id, role: 'MEMBER' })),
      skipDuplicates: true,
    });
    dept = (await ok('owner', 'post', `/workspaces/${ws}/departments`, { name: 'Delivery', code: 'DEL' })).id;
    await ok('owner', 'put', `/departments/${dept}/structure`, { roles: { HEAD: [u.hugo.id], MANAGER: [u.mia.id] } });
    await ok('owner', 'put', `/workspaces/${ws}/members/${u.emma.id}/reporting`, { reportingManagerId: u.lena.id, primaryDepartmentId: dept });
    await ok('owner', 'put', `/workspaces/${ws}/members/${u.evan.id}/reporting`, { reportingManagerId: u.mia.id, primaryDepartmentId: dept });
    // Lena reviews the checklists of her own reports, and nobody else's
    const team = await ok('owner', 'post', `/workspaces/${ws}/roles`, {
      name: 'Team checklist reviewer',
      permissionConfigs: ['workspace.read', 'project.read', 'task.read', 'checklist.review', 'checklist.submit_proof', 'checklist.complete', 'task.update'].map((key) => ({
        key,
        granted: true,
        scope: key === 'workspace.read' || key === 'project.read' ? 'ALL' : 'TEAM',
      })),
    });
    await prisma.workspaceMembership.update({ where: { workspaceId_userId: { workspaceId: ws, userId: u.lena.id } }, data: { roleId: team.id } });
    app.get(AuthorizationService).invalidatePermissionCache(ws);
    // Two people of one client, both of whom may approve
    await prisma.project.update({ where: { id: project }, data: { clientPortalEnabled: true } });
    for (const key of ['client', 'client2'] as Who[]) {
      u[key] = await login(`+1415561000${n++}`);
      const client = await prisma.client.create({ data: { workspaceId: ws, name: `${key} Ltd`, status: 'ACTIVE', createdBy: u.owner.id, userId: u[key].id } });
      clientIds[key] = client.id;
      await prisma.projectClient.create({ data: { workspaceId: ws, projectId: project, clientId: client.id, userId: u[key].id, projectRole: 'CLIENT_APPROVER', status: 'ACTIVE', permissionsJson: '{"submitTaskRequests":true}' } });
    }
    await ok('owner', 'get', `/workspaces/${ws}/task-statuses`);
    S = Object.fromEntries((await prisma.taskStatus.findMany({ where: { workspaceId: ws }, orderBy: { sortOrder: 'desc' } })).map((s) => [s.category, s.id]));
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    await flush();
    await prisma.approvalAuditLog.deleteMany({});
    await prisma.approvalDecision.deleteMany({});
    await prisma.approvalRequest.deleteMany({});
    await prisma.approvalWorkflow.deleteMany({});
    await prisma.approvalSettings.deleteMany({});
    await prisma.clientApproval.deleteMany({});
  });
  afterEach(() => {
    expect([...new Set(badQueries.splice(0))]).toEqual([]);
    expect(serverErrors.splice(0)).toEqual([]);
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  // ------------------------------------------------------------------ PHX-020

  it('worked case: one governed draft sent twice is one task, one hold, and one notice when it is approved', async () => {
    await rule('New work', 'CREATION');
    const body = draft({ title: 'Governed draft', idempotencyKey: 'op-create-1' });
    const first = (await ok('mia', 'post', `/workspaces/${ws}/tasks/unified`, body)).primaryTask;
    const held = { hold: 'CREATION', requests: ['CREATION:PENDING'], created: 1, requestAudit: 1, assignmentEvents: 0, assigneeNotified: 0 };
    expect(await records(first.id)).toEqual(held);

    const again = await ok('mia', 'post', `/workspaces/${ws}/tasks/unified`, body);
    expect([again.primaryTask.id, again.deduplicated]).toEqual([first.id, true]);
    expect(await prisma.task.count({ where: { title: 'Governed draft' } })).toBe(1);
    expect(await records(first.id)).toEqual(held);

    const [r] = await requestsOf(first.id);
    expect(answer(await decide('hugo', r.id))).toEqual([200]);
    const released = { ...held, hold: null, requests: ['CREATION:APPROVED'], assignmentEvents: 1, assigneeNotified: 1 };
    expect(await records(first.id)).toEqual(released);
    // The same decision again, and the same draft again
    expect(answer(await decide('hugo', r.id))).toEqual([409, 'APPROVAL_ALREADY_RESOLVED']);
    await ok('mia', 'post', `/workspaces/${ws}/tasks/unified`, body);
    expect(await records(first.id)).toEqual(released);
  });

  it('deliveries of one draft at the same moment create one task', async () => {
    await rule('New work', 'CREATION');
    const res = await Promise.all(Array.from({ length: 6 }, () => call('mia', 'post', `/workspaces/${ws}/tasks/unified`, draft({ title: 'Parallel draft', idempotencyKey: 'op-par-1' }))));
    expect(res.map((r) => r.status >= 400)).toEqual(Array(6).fill(false));
    expect(new Set(res.map((r) => r.body.data.primaryTask.id)).size).toBe(1);
    const tasks = await prisma.task.findMany({ where: { title: 'Parallel draft' } });
    expect([tasks.length, (await requestsOf(tasks[0].id)).length]).toEqual([1, 1]);
    // Somebody else's key is not a way to somebody else's task
    expect(await tried('hugo', 'post', `/workspaces/${ws}/tasks/unified`, draft({ title: 'Other', idempotencyKey: 'op-par-1' }))).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
  });

  /** A finished task with rules, proof, a checklist and two levels of subtasks. */
  const source = async () => {
    const t = await create('mia', {
      title: 'Site inspection',
      requiresCompletionProof: true,
      completionProofType: 'PHOTO',
      completionProofTypes: ['PHOTO', 'COMMENT'],
      completionProofMode: 'ALL_SELECTED',
      completionProofMinAttachments: 2,
      completionProofPrompt: 'Both sides of the panel',
      requiresClientApproval: true,
      requiresLocationVerification: true,
      locationVerificationConfig: { latitude: 28.6139, longitude: 77.209, radiusMeters: 150 },
      checklists: [{ title: 'Safety', items: [{ title: 'Helmet', proofRequired: true, proofType: 'PHOTO', approvalRequired: true, assignedUserId: u.emma.id }] }],
    });
    const sub = await ok('mia', 'post', `/tasks/${t.id}/subtasks`, { title: 'Roof', assigneeIds: [u.evan.id] });
    const nested = await ok('mia', 'post', `/tasks/${sub.id}/subtasks`, { title: 'Roof edge' });
    await prisma.task.update({
      where: { id: t.id },
      data: { statusId: S.DONE, completedAt: new Date(), completionEvidenceRules: JSON.stringify(EVIDENCE), completionProofStatus: 'APPROVED', completionProofSubmittedAt: new Date(), clientApprovalStatus: 'APPROVED', approvalStatus: 'APPROVED' },
    });
    await prisma.task.update({ where: { id: sub.id }, data: { requiresCompletionProof: true, completionProofStatus: 'SUBMITTED', completionProofSubmittedAt: new Date() } });
    await prisma.checklistItem.updateMany({ where: { checklist: { taskId: t.id } }, data: { isCompleted: true, completedBy: u.emma.id, completedAt: new Date(), approvalStatus: 'APPROVED' } });
    return { id: t.id as string, sub: sub.id as string, nested: nested.id as string };
  };

  it('a governed copy is one held task with its structure and rules, and its own empty proof', async () => {
    const from = await source();
    await rule('New work', 'CREATION');
    const body = { title: 'Inspection copy', idempotencyKey: 'op-copy-1' };
    const copy = await ok('mia', 'post', `/tasks/${from.id}/duplicate`, body);
    const again = await ok('mia', 'post', `/tasks/${from.id}/duplicate`, body);
    const par = await Promise.all([1, 2, 3, 4].map(() => call('mia', 'post', `/tasks/${from.id}/duplicate`, { title: 'Parallel copy', idempotencyKey: 'op-copy-2' })));
    expect([again.id, again.deduplicated]).toEqual([copy.id, true]);
    expect([new Set(par.map((r) => r.body.data?.id)).size, await prisma.task.count({ where: { title: 'Parallel copy' } })]).toEqual([1, 1]);
    expect(await prisma.task.count({ where: { title: 'Inspection copy' } })).toBe(1);
    const held = { hold: 'CREATION', requests: ['CREATION:PENDING'], created: 1, requestAudit: 1, assignmentEvents: 0, assigneeNotified: 0 };
    expect(await records(copy.id)).toEqual(held);

    const c = await row(copy.id);
    const s = await row(from.id);
    for (const key of ['requiresCompletionProof', 'completionProofType', 'completionProofTypes', 'completionProofMode', 'completionProofMinAttachments', 'completionProofPrompt', 'completionEvidenceRules', 'requiresClientApproval', 'requiresLocationVerification', 'locationVerificationConfig'] as const)
      expect([key, c[key]]).toEqual([key, s[key]]);
    expect(c).toMatchObject({ completionProofStatus: 'NONE', completionProofSubmittedAt: null, clientApprovalStatus: 'NOT_REQUESTED', approvalStatus: 'NONE', completedAt: null });
    expect(c.status.category).not.toBe('DONE');
    const items = await prisma.checklistItem.findMany({ where: { checklist: { taskId: copy.id } }, include: { submissions: true } });
    expect(items).toEqual([expect.objectContaining({ title: 'Helmet', proofRequired: true, proofType: 'PHOTO', approvalRequired: true, approvalStatus: 'PENDING', isCompleted: false, completedBy: null, assignedUserId: u.emma.id, submissions: [] })]);

    const sub = await prisma.task.findFirstOrThrow({ where: { parentTaskId: copy.id }, include: { assignments: true } });
    expect([sub.title, sub.requiresCompletionProof, sub.completionProofStatus, sub.completionProofSubmittedAt, sub.assignments.map((a) => a.userId)]).toEqual(['Roof', true, 'NONE', null, [u.evan.id]]);
    expect((await prisma.task.findMany({ where: { parentTaskId: sub.id } })).map((t) => t.title)).toEqual(['Roof edge']);
    // The subtask is inside the hold: nobody can start it, finish it or book time on it
    expect(await tried('evan', 'patch', `/tasks/${sub.id}`, { statusId: S.ACTIVE })).toEqual([409, 'APPROVAL_PENDING']);
    expect((await call('evan', 'post', `/tasks/${sub.id}/complete`)).status).toBe(400);
    expect(await tried('evan', 'post', '/time-tracking/start', { taskId: sub.id })).toEqual([409, 'APPROVAL_PENDING']);
    expect((await requestsOf(sub.id)).length).toBe(0);

    const [r] = await requestsOf(copy.id);
    expect(answer(await decide('hugo', r.id))).toEqual([200]);
    expect(await records(copy.id)).toEqual({ ...held, hold: null, requests: ['CREATION:APPROVED'], assignmentEvents: 1, assigneeNotified: 1 });
    expect(await tried('evan', 'patch', `/tasks/${sub.id}`, { statusId: S.ACTIVE })).toEqual([200]);
    // Released is not proven
    expect((await call('emma', 'post', `/tasks/${copy.id}/complete`)).status).toBe(400);
  });

  it('nothing of a task exists when its hold cannot be created, and nobody sees it without one', async () => {
    const from = await source();
    await rule('New work', 'CREATION');
    const { ApprovalEngineService } = await import('../../src/modules/approvals/services/approval-engine.service');
    const { ConflictException } = await import('@nestjs/common');
    const engine = app.get(ApprovalEngineService);
    const submit = engine.submit.bind(engine);
    jest.spyOn(engine, 'submit').mockRejectedValue(new ConflictException({ code: 'HOLD_DOWN', message: 'x' }));
    const before = await prisma.task.count();
    expect(await tried('mia', 'post', `/workspaces/${ws}/tasks/unified`, draft({ title: 'Unheld' }))).toEqual([409, 'HOLD_DOWN']);
    expect(await tried('mia', 'post', `/tasks/${from.id}/duplicate`, { title: 'Unheld copy' })).toEqual([409, 'HOLD_DOWN']);
    expect(await prisma.task.count()).toBe(before);

    // Watching from outside while the hold is slow to arrive
    jest.spyOn(engine, 'submit').mockImplementation(async (...args: any[]) => {
      await new Promise((x) => setTimeout(x, 400));
      return (submit as any)(...args);
    });
    let seenWithoutRequest = 0;
    let running = true;
    const watch = (async () => {
      while (running) {
        for (const t of await prisma.task.findMany({ where: { title: { startsWith: 'Slow' } }, select: { id: true } }))
          if (!(await prisma.approvalRequest.count({ where: { taskId: t.id } }))) seenWithoutRequest++;
        await new Promise((x) => setTimeout(x, 15));
      }
    })();
    await create('mia', { title: 'Slow one' });
    await ok('mia', 'post', `/tasks/${from.id}/duplicate`, { title: 'Slow copy' });
    running = false;
    await watch;
    expect(seenWithoutRequest).toBe(0);
  });

  it('a held assignment gives the person no way in, not even as owner, and is announced once when approved', async () => {
    await rule('People', 'ASSIGNMENT');
    const t = await create('mia', { title: 'Assigned work' });
    expect(await row(t.id)).toMatchObject({ approvalHold: null, assignments: [], primaryAssigneeId: null, ownerId: u.mia.id });
    expect(await records(t.id)).toMatchObject({ requests: ['ASSIGNMENT:PENDING'], assignmentEvents: 0, assigneeNotified: 0 });
    const [r] = await requestsOf(t.id);
    expect(answer(await decide('hugo', r.id))).toEqual([200]);
    expect(await row(t.id)).toMatchObject({ ownerId: u.emma.id, assignments: [expect.objectContaining({ userId: u.emma.id })] });
    expect(await records(t.id)).toMatchObject({ requests: ['ASSIGNMENT:APPROVED'], assignmentEvents: 1, assigneeNotified: 1 });
    // Assigning somebody who is there already says nothing new
    await ok('mia', 'post', `/tasks/${t.id}/assignees`, { userIds: [u.emma.id] });
    expect(await records(t.id)).toMatchObject({ requests: ['ASSIGNMENT:APPROVED'], assignmentEvents: 1 });
    // Inline subtasks ask as well
    const p = await create('mia', { title: 'With people below', assigneeIds: [], subtasks: [{ title: 'Below', assigneeId: u.evan.id }] });
    const below = await prisma.task.findFirstOrThrow({ where: { parentTaskId: p.id }, include: { assignments: true } });
    expect([below.assignments.length, (await requestsOf(below.id)).map((x) => x.checkpoint)]).toEqual([0, ['ASSIGNMENT']]);
  });

  it('a status picked at creation skips no gate, and a subtask added later is held like any new work', async () => {
    const proven = await create('mia', { title: 'Born done', statusId: S.DONE, requiresCompletionProof: true, completionProofType: 'COMMENT' });
    expect(await category(proven.id)).not.toBe('DONE');
    const start = await rule('Start', 'START');
    expect(await category((await create('mia', { title: 'Born started', statusId: S.ACTIVE })).id)).toBe('NOT_STARTED');
    await ok('owner', 'post', `/approval-rules/${start}/archive`);
    const parent = await create('mia', { title: 'Open parent' });
    await rule('New work', 'CREATION');
    const sub = await ok('mia', 'post', `/tasks/${parent.id}/subtasks`, { title: 'Late subtask' });
    expect([(await row(sub.id)).approvalHold, (await requestsOf(sub.id)).length]).toEqual(['CREATION', 1]);
  });

  it('a project copied with its tasks keeps their rules and holds them', async () => {
    const from = await source();
    await rule('New work', 'CREATION');
    const p = await ok('owner', 'post', `/projects/${project}/duplicate`, { name: 'Alpha again', includeTasks: true, includeChecklists: true });
    const t = await prisma.task.findFirstOrThrow({ where: { projectId: p.id, title: 'Site inspection' }, include: { checklists: { include: { items: true } } } });
    const s = await row(from.id);
    expect(t).toMatchObject({ approvalHold: 'CREATION', requiresCompletionProof: true, completionEvidenceRules: s.completionEvidenceRules, requiresLocationVerification: true, completionProofStatus: 'NONE' });
    expect(t.checklists[0].items[0]).toMatchObject({ proofRequired: true, approvalRequired: true, isCompleted: false });
    expect(await prisma.task.count({ where: { projectId: p.id, approvalHold: null } })).toBe(0);
  });

  // ------------------------------------------------------------------ approval outcome and retries

  it('work that no rule governs follows its normal path', async () => {
    const t = await create('mia', { title: 'Ordinary' });
    const copy = await ok('mia', 'post', `/tasks/${t.id}/duplicate`, {});
    for (const id of [t.id, copy.id]) {
      expect((await row(id)).approvalHold).toBeNull();
      expect(await tried('emma', 'patch', `/tasks/${id}`, { statusId: S.ACTIVE })).toEqual([200]);
      expect((await call('emma', 'post', `/tasks/${id}/complete`)).status).toBeLessThan(300);
      expect(await category(id)).toBe('DONE');
      expect(await records(id)).toEqual({ hold: null, requests: [], created: 1, requestAudit: 0, assignmentEvents: 1, assigneeNotified: 1 });
    }
  });

  it('APPROVAL_SUBMITTED and then APPROVAL_PENDING name one request, at once and after it is approved', async () => {
    await rule('Start', 'START');
    const t = await create('mia', { title: 'Start me' });
    const start = () => call('emma', 'patch', `/tasks/${t.id}`, { statusId: S.ACTIVE });
    const both = await Promise.all([start(), start()]);
    const codes = both.map((r) => r.body.error?.code).sort();
    expect(both.map((r) => r.status)).toEqual([409, 409]);
    expect(codes).toEqual(['APPROVAL_PENDING', 'APPROVAL_SUBMITTED']);
    expect(await tried('emma', 'patch', `/tasks/${t.id}`, { statusId: S.ACTIVE })).toEqual([409, 'APPROVAL_PENDING']);
    const list = await requestsOf(t.id);
    expect(list.map((r) => [r.checkpoint, r.status, r.submissionVersion])).toEqual([['START', 'PENDING', 1]]);
    expect(await category(t.id)).toBe('NOT_STARTED');

    const decisions = await Promise.all([decide('hugo', list[0].id), decide('hugo', list[0].id, 'REJECT')]);
    expect(decisions.filter((r) => r.status < 300).length).toBe(1);
    expect(answer(decisions.find((r) => r.status >= 400))).toEqual([409, 'APPROVAL_ALREADY_RESOLVED']);
    expect(await prisma.approvalDecision.count({ where: { requestId: list[0].id } })).toBe(1);
    if ((await requestsOf(t.id))[0].status === 'REJECTED') return expect(await category(t.id)).toBe('NOT_STARTED');
    expect(await category(t.id)).toBe('ACTIVE');
    expect(answer(await start())).toEqual([200]);
    expect((await requestsOf(t.id)).length).toBe(1);
  });

  it('a hold whose request was withdrawn is asked for again instead of being stuck or released', async () => {
    const created = await rule('New work', 'CREATION');
    const t = await create('mia', { title: 'Taken back' });
    const [r] = await requestsOf(t.id);
    await ok('mia', 'post', `/approvals/${r.id}/withdraw`, {});
    expect(await tried('emma', 'patch', `/tasks/${t.id}`, { statusId: S.ACTIVE })).toEqual([409, 'APPROVAL_SUBMITTED']);
    expect((await requestsOf(t.id)).map((x) => x.status)).toEqual(['WITHDRAWN', 'PENDING']);
    expect((await row(t.id)).approvalHold).toBe('CREATION');
    // Once no rule asks for it any more, a withdrawn request holds nothing
    await ok('emma', 'post', `/approvals/${(await requestsOf(t.id))[1].id}/withdraw`, {});
    await ok('owner', 'post', `/approval-rules/${created}/archive`);
    expect(await tried('emma', 'patch', `/tasks/${t.id}`, { statusId: S.ACTIVE })).toEqual([200]);
    expect([(await row(t.id)).approvalHold, await category(t.id)]).toEqual([null, 'ACTIVE']);
  });

  // ------------------------------------------------------------------ PHX-021

  it('an assignee edits ordinary fields; the stored proof, location and client rules stay', async () => {
    const rules = {
      requiresCompletionProof: true,
      completionProofType: 'COMMENT',
      completionProofTypes: ['COMMENT'],
      completionProofMode: 'ANY_ONE',
      completionProofPrompt: 'Say what you did',
      completionEvidenceRules: EVIDENCE,
      requiresLocationVerification: true,
      locationVerificationConfig: { latitude: 28.6139, longitude: 77.209, radiusMeters: 150 },
      requiresClientApproval: true,
    };
    const t = await create('mia', { title: 'Field visit', departmentId: dept, ...rules });
    const stored = async () => {
      const r: any = await row(t.id);
      return Object.fromEntries(Object.keys(rules).map((k) => [k, r[k]]));
    };
    const before = await stored();
    expect(await tried('emma', 'patch', `/tasks/${t.id}`, { description: 'On my way' })).toEqual([200]);
    // A form that sends every field back unchanged is an ordinary edit
    expect(await tried('emma', 'patch', `/tasks/${t.id}`, { description: 'Arrived', ...rules })).toEqual([200]);
    expect([(await row(t.id)).description, await stored()]).toEqual(['Arrived', before]);

    for (const relax of [
      { requiresCompletionProof: false },
      { completionProofTypes: ['NO_PROOF'], completionProofType: 'NO_PROOF' },
      { completionProofMinAttachments: 0 },
      { completionEvidenceRules: null },
      { completionEvidenceRules: {} },
      { requiresLocationVerification: false },
      { locationVerificationConfig: null },
      { locationVerificationConfig: { latitude: 28.7, longitude: 77.3, radiusMeters: 150 } },
      { requiresClientApproval: false },
      { requiresCompletionProof: false, requiresLocationVerification: false, requiresClientApproval: false, completionEvidenceRules: null, statusId: S.DONE },
    ]) {
      const res = await call('emma', 'patch', `/tasks/${t.id}`, { description: 'Sneaked in', ...relax });
      expect([relax, res.status >= 400]).toEqual([relax, true]);
      if (!('completionProofTypes' in relax)) expect([relax, answer(res)]).toEqual([relax, [403, 'COMPLETION_RULES_LOCKED']]);
    }
    expect([(await row(t.id)).description, await stored()]).toEqual(['Arrived', before]);
    expect((await call('emma', 'post', `/tasks/${t.id}/complete`)).status).toBe(400);
    expect(await category(t.id)).not.toBe('DONE');
    expect((await ok('emma', 'get', `/tasks/${t.id}`)).actionCapabilities.canChangeCompletionRules).toBe(false);

    // A colleague who is on the task may not either; a lead and the creator may
    expect((await call('evan', 'patch', `/tasks/${t.id}`, { requiresCompletionProof: false })).status).toBe(403);
    expect(await tried('hugo', 'patch', `/tasks/${t.id}`, { completionProofPrompt: 'Say what you found' })).toEqual([200]);
    expect(await tried('mia', 'patch', `/tasks/${t.id}`, { requiresClientApproval: false })).toEqual([200]);
    // An assignee may still ask more of their own work
    const free = await create('mia', { title: 'No rules' });
    expect(await tried('emma', 'patch', `/tasks/${free.id}`, { requiresCompletionProof: true, completionProofType: 'COMMENT' })).toEqual([200]);
  });

  it('PHX-006, PHX-009: references and time on a task stay within their owners', async () => {
    const stranger = await prisma.user.create({ data: { displayName: 'Stranger' } });
    const t = await create('mia', { title: 'References' });
    const count = await prisma.task.count();
    for (const body of [
      { ownerId: stranger.id },
      { checklists: [{ title: 'L', items: [{ title: 'i', assignedUserId: stranger.id }] }] },
    ])
      expect(await tried('mia', 'post', `/workspaces/${ws}/tasks/unified`, draft({ title: 'Never', ...body }))).toEqual([400, 'INVALID_TASK_REFERENCE']);
    expect(await prisma.task.count()).toBe(count);
    for (const body of [{ ownerId: stranger.id }, { primaryAssigneeId: u.evan.id }])
      expect(await tried('mia', 'patch', `/tasks/${t.id}`, body)).toEqual([400, 'INVALID_TASK_REFERENCE']);

    const at = new Date(Date.now() - 3_600_000);
    for (const who of ['emma', 'hugo'] as Who[])
      await prisma.timeEntry.create({ data: { workspaceId: ws, taskId: t.id, userId: u[who].id, startedAt: at, endedAt: new Date(), durationSeconds: 60, entryType: 'MANUAL' } as any });
    const seen = (await ok('emma', 'get', `/tasks/${t.id}`)).timeEntries.map((e: any) => e.userId);
    expect(seen).toEqual([u.emma.id]);
    expect((await ok('owner', 'get', `/tasks/${t.id}`)).timeEntries.length).toBe(2);
  });

  // ------------------------------------------------------------------ PHX-022

  it('a client request is decided once per review cycle', async () => {
    const t = await create('mia', { title: 'Deliverable' });
    const ask = () => call('owner', 'post', `/projects/${project}/client-approvals`, { entityType: 'TASK', entityId: t.id, title: 'Please approve', clientId: clientIds.client });
    const asked = await Promise.all([ask(), ask()]);
    expect(new Set(asked.map((r) => r.body.data?.id)).size).toBe(1);
    expect(await prisma.clientApproval.count({ where: { entityId: t.id } })).toBe(1);
    const id = asked[0].body.data.id;
    const path = `/client-portal/projects/${project}/approvals/${id}/decide`;
    const events = async () => prisma.outboxEvent.count({ where: { eventType: 'client.approval.decided', payload: { contains: id } } });

    const both = await Promise.all([call('client', 'post', path, { decision: 'CHANGES_REQUESTED', feedback: 'Logo' }), call('client', 'post', path, { decision: 'REJECTED', feedback: 'No' })]);
    expect(both.map((r) => r.status >= 400).sort()).toEqual([false, true]);
    expect(answer(both.find((r) => r.status >= 400))).toEqual([409, 'CLIENT_APPROVAL_ALREADY_DECIDED']);
    const first = await prisma.clientApproval.findUniqueOrThrow({ where: { id }, include: { history: true } });
    expect(first.history.map((h) => h.action).sort()).toEqual([first.status, 'REQUESTED'].sort());
    expect([await events(), (await row(t.id)).clientApprovalStatus]).toEqual([1, first.status]);

    // The same answer delivered again is the same outcome; another answer is refused
    const winner: Who = 'client';
    expect((await call('client2', 'post', path, { decision: 'APPROVED' })).status).toBe(403);
    expect((await ok(winner, 'post', path, { decision: first.status })).status).toBe(first.status);
    expect(await tried(winner, 'post', path, { decision: 'APPROVED' })).toEqual([409, 'CLIENT_APPROVAL_ALREADY_DECIDED']);
    expect([await events(), await prisma.clientApprovalHistory.count({ where: { approvalId: id } })]).toEqual([1, 2]);

    // Next cycle, started once; an answer to the earlier version does not land on it
    const re = () => call('owner', 'post', `/projects/${project}/client-approvals/${id}/resubmit`, { note: 'Fixed' });
    const resent = await Promise.all([re(), re()]);
    expect(resent.map((r) => answer(r)).sort()).toEqual([[200], [409, 'CLIENT_APPROVAL_PENDING']].sort());
    expect((await prisma.clientApproval.findUniqueOrThrow({ where: { id } })).submissionCount).toBe(2);
    expect(await tried(winner, 'post', path, { decision: 'REJECTED', submissionCount: 1 })).toEqual([409, 'CLIENT_APPROVAL_STALE']);
    expect((await ok('client', 'post', path, { decision: 'APPROVED', submissionCount: 2 })).status).toBe('APPROVED');
    expect([await events(), (await row(t.id)).clientApprovalStatus]).toEqual([2, 'APPROVED']);
  });

  it('work that several clients were asked about is signed off when all of them approve', async () => {
    const ask = async (title: string) => {
      const t = await create('mia', { title });
      const send = () => call('owner', 'post', `/projects/${project}/client-approvals`, { entityType: 'TASK', entityId: t.id, title });
      const sent = await Promise.all([send(), send()]);
      expect(sent.map(answer)).toEqual([[200], [200]]);
      const rows = await prisma.clientApproval.findMany({ where: { entityId: t.id } });
      expect(rows.map((r) => r.clientId).sort()).toEqual([clientIds.client, clientIds.client2].sort());
      const of = (who: Who) => rows.find((r) => r.clientId === clientIds[who])!.id;
      return {
        id: t.id as string,
        of,
        say: (who: Who, decision: string) => call(who, 'post', `/client-portal/projects/${project}/approvals/${of(who)}/decide`, { decision, feedback: 'x' }),
        status: async () => (await row(t.id)).clientApprovalStatus,
      };
    };
    const complete = async (id: string) => (await call('emma', 'post', `/tasks/${id}/complete`)).status;

    const a = await ask('Both approve');
    await a.say('client', 'APPROVED');
    expect([await a.status(), await complete(a.id)]).toEqual(['AWAITING_CLIENT_APPROVAL', 400]);
    await a.say('client2', 'APPROVED');
    expect(await a.status()).toBe('APPROVED');
    expect(await complete(a.id)).toBeLessThan(300);

    // Answering at the same moment loses neither answer
    for (let i = 0; i < 8; i++) {
      const p = await ask(`Together ${i}`);
      const [x, y] = [i % 2 ? 'APPROVED' : 'REJECTED', 'APPROVED'];
      expect((await Promise.all([p.say('client', x), p.say('client2', y)])).map(answer)).toEqual([[200], [200]]);
      expect([i, await p.status()]).toEqual([i, x]);
    }

    // A later approval does not hide a rejection; asking that client again does
    const b = await ask('One rejects');
    await b.say('client', 'REJECTED');
    await b.say('client2', 'APPROVED');
    expect([await b.status(), await complete(b.id)]).toEqual(['REJECTED', 400]);
    const shown = (await ok('client2', 'get', `/client-portal/projects/${project}`)).tasks.find((x: any) => x.id === b.id);
    expect(shown.clientApprovalStatus).toBe('APPROVED');
    await ok('owner', 'post', `/projects/${project}/client-approvals/${b.of('client')}/resubmit`, {});
    expect(await b.status()).toBe('AWAITING_CLIENT_APPROVAL');
    await b.say('client', 'APPROVED');
    expect(await b.status()).toBe('APPROVED');

    // Somebody who leaves the project cannot hold the work up, and counts again when they are back
    const c = await ask('One leaves');
    await c.say('client2', 'APPROVED');
    const link = await prisma.projectClient.findFirstOrThrow({ where: { projectId: project, clientId: clientIds.client } });
    await ok('owner', 'patch', `/projects/${project}/clients/${link.id}`, { status: 'SUSPENDED' });
    expect(await c.status()).toBe('APPROVED');
    expect(await tried('owner', 'post', `/projects/${project}/client-approvals`, { entityType: 'TASK', entityId: c.id, title: 'x', clientId: clientIds.client })).toEqual([400, 'CLIENT_NOT_ON_PROJECT']);
    await ok('owner', 'patch', `/projects/${project}/clients/${link.id}`, { status: 'ACTIVE' });
    expect(await c.status()).toBe('AWAITING_CLIENT_APPROVAL');
  });

  it('a client request waits for the team like any new work, and is ordinary work without a rule', async () => {
    const ask = async (title: string) => (await ok('client', 'post', `/client-portal/projects/${project}/task-requests`, { title })).id as string;
    const seen = async (id: string) => (await ok('client', 'get', `/client-portal/projects/${project}`)).tasks.find((t: any) => t.id === id);
    const free = await ask('No rule');
    expect([(await row(free)).approvalHold, (await requestsOf(free)).length, (await seen(free)).awaitingTeamApproval]).toEqual([null, 0, false]);

    await rule('New work', 'CREATION');
    const id = await ask('With a rule');
    const [r] = await requestsOf(id);
    expect([(await row(id)).approvalHold, r.checkpoint, r.status, r.requestedById]).toEqual(['CREATION', 'CREATION', 'PENDING', u.owner.id]);
    expect((await seen(id)).awaitingTeamApproval).toBe(true);
    expect(await tried('owner', 'patch', `/tasks/${id}`, { statusId: S.ACTIVE })).toEqual([409, 'APPROVAL_PENDING']);
    expect(answer(await decide('hugo', r.id))).toEqual([200]);
    expect([(await row(id)).approvalHold, (await seen(id)).awaitingTeamApproval]).toEqual([null, false]);
    expect(await tried('owner', 'patch', `/tasks/${id}`, { statusId: S.ACTIVE })).toEqual([200]);

    const no = await ask('Not wanted');
    await decide('hugo', (await requestsOf(no))[0].id, 'REJECT');
    await flush();
    expect(await category(no)).toBe('CANCELLED');

    // Nothing is left behind when the hold cannot be made
    const { ApprovalEngineService } = await import('../../src/modules/approvals/services/approval-engine.service');
    const { ConflictException } = await import('@nestjs/common');
    jest.spyOn(app.get(ApprovalEngineService), 'submit').mockRejectedValue(new ConflictException({ code: 'HOLD_DOWN', message: 'x' }));
    expect(await tried('client', 'post', `/client-portal/projects/${project}/task-requests`, { title: 'Unheld request' })).toEqual([409, 'HOLD_DOWN']);
    expect(await prisma.task.count({ where: { title: 'Unheld request' } })).toBe(0);
  });

  it('a workflow step that waits for a client moves on with the seated reviewer, once', async () => {
    await ok('owner', 'patch', `/workspaces/${ws}/approval-settings`, { allowExternalClient: true });
    const r = await ok('owner', 'post', `/workspaces/${ws}/approval-rules`, {
      name: 'Client',
      definition: { levels: [{ id: 'l1', name: 'Client', mode: 'EVERYONE', approvers: [{ type: 'EXTERNAL_CLIENT' }] }] },
    });
    await ok('owner', 'post', `/approval-rules/${r.id}/publish`, {});
    const t = await create('mia', { title: 'For the client' });
    await ok('emma', 'post', `/tasks/${t.id}/approval/submit`, {});
    const open = await prisma.clientApproval.findMany({ where: { projectId: project, status: 'AWAITING_CLIENT_APPROVAL' }, include: { client: true } });
    expect(open.length).toBeGreaterThan(0);
    for (const ca of open) {
      const who: Who = ca.client?.userId === u.client2.id ? 'client2' : 'client';
      const path = `/client-portal/projects/${project}/approvals/${ca.id}/decide`;
      const res = await Promise.all([call(who, 'post', path, { decision: 'APPROVED' }), call(who, 'post', path, { decision: 'APPROVED' })]);
      expect(res.map(answer)).toEqual([[200], [200]]);
      await flush();
    }
    for (let i = 0; i < 25 && (await category(t.id)) !== 'DONE'; i++) await new Promise((x) => setTimeout(x, 200));
    expect(await category(t.id)).toBe('DONE');
    const [q] = await requestsOf(t.id);
    expect([q.status, await prisma.approvalDecision.count({ where: { requestId: q.id } })]).toEqual(['APPROVED', open.length]);
  });

  // ------------------------------------------------------------------ PHX-023

  it('proof comes from the person the item belongs to', async () => {
    const t = await create('mia', { title: 'Checks', checklists: [{ title: 'L', items: [{ title: 'Assigned', assignedUserId: u.emma.id, proofRequired: true, proofType: 'COMMENT' }, { title: 'Anybody on it', proofRequired: true, proofType: 'COMMENT' }] }] });
    const [assigned, open] = await prisma.checklistItem.findMany({ where: { checklist: { taskId: t.id } }, orderBy: { title: 'desc' } }).then((l) => [l.find((i) => i.title === 'Assigned')!, l.find((i) => i.title !== 'Assigned')!]);
    const proof = { proofType: 'COMMENT', comment: 'Done' };
    for (const item of [assigned, open])
      expect((await call('lena', 'post', `/checklist-items/${item.id}/submit-proof`, proof)).body.error?.code).toBe('CHECKLIST_ASSIGNED_TO_OTHER');
    // Nor by taking the item over, or inside an ordinary edit
    expect((await call('lena', 'patch', `/checklist-items/${assigned.id}`, { assignedUserId: u.lena.id })).status).toBe(403);
    expect((await call('lena', 'patch', `/checklist-items/${assigned.id}`, { sortOrder: 5, isCompleted: true, proofSubmission: proof })).status).toBe(403);
    expect(await prisma.checklistItemSubmission.count({ where: { taskId: t.id } })).toBe(0);
    for (const item of [assigned, open]) expect((await call('emma', 'post', `/checklist-items/${item.id}/submit-proof`, proof)).status).toBeLessThan(300);
    expect((await prisma.checklistItem.findMany({ where: { checklist: { taskId: t.id } } })).map((i) => i.isCompleted)).toEqual([true, true]);
  });

  it('a lead reviews the work of their own people, and each submission once', async () => {
    const make = async (title: string, who: Who) => {
      const t = await create('mia', { title, projectId: undefined, assigneeIds: [u[who].id], checklists: [{ title: 'L', items: [{ title: `Item of ${who}`, assignedUserId: u[who].id, approvalRequired: true, proofRequired: true, proofType: 'COMMENT' }] }] });
      const item = await prisma.checklistItem.findFirstOrThrow({ where: { checklist: { taskId: t.id } } });
      await ok(who, 'post', `/checklist-items/${item.id}/submit-proof`, { proofType: 'COMMENT', comment: 'Done' });
      return item.id;
    };
    const mine = await make('Report of Lena', 'emma');
    // Newer work of other people must not push it off the list
    const other = await make('Somebody else', 'evan');
    const list = await prisma.checklist.create({ data: { workspaceId: ws, taskId: (await prisma.checklist.findFirstOrThrow({ where: { items: { some: { id: other } } } })).taskId, title: 'Many' } });
    await prisma.checklistItem.createMany({ data: Array.from({ length: 420 }, (_, i) => ({ checklistId: list.id, title: `Noise ${i}`, approvalStatus: 'SUBMITTED_FOR_REVIEW' })) });

    const queue = (await ok('lena', 'get', `/workspaces/${ws}/checklists/review-queue?status=SUBMITTED_FOR_REVIEW`)).items.map((i: any) => i.title);
    expect(queue).toEqual(['Item of emma']);
    expect((await call('lena', 'post', `/checklist-items/${other}/review`, { decision: 'APPROVE' })).status).toBe(403);

    const review = (decision: string) => call('lena', 'post', `/checklist-items/${mine}/review`, { decision, comment: 'Looked at it' });
    const both = await Promise.all([review('APPROVE'), review('REQUEST_CHANGES')]);
    expect(both.map((r) => r.status >= 400).sort()).toEqual([false, true]);
    expect(answer(both.find((r) => r.status >= 400))).toEqual([409, 'CHECKLIST_ITEM_ALREADY_REVIEWED']);
    const item = await prisma.checklistItem.findUniqueOrThrow({ where: { id: mine }, include: { submissions: true } });
    expect(item.submissions.map((s) => s.status)).toEqual([item.approvalStatus]);
    const same = item.approvalStatus === 'APPROVED' ? 'APPROVE' : 'REQUEST_CHANGES';
    expect(answer(await review(same))).toEqual([200]);
    expect(answer(await review(same === 'APPROVE' ? 'REQUEST_CHANGES' : 'APPROVE'))).toEqual([409, 'CHECKLIST_ITEM_ALREADY_REVIEWED']);
  });
  // ------------------------------------------------------------------ Phoenix phase 04: forced interleavings
  // One side holds row locks in its own transaction (a separate connection); the test waits until PostgreSQL reports
  // the other side waiting for a lock, then commits. Or a service call is paused at a known point. No sleeps.

  /** Runs `fn` in a transaction of the test's own connection and keeps it open until `commit()` or `rollback()`. */
  const hold = async (fn: (tx: any) => Promise<unknown>) => {
    let finish!: (keep: boolean) => void;
    const gate = new Promise<boolean>((r) => (finish = r));
    let ready!: () => void;
    const started = new Promise<void>((r) => (ready = r));
    const done = prisma
      .$transaction(
        async (tx) => {
          await fn(tx);
          ready();
          if (!(await gate)) throw new Error('rolled back on purpose');
        },
        { timeout: 60_000, maxWait: 30_000 },
      )
      .catch((e) => e);
    await started;
    return { commit: async () => (finish(true), done), rollback: async () => (finish(false), done) };
  };
  /** Waits until another session of this database waits for a row lock. */
  const lockWaiter = async () => {
    for (let i = 0; i < 500; i++) {
      const [r] = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (Number(r.n) > 0) return;
      await new Promise((x) => setTimeout(x, 20));
    }
    throw new Error('nobody ever waited for the held lock');
  };
  /** Pauses the first matching call of `obj[method]` until released; later calls pass straight through. */
  const pauseOnce = (obj: any, method: string, when: (...args: any[]) => boolean = () => true) => {
    const real = obj[method].bind(obj);
    let armed = true;
    let reached!: () => void;
    const at = new Promise<void>((r) => (reached = r));
    let release!: () => void;
    const go = new Promise<void>((r) => (release = r));
    jest.spyOn(obj, method).mockImplementation(async (...args: any[]) => {
      if (armed && when(...args)) {
        armed = false;
        reached();
        await go;
      }
      return real(...args);
    });
    return { at, release };
  };

  it('P04 C02: a task whose checklist cannot be saved is not created, and the retry creates it once, complete', async () => {
    const fn = 'p04_fail_checklist';
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger AS $$ BEGIN IF NEW.title = 'P04 broken list' THEN RAISE EXCEPTION 'forced failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER ${fn} BEFORE INSERT ON checklists FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    const body = draft({ title: 'P04 checklist task', idempotencyKey: 'p04-c02', checklists: [{ title: 'P04 broken list', items: [{ title: 'Photo of the meter', isRequired: true, assignedUserId: u.emma.id }] }] });
    try {
      const res = await call('mia', 'post', `/workspaces/${ws}/tasks/unified`, body);
      expect(res.status).toBeGreaterThanOrEqual(400);
      serverErrors.splice(0);
      // Seen from another connection: no task without its mandatory list
      expect(await prisma.task.count({ where: { title: 'P04 checklist task' } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${fn} ON checklists`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fn}()`);
    }
    const [a, b] = await Promise.all([call('mia', 'post', `/workspaces/${ws}/tasks/unified`, body), call('mia', 'post', `/workspaces/${ws}/tasks/unified`, body)]);
    expect([a.status, b.status].every((x) => x < 300)).toBe(true);
    const made = await prisma.task.findMany({ where: { title: 'P04 checklist task' }, include: { checklists: { include: { items: true } } } });
    expect(made.map((t) => t.checklists.map((c) => c.items.length))).toEqual([[1]]);
  });

  it('P04 C07: a full-form save that began before the rules were tightened cannot loosen them', async () => {
    const t = await create('mia', { title: 'P04 stale form' });
    const { PrismaService } = await import('../../src/core/database/prisma.service');
    const db = app.get(PrismaService);
    // Emma's save has read and checked the task; it pauses before its write
    const p = pauseOnce(db, '$transaction', (arg: unknown) => typeof arg === 'function');
    const stale = call('emma', 'patch', `/tasks/${t.id}`, { description: 'From an old form', requiresCompletionProof: false });
    await p.at;
    jest.restoreAllMocks();
    let tightened: unknown;
    try {
      tightened = await tried('mia', 'patch', `/tasks/${t.id}`, { requiresCompletionProof: true, completionProofType: 'COMMENT' });
    } finally {
      p.release();
    }
    expect(tightened).toEqual([200]);
    const res = await stale;
    const r: any = await row(t.id);
    expect(r.requiresCompletionProof).toBe(true);
    expect(answer(res)).toEqual([409, 'TASK_VERSION_CONFLICT']);
    // An ordinary save without rule fields is not affected by the version
    expect(await tried('emma', 'patch', `/tasks/${t.id}`, { description: 'Fresh save' })).toEqual([200]);
  });

  it('P04 C08: a proof rejection and a completion never both win', async () => {
    const proofTask = async (title: string) => {
      const t = await create('mia', { title, requiresCompletionProof: true, completionProofType: 'COMMENT', completionProofTypes: ['COMMENT'] });
      await ok('emma', 'post', `/tasks/${t.id}/completion-proof`, { proofType: 'COMMENT', notes: 'Fixed the pump' });
      return t.id as string;
    };
    const proofOf = async (id: string) => (await prisma.taskCompletionProof.findMany({ where: { taskId: id } })).map((x) => x.status);
    const reject = (id: string) => call('owner', 'post', `/tasks/${id}/completion-proofs/review`, { decision: 'REJECT', rejectionReason: 'Blurry' });

    // Order 1: the completion has checked the proof; the rejection commits before the completion writes
    const first = await proofTask('P04 reject during completion');
    const { PrismaService } = await import('../../src/core/database/prisma.service');
    const db = app.get(PrismaService);
    const p = pauseOnce(db.task, 'updateMany', (a: any) => a?.where?.completionCycle !== undefined && a?.data?.completedAt);
    const completing = call('emma', 'post', `/tasks/${first}/complete`);
    await p.at;
    let rejected1: any;
    try {
      rejected1 = answer(await reject(first));
    } finally {
      p.release();
    }
    const done1 = await completing;
    jest.restoreAllMocks();
    expect(rejected1).toEqual([200]);
    const state1 = [await category(first), await proofOf(first)];
    expect(state1[0] === 'DONE' && (state1[1] as string[]).includes('REJECTED')).toBe(false);
    expect(answer(done1)[0]).toBe(409);

    // Order 2: the rejection has checked the task; the completion commits while the rejection waits for the proof row
    const second = await proofTask('P04 completion during rejection');
    const proofRow = await prisma.taskCompletionProof.findFirstOrThrow({ where: { taskId: second } });
    const holder = await hold((tx) => tx.$executeRaw`SELECT 1 FROM task_completion_proofs WHERE id = ${proofRow.id} FOR UPDATE`);
    const rejecting = reject(second);
    await lockWaiter();
    expect((await call('emma', 'post', `/tasks/${second}/complete`)).status).toBeLessThan(300);
    await holder.commit();
    const rej2 = await rejecting;
    const state2 = [await category(second), await proofOf(second)];
    expect(state2).toEqual(['DONE', ['SUBMITTED']]);
    expect(answer(rej2)).toEqual([409, 'TASK_ALREADY_COMPLETED']);
  });

  it('P04 C10: proof sent while the item is being reassigned is checked against the new assignee', async () => {
    const t = await create('mia', { title: 'P04 reassign', checklists: [{ title: 'L', items: [{ title: 'Meter photo', assignedUserId: u.emma.id, proofRequired: true, proofType: 'COMMENT' }] }] });
    const item = await prisma.checklistItem.findFirstOrThrow({ where: { checklist: { taskId: t.id } } });
    // The reassignment also puts Evan on the task, so that he can open it
    const reassign = await hold(async (tx) => {
      await tx.checklistItem.update({ where: { id: item.id }, data: { assignedUserId: u.evan.id } });
      await tx.taskAssignment.create({ data: { workspaceId: ws, taskId: t.id, userId: u.evan.id, assignedBy: u.mia.id } });
    });
    const sent = call('emma', 'post', `/checklist-items/${item.id}/submit-proof`, { proofType: 'COMMENT', comment: 'Done' });
    await lockWaiter();
    await reassign.commit();
    const res = await sent;
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.checklistItemSubmission.count({ where: { checklistItemId: item.id } })).toBe(0);
    // The new assignee's proof, delivered twice at once, is one submission
    const proof = { proofType: 'COMMENT', comment: 'Evan did it' };
    const twice = await Promise.all([call('evan', 'post', `/checklist-items/${item.id}/submit-proof`, proof), call('evan', 'post', `/checklist-items/${item.id}/submit-proof`, proof)]);
    expect(twice.filter((r) => r.status < 300).length).toBeGreaterThanOrEqual(1);
    const subs = await prisma.checklistItemSubmission.findMany({ where: { checklistItemId: item.id } });
    expect(subs.map((x) => x.submittedById)).toEqual([u.evan.id]);
    // A changed proof is a new version
    expect((await call('evan', 'post', `/checklist-items/${item.id}/submit-proof`, { proofType: 'COMMENT', comment: 'Better photo' })).status).toBeLessThan(300);
    expect(await prisma.checklistItemSubmission.count({ where: { checklistItemId: item.id } })).toBe(2);
  });

  // ------------------------------------------------------------------ Phase 04 completion (decisions of 15 Dec)

  /** Waits until at least `n` other sessions of this database wait for a lock (row or advisory). */
  const waiters = async (n: number) => {
    for (let i = 0; i < 500; i++) {
      const [r] = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (Number(r.n) >= n) return;
      await new Promise((x) => setTimeout(x, 20));
    }
    throw new Error(`fewer than ${n} sessions ever waited`);
  };
  /** Holds the lock client answers, requests and reopens of one task take, as a separate connection. */
  const holdSignOff = (taskId: string) => hold((tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`client-approval:${project}:TASK:${taskId}`}, 0))`);
  const ask = async (taskId: string, who: 'client' | 'client2') =>
    (await ok('owner', 'post', `/projects/${project}/client-approvals`, { entityType: 'TASK', entityId: taskId, title: 'Look', clientId: clientIds[who] })).id as string;
  const say = (who: Who, id: string, decision = 'APPROVED') =>
    call(who, 'post', `/client-portal/projects/${project}/approvals/${id}/decide`, { decision, ...(decision === 'APPROVED' ? {} : { feedback: 'Please change it' }) });
  /** A finished task that the first client signed off. */
  const delivered = async (title: string) => {
    const t = await create('mia', { title, requiresClientApproval: true });
    const first = await ask(t.id, 'client');
    expect(answer(await say('client', first))).toEqual([200]);
    expect((await call('emma', 'post', `/tasks/${t.id}/complete`)).status).toBeLessThan(300);
    return { id: t.id as string, first };
  };
  const signOff = async (id: string) => {
    const r = await row(id);
    return [r.completionCycle, r.status.category, r.clientApprovalStatus];
  };
  const approvalsOf = (taskId: string) =>
    prisma.clientApproval.findMany({ where: { entityId: taskId }, orderBy: { requestedAt: 'asc' }, select: { clientId: true, status: true, completionCycle: true, submissionCount: true } });

  it('PHX-022 reopen vs a client answer, both orders: an answer about the earlier delivery never signs off reopened work', async () => {
    // Order 1: the answer holds the lock first and is recorded; the reopen then starts the next cycle without it
    const a = await delivered('P04 answer first');
    const late = await ask(a.id, 'client2');
    let h = await holdSignOff(a.id);
    const answering = say('client2', late);
    await waiters(1);
    const reopening = call('mia', 'post', `/tasks/${a.id}/reopen`, {});
    await waiters(2);
    await h.commit();
    expect([answer(await answering), answer(await reopening)]).toEqual([[200], [200]]);
    expect(await signOff(a.id)).toEqual([2, 'NOT_STARTED', 'NOT_REQUESTED']);
    // History is kept as it was answered, about cycle 1
    expect((await approvalsOf(a.id)).map((x) => [x.status, x.completionCycle])).toEqual([['APPROVED', 1], ['APPROVED', 1]]);
    expect((await call('emma', 'post', `/tasks/${a.id}/complete`)).status).toBeGreaterThanOrEqual(400);

    // Order 2: the reopen holds the lock first; the answer that arrives after it is refused and changes nothing
    const b = await delivered('P04 reopen first');
    const pending = await ask(b.id, 'client2');
    h = await holdSignOff(b.id);
    const reopening2 = call('mia', 'post', `/tasks/${b.id}/reopen`, {});
    await waiters(1);
    const answering2 = say('client2', pending);
    await waiters(2);
    await h.commit();
    expect(answer(await reopening2)).toEqual([200]);
    expect(answer(await answering2)).toEqual([409, 'CLIENT_APPROVAL_STALE']);
    expect(await signOff(b.id)).toEqual([2, 'NOT_STARTED', 'NOT_REQUESTED']);
    expect((await approvalsOf(b.id)).map((x) => [x.status, x.completionCycle])).toEqual([['APPROVED', 1], ['AWAITING_CLIENT_APPROVAL', 1]]);
  });

  it('PHX-022 reopen vs completion: a completion during the reopen changes nothing, and the next one needs the new sign-off', async () => {
    const t = await delivered('P04 reopen vs complete');
    // The reopen waits for the task row; meanwhile Emma completes the task that is still done
    const h = await hold((tx) => tx.$executeRaw`SELECT 1 FROM tasks WHERE id = ${t.id} FOR UPDATE`);
    const reopening = call('mia', 'post', `/tasks/${t.id}/reopen`, {});
    await waiters(1);
    expect((await call('emma', 'post', `/tasks/${t.id}/complete`)).status).toBeLessThan(300);
    await h.commit();
    expect(answer(await reopening)).toEqual([200]);
    expect(await prisma.taskActivity.count({ where: { taskId: t.id, activityType: 'task.completed' } })).toBe(1);
    expect(await signOff(t.id)).toEqual([2, 'NOT_STARTED', 'NOT_REQUESTED']);
    const refused = await call('emma', 'post', `/tasks/${t.id}/complete`);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(await category(t.id)).not.toBe('DONE');
  });

  it('PHX-022 replay and resubmission of an earlier-cycle approval', async () => {
    const t = await delivered('P04 replay');
    expect(answer(await call('mia', 'post', `/tasks/${t.id}/reopen`, {}))).toEqual([200]);
    // The same answer sent again is the recorded answer, and does not sign off the reopened work
    expect(answer(await say('client', t.first))).toEqual([200]);
    expect(await signOff(t.id)).toEqual([2, 'NOT_STARTED', 'NOT_REQUESTED']);
    // Resubmitting that request asks about the work as it is now: cycle 2
    expect(answer(await call('mia', 'post', `/projects/${project}/client-approvals/${t.first}/resubmit`, { note: 'Reworked' }))).toEqual([200]);
    expect((await approvalsOf(t.id)).map((x) => [x.status, x.completionCycle, x.submissionCount])).toEqual([['AWAITING_CLIENT_APPROVAL', 2, 2]]);
    expect((await signOff(t.id))[2]).toBe('AWAITING_CLIENT_APPROVAL');
    expect(answer(await say('client', t.first))).toEqual([200]);
    expect((await signOff(t.id))[2]).toBe('APPROVED');
    const history = await prisma.clientApprovalHistory.findMany({ where: { approvalId: t.first }, orderBy: { createdAt: 'asc' } });
    expect(history.map((x) => x.action)).toEqual(['REQUESTED', 'APPROVED', 'RESUBMITTED', 'APPROVED']);
  });

  it('PHX-022 two clients approving the reopened work at the same moment both count, and only then is it signed off', async () => {
    const t = await delivered('P04 two clients');
    expect(answer(await call('mia', 'post', `/tasks/${t.id}/reopen`, {}))).toEqual([200]);
    const one = await ask(t.id, 'client');
    const two = await ask(t.id, 'client2');
    expect((await signOff(t.id))[2]).toBe('AWAITING_CLIENT_APPROVAL');
    const h = await holdSignOff(t.id);
    const both = [say('client', one), say('client2', two)];
    await waiters(2);
    await h.commit();
    expect((await Promise.all(both)).map(answer)).toEqual([[200], [200]]);
    expect(await signOff(t.id)).toEqual([2, 'NOT_STARTED', 'APPROVED']);
    expect((await approvalsOf(t.id)).map((x) => [x.status, x.completionCycle])).toEqual([['APPROVED', 1], ['APPROVED', 2], ['APPROVED', 2]]);
    expect((await call('emma', 'post', `/tasks/${t.id}/complete`)).status).toBeLessThan(300);
  });

  it('PHX-022 a resubmission within one cycle keeps the other client approval (decision of 14 Dec)', async () => {
    const t = await create('mia', { title: 'P04 same cycle', requiresClientApproval: true });
    const one = await ask(t.id, 'client');
    const two = await ask(t.id, 'client2');
    expect(answer(await say('client', one))).toEqual([200]);
    expect(answer(await say('client2', two, 'CHANGES_REQUESTED'))).toEqual([200]);
    expect((await signOff(t.id))[2]).toBe('CHANGES_REQUESTED');
    expect(answer(await call('mia', 'post', `/projects/${project}/client-approvals/${two}/resubmit`, { note: 'Changed' }))).toEqual([200]);
    expect((await approvalsOf(t.id)).map((x) => [x.status, x.completionCycle, x.submissionCount])).toEqual([['APPROVED', 1, 1], ['AWAITING_CLIENT_APPROVAL', 1, 2]]);
    expect(answer(await say('client2', two))).toEqual([200]);
    expect((await signOff(t.id))[2]).toBe('APPROVED');
  });

  it('PHX-022 approvals stored before the column (no cycle) count for cycle 1 only', async () => {
    const { refreshSignOff, lockSignOff } = await import('../../src/modules/clients/services/client-signoff.helper');
    const refresh = (taskId: string) =>
      prisma.$transaction(async (tx) => {
        const target = { projectId: project, entityType: 'TASK', entityId: taskId };
        await lockSignOff(tx, target);
        return refreshSignOff(tx, target);
      });
    const t = await create('mia', { title: 'P04 legacy', requiresClientApproval: true });
    const legacy = { workspaceId: ws, projectId: project, entityType: 'TASK', entityId: t.id, title: 'Old', requestedById: u.owner.id };
    await prisma.clientApproval.create({ data: { ...legacy, clientId: clientIds.client, status: 'APPROVED', reviewedByUserId: u.client.id, reviewedAt: new Date() } });
    expect(await refresh(t.id)).toBe('APPROVED');
    // The same rows on a task that was reopened before the column existed no longer sign it off
    await prisma.task.update({ where: { id: t.id }, data: { completionCycle: 2 } });
    expect(await refresh(t.id)).toBe('NOT_REQUESTED');
    // An open request from before the column, on that reopened task, cannot be answered
    const open = await prisma.clientApproval.create({ data: { ...legacy, clientId: clientIds.client2, status: 'AWAITING_CLIENT_APPROVAL' } });
    expect(answer(await say('client2', open.id))).toEqual([409, 'CLIENT_APPROVAL_STALE']);
    expect(await refresh(t.id)).toBe('NOT_REQUESTED');
  });

  it('PHX-022 (was C12): after a reopen, an earlier approval does not sign off the work when the only client asked leaves', async () => {
    const { refreshSignOffsOfClient } = await import('../../src/modules/clients/services/client-signoff.helper');
    const t = await delivered('P04 reopened deliverable');
    expect(answer(await call('mia', 'post', `/tasks/${t.id}/reopen`, {}))).toEqual([200]);
    await ask(t.id, 'client2');
    expect((await signOff(t.id))[2]).toBe('AWAITING_CLIENT_APPROVAL');
    const link = await prisma.projectClient.findFirstOrThrow({ where: { projectId: project, clientId: clientIds.client2 } });
    try {
      await prisma.projectClient.update({ where: { id: link.id }, data: { status: 'REMOVED' } });
      await refreshSignOffsOfClient(prisma as any, clientIds.client2, project);
      // Before: the first client's approval of cycle 1 signed it off here ('APPROVED')
      expect((await signOff(t.id))[2]).toBe('NOT_REQUESTED');
      expect((await call('emma', 'post', `/tasks/${t.id}/complete`)).status).toBeGreaterThanOrEqual(400);
    } finally {
      await prisma.projectClient.update({ where: { id: link.id }, data: { status: 'ACTIVE' } });
    }
  });

  it('completion vs a rule tightened or a sign-off withdrawn while it runs: the completion is refused', async () => {
    const { PrismaService } = await import('../../src/core/database/prisma.service');
    const db = app.get(PrismaService);
    const completingWrite = (id: string) => (args: any) => args?.where?.id === id && args?.data?.statusId !== undefined;
    // A proof requirement added after readiness was decided
    const t = await create('mia', { title: 'P04 rule while completing' });
    let p = pauseOnce(db.task, 'updateMany', completingWrite(t.id));
    const completing = call('emma', 'post', `/tasks/${t.id}/complete`);
    await p.at;
    jest.restoreAllMocks();
    try {
      expect(await tried('mia', 'patch', `/tasks/${t.id}`, { requiresCompletionProof: true, completionProofType: 'COMMENT' })).toEqual([200]);
    } finally {
      p.release();
    }
    expect(answer(await completing)).toEqual([409, 'COMPLETION_CYCLE_CHANGED']);
    expect(await category(t.id)).not.toBe('DONE');

    // A second client asked after readiness saw the work approved
    const s = await create('mia', { title: 'P04 sign-off while completing', requiresClientApproval: true });
    expect(answer(await say('client', await ask(s.id, 'client')))).toEqual([200]);
    p = pauseOnce(db.task, 'updateMany', completingWrite(s.id));
    const completing2 = call('emma', 'post', `/tasks/${s.id}/complete`);
    await p.at;
    jest.restoreAllMocks();
    try {
      await ask(s.id, 'client2');
    } finally {
      p.release();
    }
    expect(answer(await completing2)).toEqual([409, 'COMPLETION_CYCLE_CHANGED']);
    expect([await category(s.id), (await row(s.id)).clientApprovalStatus]).toEqual(['NOT_STARTED', 'AWAITING_CLIENT_APPROVAL']);
  });

  it('a milestone completed twice at once is completed and announced once; a sign-off withdrawn first refuses it', async () => {
    const targetDate = new Date(Date.now() + 7 * 86400_000).toISOString();
    const m = await ok('owner', 'post', `/projects/${project}/milestones`, { title: 'P04 milestone', targetDate });
    const h = await hold((tx) => tx.$executeRaw`SELECT 1 FROM milestones WHERE id = ${m.id} FOR UPDATE`);
    const twice = [call('owner', 'patch', `/projects/${project}/milestones/${m.id}`, { status: 'COMPLETED' }), call('owner', 'patch', `/projects/${project}/milestones/${m.id}`, { status: 'COMPLETED' })];
    await waiters(2);
    await h.commit();
    expect((await Promise.all(twice)).map(answer)).toEqual([[200], [200]]);
    expect(await prisma.projectActivity.count({ where: { entityId: m.id, activityType: 'milestone.completed' } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { aggregateId: m.id, eventType: 'milestone.completed' } })).toBe(1);

    // Signed off by one client; a second client is asked while the completion waits for the milestone
    const n = await ok('owner', 'post', `/projects/${project}/milestones`, { title: 'P04 signed milestone', targetDate });
    const askM = async (who: 'client' | 'client2') =>
      (await ok('owner', 'post', `/projects/${project}/client-approvals`, { entityType: 'MILESTONE', entityId: n.id, title: 'Look', clientId: clientIds[who] })).id as string;
    expect(answer(await say('client', await askM('client')))).toEqual([200]);
    const h2 = await hold((tx) => tx.$executeRaw`SELECT 1 FROM milestones WHERE id = ${n.id} FOR UPDATE`);
    const asking = askM('client2');
    await waiters(1);
    const completing = call('owner', 'patch', `/projects/${project}/milestones/${n.id}`, { status: 'COMPLETED' });
    await waiters(2);
    await h2.commit();
    await asking;
    expect(answer(await completing)).toEqual([400, 'MILESTONE_CLIENT_APPROVAL_REQUIRED']);
    const after = await prisma.milestone.findUniqueOrThrow({ where: { id: n.id } });
    expect([after.status, after.clientApprovalStatus]).toEqual(['UPCOMING', 'AWAITING_CLIENT_APPROVAL']);
  });

  it('a repeat rule that cannot be saved undoes the task; the retry creates task and rule once', async () => {
    const fn = 'p04_fail_recurrence';
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER ${fn} BEFORE INSERT ON recurrence_rules FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    const body = draft({ title: 'P04 repeating', idempotencyKey: 'p04-repeat', dueDate: new Date(Date.now() + 3 * 86400_000).toISOString(), recurrenceRule: { recurrenceType: 'DAILY' } });
    let failed: any;
    try {
      failed = await call('mia', 'post', `/workspaces/${ws}/tasks/unified`, body);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER ${fn} ON recurrence_rules`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION ${fn}()`);
    }
    serverErrors.splice(0);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.task.count({ where: { title: 'P04 repeating' } })).toBe(0);
    const first = (await ok('mia', 'post', `/workspaces/${ws}/tasks/unified`, body)).primaryTask;
    const again = await ok('mia', 'post', `/workspaces/${ws}/tasks/unified`, body);
    expect([again.primaryTask.id, again.deduplicated]).toEqual([first.id, true]);
    expect(await prisma.task.count({ where: { title: 'P04 repeating' } })).toBe(1);
    expect(await prisma.recurrenceRule.count({ where: { sourceTaskId: first.id } })).toBe(1);
  });

  it('reminders asked for that cannot be saved undo the task; the retry creates task and reminders once', async () => {
    const fn = 'p04_fail_reminder';
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER ${fn} BEFORE INSERT ON task_reminders FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    const body = draft({ title: 'P04 reminded', idempotencyKey: 'p04-remind', dueDate: new Date(Date.now() + 3 * 86400_000).toISOString(), reminders: [{ reminderType: 'BEFORE_DUE_DATE', offsetMinutes: 60 }] });
    let failed: any;
    try {
      failed = await call('mia', 'post', `/workspaces/${ws}/tasks/unified`, body);
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER ${fn} ON task_reminders`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION ${fn}()`);
    }
    serverErrors.splice(0);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.task.count({ where: { title: 'P04 reminded' } })).toBe(0);
    const first = (await ok('mia', 'post', `/workspaces/${ws}/tasks/unified`, body)).primaryTask;
    const reminders = await prisma.taskReminder.count({ where: { taskId: first.id, status: 'PENDING' } });
    expect(reminders).toBeGreaterThan(0);
    const again = await ok('mia', 'post', `/workspaces/${ws}/tasks/unified`, body);
    expect([again.primaryTask.id, again.deduplicated]).toEqual([first.id, true]);
    expect([await prisma.task.count({ where: { title: 'P04 reminded' } }), await prisma.taskReminder.count({ where: { taskId: first.id } })]).toEqual([1, reminders]);
  });

  it('notification retry: two workers, and a worker that stopped half-way, deliver each event once', async () => {
    const clone = <T extends object>(svc: T, own: object): T => Object.assign(Object.create(Object.getPrototypeOf(svc)), svc, own);
    const worker = () => clone(outbox, { inFlight: null, isProcessing: false, lastRecovery: 0, dispatchedEventIds: new Set() });
    const told = (taskId: string) => prisma.notification.count({ where: { recipientUserId: u.emma.id, resourceId: taskId } });
    await flush();
    // Two servers polling at once
    const a = await create('mia', { title: 'P04 two workers' });
    await Promise.all([worker().processPendingEvents(), worker().processPendingEvents()]);
    await flush();
    expect(await told(a.id)).toBe(1);
    // A server stopped after it delivered but before it recorded that: the event comes back after the lease
    const back = async (taskId: string) => {
      const [e] = await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM outbox_events WHERE aggregate_id = ${taskId} AND event_type = 'task.assignee.added'`;
      await prisma.$executeRaw`UPDATE outbox_events SET status = 'PROCESSING', attempts = 1, updated_at = (now() AT TIME ZONE 'UTC') - interval '3 minutes' WHERE id = ${e.id}`;
      return e.id;
    };
    const b = await create('mia', { title: 'P04 stopped after delivery' });
    await flush();
    expect(await told(b.id)).toBe(1);
    const eb = await back(b.id);
    // A server stopped after it claimed the event, before anything was delivered: as if its delivery never happened
    const c = await create('mia', { title: 'P04 stopped before delivery' });
    await flush();
    await prisma.notification.deleteMany({ where: { recipientUserId: u.emma.id, resourceId: c.id } });
    await prisma.notificationDelivery.deleteMany({ where: { userId: u.emma.id, resourceId: c.id } });
    const ec = await back(c.id);
    expect(await told(c.id)).toBe(0);
    for (let i = 0; i < 5; i++) await worker().processPendingEvents();
    const state = await prisma.outboxEvent.findMany({ where: { id: { in: [eb, ec] } }, select: { status: true } });
    expect(state.map((x) => x.status)).toEqual(['PUBLISHED', 'PUBLISHED']);
    expect([await told(b.id), await told(c.id)]).toEqual([1, 1]);
  });

  it('reminder worker: two workers at once, and a re-run after a stop, remind once', async () => {
    const { TaskRemindersService } = await import('../../src/modules/task-settings/services/task-reminders.service');
    const reminders = app.get(TaskRemindersService);
    const worker = () => Object.assign(Object.create(Object.getPrototypeOf(reminders)), reminders, { isProcessing: false });
    const t = await create('mia', { title: 'P04 reminder worker', dueDate: new Date(Date.now() + 86400_000).toISOString() });
    await prisma.taskReminder.deleteMany({ where: { taskId: t.id } });
    const rem = await prisma.taskReminder.create({
      data: { workspaceId: ws, taskId: t.id, userId: u.emma.id, reminderType: 'BEFORE_DUE_DATE', scheduledAt: new Date(Date.now() - 1000), offsetMinutes: 60, intervalLabel: '1 hour before', channels: 'IN_APP', timezone: 'UTC', status: 'PENDING', deduplicationKey: `p04:${t.id}` },
    });
    const told = () => prisma.notificationDelivery.count({ where: { userId: u.emma.id, resourceId: t.id, channel: 'IN_APP' } });
    await Promise.all([worker().processDueReminders(50), worker().processDueReminders(50)]);
    expect((await prisma.taskReminder.findUniqueOrThrow({ where: { id: rem.id } })).status).toBe('PROCESSED');
    const once = await told();
    expect(once).toBe(1);
    // As if the worker stopped before it recorded the reminder as processed
    await prisma.taskReminder.update({ where: { id: rem.id }, data: { status: 'PENDING', processedAt: null } });
    await worker().processDueReminders(50);
    expect(await told()).toBe(once);
  });

  // ------------------------------------------------------------------ Checklist review follows the item's assignee

  /** A task of Evan's with an item assigned to Emma (Lena's report) that Emma sent proof for; then Emma leaves the task. */
  const itemOfEmma = async (title: string) => {
    const t = await create('mia', { title, projectId: undefined, assigneeIds: [u.emma.id, u.evan.id], checklists: [{ title: 'L', items: [{ title, assignedUserId: u.emma.id, approvalRequired: true, proofRequired: true, proofType: 'COMMENT' }] }] });
    const item = await prisma.checklistItem.findFirstOrThrow({ where: { checklist: { taskId: t.id } } });
    await ok('emma', 'post', `/checklist-items/${item.id}/submit-proof`, { proofType: 'COMMENT', comment: 'Done' });
    // Emma leaves the task: Evan owns it and works on it, so nothing of the task itself is within Lena's reach
    await prisma.taskAssignment.deleteMany({ where: { taskId: t.id, userId: u.emma.id } });
    await prisma.task.update({ where: { id: t.id }, data: { ownerId: u.evan.id } });
    expect((await call('lena', 'get', `/tasks/${t.id}`)).status).toBe(403);
    return item.id as string;
  };
  const queueOf = async (who: Who) => (await ok(who, 'get', `/workspaces/${ws}/checklists/review-queue?status=SUBMITTED_FOR_REVIEW`)).items.map((i: any) => i.title);

  it('the review queue and the review follow the item assignee: a lead reviews her report\'s item on somebody else\'s task', async () => {
    const id = await itemOfEmma('P04 item of a report');
    expect(await queueOf('lena')).toContain('P04 item of a report');
    expect(answer(await call('lena', 'post', `/checklist-items/${id}/review`, { decision: 'APPROVE' }))).toEqual([200]);
  });

  it('reassignment vs a review under way: the review is refused, and the previous assignee loses the item', async () => {
    const id = await itemOfEmma('P04 item moving');
    const h = await hold((tx) => tx.checklistItem.update({ where: { id }, data: { assignedUserId: u.evan.id } }));
    const reviewing = call('lena', 'post', `/checklist-items/${id}/review`, { decision: 'APPROVE' });
    await lockWaiter();
    await h.commit();
    expect(answer(await reviewing)).toEqual([409, 'CHECKLIST_ITEM_CHANGED']);
    expect((await prisma.checklistItem.findUniqueOrThrow({ where: { id } })).approvalStatus).toBe('SUBMITTED_FOR_REVIEW');
    expect(await queueOf('lena')).not.toContain('P04 item moving');
    expect(await queueOf('emma')).not.toContain('P04 item moving');
    expect((await call('emma', 'post', `/checklist-items/${id}/submit-proof`, { proofType: 'COMMENT', comment: 'Again' })).status).toBeGreaterThanOrEqual(400);
    expect((await call('lena', 'post', `/checklist-items/${id}/review`, { decision: 'APPROVE' })).status).toBe(403);
  });

  it('the person an item is assigned to does not approve it, whoever sent the proof', async () => {
    const t = await create('owner', { title: 'P04 own item', projectId: undefined, assigneeIds: [u.lena.id], checklists: [{ title: 'L', items: [{ title: 'Own item', assignedUserId: u.lena.id, approvalRequired: true, proofRequired: true, proofType: 'COMMENT' }] }] });
    const item = await prisma.checklistItem.findFirstOrThrow({ where: { checklist: { taskId: t.id } } });
    // The owner, who may act for others, sends the proof for Lena
    expect((await call('owner', 'post', `/checklist-items/${item.id}/submit-proof`, { proofType: 'COMMENT', comment: 'For Lena' })).status).toBeLessThan(300);
    expect(answer(await call('lena', 'post', `/checklist-items/${item.id}/review`, { decision: 'APPROVE' }))).toEqual([403, 'CHECKLIST_SELF_APPROVAL_DISALLOWED']);
    expect(answer(await call('owner', 'post', `/checklist-items/${item.id}/review`, { decision: 'APPROVE' }))).toEqual([200]);
  });
});
