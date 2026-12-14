/**
 * Task module over HTTP on a REAL PostgreSQL test database. Every route is exercised and any query that the
 * database layer rejects fails the suite, including ones the code swallows.
 */
import * as fs from 'fs';
import * as path from 'path';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const m = fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m);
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

describe('Tasks (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let token: string;
  let me: string;
  let ws: string;
  let project: string;
  const bad: string[] = [];
  const server: string[] = [];

  const call = async (method: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, body?: object): Promise<any> => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`).set('Authorization', `Bearer ${token}`);
    if (body) r = r.send(body);
    const res = await r;
    if (res.status >= 500) server.push(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    return res;
  };
  const ok = async (method: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, body?: object): Promise<any> => {
    const res = await call(method, p, body);
    if (res.status >= 400) throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const create = (title: string, extra: object = {}) => ok('post', `/workspaces/${ws}/tasks/unified`, { title, ...extra });
  const one = (r: any) => r.task || r.tasks?.[0] || r;

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    Object.assign(process.env, { NODE_ENV: 'test', DATABASE_URL: URL_, REDIS_HOST: '127.0.0.1', REDIS_PORT: '1', DEFAULT_TEST_OTP: '246810', ADMIN_PHONE_NUMBER: '', INTELLIX_ACCESS_TOKEN: '' });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { PrismaService } = await import('../../src/core/database/prisma.service');
    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage).useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: q, error: process.env.E2E_LOG ? console.error : q, warn: q }).compile();
    app = mod.createNestApplication();
    (app.get(PrismaService) as any).$use(async (p: any, next: any) => {
      try {
        return await next(p);
      } catch (e: any) {
        if (e.name === 'PrismaClientValidationError' || ['P2021', 'P2022', 'P2003'].includes(e.code)) {
          bad.push(`${p.model}.${p.action}: ${e.code || ''} ${String(e.message).match(/(Unknown [^\n]+|Argument [^\n]+|Invalid value[^\n]+|column[^\n]+|Foreign key[^\n]+)/)?.[0] || e.message.slice(-200)}`);
        }
        throw e;
      }
    });
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    limiter = app.get(RateLimiterService);
    const c = (await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: '+14155580001' })).body.data;
    const s = (await request(app.getHttpServer()).post('/api/v1/auth/verify-otp').send({ challengeId: c.challengeId, otp: '246810' })).body.data;
    token = s.tokens.accessToken;
    me = s.user.id;
    await ok('post', '/users/me/onboarding', { displayName: 'Tara Task', workspaceName: 'Task Co', workspaceType: 'BUSINESS' });
    ws = (await ok('get', '/me/context')).workspaces.find((w: any) => w.type !== 'PERSONAL').id;
    project = (await ok('post', `/workspaces/${ws}/projects`, { name: 'Apollo', identifierPrefix: 'APO' })).id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  afterEach(() => {
    const found = [...new Set([...server.splice(0), ...bad.splice(0)])];
    expect(found).toEqual([]);
  });

  it('opens the task form and the task hub', async () => {
    await ok('get', `/workspaces/${ws}/tasks/create-context`);
    for (const scope of ['ALL', 'MINE', 'DEPT']) await ok('post', '/tasks/query', { workspaceId: ws, scope, includeCounts: true, limit: 20 });
    for (const p of ['task-drafts', 'task-templates', 'task-statuses', 'labels', 'custom-fields', 'inbox', 'views', 'dashboard-summary', 'checklists/review-queue', 'time-entries', 'task-settings', 'task-settings/effective', 'task-table-preferences?scope=ALL', 'task-settings/approval-rules', 'task-settings/predefined-filters', 'task-settings/time-tracking-rules', 'task-settings/overrides', 'task-settings/audit-logs']) await call('get', `/workspaces/${ws}/${p}`);
  });

  it('creates simple, project, subtask, and fully configured tasks', async () => {
    const simple = one(await create('Simple'));
    expect(simple.id).toBeTruthy();
    const label = await ok('post', `/workspaces/${ws}/labels`, { name: 'Urgent', color: '#ff0000' });
    const full = one(await create('Full', {
      projectId: project, description: 'All options', priority: 'HIGH', assigneeIds: [me], watcherIds: [me], labelIds: [label.id],
      startDate: new Date().toISOString(), dueDate: new Date(Date.now() + 86400e3).toISOString(),
      checklists: [{ title: 'Steps', items: [{ title: 'One' }, { title: 'Two', isRequired: true }] }],
      subtasks: [{ title: 'Child' }], dependencies: [{ taskId: simple.id, direction: 'BLOCKED_BY' }],
      completionProofTypes: ['COMMENT'], completionProofType: 'COMMENT',
    }));
    const d = await ok('get', `/tasks/${full.id}`);
    expect(d.title).toBe('Full');
    expect(await prisma.taskDependency.count({ where: { workspaceId: ws } })).toBe(1);
    expect(await prisma.checklistItem.count()).toBe(2);
    expect(await prisma.task.count({ where: { workspaceId: ws, parentTaskId: full.id } })).toBe(1);
  });

  it('completes, reopens, and explains why a task cannot complete', async () => {
    const t = one(await create('Finish me'));
    await ok('get', `/tasks/${t.id}/completion-readiness`);
    await ok('post', `/tasks/${t.id}/complete`, {});
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id }, include: { status: true } })).status.category).toBe('DONE');
    await ok('post', `/tasks/${t.id}/reopen`, {});
    const g = one(await create('Gated', { checklists: [{ title: 'C', items: [{ title: 'Must', isRequired: true }] }] }));
    const r = await ok('get', `/tasks/${g.id}/completion-readiness`);
    expect(JSON.stringify(r)).toMatch(/checklist/i);
    const proof = one(await create('Proof', { requiresCompletionProof: true, completionProofTypes: ['COMMENT'], completionProofType: 'COMMENT' }));
    await call('post', `/tasks/${proof.id}/complete`, {});
    await ok('post', `/tasks/${proof.id}/completion-proof`, { notes: 'Done it', proofType: 'COMMENT' });
    await ok('get', `/tasks/${proof.id}/completion-proofs`);
    await ok('post', `/tasks/${proof.id}/complete`, {});
  });

  it('edits every part of a task', async () => {
    const t = one(await create('Edit me', { projectId: project }));
    const other = one(await create('Other'));
    const id = t.id;
    const statuses = await ok('get', `/workspaces/${ws}/task-statuses`);
    const list = Array.isArray(statuses) ? statuses : statuses.items;
    await ok('patch', `/tasks/${id}`, { title: 'Edited', description: 'x', priority: 'URGENT', dueDate: new Date(Date.now() + 2 * 86400e3).toISOString() });
    await ok('patch', `/tasks/${id}`, { statusId: list.find((s: any) => s.category === 'ACTIVE')?.id || list[1].id });
    await ok('post', `/tasks/${id}/assignees`, { userIds: [me] });
    await call('delete', `/tasks/${id}/assignees/${me}`);
    await ok('post', `/tasks/${id}/subtasks`, { title: 'Sub' });
    await ok('post', `/tasks/${id}/comments`, { content: 'Hello' });
    await ok('get', `/tasks/${id}/comments`);
    const cl = await ok('post', `/tasks/${id}/checklists`, { title: 'List' });
    const item = await ok('post', `/checklists/${cl.id}/items`, { title: 'Item' });
    await ok('patch', `/checklist-items/${item.id}`, { isCompleted: true });
    await ok('get', `/tasks/${id}/checklists`);
    await call('post', `/checklists/${cl.id}/duplicate`, {});
    await call('post', `/checklist-items/${item.id}/archive`, {});
    await call('post', `/checklist-items/${item.id}/restore`, {});
    await call('get', `/checklist-items/${item.id}/submissions`);
    await ok('post', `/tasks/${id}/dependencies`, { predecessorTaskId: other.id, dependencyType: 'BLOCKS' }).catch(() => undefined);
    await ok('get', `/tasks/${id}/dependencies`);
    await call('post', `/tasks/${id}/relationships`, { targetTaskId: other.id, relationshipType: 'RELATES_TO' });
    await ok('get', `/tasks/${id}/relationships`);
    await ok('post', `/tasks/${id}/watchers`, {}).catch(() => undefined);
    await ok('get', `/tasks/${id}/watchers`);
    await ok('put', `/tasks/${id}/reminders`, { reminders: [] }).catch(() => undefined);
    await ok('get', `/tasks/${id}/reminders`);
    await ok('get', `/tasks/${id}/reminders/logs`);
    await ok('get', `/tasks/${id}/recurrence`);
    await ok('put', `/tasks/${id}/recurrence`, { frequency: 'DAILY', interval: 1 }).catch(() => undefined);
    await call('post', `/tasks/${id}/recurrence/next`, {});
    await call('delete', `/tasks/${id}/recurrence`);
    await ok('get', `/tasks/${id}/custom-fields`);
    await ok('get', `/tasks/${id}/activity`);
    await ok('get', `/tasks/${id}/attachments`);
    await ok('post', `/tasks/${id}/attachments`, { originalFileName: 'a.txt', mimeType: 'text/plain', sizeBytes: 5, contentBase64: Buffer.from('hello').toString('base64') });
    await ok('get', `/tasks/${id}/time-entries`);
    await ok('post', '/time-tracking/start', { taskId: id }).catch(() => undefined);
    await ok('get', '/time-tracking/active');
    await ok('post', '/time-tracking/stop', {}).catch(() => undefined);
    await call('post', `/tasks/${id}/time-entries`, { durationSeconds: 600, startedAt: new Date(Date.now() - 600e3).toISOString(), endedAt: new Date().toISOString() });
    await ok('get', `/tasks/${id}/location/verifications`);
    await ok('post', `/tasks/${id}/duplicate`, {});
    await ok('post', `/tasks/${id}/archive`, {});
    await ok('post', `/tasks/${id}/restore`, {});
    await ok('delete', `/tasks/${id}`);
    await ok('post', `/tasks/${id}/trash/restore`, {});
  });

  it('answers every filter and sort', async () => {
    const st = (await prisma.taskStatus.findFirstOrThrow({ where: { workspaceId: ws } })).id;
    const lb = (await prisma.label.findFirstOrThrow({ where: { workspaceId: ws } })).id;
    const now = new Date().toISOString();
    const cases: object[] = [
      { search: 'full' }, { search: 'FULL TASK' }, { statusIds: [st] }, { statusCategory: 'DONE' }, { priorities: ['HIGH'] }, { taskTypes: ['TASK'] }, { assigneeIds: [me] },
      { assignedByIds: [me] }, { departmentIds: ['11111111-1111-4111-8111-111111111111'] }, { projectIds: [project] }, { projectId: project }, { labelIds: [lb] },
      { approvalStatuses: ['PENDING'] }, { approvalStatuses: ['NONE'] }, { checklistProgress: 'NONE' }, { checklistProgress: 'NOT_STARTED' }, { checklistProgress: 'IN_PROGRESS' }, { checklistProgress: 'COMPLETED' },
      { isRecurring: true }, { isRecurring: false }, { untilDone: true }, { untilDone: false }, { proofStatus: 'REQUIRED' }, { proofStatus: 'SUBMITTED' }, { proofStatus: 'MISSING' },
      { requiresLocationVerification: true }, { requiresLocationVerification: false }, { isArchived: true }, { dueAfter: now }, { dueBefore: now }, { createdAfter: now, createdBefore: now }, { completedAfter: now, completedBefore: now },
      ...['ALL', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'AWAITING_APPROVAL', 'REPEATING', 'BLOCKED', 'ON_HOLD', 'CHANGES_REQUESTED', 'CANCELLED', 'ARCHIVED'].map((statusFilter) => ({ statusFilter })),
      ...['ALL', 'ASSIGNED_TO_ME', 'ASSIGNED_BY_ME', 'CREATED_BY_ME', 'FOLLOWING'].map((mineMode) => ({ scope: 'MINE', mineMode })),
      ...['dueDate', 'createdAt', 'updatedAt', 'completedAt', 'priority', 'title', 'overdueFirst', 'NEWEST', 'OLDEST', 'DUE_DATE', 'PRIORITY', 'RECENTLY_UPDATED', 'RECENTLY_COMPLETED', 'ALPHABETICAL', 'OVERDUE_FIRST'].map((sortBy) => ({ sortBy })),
    ];
    const failed: string[] = [];
    for (const c of cases) {
      const r = await call('post', '/tasks/query', { workspaceId: ws, includeCounts: true, limit: 20, ...c });
      if (r.status !== 200 && r.status !== 201) failed.push(`${JSON.stringify(c)} -> ${r.status} ${r.body.error?.message} ${JSON.stringify(r.body.error?.details || '')}`);
    }
    expect(failed).toEqual([]);
    const items = (r: any) => (r.items || r.tasks || r.data || r) as any[];
    expect(items(await ok('post', '/tasks/query', { workspaceId: ws, search: 'full' })).map((t) => t.title)).toContain('Full');
    expect(items(await ok('post', '/tasks/query', { workspaceId: ws, priorities: ['HIGH'] })).every((t) => t.priority === 'HIGH')).toBe(true);
    for (const p of ['all', 'today', 'upcoming', 'overdue']) await call('get', `/me/tasks?filter=${p}&workspaceId=${ws}`);
    await ok('get', `/search?q=full&workspaceId=${ws}`).catch(() => undefined);
  });

  it('handles views, templates, drafts, bulk changes, settings, reports, and dashboards', async () => {
    const t = one(await create('Bulk'));
    await call('post', '/tasks/bulk', { workspaceId: ws, taskIds: [t.id], operation: 'UPDATE_PRIORITY', payload: { priority: 'LOW' } });
    await call('put', `/workspaces/${ws}/task-drafts`, { contextKey: 'default', draftData: { title: 'draft' }, payload: { title: 'draft' } });
    await call('get', `/workspaces/${ws}/task-drafts?contextKey=default`);
    await call('delete', `/workspaces/${ws}/task-drafts?contextKey=default`);
    await call('post', `/workspaces/${ws}/task-templates`, { name: 'T', templateData: { title: 'From template' } });
    await call('get', `/workspaces/${ws}/task-templates`);
    await call('post', `/workspaces/${ws}/views`, { name: 'V', viewType: 'LIST', filters: {} });
    await call('get', `/workspaces/${ws}/views`);
    for (const p of [`/workspaces/${ws}/dashboard-context`, `/workspaces/${ws}/dashboard-stats`, `/workspaces/${ws}/dashboard`, `/workspaces/${ws}/approvals`, `/workspaces/${ws}/approvals/dashboard`, `/workspaces/${ws}/activity`, `/workspaces/${ws}/workload`, `/workspaces/${ws}/reports`, `/workspaces/${ws}/analytics/overview`, `/workspaces/${ws}/ideas`, `/workspaces/${ws}/departments`, `/workspaces/${ws}/members`, `/projects/${project}`, `/projects/${project}/task-lists`, `/projects/${project}/tasks`, `/projects/${project}/files`, `/projects/${project}/activity`]) await call('get', p);
  });

  it('adds people by number alone, without an invitation, and lets them sign in and work at once', async () => {
    const presets = await ok('get', `/workspaces/${ws}/people/presets`);
    expect(presets.some((p: any) => p.type === 'EMPLOYEE')).toBe(true);
    const before = await prisma.messageDelivery.count();
    expect((await call('post', `/workspaces/${ws}/people/accounts`, { accountType: 'EMPLOYEE', fullName: 'No Number', email: 'x@example.com', activationMethod: 'DIRECT' })).body.error.code).toBe('PHONE_REQUIRED');
    const r = await ok('post', `/workspaces/${ws}/people/accounts`, { accountType: 'EMPLOYEE', fullName: 'Dev Direct', phoneNumber: '+14155580002', projectIds: [project], activationMethod: 'DIRECT' });
    expect(r).toMatchObject({ outcome: 'ADDED', activationUrl: null, delivery: null });
    const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: r.memberId }, include: { user: true, employee: true } });
    expect([m.status, m.user.status, m.user.phoneNumber, m.user.phoneVerifiedAt, m.employee?.status]).toEqual(['ACTIVE', 'ACTIVE', '+14155580002', null, 'ACTIVE']);
    expect(await prisma.projectMember.count({ where: { userId: m.userId, projectId: project } })).toBe(1);
    expect(await prisma.messageDelivery.count()).toBe(before);
    const members = await ok('get', `/workspaces/${ws}/members?status=ACTIVE`);
    expect(members.some((x: any) => x.userId === m.userId)).toBe(true);
    const t = one(await create('For Dev', { assigneeIds: [m.userId] }));
    // first sign-in with the number proves it
    limiter.memoryStore.clear();
    const http = () => request(app.getHttpServer());
    const c = (await http().post('/api/v1/auth/send-otp').send({ phoneNumber: '+14155580002' })).body.data;
    expect((await http().post('/api/v1/auth/verify-otp').send({ challengeId: c.challengeId, otp: '000000' })).status).toBe(400);
    const s = (await http().post('/api/v1/auth/verify-otp').send({ challengeId: c.challengeId, otp: '246810' })).body.data;
    expect(s.user.id).toBe(m.userId);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: m.userId } })).phoneVerifiedAt).not.toBeNull();
    const as = token;
    token = s.tokens.accessToken;
    const ctx = await ok('get', '/me/context');
    expect(ctx.workspaces.some((w: any) => w.id === ws)).toBe(true);
    expect((await ok('get', `/tasks/${t.id}`)).title).toBe('For Dev');
    expect((await call('post', `/workspaces/${ws}/people/accounts`, { accountType: 'ADMINISTRATOR', fullName: 'Escalate', phoneNumber: '+14155580009', activationMethod: 'DIRECT' })).status).toBe(403);
    token = as;
    expect((await call('post', `/workspaces/${ws}/people/accounts`, { accountType: 'EMPLOYEE', fullName: 'Again', phoneNumber: '+14155580002', activationMethod: 'DIRECT' })).body.error.code).toBe('ALREADY_MEMBER');
  });

  it('invites existing accounts for consent (P0-2) and adds waiting people directly', async () => {
    const http = () => request(app.getHttpServer());
    limiter.memoryStore.clear();
    const c = (await http().post('/api/v1/auth/send-otp').send({ phoneNumber: '+14155580003' })).body.data;
    const s = (await http().post('/api/v1/auth/verify-otp').send({ challengeId: c.challengeId, otp: '246810' })).body.data;
    // "Add now" for someone who already has an account never joins them without their consent
    const r = await ok('post', `/workspaces/${ws}/people/accounts`, { accountType: 'MANAGER', fullName: 'Exi Sting', phoneNumber: '+14155580003', activationMethod: 'DIRECT' });
    expect(r.outcome).toBe('EXISTING_USER_INVITED');
    expect(r.memberId).toBeNull();
    expect(await prisma.workspaceMembership.count({ where: { workspaceId: ws, userId: s.user.id } })).toBe(0);
    const inv = await prisma.invitation.findFirstOrThrow({
      where: { workspaceId: ws, recipientPhoneNumber: '+14155580003', status: { in: ['PENDING', 'SENT', 'DELIVERED'] } },
    });
    // The person accepts themselves
    const { InvitationsService } = await import('../../src/modules/invitations/services/invitations.service');
    const accepted = await app.get(InvitationsService).acceptInvitation(s.user.id, '+14155580003', inv.id);
    const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: accepted.membershipId } });
    expect([m.userId, m.status]).toEqual([s.user.id, 'ACTIVE']);
    expect(await prisma.user.count({ where: { phoneNumber: '+14155580003' } })).toBe(1);
    const w = await ok('post', `/workspaces/${ws}/people/accounts`, { accountType: 'EMPLOYEE', fullName: 'Wait Ing', phoneNumber: '+14155580004', activationMethod: 'LINK' });
    expect((await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: w.memberId } })).status).toBe('INVITED');
    await ok('post', `/workspaces/${ws}/people/accounts/${w.memberId}/activate`);
    expect((await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: w.memberId }, include: { user: true } }))).toMatchObject({ status: 'ACTIVE', user: { status: 'ACTIVE', phoneNumber: '+14155580004' } });
    const g = await ok('post', `/workspaces/${ws}/people/accounts`, { accountType: 'GUEST', fullName: 'Gus Guest', phoneNumber: '+14155580005', projectIds: [project], activationMethod: 'DIRECT' });
    expect((await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: g.memberId } })).memberType).toBe('GUEST');
  });

  it('creates no account from an email until a mobile number is verified', async () => {
    const { AuthService } = await import('../../src/modules/auth/services/auth.service');
    const svc = app.get(AuthService) as any;
    expect(await svc.registrationRequired({ email: 'new@example.com' }, 'EMAIL_OTP')).toMatchObject({ registrationRequired: true, nextStep: 'VERIFY_PHONE_OTP' });
    await expect(svc.resolveProvenContact('EMAIL', 'new2@example.com', { displayName: 'N' }, { ipAddress: '1', userAgent: 'x' })).rejects.toMatchObject({ response: { code: 'PHONE_REGISTRATION_ONLY' } });
    expect(await prisma.user.count({ where: { email: { contains: 'new' } } })).toBe(0);
  });
});
