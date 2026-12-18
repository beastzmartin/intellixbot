/** Task approvals over HTTP on a REAL PostgreSQL test database. */
import * as fs from 'fs';
import * as path from 'path';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_test');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_)) throw new Error('Refusing to run against a non-test database.');

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

jest.setTimeout(60_000);


describe('Task approvals (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let token: string;
  let worker: any;
  let outbox: any;
  let ws: string;
  let other: { token: string; ws: string };
  let dept: string;
  let empty: string;
  let finance: string;
  let project: string;
  let S: Record<string, string>;
  const u: Record<string, { token: string; id: string }> = {};
  const server: string[] = [];

  const call = async (method: Method, p: string, body?: object): Promise<any> => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`).set('Authorization', `Bearer ${token}`);
    if (body) r = r.send(body);
    const res = await r;
    if (res.status >= 500) server.push(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    return res;
  };
  const ok = async (method: Method, p: string, body?: object): Promise<any> => {
    const res = await call(method, p, body);
    if (res.status >= 400) throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const fail = async (method: Method, p: string, body?: object) => {
    const res = await call(method, p, body);
    return [res.status, res.body?.error?.code];
  };
  const as = <T>(who: string, fn: () => Promise<T>): Promise<T> => {
    const before = token;
    token = u[who].token;
    return fn().finally(() => (token = before));
  };
  const P = (type: string, extra: object = {}) => ({ type, ...extra });
  const M = (...who: string[]) => P('MEMBER', { userIds: who.map((w) => u[w].id) });
  const L = (id: string, approvers: any[], extra: object = {}) => ({ id, name: id, approvers, mode: 'ANY_ONE', ...extra });
  /** A published rule. */
  const rule = async (name: string, definition: any) => {
    const r = await as('owner', () => ok('post', `/workspaces/${ws}/approval-rules`, { name, definition }));
    await as('owner', () => ok('post', `/approval-rules/${r.id}/publish`, {}));
    return r.id as string;
  };
  const task = async (body: any = {}, who = 'mia') => {
    const r = await as(who, () => call('post', `/workspaces/${ws}/tasks/unified`, { title: 'Work', projectId: project, assigneeIds: [u.emma.id], ...body }));
    if (r.status >= 400) throw new Error(JSON.stringify(r.body));
    return r.body.data.primaryTask.id as string;
  };
  const submit = (id: string, who = 'emma', body: object = {}) => as(who, () => ok('post', `/tasks/${id}/approval/submit`, body));
  const decide = (id: string, who: string, decision = 'APPROVE', body: object = {}) => as(who, () => ok('post', `/approvals/${id}/decisions`, { decision, ...(decision === 'APPROVE' ? {} : { comment: 'Because' }), ...body }));
  const cannot = (id: string, who: string, decision = 'APPROVE', body: object = {}) => as(who, () => fail('post', `/approvals/${id}/decisions`, { decision, ...(decision === 'APPROVE' ? {} : { comment: 'Because' }), ...body }));
  const row = (id: string) => prisma.approvalRequest.findUniqueOrThrow({ where: { id }, include: { stages: { include: { approvers: true }, orderBy: { sequence: 'asc' } }, decisions: true } });
  const t = (id: string) => prisma.task.findUniqueOrThrow({ where: { id }, include: { status: true, assignments: true } });
  const waiting = async (id: string) => {
    const names = Object.fromEntries(Object.entries(u).map(([k, v]) => [v.id, k]));
    return (await row(id)).stages.filter((s) => s.status === 'ACTIVE').flatMap((s) => s.approvers.filter((a) => a.status === 'PENDING').map((a) => names[a.userId])).sort();
  };
  const flush = async () => {
    for (let i = 0; i < 20 && (await outbox.processPendingEvents()) > 0; i++);
  };
  /** Moves every clock of a request back, as if time had passed. */
  const later = async (id: string, minutes: number) => {
    const ms = minutes * 60_000;
    for (const s of (await row(id)).stages)
      await prisma.approvalRequestStage.update({ where: { id: s.id }, data: { activatedAt: new Date(s.activatedAt.getTime() - ms), dueAt: s.dueAt && new Date(s.dueAt.getTime() - ms), nextActionAt: s.nextActionAt && new Date(s.nextActionAt.getTime() - ms) } });
    await worker.tick();
  };
  const settings = (d: object) => as('owner', () => ok('patch', `/workspaces/${ws}/approval-settings`, d));

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<
      Array<{ t: string }>
    >`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: URL_,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '1',
      DEFAULT_TEST_OTP: '246810',
      ADMIN_PHONE_NUMBER: '',
      INTELLIX_ACCESS_TOKEN: '',
    });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } =
      await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } =
      await import('../../src/modules/auth/services/rate-limiter.service');
    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: q, error: process.env.E2E_LOG ? console.error : q, warn: q })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    limiter = app.get(RateLimiterService);

    const login = async (phoneNumber: string) => {
      limiter.memoryStore.clear();
      const c = (
        await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber })
      ).body.data;
      limiter.memoryStore.clear();
      return (
        await request(app.getHttpServer())
          .post('/api/v1/auth/verify-otp')
          .send({ challengeId: c.challengeId, otp: '246810' })
      ).body.data;
    };
    const { EntitlementsService } =
      await import('../../src/modules/saas/core/entitlements.service');
    const company = async (phone: string, name: string) => {
      const s = await login(phone);
      token = s.tokens.accessToken;
      await ok('post', '/users/me/onboarding', {
        displayName: `${name} Owner`,
        workspaceName: name,
        workspaceType: 'BUSINESS',
      });
      const id = (await ok('get', '/me/context')).workspaces.find(
        (w: any) => w.type !== 'PERSONAL',
      ).id;
      await prisma.workspaceSubscription.update({
        where: { workspaceId: id },
        data: {
          overrides: JSON.stringify({
            limits: { seats: null, custom_fields_max: null, workspaces: null },
            features: { custom_fields: true },
          }),
        },
      });
      app.get(EntitlementsService).invalidate(id);
      await ok('patch', `/workspaces/${id}/settings`, {
        enabledModules: ['tasks', 'projects', 'clients', 'employees', 'departments', 'approvals', 'reports', 'activity', 'calendar', 'checklists'],
        acknowledgeDependencyWarnings: true,
      });
      return { id, user: s.user.id };
    };

    const rival = await company('+14155680001', 'Rival Co');
    other = { token, ws: rival.id };
    const mine = await company('+14155690001', 'Approval Co');
    ws = mine.id;
    u.owner = { token, id: mine.user };
    const department = async (name: string, code: string) => (await ok('post', `/workspaces/${ws}/departments`, { name, code })).id;
    dept = await department('Delivery', 'DEL');
    empty = await department('Nobody', 'NOB');
    finance = await department('Finance', 'FIN');
    project = (await ok('post', `/workspaces/${ws}/projects`, { name: 'Alpha', identifierPrefix: 'ALP', visibility: 'PUBLIC' })).id;
    let n = 2;
    for (const [key, accountType] of [['emma', 'EMPLOYEE'], ['evan', 'EMPLOYEE'], ['lea', 'EMPLOYEE'], ['quin', 'EMPLOYEE'], ['mia', 'MANAGER'], ['max', 'MANAGER'], ['hugo', 'MANAGER'], ['ada', 'ADMINISTRATOR']]) {
      const phoneNumber = `+1415569000${n++}`;
      await ok('post', `/workspaces/${ws}/people/accounts`, { accountType, fullName: `${key} person`, phoneNumber, activationMethod: 'DIRECT' });
      const session = await login(phoneNumber);
      u[key] = { token: session.tokens.accessToken, id: session.user.id };
    }
    await prisma.projectMember.createMany({ data: Object.keys(u).filter((k) => k !== 'owner').map((k) => ({ workspaceId: ws, projectId: project, userId: u[k].id, role: 'MEMBER' })), skipDuplicates: true });
    await ok('put', `/departments/${dept}/structure`, { roles: { HEAD: [u.hugo.id], MANAGER: [u.mia.id, u.max.id], TEAM_LEAD: [u.lea.id], QUALITY_REVIEWER: [u.quin.id], BACKUP_APPROVER: [u.ada.id] } });
    await ok('put', `/departments/${finance}/structure`, { roles: { HEAD: [u.hugo.id] } });
    await ok('put', `/workspaces/${ws}/members/${u.emma.id}/reporting`, { reportingManagerId: u.mia.id, teamLeadId: u.lea.id, primaryDepartmentId: dept });
    await ok('put', `/workspaces/${ws}/members/${u.mia.id}/reporting`, { reportingManagerId: u.hugo.id });
    await ok('get', `/workspaces/${ws}/task-statuses`);
    S = Object.fromEntries((await prisma.taskStatus.findMany({ where: { workspaceId: ws }, orderBy: { sortOrder: 'desc' } })).map((s) => [s.category, s.id]));
    const { ApprovalWorkerService } = await import('../../src/modules/approvals/services/approval-worker.service');
    const { OutboxService } = await import('../../src/modules/events/services/outbox.service');
    worker = app.get(ApprovalWorkerService);
    outbox = app.get(OutboxService);
  }, 120_000);

  beforeEach(async () => {
    token = u.owner.token;
    await flush();
    await prisma.approvalAuditLog.deleteMany({});
    await prisma.approvalDecision.deleteMany({});
    await prisma.approvalRequest.deleteMany({});
    await prisma.approvalWorkflow.deleteMany({});
    await prisma.approvalSettings.deleteMany({});
    await prisma.approvalDelegation.deleteMany({});
    await prisma.task.deleteMany({});
    await prisma.project.update({ where: { id: project }, data: { approvalWorkflowId: null } });
    await prisma.department.updateMany({ data: { defaultApprovalWorkflowId: null } });
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  // ------------------------------------------------------------ hierarchy

  it('keeps positions and reporting lines without giving workspace access', async () => {
    const person = await ok('get', `/workspaces/${ws}/members/${u.emma.id}/reporting`);
    expect(person.chain.map((c: any) => c.id)).toEqual([u.mia.id, u.hugo.id]);
    expect(person.teamLead.id).toBe(u.lea.id);
    expect(await fail('put', `/workspaces/${ws}/members/${u.hugo.id}/reporting`, { reportingManagerId: u.emma.id })).toEqual([400, 'CIRCULAR_REPORTING']);
    expect(await fail('put', `/workspaces/${ws}/members/${u.emma.id}/reporting`, { reportingManagerId: u.emma.id })).toEqual([400, 'SELF_REPORTING']);
    expect(await fail('put', `/workspaces/${ws}/members/${u.emma.id}/reporting`, { reportingManagerId: 'stranger' })).toEqual([400, 'MEMBER_NOT_ACTIVE']);
    expect((await as('lea', () => call('put', `/departments/${dept}/structure`, { roles: { HEAD: [u.lea.id] } }))).status).toBe(403);
    // The team lead is still an employee
    expect((await as('lea', () => call('get', `/workspaces/${ws}/approval-rules`))).status).toBe(403);
    const child = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Child', code: 'CHI', parentDepartmentId: dept })).id;
    expect((await call('patch', `/departments/${dept}`, { parentDepartmentId: child })).status).toBe(400);
    const chart = await ok('get', `/workspaces/${ws}/org-chart`);
    expect(chart.departments.find((d: any) => d.id === dept).roles.MANAGER).toHaveLength(2);
    expect(chart.departments.find((d: any) => d.id === child).parentId).toBe(dept);
    expect(await fail('put', `/departments/${dept}/structure`, { rolePermissions: { HEAD: ['workspace.update'] } })).toEqual([400, 'INVALID_PERMISSION']);
    // The earlier manager endpoint moves the head position too
    await ok('post', `/departments/${empty}/manager`, { managerId: u.max.id });
    expect((await ok('get', `/departments/${empty}/structure`)).roles.HEAD.map((h: any) => h.id)).toEqual([u.max.id]);
    await ok('post', `/departments/${empty}/manager`, { managerId: null });
    expect((await ok('get', `/departments/${empty}/structure`)).roles.HEAD).toEqual([]);
  });

  // ------------------------------------------------------------ no approval and guards

  it('completes a task without approval as before', async () => {
    const id = await task();
    await as('emma', () => ok('post', `/tasks/${id}/complete`));
    expect((await t(id)).status.category).toBe('DONE');
    expect((await t(id)).workCompletedAt).toBeTruthy();
  });

  it('stops every way to complete a task that needs approval', async () => {
    await rule('Creator', { levels: [L('l1', [P('TASK_CREATOR')])] });
    const id = await task();
    const open = async () => expect((await t(id)).status.category).not.toBe('DONE');
    expect(await as('emma', () => fail('post', `/tasks/${id}/complete`))).toEqual([400, 'APPROVAL_SUBMISSION_REQUIRED']);
    await open();
    expect((await as('emma', () => call('patch', `/tasks/${id}`, { statusId: S.DONE }))).status).toBe(400);
    await open();
    expect((await as('emma', () => call('patch', `/tasks/${id}`, { statusId: S.DONE, title: 'Renamed' }))).status).toBe(400);
    await open();
    const bulk = await as('owner', () => ok('post', `/tasks/bulk`, { taskIds: [id], complete: true }));
    expect(bulk).toMatchObject({ success: false, count: 0 });
    await as('owner', () => ok('post', `/tasks/bulk`, { taskIds: [id], statusId: S.DONE }));
    await open();
    await as('owner', () => call('post', `/tasks/${id}/complete`));
    await open();
    expect((await as('owner', () => call('patch', `/tasks/${id}`, { requiresApproval: false }))).status).toBeLessThan(500);
    expect((await as('owner', () => call('post', `/tasks/${id}/complete`))).status).toBe(400);
    // Born completed, copied, or through a deleted status
    const born = await task({ statusId: S.DONE });
    expect((await t(born)).status.category).not.toBe('DONE');
    const custom = await prisma.taskStatus.create({ data: { workspaceId: ws, name: 'Extra', category: 'ACTIVE', sortOrder: 99 } });
    await prisma.task.update({ where: { id }, data: { statusId: custom.id } });
    expect((await call('delete', `/task-statuses/${custom.id}?replacementStatusId=${S.DONE}`)).status).toBeGreaterThanOrEqual(400);
    expect((await call('patch', `/task-statuses/${custom.id}`, { category: 'DONE' })).status).toBe(400);
    await open();
    await prisma.task.updateMany({ where: { statusId: custom.id }, data: { statusId: S.ACTIVE } });
    await prisma.taskStatus.delete({ where: { id: custom.id } });
  });

  it('runs a creator approval to completion exactly once', async () => {
    await rule('Creator', { levels: [L('l1', [P('TASK_CREATOR')])] });
    const id = await task();
    const view = await as('emma', () => ok('get', `/tasks/${id}/approval`));
    expect(view).toMatchObject({ required: true, satisfied: false, preview: { ruleName: 'Creator' } });
    expect(view.preview.levels[0].approvers[0].id).toBe(u.mia.id);
    const r = await submit(id, 'emma', { remarks: 'Finished' });
    expect(r.displayStatus).toBe('PENDING');
    expect((await t(id)).approvalStatus).toBe('SUBMITTED');
    expect(await waiting(r.id)).toEqual(['mia']);
    expect(await as('emma', () => fail('post', `/tasks/${id}/approval/submit`, {}))).toEqual([409, 'APPROVAL_ALREADY_PENDING']);
    expect(await cannot(r.id, 'hugo')).toEqual([404, 'APPROVAL_NOT_FOUND']);
    expect((await cannot(r.id, 'owner'))[0]).toBe(403);
    await decide(r.id, 'mia');
    const done = await t(id);
    expect(done).toMatchObject({ approvalStatus: 'APPROVED', status: { category: 'DONE' } });
    expect(done.approvedAt && done.completedAt && done.workCompletedAt).toBeTruthy();
    expect(await cannot(r.id, 'mia')).toEqual([409, 'APPROVAL_ALREADY_RESOLVED']);
    expect(await prisma.taskActivity.count({ where: { taskId: id, activityType: 'task.completed' } })).toBe(1);
    await worker.tick();
    expect(await prisma.taskActivity.count({ where: { taskId: id, activityType: 'task.completed' } })).toBe(1);
  });

  // ------------------------------------------------------------ approvers

  it('never lets people approve their own work, and uses the fallback', async () => {
    await rule('Creator', { levels: [L('l1', [P('TASK_CREATOR')], { fallback: [P('TASK_CREATOR'), P('REPORTING_MANAGER'), P('WORKSPACE_OWNER')] })] });
    const id = await task({ assigneeIds: [u.mia.id] }, 'mia');
    const r = await submit(id, 'mia');
    expect(await waiting(r.id)).toEqual(['hugo']);
    const s = (await row(r.id)).stages[0];
    expect((s.resolution as any).fallbackUsed).toBe('REPORTING_MANAGER');
    expect(s.approvers[0].source).toBe('FALLBACK:REPORTING_MANAGER');
    expect((await cannot(r.id, 'mia'))[0]).toBe(403);
    // Not even through a reassignment or an override
    expect((await as('owner', () => call('post', `/approvals/${r.id}/reassign`, { fromUserId: u.hugo.id, toUserId: u.mia.id, reason: 'x' }))).status).toBe(400);
    const own = await task({ assigneeIds: [u.owner.id] }, 'owner');
    const q = await submit(own, 'owner');
    expect(await as('owner', () => fail('post', `/approvals/${q.id}/override`, { decision: 'APPROVE', reason: 'x' }))).toEqual([403, 'SELF_APPROVAL_DISALLOWED']);
  });

  it('allows a configured self-approval exception and records it', async () => {
    await settings({ allowSelfApproval: true });
    await rule('Creator', { allowSelf: true, levels: [L('l1', [P('TASK_CREATOR')])] });
    const r = await submit(await task({ assigneeIds: [u.mia.id] }, 'mia'), 'mia');
    expect(await waiting(r.id)).toEqual(['mia']);
    expect(await prisma.approvalAuditLog.count({ where: { requestId: r.id, action: 'SELF_APPROVAL_EXCEPTION' } })).toBe(1);
  });

  it('blocks and tells the administrators when nobody can approve, then continues', async () => {
    await rule('Head', { levels: [L('l1', [P('DEPARTMENT_HEAD')])] });
    const id = await task({ departmentId: empty });
    const r = await submit(id);
    expect(r.displayStatus).toBe('BLOCKED');
    await flush();
    const told = await prisma.outboxEvent.findFirst({ where: { eventType: 'approval.blocked', aggregateId: r.id } });
    expect(JSON.parse(told!.payload).data.recipientUserIds).toEqual(expect.arrayContaining([u.owner.id, u.ada.id]));
    expect((await as('emma', () => call('post', `/approvals/${r.id}/resolve-approvers`))).status).toBe(403);
    await ok('put', `/departments/${empty}/structure`, { roles: { HEAD: [u.max.id] } });
    await ok('post', `/approvals/${r.id}/resolve-approvers`);
    expect(await waiting(r.id)).toEqual(['max']);
    await ok('put', `/departments/${empty}/structure`, { roles: { HEAD: [] } });
    await decide(r.id, 'max');
    expect((await t(id)).status.category).toBe('DONE');
  });

  it('resolves departments, managers and several assignees', async () => {
    await rule('Managers', { levels: [L('l1', [P('DEPARTMENT_MANAGER')])] });
    const a = await submit(await task({ departmentId: dept }));
    expect(await waiting(a.id)).toEqual(['max', 'mia']);
    // A manager completing their own task leaves the other manager
    const b = await submit(await task({ departmentId: dept, assigneeIds: [u.mia.id] }, 'max'), 'mia');
    expect(await waiting(b.id)).toEqual(['max']);
    await prisma.approvalWorkflow.updateMany({ data: { isActive: false } });
    await rule('Every manager', { levels: [L('l1', [P('REPORTING_MANAGER', { spread: 'ALL' })], { mode: 'EVERYONE' })] });
    await ok('put', `/workspaces/${ws}/members/${u.evan.id}/reporting`, { reportingManagerId: u.max.id });
    const c = await submit(await task({ assigneeIds: [u.emma.id, u.evan.id] }, 'owner'));
    expect(await waiting(c.id)).toEqual(['max', 'mia']);
    await decide(c.id, 'max');
    expect((await row(c.id)).status).toBe('IN_REVIEW');
    await decide(c.id, 'mia');
    expect((await row(c.id)).status).toBe('APPROVED');
  });

  // ------------------------------------------------------------ levels and modes

  it('runs sequential levels in order and records who was resolved how', async () => {
    await rule('Three', { levels: [L('l1', [P('TEAM_LEAD')]), L('l2', [P('DEPARTMENT_MANAGER')]), L('l3', [P('WORKSPACE_OWNER')])] });
    const id = await task({ departmentId: dept }, 'owner');
    const r = await submit(id);
    expect(await waiting(r.id)).toEqual(['lea']);
    expect((await cannot(r.id, 'mia'))[0]).toBeGreaterThanOrEqual(403);
    await decide(r.id, 'lea');
    expect(await waiting(r.id)).toEqual(['max', 'mia']);
    expect((await t(id)).approvalStatus).toBe('IN_REVIEW');
    await decide(r.id, 'mia');
    expect(await waiting(r.id)).toEqual(['owner']);
    const d = await as('owner', () => ok('get', `/approvals/${r.id}`));
    expect(d.levels.map((l: any) => l.status)).toEqual(['APPROVED', 'APPROVED', 'ACTIVE']);
    expect(d.levels[0].approvers[0].reason).toMatch(/Team lead/);
    await decide(r.id, 'owner');
    expect((await t(id)).status.category).toBe('DONE');
  });

  it('runs parallel levels, everybody, two of three, and first response', async () => {
    await rule('Parallel', { chain: 'PARALLEL', levels: [L('a', [M('lea')]), L('b', [M('mia', 'max', 'hugo')], { mode: 'MIN_COUNT', minApprovals: 2, rejectionPolicy: 'TOLERATE' })] });
    const id = await task({}, 'owner');
    const r = await submit(id);
    expect(await waiting(r.id)).toEqual(['hugo', 'lea', 'max', 'mia']);
    await decide(r.id, 'mia');
    await decide(r.id, 'hugo', 'REJECT');
    expect((await row(r.id)).status).toBe('IN_REVIEW');
    await decide(r.id, 'max');
    expect(await waiting(r.id)).toEqual(['lea']);
    await decide(r.id, 'lea');
    expect((await t(id)).status.category).toBe('DONE');

    await prisma.approvalWorkflow.deleteMany({});
    await rule('First', { levels: [L('a', [M('mia', 'max')], { mode: 'FIRST_RESPONSE' })] });
    const f = await submit(await task({}, 'owner'));
    await decide(f.id, 'max', 'REJECT');
    expect(await row(f.id)).toMatchObject({ status: 'REJECTED', rejectionReason: 'Because' });
    expect(await cannot(f.id, 'mia')).toEqual([409, 'APPROVAL_ALREADY_RESOLVED']);
  });

  it('skips conditional levels, and never approves by absence of reviewers', async () => {
    const urgent = { op: 'AND', items: [{ field: 'priority', operator: 'any_of', value: ['URGENT'] }] };
    await rule('Conditional', { levels: [L('l1', [M('mia')]), L('l2', [M('hugo')], { entryConditions: urgent })] });
    const a = await submit(await task({ priority: 'LOW' }, 'owner'));
    await decide(a.id, 'mia');
    expect((await row(a.id)).status).toBe('APPROVED');
    const b = await submit(await task({ priority: 'URGENT' }, 'owner'));
    await decide(b.id, 'mia');
    expect(await waiting(b.id)).toEqual(['hugo']);
    await prisma.approvalWorkflow.deleteMany({});
    await rule('Only urgent', { levels: [L('l1', [M('hugo')], { entryConditions: urgent })] });
    const c = await submit(await task({ priority: 'LOW' }, 'owner'));
    expect(c.displayStatus).toBe('BLOCKED');
    expect((await t(c.taskId)).status.category).not.toBe('DONE');
  });

  it('demands comments, review points and proof, and keeps independent levels independent', async () => {
    await rule('Strict', { levels: [L('l1', [M('mia')], { reviewChecklist: [{ id: 'c1', label: 'Looks right', required: true }], requireComment: true }), L('l2', [M('mia', 'hugo')], { independent: true })] });
    const r = await submit(await task({}, 'owner'));
    expect(await cannot(r.id, 'mia')).toEqual([400, 'APPROVAL_COMMENT_REQUIRED']);
    expect(await cannot(r.id, 'mia', 'APPROVE', { comment: 'ok' })).toEqual([400, 'REVIEW_CHECKLIST_INCOMPLETE']);
    expect(await as('mia', () => fail('post', `/approvals/${r.id}/decisions`, { decision: 'REJECT' }))).toEqual([400, 'REJECTION_REASON_REQUIRED']);
    await decide(r.id, 'mia', 'APPROVE', { comment: 'ok', checklist: ['c1'] });
    expect(await waiting(r.id)).toEqual(['hugo']);
  });

  it('counts one person once when the workspace says so', async () => {
    await settings({ samePersonPolicy: 'COUNT_ONCE' });
    await rule('Twice', { levels: [L('l1', [M('mia')]), L('l2', [M('mia')])] });
    const r = await submit(await task({}, 'owner'));
    await decide(r.id, 'mia');
    expect((await row(r.id)).status).toBe('APPROVED');
    expect(await prisma.approvalAuditLog.count({ where: { requestId: r.id, action: 'EARLIER_APPROVAL_COUNTED' } })).toBe(1);
  });

  // ------------------------------------------------------------ revisions

  it('sends work back, keeps the history and starts again', async () => {
    await rule('Two', { levels: [L('l1', [M('lea')]), L('l2', [M('mia')])] });
    const id = await task({}, 'owner');
    const r = await submit(id, 'emma', { remarks: 'v1' });
    await decide(r.id, 'lea');
    await decide(r.id, 'mia', 'REQUEST_CHANGES');
    expect((await t(id)).approvalStatus).toBe('CHANGES_REQUESTED');
    expect((await as('emma', () => call('post', `/tasks/${id}/complete`))).status).toBe(400);
    expect((await as('evan', () => call('post', `/approvals/${r.id}/resubmit`, {}))).status).toBe(404);
    await as('emma', () => ok('post', `/approvals/${r.id}/resubmit`, { notes: 'v2' }));
    expect(await waiting(r.id)).toEqual(['lea']);
    const d = await as('emma', () => ok('get', `/approvals/${r.id}`));
    expect(d.submissions.map((s: any) => [s.version, s.notes])).toEqual([[2, 'v2'], [1, 'v1']]);
    expect(d.decisions).toHaveLength(2);
    await decide(r.id, 'lea');
    await decide(r.id, 'mia');
    expect((await t(id)).status.category).toBe('DONE');
  });

  it('can continue at the level that asked for changes', async () => {
    await rule('Two', { resubmission: { mode: 'FROM_LEVEL' }, levels: [L('l1', [M('lea')]), L('l2', [M('mia')])] });
    const r = await submit(await task({}, 'owner'));
    await decide(r.id, 'lea');
    await decide(r.id, 'mia', 'REQUEST_CHANGES');
    await as('emma', () => ok('post', `/approvals/${r.id}/resubmit`, {}));
    expect(await waiting(r.id)).toEqual(['mia']);
    expect((await row(r.id)).stages.filter((s) => s.carriedOver).map((s) => s.nodeId)).toEqual(['l1']);
    // A critical change starts from the beginning anyway
    await settings({ criticalFields: ['title'] });
    await decide(r.id, 'mia', 'REQUEST_CHANGES');
    await prisma.task.update({ where: { id: r.taskId }, data: { title: 'Other work' } });
    await as('emma', () => ok('post', `/approvals/${r.id}/resubmit`, {}));
    expect(await waiting(r.id)).toEqual(['lea']);
  });

  it('asks for more proof and does not accept the same submission again', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const r = await submit(await task({}, 'owner'));
    await decide(r.id, 'mia', 'REQUEST_PROOF');
    expect(await as('emma', () => fail('post', `/approvals/${r.id}/resubmit`, {}))).toEqual([400, 'PROOF_REQUIRED']);
    await as('emma', () => ok('post', `/approvals/${r.id}/resubmit`, { evidenceUrls: ['https://example.com/proof'] }));
    expect(await waiting(r.id)).toEqual(['mia']);
  });

  it('takes approvals back when submitted work changes', async () => {
    await rule('Two', { levels: [L('l1', [M('lea')]), L('l2', [M('mia')])] });
    const id = await task({}, 'owner');
    const r = await submit(id);
    await decide(r.id, 'lea');
    // Not material
    await as('owner', () => ok('patch', `/tasks/${id}`, { priority: 'HIGH' }));
    await flush();
    expect((await row(r.id)).status).toBe('IN_REVIEW');
    await prisma.task.update({ where: { id }, data: { description: 'Rewritten behind the back' } });
    expect(await cannot(r.id, 'mia')).toEqual([409, 'APPROVAL_STALE']);
    expect(await row(r.id)).toMatchObject({ status: 'CHANGES_REQUESTED', changeKind: 'INVALIDATED' });
    await as('emma', () => ok('post', `/approvals/${r.id}/resubmit`, {}));
    expect(await waiting(r.id)).toEqual(['lea']);
    await as('owner', () => ok('patch', `/tasks/${id}`, { title: 'New title' }));
    for (let i = 0; i < 25 && !(await row(r.id)).changeKind; i++) await new Promise((x) => setTimeout(x, 200));
    expect((await row(r.id)).changeKind).toBe('INVALIDATED');
  });

  it('withdraws, and limits revisions', async () => {
    await rule('One', { resubmission: { mode: 'RESTART', maxRevisions: 1 }, levels: [L('l1', [M('mia')])] });
    const id = await task({}, 'owner');
    const a = await submit(id);
    expect((await as('mia', () => call('post', `/approvals/${a.id}/withdraw`, {}))).status).toBe(403);
    await as('emma', () => ok('post', `/approvals/${a.id}/withdraw`, {}));
    expect(await row(a.id)).toMatchObject({ status: 'WITHDRAWN' });
    expect((await t(id)).approvalStatus).toBe('NONE');
    const b = await submit(id);
    await decide(b.id, 'mia', 'REQUEST_CHANGES');
    await as('emma', () => ok('post', `/approvals/${b.id}/resubmit`, {}));
    await decide(b.id, 'mia', 'REQUEST_CHANGES');
    expect(await as('emma', () => fail('post', `/approvals/${b.id}/resubmit`, {}))).toEqual([409, 'REVISION_LIMIT_REACHED']);
  });

  it('checks the requirements before it accepts a submission', async () => {
    const field = await ok('post', `/workspaces/${ws}/custom-fields`, { name: 'Invoice', fieldType: 'TEXT' });
    await rule('Strict', { requirements: { remarks: true, customFieldIds: [field.id], checklist: true, subtasks: true, timeLogs: true }, levels: [L('l1', [M('mia')])] });
    const id = await task({ checklists: [{ title: 'C', items: [{ title: 'One', isRequired: true }] }], subtasks: [{ title: 'Sub' }] }, 'owner');
    const res = await as('emma', () => call('post', `/tasks/${id}/approval/submit`, {}));
    expect(res.body.error.code).toBe('SUBMISSION_NOT_READY');
    expect(res.body.error.blockers.map((b: any) => b.code)).toEqual(expect.arrayContaining(['REMARKS_REQUIRED', 'CUSTOM_FIELD_REQUIRED', 'CHECKLIST_INCOMPLETE', 'SUBTASKS_OPEN', 'TIME_LOG_REQUIRED']));
    expect(await prisma.approvalRequest.count()).toBe(0);
    await ok('delete', `/custom-fields/${field.id}`).catch(() => undefined);
  });

  // ------------------------------------------------------------ people who leave

  it('replaces reviewers who were deactivated or left, and keeps earlier decisions', async () => {
    await rule('Two', { levels: [L('l1', [M('lea')]), L('l2', [M('max')], { fallback: [M('hugo')] })] });
    const id = await task({}, 'owner');
    const r = await submit(id);
    await decide(r.id, 'lea');
    expect(await waiting(r.id)).toEqual(['max']);
    await prisma.workspaceMembership.update({ where: { workspaceId_userId: { workspaceId: ws, userId: u.max.id } }, data: { status: 'DEACTIVATED' } });
    expect((await cannot(r.id, 'max'))[0]).toBe(403);
    await worker.tick();
    expect(await waiting(r.id)).toEqual(['hugo']);
    expect((await row(r.id)).decisions).toHaveLength(1);
    await prisma.workspaceMembership.update({ where: { workspaceId_userId: { workspaceId: ws, userId: u.max.id } }, data: { status: 'ACTIVE' } });
    await decide(r.id, 'hugo');
    expect((await t(id)).status.category).toBe('DONE');
  });

  it('uses the fallback for an archived department', async () => {
    await rule('Head', { levels: [L('l1', [P('DEPARTMENT_HEAD')], { fallback: [P('WORKSPACE_OWNER')] })] });
    const id = await task({ departmentId: finance });
    await ok('post', `/departments/${finance}/archive`);
    const r = await submit(id);
    expect(await waiting(r.id)).toEqual(['owner']);
    await ok('post', `/departments/${finance}/restore`);
  });

  // ------------------------------------------------------------ delegation

  it('delegates for a time, returns afterwards, and prevents circles and self-approval', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const soon = { startDate: new Date(Date.now() - 1000).toISOString(), endDate: new Date(Date.now() + 86_400_000).toISOString() };
    const pending = await submit(await task({}, 'owner'));
    const d = await as('mia', () => ok('post', `/workspaces/${ws}/approval-delegations`, { backupUserId: u.hugo.id, reason: 'Leave', ...soon }));
    expect(await waiting(pending.id)).toEqual(['mia']);
    const r = await submit(await task({}, 'owner'));
    expect(await waiting(r.id)).toEqual(['hugo']);
    const seat = (await row(r.id)).stages[0].approvers[0];
    expect(seat).toMatchObject({ originalUserId: u.mia.id, delegationId: d.id });
    expect(await as('hugo', () => fail('post', `/workspaces/${ws}/approval-delegations`, { backupUserId: u.mia.id, ...soon }))).toEqual([400, 'CIRCULAR_DELEGATION']);
    expect(await as('mia', () => fail('post', `/workspaces/${ws}/approval-delegations`, { backupUserId: u.mia.id, ...soon }))).toEqual([400, 'SELF_DELEGATION']);
    // The delegate did this work, so it stays with the original approver
    const own = await submit(await task({ assigneeIds: [u.hugo.id] }, 'owner'), 'hugo');
    expect(await waiting(own.id)).toEqual(['mia']);
    await prisma.approvalDelegation.update({ where: { id: d.id }, data: { endDate: new Date(Date.now() - 1) } });
    await worker.tick();
    expect(await waiting(r.id)).toEqual(['mia']);
    const e = await as('mia', () => ok('post', `/workspaces/${ws}/approval-delegations`, { backupUserId: u.max.id, applyToExisting: true, ...soon }));
    expect(e.movedRequests).toBe(3);
    expect(await waiting(pending.id)).toEqual(['max']);
    const done = await decide(pending.id, 'max');
    expect(done.status).toBe('APPROVED');
    expect((await row(pending.id)).decisions[0]).toMatchObject({ approverId: u.max.id, originalApproverId: u.mia.id });
    await as('mia', () => ok('delete', `/approval-delegations/${e.id}`));
    expect(await waiting(r.id)).toEqual(['mia']);
  });

  it('hands single requests over and reassigns with permission', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const r = await submit(await task({}, 'owner'));
    expect((await as('mia', () => call('post', `/approvals/${r.id}/reassign`, { fromUserId: u.mia.id, toUserId: u.max.id, reason: 'x' }))).status).toBe(403);
    await as('mia', () => ok('post', `/approvals/${r.id}/delegate`, { toUserId: u.max.id, reason: 'Busy' }));
    expect(await waiting(r.id)).toEqual(['max']);
    expect(await as('max', () => fail('post', `/approvals/${r.id}/delegate`, { toUserId: u.mia.id, reason: 'No' }))).toEqual([400, 'CIRCULAR_DELEGATION']);
    expect(await as('ada', () => fail('post', `/approvals/${r.id}/reassign`, { fromUserId: u.max.id, toUserId: u.emma.id, reason: 'x' }))).toEqual([400, 'APPROVER_NOT_ELIGIBLE']);
    await as('ada', () => ok('post', `/approvals/${r.id}/reassign`, { fromUserId: u.max.id, toUserId: u.hugo.id, reason: 'Leave' }));
    expect(await waiting(r.id)).toEqual(['hugo']);
    expect((await cannot(r.id, 'max'))[0]).toBeGreaterThanOrEqual(403);
  });

  // ------------------------------------------------------------ time

  it('reminds, marks overdue and escalates once, without approving', async () => {
    await rule('SLA', { levels: [L('l1', [M('mia')], { deadlineMinutes: 480, remindBefore: [60], remindAfter: [60], escalations: [{ afterMinutes: 240, action: 'REMIND' }, { afterMinutes: 600, action: 'NOTIFY_DEPARTMENT_HEAD' }, { afterMinutes: 1440, action: 'REASSIGN_BACKUP' }] })] });
    const id = await task({ departmentId: dept }, 'owner');
    const due = (await t(id)).dueDate;
    const r = await submit(id);
    const kinds = async () => (await prisma.approvalEscalationLog.findMany({ where: { requestId: r.id }, orderBy: { createdAt: 'asc' } })).map((l) => l.action);
    await later(r.id, 245);
    expect(await kinds()).toEqual(['REMIND']);
    await worker.tick();
    expect(await kinds()).toEqual(['REMIND']);
    await later(r.id, 240);
    expect(await kinds()).toEqual(['REMIND', 'REMINDER', 'OVERDUE']);
    expect((await row(r.id)).isOverdue).toBe(true);
    await later(r.id, 120);
    expect((await kinds()).slice(3)).toEqual(['REMINDER', 'NOTIFY_DEPARTMENT_HEAD']);
    await later(r.id, 900);
    expect((await kinds()).slice(-1)).toEqual(['REASSIGN_BACKUP']);
    expect(await waiting(r.id)).toEqual(['ada']);
    expect((await row(r.id)).decisions).toHaveLength(0);
    expect((await t(id)).status.category).not.toBe('DONE');
    expect((await t(id)).dueDate).toEqual(due);
    expect((await ok('get', `/workspaces/${ws}/approvals?tab=ESCALATED`)).items).toHaveLength(1);
    expect((await ok('get', `/workspaces/${ws}/approvals?tab=OVERDUE`)).items[0].displayStatus).toBe('ESCALATED');
  });

  it('blocks for administration and escalates by hand', async () => {
    await rule('Block', { levels: [L('l1', [M('mia')], { escalations: [{ afterMinutes: 10, action: 'BLOCK' }] })] });
    const r = await submit(await task({}, 'owner'));
    await later(r.id, 11);
    expect((await row(r.id)).blockedReason).toBe('Not decided in time.');
    expect((await cannot(r.id, 'mia'))[0]).toBeGreaterThanOrEqual(403);
    expect(await ok('get', `/approvals/${r.id}`)).toMatchObject({ displayStatus: 'BLOCKED', actions: { override: true, retryBlocked: true } });
    const o = await as('ada', () => ok('post', `/approvals/${r.id}/override`, { decision: 'APPROVE', reason: 'Deadline' }));
    expect(o.status).toBe('APPROVED');
    expect((await row(r.id)).decisions[0]).toMatchObject({ isOverride: true, comment: 'Deadline' });
    const q = await submit(await task({}, 'owner'));
    await as('ada', () => ok('post', `/approvals/${q.id}/escalate`, { reason: 'Urgent' }));
    expect(await waiting(q.id)).toEqual(['hugo']);
    await prisma.approvalWorkflow.deleteMany({});
    await rule('Fixed', { overridable: false, levels: [L('l1', [M('mia')])] });
    const f = await submit(await task({}, 'owner'));
    expect(await as('ada', () => fail('post', `/approvals/${f.id}/override`, { decision: 'APPROVE', reason: 'x' }))).toEqual([403, 'OVERRIDE_NOT_ALLOWED']);
    expect((await as('mia', () => call('post', `/approvals/${f.id}/override`, { decision: 'APPROVE', reason: 'x' }))).status).toBe(403);
  });

  // ------------------------------------------------------------ concurrency and retries

  it('survives simultaneous and duplicate decisions', async () => {
    await rule('Both', { levels: [L('l1', [M('mia', 'max')], { mode: 'EVERYONE' }), L('l2', [M('hugo')])] });
    const id = await task({}, 'owner');
    const r = await submit(id);
    const post = (who: string, body: object = {}) => request(app.getHttpServer()).post(`/api/v1/approvals/${r.id}/decisions`).set('Authorization', `Bearer ${u[who].token}`).send({ decision: 'APPROVE', ...body });
    const first = await Promise.all([post('mia'), post('max'), post('mia'), post('max')]);
    expect(first.filter((x) => x.status < 300)).toHaveLength(2);
    expect((await row(r.id)).stages.map((s) => s.nodeId)).toEqual(['l1', 'l2']);
    expect(await prisma.approvalDecision.count({ where: { requestId: r.id } })).toBe(2);
    const last = await Promise.all([post('hugo', { idempotencyKey: 'k1' }), post('hugo', { idempotencyKey: 'k2' })]);
    expect(last.filter((x) => x.status < 300)).toHaveLength(1);
    const again = await post('hugo', { idempotencyKey: (await prisma.approvalDecision.findFirst({ where: { approverId: u.hugo.id, requestId: r.id } }))!.idempotencyKey! });
    expect(again.status).toBeLessThan(300);
    expect(await prisma.approvalDecision.count({ where: { requestId: r.id } })).toBe(3);
    expect(await prisma.taskActivity.count({ where: { taskId: id, activityType: 'task.completed' } })).toBe(1);
  });

  it('handles many decisions at the same moment', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.push((await submit(await task({}, 'owner'))).id);
    const res = await Promise.all(ids.map((id) => request(app.getHttpServer()).post(`/api/v1/approvals/${id}/decisions`).set('Authorization', `Bearer ${u.mia.token}`).send({ decision: 'APPROVE' })));
    expect(res.map((r) => r.status).filter((x) => x >= 300)).toEqual([]);
    expect(await prisma.task.count({ where: { workspaceId: ws, status: { category: 'DONE' } } })).toBe(30);
  });

  it('creates one request for parallel submissions and repeated requests', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const id = await task({}, 'owner');
    const post = (key: string) => request(app.getHttpServer()).post(`/api/v1/tasks/${id}/approval/submit`).set('Authorization', `Bearer ${u.emma.token}`).send({ idempotencyKey: key });
    const many = await Promise.all(['a', 'b', 'c'].map(post));
    expect(many.filter((x) => x.status < 300)).toHaveLength(1);
    expect(await prisma.approvalRequest.count({ where: { taskId: id } })).toBe(1);
    const key = (await prisma.approvalRequest.findFirst({ where: { taskId: id } }))!.idempotencyKey!;
    expect((await post(key)).status).toBeLessThan(300);
  });

  it('continues after a server stopped between approval and completion', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])], actions: { approved: [{ type: 'ADD_COMMENT', config: { content: 'Well done {{task_key}}' } }] } });
    const id = await task({}, 'owner');
    const r = await submit(id);
    const actions = app.get((await import('../../src/modules/approvals/services/approval-actions.service')).ApprovalActionsService);
    const spy = jest.spyOn(actions, 'drain').mockResolvedValue();
    await decide(r.id, 'mia');
    spy.mockRestore();
    expect((await t(id)).status.category).not.toBe('DONE');
    // Claimed by a server that died
    await prisma.approvalActionExecution.updateMany({ where: { requestId: r.id, type: 'COMPLETE_TASK' }, data: { status: 'RUNNING', nextRunAt: new Date(0) } });
    await worker.tick();
    expect((await t(id)).status.category).toBe('DONE');
    await worker.tick();
    const comments = await prisma.taskComment.findMany({ where: { taskId: id } });
    expect(comments.map((c) => c.content)).toEqual([`Well done ${(await t(id)).taskKey}`]);
  });

  it('keeps the approval when notifications fail', async () => {
    const engine = app.get((await import('../../src/modules/notifications/services/notification-engine.service')).NotificationEngineService);
    const spy = jest.spyOn(engine, 'dispatch').mockRejectedValue(new Error('SMTP down'));
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const id = await task({}, 'owner');
    const r = await submit(id);
    await flush();
    await decide(r.id, 'mia');
    await flush();
    spy.mockRestore();
    expect((await t(id)).status.category).toBe('DONE');
  });

  it('notifies reviewers and submitters through the notification system', async () => {
    await prisma.notification.deleteMany({});
    await rule('Two', { levels: [L('l1', [M('lea')]), L('l2', [M('mia')])] });
    const r = await submit(await task({}, 'owner'));
    await flush();
    const of = async (who: string) => (await prisma.notification.findMany({ where: { recipientUserId: u[who].id, eventKey: { startsWith: 'approval.' } } })).map((n) => n.eventKey);
    expect(await of('lea')).toEqual(['approval.requested']);
    expect(await of('mia')).toEqual([]);
    await decide(r.id, 'lea');
    await flush();
    expect(await of('mia')).toEqual(['approval.level_activated']);
    await decide(r.id, 'mia', 'REQUEST_CHANGES');
    await flush();
    for (let i = 0; i < 25 && !(await of('emma')).includes('approval.changes_requested'); i++) await new Promise((x) => setTimeout(x, 200));
    expect(await of('emma')).toContain('approval.changes_requested');
    const n = await prisma.notification.findFirst({ where: { recipientUserId: u.lea.id, eventKey: 'approval.requested' } });
    expect(n!.deepLink).toContain(`/approvals?request=${r.id}`);
  });

  // ------------------------------------------------------------ rules

  it('uses the first rule by priority, then defaults, and explains the choice', async () => {
    const a = await rule('Urgent', { conditions: { op: 'AND', items: [{ field: 'priority', operator: 'equals', value: 'URGENT' }] }, levels: [L('l1', [M('hugo')])] });
    const b = await rule('All', { levels: [L('l1', [M('mia')])] });
    const r = await submit(await task({ priority: 'URGENT' }, 'owner'));
    expect(await waiting(r.id)).toEqual(['hugo']);
    const log = (await ok('get', `/workspaces/${ws}/approval-rules/executions`)).items[0];
    expect(log.evaluation.rules.map((x: any) => [x.name, x.matched, x.selected])).toEqual([['Urgent', true, true], ['All', true, false]]);
    await ok('patch', `/workspaces/${ws}/approval-rules/order`, { ids: [b, a] });
    expect(await waiting((await submit(await task({ priority: 'URGENT' }, 'owner'))).id)).toEqual(['mia']);
    for (const id of [a, b]) await ok('post', `/approval-rules/${id}/disable`);
    await as('emma', async () => expect((await call('post', `/tasks/${await task({}, 'owner')}/complete`)).status).toBeLessThan(300));
    await ok('post', `/approval-rules/${a}/enable`);
    // Project, then department, then workspace policy
    const c = await rule('Policy', { scope: { include: [{ type: 'PROJECTS', ids: ['x'] }], exclude: [] }, levels: [L('l1', [M('max')])] }).catch((e) => String(e));
    expect(String(c)).toMatch(/project does not exist/);
    await prisma.approvalWorkflow.deleteMany({ where: { name: 'Policy' } });
    const d = await rule('Policy', { scope: { include: [{ type: 'CREATORS', ids: [u.quin.id] }], exclude: [] }, levels: [L('l1', [M('max')])] });
    await ok('put', `/projects/${project}/approval-structure`, { approvalWorkflowId: d });
    expect(await waiting((await submit(await task({}, 'owner'))).id)).toEqual(['max']);
    await ok('put', `/projects/${project}/approval-structure`, { approvalWorkflowId: null });
    await settings({ defaultWorkflowId: d });
    expect(await waiting((await submit(await task({}, 'owner'))).id)).toEqual(['max']);
  });

  it('combines compatible rules only, and exempts with "no approval"', async () => {
    await settings({ evaluationMode: 'CUMULATIVE' });
    await rule('A', { cumulative: true, levels: [L('l1', [M('lea')])] });
    await rule('B', { cumulative: true, levels: [L('l1', [M('mia')])] });
    const r = await submit(await task({}, 'owner'));
    expect((await row(r.id)).totalStages).toBe(2);
    await decide(r.id, 'lea');
    expect(await waiting(r.id)).toEqual(['mia']);
    const c = await rule('C', { cumulative: false, levels: [L('l1', [M('hugo')])] });
    const q = await submit(await task({}, 'owner'));
    expect((await row(q.id)).totalStages).toBe(1);
    expect((await ok('get', `/workspaces/${ws}/approval-rules/executions`)).items[0]).toMatchObject({ outcome: 'CONFLICT' });
    await ok('post', `/approval-rules/${c}/archive`);
    await settings({ evaluationMode: 'FIRST_MATCH' });
    const n = await rule('None', { method: 'NONE', conditions: { op: 'AND', items: [{ field: 'priority', operator: 'equals', value: 'LOW' }] } });
    await ok('patch', `/workspaces/${ws}/approval-rules/order`, { ids: [n] });
    const id = await task({ priority: 'LOW' }, 'owner');
    await as('emma', () => ok('post', `/tasks/${id}/complete`));
    expect((await t(id)).status.category).toBe('DONE');
  });

  it('approves automatically only where a published rule says so', async () => {
    await rule('Small', { method: 'AUTOMATIC', conditions: { op: 'AND', items: [{ field: 'priority', operator: 'equals', value: 'LOW' }] } });
    await rule('All', { levels: [L('l1', [M('mia')])] });
    const a = await task({ priority: 'LOW' }, 'owner');
    await as('emma', () => ok('post', `/tasks/${a}/complete`));
    expect((await t(a)).status.category).toBe('DONE');
    expect(await prisma.approvalRequest.findFirst({ where: { taskId: a } })).toMatchObject({ status: 'APPROVED' });
    const b = await task({ priority: 'HIGH' }, 'owner');
    expect((await as('emma', () => call('post', `/tasks/${b}/complete`))).status).toBe(400);
  });

  it('matches custom fields and nested groups', async () => {
    const f = await ok('post', `/workspaces/${ws}/custom-fields`, { name: 'Expense Amount', fieldType: 'NUMBER' });
    await rule('Finance', {
      conditions: { op: 'AND', items: [{ field: 'department', operator: 'any_of', value: [finance] }, { op: 'OR', items: [{ field: 'priority', operator: 'equals', value: 'HIGH' }, { field: 'priority', operator: 'equals', value: 'URGENT' }] }, { field: `cf:${f.id}`, operator: 'gt', value: 10000 }] },
      levels: [L('l1', [P('DEPARTMENT_HEAD')]), L('l2', [P('WORKSPACE_OWNER')])],
    });
    const body = { departmentId: finance, priority: 'HIGH', customFieldValues: [{ customFieldId: f.id, value: '10001' }] };
    const r = await submit(await task(body));
    expect(await waiting(r.id)).toEqual(['hugo']);
    const small = await task({ ...body, customFieldValues: [{ customFieldId: f.id, value: '9999' }] });
    await as('emma', () => ok('post', `/tasks/${small}/complete`));
    expect(await fail('post', `/workspaces/${ws}/approval-rules/validate`, { definition: {} })).toEqual([200, undefined]);
    const draft = await ok('post', `/workspaces/${ws}/approval-rules`, { name: 'Bad', definition: { conditions: { op: 'AND', items: [{ field: `cf:${f.id}`, operator: 'contains', value: 'x' }] }, levels: [L('l1', [M('mia')])] } });
    expect(await fail('post', `/approval-rules/${draft.id}/publish`, {})).toEqual([400, 'RULE_INVALID']);
  });

  it('keeps running requests on their published version', async () => {
    const id = await rule('V', { levels: [L('l1', [M('lea')]), L('l2', [M('mia')])] });
    const r = await submit(await task({}, 'owner'));
    await ok('patch', `/approval-rules/${id}`, { definition: { levels: [L('l1', [M('hugo')])] } });
    expect((await ok('get', `/approval-rules/${id}`)).hasDraftChanges).toBe(true);
    // A draft changes nothing yet
    expect(await waiting((await submit(await task({}, 'owner'))).id)).toEqual(['lea']);
    await ok('post', `/approval-rules/${id}/publish`, { notes: 'Simpler' });
    expect(await waiting((await submit(await task({}, 'owner'))).id)).toEqual(['hugo']);
    await decide(r.id, 'lea');
    expect(await waiting(r.id)).toEqual(['mia']);
    expect((await ok('get', `/approval-rules/${id}`)).versions.map((v: any) => v.version)).toEqual([2, 1]);
    await ok('post', `/approval-rules/${id}/versions/1/restore`);
    expect((await ok('get', `/approval-rules/${id}`)).definition.levels).toHaveLength(2);
    await expect(prisma.approvalWorkflowVersion.updateMany({ where: { workflowId: id }, data: { notes: 'x' } })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.approvalAuditLog.updateMany({ data: { notes: 'x' } })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.approvalDecision.updateMany({ data: { comment: 'x' } })).rejects.toThrow(/cannot be changed/);
  });

  it('stops new requests when turned off and leaves pending ones valid', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const id = await task({}, 'owner');
    const r = await submit(id);
    await settings({ enabled: false });
    expect((await row(r.id)).status).toBe('PENDING');
    expect((await as('emma', () => call('post', `/tasks/${id}/complete`))).status).toBe(400);
    const free = await task({}, 'owner');
    expect(await as('emma', () => fail('post', `/tasks/${free}/approval/submit`, {}))).toEqual([400, 'APPROVALS_DISABLED']);
    await as('emma', () => ok('post', `/tasks/${free}/complete`));
    expect((await as('mia', () => call('post', `/approvals/${r.id}/cancel`, { reason: 'x' }))).status).toBe(403);
    await decide(r.id, 'mia');
    expect((await t(id)).status.category).toBe('DONE');
    expect((await prisma.approvalAuditLog.findFirst({ where: { action: 'SETTINGS_UPDATED' }, orderBy: { createdAt: 'desc' } }))!.notes).toContain('enabled');
  });

  it('does not decide about archived tasks', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const id = await task({}, 'owner');
    const r = await submit(id);
    await ok('post', `/tasks/${id}/archive`);
    expect(await cannot(r.id, 'mia')).toEqual([409, 'TASK_NOT_AVAILABLE']);
    await ok('post', `/tasks/${id}/restore`);
    await decide(r.id, 'mia');
    expect((await t(id)).status.category).toBe('DONE');
    const gone = await submit(await task({}, 'owner'));
    await prisma.task.update({ where: { id: gone.taskId }, data: { deletedAt: new Date() } });
    await worker.tick();
    expect((await row(gone.id)).status).toBe('CANCELLED');
  });

  // ------------------------------------------------------------ other checkpoints

  it('holds starting, status changes, assignments, reopening and new tasks', async () => {
    const start = await rule('Start', { trigger: { type: 'START' }, levels: [L('l1', [M('mia')])] });
    const id = await task({}, 'owner');
    expect(await as('emma', () => fail('patch', `/tasks/${id}`, { statusId: S.ACTIVE }))).toEqual([409, 'APPROVAL_SUBMITTED']);
    expect(await as('emma', () => fail('patch', `/tasks/${id}`, { statusId: S.ACTIVE }))).toEqual([409, 'APPROVAL_PENDING']);
    expect((await t(id)).status.category).toBe('NOT_STARTED');
    const r = await prisma.approvalRequest.findFirstOrThrow({ where: { taskId: id } });
    await decide(r.id, 'mia');
    expect((await t(id)).status.category).toBe('ACTIVE');
    // Permission to start is not permission to finish
    expect((await t(id)).approvalStatus).not.toBe('APPROVED');
    await ok('post', `/approval-rules/${start}/archive`);

    const st = await rule('Review', { trigger: { type: 'STATUS', statusIds: [S.CANCELLED] }, levels: [L('l1', [M('mia')])] });
    expect((await as('emma', () => call('patch', `/tasks/${id}`, { statusId: S.CANCELLED }))).status).toBe(409);
    const c = await prisma.approvalRequest.findFirstOrThrow({ where: { taskId: id, checkpoint: 'STATUS' } });
    await decide(c.id, 'mia', 'REJECT');
    expect((await t(id)).status.category).toBe('ACTIVE');
    await ok('post', `/approval-rules/${st}/archive`);

    const asg = await rule('Assign', { trigger: { type: 'ASSIGNMENT' }, levels: [L('l1', [M('hugo')])] });
    // Evan is outside Mia's department, so the owner assigns him
    expect((await as('owner', () => call('post', `/tasks/${id}/assignees`, { userIds: [u.evan.id] }))).status).toBe(409);
    const a = await prisma.approvalRequest.findFirstOrThrow({ where: { taskId: id, checkpoint: 'ASSIGNMENT' } });
    await decide(a.id, 'hugo');
    expect((await t(id)).assignments.map((x) => x.userId)).toContain(u.evan.id);
    const fresh = await task({ assigneeIds: [u.evan.id] }, 'owner');
    expect((await t(fresh)).assignments).toHaveLength(0);
    await decide((await prisma.approvalRequest.findFirstOrThrow({ where: { taskId: fresh } })).id, 'hugo');
    expect((await t(fresh)).assignments.map((x) => x.userId)).toEqual([u.evan.id]);
    await ok('post', `/approval-rules/${asg}/archive`);

    await as('emma', () => ok('post', `/tasks/${id}/complete`));
    const re = await rule('Reopen', { trigger: { type: 'REOPEN' }, levels: [L('l1', [M('hugo')])] });
    expect((await as('mia', () => call('post', `/tasks/${id}/reopen`))).status).toBe(409);
    expect((await t(id)).status.category).toBe('DONE');
    await decide((await prisma.approvalRequest.findFirstOrThrow({ where: { taskId: id, checkpoint: 'REOPEN' } })).id, 'hugo');
    expect((await t(id)).status.category).not.toBe('DONE');
    await ok('post', `/approval-rules/${re}/archive`);

    await rule('Create', { trigger: { type: 'CREATION' }, levels: [L('l1', [M('hugo')])] });
    const held = await task({}, 'mia');
    expect((await t(held)).approvalHold).toBe('CREATION');
    expect((await as('emma', () => call('post', `/tasks/${held}/complete`))).status).toBe(400);
    expect((await as('emma', () => call('patch', `/tasks/${held}`, { statusId: S.ACTIVE }))).status).toBe(409);
    await decide((await prisma.approvalRequest.findFirstOrThrow({ where: { taskId: held } })).id, 'hugo');
    expect((await t(held)).approvalHold).toBeNull();
    const no = await task({}, 'mia');
    await decide((await prisma.approvalRequest.findFirstOrThrow({ where: { taskId: no } })).id, 'hugo', 'REJECT');
    expect((await t(no)).status.category).toBe('CANCELLED');
  });

  it('needs approval again after a task was reopened', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const id = await task({}, 'owner');
    await decide((await submit(id)).id, 'mia');
    await ok('post', `/tasks/${id}/reopen`);
    expect((await t(id)).approvalStatus).toBe('NONE');
    expect(await as('emma', () => fail('post', `/tasks/${id}/complete`))).toEqual([400, 'APPROVAL_SUBMISSION_REQUIRED']);
    const r = await submit(id);
    await decide(r.id, 'mia');
    expect((await t(id)).status.category).toBe('DONE');
  });

  it('holds milestones', async () => {
    const m = await ok('post', `/projects/${project}/milestones`, { title: 'M1', targetDate: new Date(Date.now() + 86_400_000).toISOString() });
    await ok('put', `/projects/${project}/approval-structure`, { roles: { MANAGER: [u.max.id] }, milestones: [{ id: m.id, requiresApproval: true }] });
    expect(await fail('patch', `/projects/${project}/milestones/${m.id}`, { status: 'COMPLETED' })).toEqual([409, 'APPROVAL_SUBMITTED']);
    const r = await prisma.approvalRequest.findFirstOrThrow({ where: { entityId: m.id } });
    expect(await waiting(r.id)).toEqual(['max']);
    await decide(r.id, 'max');
    expect(await prisma.milestone.findUnique({ where: { id: m.id } })).toMatchObject({ status: 'COMPLETED', approvalStatus: 'APPROVED' });
  });

  it('creates the next occurrence of a recurring task once, unapproved', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const id = await task({ dueDate: new Date(Date.now() + 86_400_000).toISOString(), recurrenceRule: { recurrenceType: 'DAILY', frequency: 1, behavior: 'COMPLETION_BASED' } }, 'owner');
    const r = await submit(id);
    const others = () => prisma.task.findMany({ where: { workspaceId: ws, id: { not: id } } });
    expect(await others()).toHaveLength(0);
    await decide(r.id, 'mia');
    await worker.tick();
    const next = await others();
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ approvalStatus: 'NONE', approvedAt: null, completedAt: null });
    expect((await as('emma', () => call('post', `/tasks/${next[0].id}/complete`))).status).toBe(400);
  });

  it('updates project progress only after final approval', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const id = await task({}, 'owner');
    const before = (await prisma.project.findUniqueOrThrow({ where: { id: project } })).progress;
    expect(before).toBe(0);
    const r = await submit(id);
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project } })).progress).toBe(before);
    await decide(r.id, 'mia');
    expect((await prisma.project.findUniqueOrThrow({ where: { id: project } })).progress).toBe(100);
  });

  // ------------------------------------------------------------ visual workflow

  it('runs a drawn workflow with branches, a merge, a wait and actions', async () => {
    const label = await ok('post', `/workspaces/${ws}/labels`, { name: 'Checked' });
    const n = (id: string, type: string, config: object = {}, name = id) => ({ id, type, name, config });
    const e = (from: string, to: string, port?: string) => ({ id: `${from}-${to}-${port || ''}`, from, to, port });
    const graph = {
      nodes: [n('s', 'START'), n('c', 'CONDITION', { conditions: { op: 'AND', items: [{ field: 'priority', operator: 'any_of', value: ['HIGH'] }] } }), n('a', 'APPROVAL', L('a', [M('lea')])), n('p', 'APPROVAL', L('p', [M('mia')])), n('q', 'APPROVAL', L('q', [M('max')])), n('m', 'MERGE'), n('t', 'ADD_TAG', { labelId: label.id }), n('w', 'WAIT', { minutes: 60 }), n('e', 'END', { outcome: 'APPROVED' }), n('x', 'END', { outcome: 'REJECTED' })],
      edges: [e('s', 'c'), e('c', 'p', 'yes'), e('c', 'q', 'yes'), e('c', 'a', 'no'), e('p', 'm', 'approved'), e('q', 'm', 'approved'), e('p', 'x', 'rejected'), e('m', 't'), e('t', 'w'), e('w', 'e'), e('a', 'e', 'approved')],
    };
    await rule('Drawn', { builder: 'ADVANCED', graph });
    const low = await submit(await task({ priority: 'LOW' }, 'owner'));
    expect(await waiting(low.id)).toEqual(['lea']);
    const id = await task({ priority: 'HIGH' }, 'owner');
    const r = await submit(id);
    expect(await waiting(r.id)).toEqual(['max', 'mia']);
    await decide(r.id, 'mia');
    expect(await waiting(r.id)).toEqual(['max']);
    await decide(r.id, 'max');
    expect((await row(r.id)).status).toBe('IN_REVIEW');
    expect(await prisma.taskLabel.count({ where: { taskId: id, labelId: label.id } })).toBe(1);
    await later(r.id, 61);
    expect((await row(r.id)).status).toBe('APPROVED');
    expect((await t(id)).status.category).toBe('DONE');
    const z = await submit(await task({ priority: 'HIGH' }, 'owner'));
    await decide(z.id, 'mia', 'REJECT');
    expect((await row(z.id)).status).toBe('REJECTED');
    expect(await waiting(z.id)).toEqual([]);
    const bad = await ok('post', `/workspaces/${ws}/approval-rules`, { name: 'Loop', definition: { builder: 'ADVANCED', graph: { nodes: [n('s', 'START'), n('e', 'END')], edges: [e('s', 'e')] } } });
    expect(await fail('post', `/approval-rules/${bad.id}/publish`, {})).toEqual([400, 'RULE_INVALID']);
  });

  it('simulates without leaving a trace', async () => {
    const r = await ok('post', `/workspaces/${ws}/approval-rules`, { name: 'Draft', definition: { levels: [L('l1', [P('DEPARTMENT_HEAD')], { deadlineMinutes: 60, escalations: [{ afterMinutes: 30, action: 'REMIND' }] })] } });
    const counts = async () => [await prisma.approvalRequest.count(), await prisma.approvalExecutionLog.count(), await prisma.outboxEvent.count({ where: { eventType: { startsWith: 'approval.' } } }), await prisma.approvalAuditLog.count()];
    const id = await task({ departmentId: dept }, 'owner');
    const before = await counts();
    const s = await ok('post', `/workspaces/${ws}/approval-rules/simulate`, { taskId: id, workflowId: r.id, definition: r.definition });
    expect(s.selected.name).toBe('This draft');
    expect(s.steps[0].approvers[0]).toMatchObject({ userId: u.hugo.id, reason: 'Department head of Delivery' });
    expect(s.steps[0].dueAt && s.steps[0].escalations).toBeTruthy();
    const h = await ok('post', `/workspaces/${ws}/approval-rules/simulate`, { values: { department: [empty], priority: 'LOW' }, definition: r.definition });
    expect(h.warnings.map((w: any) => w.message).join()).toMatch(/Nobody can approve/);
    expect(await counts()).toEqual(before);
    expect((await as('emma', () => call('post', `/workspaces/${ws}/approval-rules/simulate`, {}))).status).toBe(403);
  });

  // ------------------------------------------------------------ access

  it('shows requests only to the people concerned', async () => {
    await rule('One', { levels: [L('l1', [M('mia')])] });
    const r = await submit(await task({ departmentId: finance }, 'owner'));
    for (const who of ['emma', 'mia', 'ada', 'owner', 'hugo']) expect([who, (await as(who, () => call('get', `/approvals/${r.id}`))).status]).toEqual([who, 200]);
    for (const who of ['evan', 'max']) expect([who, (await as(who, () => call('get', `/approvals/${r.id}`))).status]).toEqual([who, 404]);
    expect((await as('mia', () => ok('get', `/workspaces/${ws}/approvals`))).items).toHaveLength(1);
    expect((await as('hugo', () => ok('get', `/workspaces/${ws}/approvals`))).items).toHaveLength(0);
    expect((await as('evan', () => call('get', `/workspaces/${ws}/approvals?tab=ALL`))).status).toBe(403);
    expect((await as('evan', () => ok('get', `/workspaces/${ws}/approvals?tab=HISTORY`))).items).toHaveLength(0);
    expect((await as('emma', () => ok('get', `/workspaces/${ws}/approvals?tab=SUBMITTED_BY_ME&search=work&sort=-requestedAt`))).items).toHaveLength(1);
    expect((await as('evan', () => call('post', `/approvals/${r.id}/comments`, { content: 'hi' }))).status).toBe(404);
    expect((await as('evan', () => call('get', `/workspaces/${ws}/approval-audit`))).status).toBe(403);
    expect((await as('ada', () => ok('get', `/workspaces/${ws}/approval-audit`))).items.length).toBeGreaterThan(0);
    await settings({ showApprovers: false });
    expect((await as('emma', () => ok('get', `/approvals/${r.id}`))).levels[0].approvers).toEqual([]);
  });

  it('keeps workspaces apart', async () => {
    const id = await rule('One', { levels: [L('l1', [M('mia')])] });
    const tid = await task({}, 'owner');
    const r = await submit(tid);
    token = other.token;
    for (const [m, p, b] of [
      ['get', `/approvals/${r.id}`], ['post', `/approvals/${r.id}/decisions`, { decision: 'APPROVE' }], ['post', `/approvals/${r.id}/override`, { decision: 'APPROVE', reason: 'x' }], ['post', `/approvals/${r.id}/cancel`, { reason: 'x' }],
      ['get', `/approval-rules/${id}`], ['patch', `/approval-rules/${id}`, { name: 'x' }], ['post', `/approval-rules/${id}/publish`, {}], ['get', `/workspaces/${ws}/approvals`], ['get', `/workspaces/${ws}/approval-reports/summary`],
      ['get', `/tasks/${tid}/approval`], ['post', `/tasks/${tid}/approval/submit`, {}], ['get', `/workspaces/${ws}/org-chart`], ['get', `/departments/${dept}/structure`], ['put', `/departments/${dept}/structure`, { roles: { HEAD: [] } }],
    ] as Array<[Method, string, object?]>)
      expect([p, (await call(m, p, b)).status >= 403]).toEqual([p, true]);
    const mine = await ok('post', `/workspaces/${other.ws}/approval-rules`, { name: 'Theirs', definition: { levels: [L('l1', [M('mia')])] } });
    expect(await fail('post', `/approval-rules/${mine.id}/publish`, {})).toEqual([400, 'RULE_INVALID']);
    expect((await call('post', `/workspaces/${other.ws}/approvals`, { taskId: tid })).status).toBeGreaterThanOrEqual(400);
    expect((await row(r.id)).status).toBe('PENDING');
  });

  it('decides in bulk only where the rule allows it', async () => {
    const id = await rule('Bulk', { allowBulk: true, levels: [L('l1', [M('mia')])] });
    const a = await submit(await task({}, 'owner'));
    await ok('patch', `/approval-rules/${id}`, { definition: { allowBulk: false, levels: [L('l1', [M('mia')])] } });
    await ok('post', `/approval-rules/${id}/publish`, {});
    const b = await submit(await task({}, 'owner'));
    const list = (await as('mia', () => ok('get', `/workspaces/${ws}/approvals`))).items;
    expect(list.map((x: any) => x.bulkAllowed).sort()).toEqual([false, true]);
    const res = await as('mia', () => ok('post', `/workspaces/${ws}/approvals/bulk`, { requestIds: [a.id, b.id], action: 'APPROVE' }));
    expect(res.successful).toEqual([a.id]);
    expect(res.failed[0]).toMatchObject({ id: b.id, code: 'BULK_NOT_ALLOWED' });
    expect((await as('emma', () => call('post', `/workspaces/${ws}/approvals/bulk`, { requestIds: [b.id], action: 'APPROVE' }))).status).toBe(403);
  });

  it('asks a client through the client portal only when it is turned on', async () => {
    const draft = await ok('post', `/workspaces/${ws}/approval-rules`, { name: 'Client', definition: { levels: [L('l1', [P('EXTERNAL_CLIENT')], { fallback: [P('PROJECT_OWNER')] })] } });
    expect(await fail('post', `/approval-rules/${draft.id}/publish`, {})).toEqual([400, 'RULE_INVALID']);
    await settings({ allowExternalClient: true });
    await ok('post', `/approval-rules/${draft.id}/publish`, {});
    const guest = await prisma.user.create({ data: { displayName: 'Client person', accountType: 'EXTERNAL_CLIENT' } });
    const client = await prisma.client.create({ data: { workspaceId: ws, name: 'Acme', createdBy: u.owner.id, userId: guest.id } });
    await prisma.projectClient.create({ data: { workspaceId: ws, projectId: project, clientId: client.id, userId: guest.id, projectRole: 'CLIENT_APPROVER', status: 'ACTIVE', permissionsJson: '{}' } });
    const id = await task({}, 'mia');
    const r = await submit(id);
    const seat = (await row(r.id)).stages[0].approvers[0];
    expect(seat).toMatchObject({ userId: guest.id, isExternal: true });
    const ca = await prisma.clientApproval.findFirstOrThrow({ where: { approvalStageId: (await row(r.id)).stages[0].id } });
    await prisma.clientApproval.update({ where: { id: ca.id }, data: { status: 'APPROVED', reviewedByUserId: guest.id, reviewedAt: new Date() } });
    await outbox.recordEvent({ eventType: 'client.approval.decided', workspaceId: ws, actorId: guest.id, resourceType: 'client_approval', resourceId: ca.id, data: { approvalId: ca.id } });
    for (let i = 0; i < 20 && (await t(id)).status.category !== 'DONE'; i++) await new Promise((x) => setTimeout(x, 200));
    expect((await t(id)).status.category).toBe('DONE');
    // The guest is no member
    expect(await prisma.workspaceMembership.count({ where: { userId: guest.id } })).toBe(0);
  });

  it('makes drafts from templates', async () => {
    const list = await ok('get', `/workspaces/${ws}/approval-rules/templates`);
    expect(list).toHaveLength(15);
    const r = await ok('post', `/workspaces/${ws}/approval-rules`, { name: 'From template', templateKey: 'manager-head' });
    expect(r).toMatchObject({ status: 'DRAFT', isActive: false });
    expect(await prisma.approvalWorkflow.count({ where: { workspaceId: ws, isActive: true } })).toBe(0);
    const o = await ok('get', `/workspaces/${ws}/approval-rules/options`);
    expect(o.members.length).toBeGreaterThan(5);
  });

  it('reports what really happened', async () => {
    await rule('One', { levels: [L('Check', [M('mia')], { deadlineMinutes: 60 })] });
    const a = await submit(await task({ departmentId: dept }, 'owner'));
    await decide(a.id, 'mia');
    const b = await submit(await task({ departmentId: dept }, 'owner'));
    await decide(b.id, 'mia', 'REQUEST_CHANGES');
    await as('emma', () => ok('post', `/approvals/${b.id}/resubmit`, {}));
    const c = await submit(await task({ departmentId: finance }, 'owner'));
    await decide(c.id, 'mia', 'REJECT');
    const s = (await ok('get', `/workspaces/${ws}/approval-reports/summary`)).summary;
    expect(s).toMatchObject({ total: 3, pending: 1, approved: 1, rejected: 1, changesRequested: 0, averageAttempts: 1.33, slaCompliance: 100 });
    const who = (await ok('get', `/workspaces/${ws}/approval-reports/approvers`)).rows[0];
    expect(who).toMatchObject({ id: u.mia.id, pending: 1, decided: 3, approved: 1, rejected: 1, changes: 1 });
    expect((await ok('get', `/workspaces/${ws}/approval-reports/departments`)).rows.find((r: any) => r.id === dept)).toMatchObject({ total: 2 });
    for (const k of ['pending', 'history', 'projects', 'turnaround', 'overdue', 'rework', 'escalations']) expect((await call('get', `/workspaces/${ws}/approval-reports/${k}`)).status).toBe(200);
    expect((await as('emma', () => call('get', `/workspaces/${ws}/approval-reports/summary`))).status).toBe(403);
    expect((await as('mia', () => call('get', `/workspaces/${ws}/approval-reports/history/csv`))).status).toBe(403);
    const csv = await call('get', `/workspaces/${ws}/approval-reports/history/csv`);
    expect(csv.text.split('\r\n')).toHaveLength(5);
    const sum = await as('mia', () => ok('get', `/workspaces/${ws}/approval-dashboard`));
    expect(sum.metrics).toMatchObject({ awaitingMyApproval: 1, approvedToday: 1 });
  });

  it('takes earlier rules over', async () => {
    await prisma.taskApprovalRule.create({ data: { workspaceId: ws, name: 'Old rule', matchConditions: JSON.stringify({ priorities: ['HIGH'] }), approverConfig: JSON.stringify({ approverType: 'REPORTING_MANAGER' }) } });
    const rules = app.get((await import('../../src/modules/approvals/services/approval-rules.service')).ApprovalRulesService);
    await rules.convertLegacy();
    await rules.convertLegacy();
    const list = await ok('get', `/workspaces/${ws}/approval-rules`);
    expect(list.map((r: any) => [r.name, r.status])).toEqual([['Old rule', 'PUBLISHED']]);
    expect(await waiting((await submit(await task({ priority: 'HIGH' }, 'owner'))).id)).toEqual(['mia']);
    await prisma.taskApprovalRule.deleteMany({});
  });

  it('continues requests that were open before the upgrade', async () => {
    const id = await task({ requiresApproval: true }, 'owner');
    const old = (requestedAt: Date) => prisma.approvalRequest.create({ data: { workspaceId: ws, taskId: id, requestedById: u.emma.id, title: 'Old', status: 'PENDING', requestedAt } });
    const first = await old(new Date(Date.now() - 1000));
    const r = await old(new Date());
    const engine = app.get((await import('../../src/modules/approvals/services/approval-engine.service')).ApprovalEngineService);
    expect(await engine.adoptLegacy()).toBe(1);
    expect(await engine.adoptLegacy()).toBe(0);
    expect((await row(first.id)).status).toBe('CANCELLED');
    expect(await waiting(r.id)).toEqual(['mia']);
    await decide(r.id, 'mia');
    expect((await t(id)).status.category).toBe('DONE');
  });

  it('answers without server errors', () => expect(server).toEqual([]));
});
