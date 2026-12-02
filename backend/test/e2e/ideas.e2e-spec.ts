/** Ideas module over HTTP on a REAL PostgreSQL test database: visibility, board, review and conversion. */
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

describe('Ideas (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let conversion: any;
  let token: string;
  let owner: string;
  let ownerId: string;
  let ws: string;
  let eng: string;
  let sales: string;
  let project: string;
  const u: Record<string, { token: string; id: string }> = {};
  const server: string[] = [];

  const call = async (method: Method, p: string, body?: object): Promise<any> => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)
      [method](`/api/v1${p}`)
      .set('Authorization', `Bearer ${token}`);
    if (body) r = r.send(body);
    const res = await r;
    if (res.status >= 500)
      server.push(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    return res;
  };
  const ok = async (method: Method, p: string, body?: object): Promise<any> => {
    const res = await call(method, p, body);
    if (res.status >= 400)
      throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const fail = async (method: Method, p: string, body?: object) => {
    const res = await call(method, p, body);
    const text = JSON.stringify(res.body);
    return [res.status, text.match(/"code":"([A-Z_]+)"/)?.[1]];
  };
  const as = (who?: string) => (token = who ? u[who].token : owner);
  const ideas = (suffix = '') => `/workspaces/${ws}/ideas${suffix}`;
  const capture = (title: string, extra: object = {}) => ok('post', ideas(), { title, ...extra });
  const titles = async (query = '') =>
    (await ok('get', ideas(query))).items.map((i: any) => i.title).sort();
  const stage = async (kind: string) =>
    (await ok('get', ideas('/meta'))).stages.find((s: any) => s.kind === kind).id;
  const taskCount = (ideaId: string) =>
    prisma.task.count({ where: { sourceModule: 'IDEAS', sourceRecordId: ideaId } });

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
    const { IdeaConversionService } =
      await import('../../src/modules/ideas/services/idea-conversion.service');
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
    conversion = app.get(IdeaConversionService);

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
    const s = await login('+14155580001');
    token = owner = s.tokens.accessToken;
    ownerId = s.user.id;
    await ok('post', '/users/me/onboarding', {
      displayName: 'Olga Owner',
      workspaceName: 'Idea Co',
      workspaceType: 'BUSINESS',
    });
    ws = (await ok('get', '/me/context')).workspaces.find((w: any) => w.type !== 'PERSONAL').id;
    await prisma.workspaceSubscription.update({
      where: { workspaceId: ws },
      data: { overrides: JSON.stringify({ limits: { seats: null } }) },
    });
    const { EntitlementsService } =
      await import('../../src/modules/saas/core/entitlements.service');
    app.get(EntitlementsService).invalidate(ws);
    await ok('patch', `/workspaces/${ws}/settings`, {
      enabledModules: [
        'tasks',
        'projects',
        'ideas',
        'employees',
        'departments',
        'approvals',
        'reports',
        'activity',
        'calendar',
      ],
      acknowledgeDependencyWarnings: true,
    });
    eng = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Engineering', code: 'ENG' }))
      .id;
    sales = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Sales', code: 'SAL' })).id;
    project = (
      await ok('post', `/workspaces/${ws}/projects`, {
        name: 'Roadmap',
        identifierPrefix: 'RDM',
        visibility: 'PUBLIC',
      })
    ).id;

    let n = 2;
    for (const [key, accountType] of [
      ['alice', 'EMPLOYEE'],
      ['bob', 'EMPLOYEE'],
      ['mia', 'MANAGER'],
      ['max', 'MANAGER'],
      ['ada', 'ADMINISTRATOR'],
      ['vic', 'VIEWER'],
    ]) {
      const phoneNumber = `+1415558000${n++}`;
      await ok('post', `/workspaces/${ws}/people/accounts`, {
        accountType,
        fullName: `${key} person`,
        phoneNumber,
        activationMethod: 'DIRECT',
      });
      const session = await login(phoneNumber);
      u[key] = { token: session.tokens.accessToken, id: session.user.id };
    }
    await prisma.projectMember.create({
      data: { workspaceId: ws, projectId: project, userId: u.alice.id, addedBy: ownerId },
    });
    await prisma.departmentMember.createMany({
      data: [
        { departmentId: eng, userId: u.alice.id, addedBy: ownerId },
        { departmentId: eng, userId: u.mia.id, departmentRole: 'MANAGER', addedBy: ownerId },
        { departmentId: sales, userId: u.bob.id, addedBy: ownerId },
        { departmentId: sales, userId: u.max.id, departmentRole: 'MANAGER', addedBy: ownerId },
      ],
      skipDuplicates: true,
    });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  afterEach(() => {
    token = owner;
    expect(server.splice(0)).toEqual([]);
  });

  it('keeps private ideas to their creator and department ideas to their departments', async () => {
    as('alice');
    const secret = await capture('Private sketch');
    expect(secret.visibility).toBe('PRIVATE');
    await capture('Open floor idea', { visibility: 'WORKSPACE' });
    const team = await capture('Engineering only', {
      visibility: 'DEPARTMENTS',
      departmentIds: [eng],
    });
    expect(
      await fail('post', ideas(), {
        title: 'Foreign share',
        visibility: 'DEPARTMENTS',
        departmentIds: [sales],
      }),
    ).toEqual([403, 'IDEA_ACTION_DENIED']);
    expect(await titles()).toEqual(['Engineering only', 'Open floor idea', 'Private sketch']);

    as('bob');
    expect(await titles()).toEqual(['Open floor idea']);
    expect(await titles('?search=sketch')).toEqual([]);
    for (const id of [secret.id, team.id]) {
      for (const [method, suffix, body] of [
        ['get', '', undefined],
        ['patch', '', { title: 'x' }],
        ['post', '/vote', undefined],
        ['get', '/comments', undefined],
        ['get', '/activity', undefined],
        ['get', '/attachments', undefined],
        ['get', '/conversion/prefill', undefined],
      ] as Array<[Method, string, object | undefined]>) {
        expect((await call(method, ideas(`/${id}${suffix}`), body)).status).toBe(404);
      }
    }
    expect((await ok('get', `/search?workspaceId=${ws}&q=sketch`)).ideas).toEqual([]);

    as('mia');
    expect(await titles()).toEqual(['Engineering only', 'Open floor idea']);
    as('max');
    expect(await titles()).toEqual(['Open floor idea']);
    for (const who of ['ada', undefined]) {
      as(who);
      expect(await titles()).toEqual(['Engineering only', 'Open floor idea']);
      expect((await call('get', ideas(`/${secret.id}`))).status).toBe(404);
      expect((await ok('get', ideas('/stats'))).total).toBe(2);
    }
  });

  it('lets viewers read only, and refuses outsiders', async () => {
    as('vic');
    const [idea] = (await ok('get', ideas('?search=Open floor'))).items;
    expect(await fail('post', ideas(), { title: 'Nope' })).toEqual([403, 'IDEA_ACTION_DENIED']);
    expect((await call('post', ideas(`/${idea.id}/vote`))).status).toBe(403);
    expect((await call('post', ideas(`/${idea.id}/comments`), { body: 'hi' })).status).toBe(403);
    expect(
      (await call('get', `/workspaces/00000000-0000-0000-0000-000000000000/ideas`)).status,
    ).toBe(403);
  });

  it('counts one vote per person and keeps suggestions apart from comments', async () => {
    as('alice');
    const idea = await capture('Vote me', {
      visibility: 'WORKSPACE',
      tags: ['Growth', 'growth', 'ux'],
    });
    expect(idea.tags).toEqual(['Growth', 'ux']);
    as('bob');
    await Promise.all([
      call('post', ideas(`/${idea.id}/vote`)),
      call('post', ideas(`/${idea.id}/vote`)),
    ]);
    expect((await ok('post', ideas(`/${idea.id}/vote`))).voteCount).toBe(1);
    const comment = await ok('post', ideas(`/${idea.id}/comments`), {
      body: 'Looks good',
      mentionUserIds: [u.mia.id],
    });
    await ok('post', ideas(`/${idea.id}/comments`), { body: 'A reply', parentId: comment.id });
    const suggestion = await ok('post', ideas(`/${idea.id}/comments`), {
      body: 'Try a pilot',
      kind: 'SUGGESTION',
    });
    await ok('post', ideas(`/${idea.id}/reactions`), { targetId: comment.id, emoji: '👍' });
    expect(
      await fail('patch', ideas(`/${idea.id}/comments/${suggestion.id}`), {
        suggestionStatus: 'ACCEPTED',
      }),
    ).toEqual([403, 'IDEA_ACTION_DENIED']);
    as('alice');
    await ok('patch', ideas(`/${idea.id}/comments/${suggestion.id}`), {
      suggestionStatus: 'ACCEPTED',
    });
    const detail = await ok('get', ideas(`/${idea.id}`));
    expect([detail.voteCount, detail.commentCount, detail.suggestionCount, detail.voted]).toEqual([
      1,
      2,
      1,
      false,
    ]);
    const thread = await ok('get', ideas(`/${idea.id}/comments`));
    expect(thread.items).toHaveLength(1);
    expect(thread.items[0].replies).toHaveLength(1);
    expect(
      (await ok('get', ideas(`/${idea.id}/comments?kind=SUGGESTION`))).items[0].suggestionStatus,
    ).toBe('ACCEPTED');
    expect((await ok('get', ideas('?scope=trending'))).items[0].id).toBe(idea.id);
    const mention = await prisma.notification.count({
      where: { recipientUserId: u.mia.id, type: 'IDEA_MENTION' },
    });
    expect(mention).toBe(1);
    as('bob');
    expect((await ok('delete', ideas(`/${idea.id}/vote`))).voteCount).toBe(0);
  });

  it('serves idea files only through the idea', async () => {
    as('alice');
    const idea = await capture('With file');
    limiter.memoryStore.clear();
    const up = await request(app.getHttpServer())
      .post(`/api/v1${ideas(`/${idea.id}/attachments`)}`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('hello idea'), 'note.txt');
    expect(up.status).toBe(201);
    const assetId = up.body.data.id;
    expect((await ok('get', ideas(`/${idea.id}`))).attachmentCount).toBe(1);
    expect((await call('get', ideas(`/${idea.id}/attachments/${assetId}/download`))).status).toBe(
      200,
    );
    expect(await fail('get', `/files/assets/${assetId}/download`)).toEqual([
      403,
      'USE_IDEA_ATTACHMENTS',
    ]);
    as('bob');
    expect((await call('get', ideas(`/${idea.id}/attachments/${assetId}/download`))).status).toBe(
      404,
    );
    expect((await call('get', `/files/assets/${assetId}/presigned-url`)).status).toBe(403);
  });

  it('orders cards, enforces column limits and protects the board', async () => {
    const captured = await stage('CAPTURED');
    const discussion = await stage('DISCUSSION');
    as('alice');
    const a = await capture('Card A', { visibility: 'WORKSPACE' });
    const b = await capture('Card B', { visibility: 'WORKSPACE' });
    const c = await capture('Card C', { visibility: 'WORKSPACE' });
    const order = async () =>
      (await ok('get', ideas('/board?search=Card'))).stages
        .find((s: any) => s.id === captured)
        .items.map((i: any) => i.title);
    expect(await order()).toEqual(['Card C', 'Card B', 'Card A']);
    await ok('post', ideas(`/${a.id}/move`), {
      stageId: captured,
      afterIdeaId: c.id,
      beforeIdeaId: b.id,
    });
    expect(await order()).toEqual(['Card C', 'Card A', 'Card B']);
    expect(
      await fail('post', ideas(`/${a.id}/move`), { stageId: await stage('CONVERTED') }),
    ).toEqual([409, 'CONVERSION_REQUIRED']);
    expect(await fail('post', ideas('/stages'), { name: 'Pilot' })).toEqual([
      403,
      'IDEA_ACTION_DENIED',
    ]);
    as('bob');
    expect(await fail('post', ideas(`/${a.id}/move`), { stageId: discussion })).toEqual([
      403,
      'IDEA_ACTION_DENIED',
    ]);

    as();
    const added = await ok('post', ideas('/stages'), {
      name: 'Pilot',
      color: '#ff0000',
      wipLimit: 1,
    });
    const pilot = added.find((s: any) => s.name === 'Pilot');
    expect(added.map((s: any) => s.name).indexOf('Pilot')).toBe(5);
    await ok('post', ideas(`/${a.id}/move`), { stageId: pilot.id });
    expect(await fail('post', ideas(`/${b.id}/move`), { stageId: pilot.id })).toEqual([
      409,
      'WIP_LIMIT_REACHED',
    ]);
    expect(await fail('delete', ideas(`/stages/${captured}`))).toEqual([409, 'STAGE_PROTECTED']);
    await ok('delete', ideas(`/stages/${pilot.id}`));
    expect((await ok('get', ideas(`/${a.id}`))).stageId).toBe(await stage('PLANNED'));

    const bulk = await ok('post', ideas('/bulk'), { ideaIds: [a.id, b.id], action: 'ARCHIVE' });
    expect(bulk.succeeded).toBe(2);
    expect(await titles('?search=Card')).toEqual(['Card C']);
    expect(await titles('?scope=archived&search=Card')).toEqual(['Card A', 'Card B']);
    await ok('post', ideas(`/${a.id}/restore`));
    await ok('put', ideas('/preferences'), { preferences: { view: 'list' } });
    expect((await ok('get', ideas('/preferences'))).preferences.view).toBe('list');
  });

  it('does not let an idea pass review without the right reviewer', async () => {
    as('alice');
    const privateOne = await capture('Not yet shared');
    expect(await fail('post', ideas(`/${privateOne.id}/review/submit`), {})).toEqual([
      409,
      'SHARE_BEFORE_REVIEW',
    ]);
    const idea = await capture('Needs review', {
      visibility: 'DEPARTMENTS',
      departmentIds: [eng],
      requiresApproval: true,
    });
    expect(
      await fail('post', ideas(`/${idea.id}/move`), { stageId: await stage('APPROVED') }),
    ).toEqual([409, 'APPROVAL_REQUIRED']);
    expect(await fail('post', ideas(`/${idea.id}/convert`), { task: { title: 'x' } })).toEqual([
      409,
      'APPROVAL_REQUIRED',
    ]);
    await ok('post', ideas(`/${idea.id}/review/submit`), { note: 'Please look' });
    expect(
      await fail('post', ideas(`/${idea.id}/review/decision`), { decision: 'APPROVE' }),
    ).toEqual([403, 'IDEA_ACTION_DENIED']);
    expect(await fail('patch', ideas(`/${idea.id}`), { requiresApproval: false })).toEqual([
      403,
      'IDEA_ACTION_DENIED',
    ]);
    expect(
      await fail('put', ideas(`/${idea.id}/review/reviewer`), { reviewerId: u.max.id }),
    ).toEqual([400, 'OUTSIDE_IDEA_AUDIENCE']);
    expect(await fail('patch', ideas(`/${idea.id}`), { assigneeId: u.bob.id })).toEqual([
      400,
      'OUTSIDE_IDEA_AUDIENCE',
    ]);
    expect(
      await fail('put', ideas(`/${idea.id}/review/reviewer`), { reviewerId: u.alice.id }),
    ).toEqual([400, 'REVIEWER_NOT_ELIGIBLE']);
    const request_ = await prisma.approvalRequest.findFirstOrThrow({
      where: { entityId: idea.id },
    });
    expect(request_.title).not.toContain('Needs review');
    as();
    expect(
      await fail('post', `/approvals/${request_.id}/decision`, { decision: 'APPROVE' }),
    ).not.toEqual([200, undefined]);
    expect(JSON.stringify(await ok('get', `/workspaces/${ws}/approvals?tab=ALL`))).not.toContain(
      request_.id,
    );
    as('max'); // manages Sales, not Engineering
    expect(
      (await call('post', ideas(`/${idea.id}/review/decision`), { decision: 'APPROVE' })).status,
    ).toBe(404);
    as('mia');
    expect(
      await fail('post', ideas(`/${idea.id}/review/decision`), { decision: 'REQUEST_CHANGES' }),
    ).toEqual([400, 'REVIEW_COMMENT_REQUIRED']);
    await ok('post', ideas(`/${idea.id}/review/decision`), {
      decision: 'REQUEST_CHANGES',
      comment: 'Add costs',
    });
    as('alice');
    await ok('patch', ideas(`/${idea.id}`), { description: 'Costs: small' });
    await ok('post', ideas(`/${idea.id}/review/submit`), {});
    as('mia');
    await ok('post', ideas(`/${idea.id}/review/decision`), { decision: 'APPROVE', comment: 'Go' });
    expect(
      await fail('post', ideas(`/${idea.id}/review/decision`), {
        decision: 'REJECT',
        comment: 'late',
      }),
    ).toEqual([409, 'NOT_AWAITING_REVIEW']);
    const history = await ok('get', ideas(`/${idea.id}/review/history`));
    expect(history.map((h: any) => h.action).reverse()).toEqual([
      'REQUEST_CREATED',
      'DECISION_REQUEST_CHANGES',
      'RESUBMITTED',
      'DECISION_APPROVE',
    ]);
    expect((await ok('get', ideas(`/${idea.id}`))).stageId).toBe(await stage('APPROVED'));
    as('alice');
    await ok('patch', ideas(`/${idea.id}`), { title: 'Changed after approval' });
    expect((await ok('get', ideas(`/${idea.id}`))).reviewStatus).toBe('NONE');
    expect(await fail('post', ideas(`/${idea.id}/convert`), { task: { title: 'x' } })).toEqual([
      409,
      'APPROVAL_REQUIRED',
    ]);
  });

  it('converts an idea once, keeping its history and files', async () => {
    as('alice');
    const idea = await capture('Make me a task', {
      description: 'Details',
      priority: 'HIGH',
      tags: ['ship'],
      projectId: project,
      assigneeId: u.alice.id,
    });
    limiter.memoryStore.clear();
    await request(app.getHttpServer())
      .post(`/api/v1${ideas(`/${idea.id}/attachments`)}`)
      .set('Authorization', `Bearer ${token}`)
      .attach('file', Buffer.from('plan'), 'plan.txt');
    const prefill = await ok('get', ideas(`/${idea.id}/conversion/prefill`));
    expect([
      prefill.task.title,
      prefill.task.priority,
      prefill.task.projectId,
      prefill.requiresShareConfirmation,
    ]).toEqual(['Make me a task', 'HIGH', project, true]);
    expect(await fail('post', ideas(`/${idea.id}/convert`), { task: prefill.task })).toEqual([
      409,
      'CONFIRM_SHARE_REQUIRED',
    ]);
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        call('post', ideas(`/${idea.id}/convert`), { task: prefill.task, confirmShare: true }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await taskCount(idea.id)).toBe(1);
    const detail = await ok('get', ideas(`/${idea.id}`));
    expect([detail.conversionState, detail.linkedTask.title, detail.convertedBy.id]).toEqual([
      'SUCCEEDED',
      'Make me a task',
      u.alice.id,
    ]);
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: detail.linkedTaskId },
      include: { attachments: true, labels: true },
    });
    expect([task.attachments.length, task.labels.length, task.projectId]).toEqual([1, 1, project]);
    expect(
      await fail('post', ideas(`/${idea.id}/convert`), { task: prefill.task, confirmShare: true }),
    ).toEqual([409, 'IDEA_ALREADY_CONVERTED']);
    expect(await fail('delete', ideas(`/${idea.id}`))).toEqual([409, 'CONVERTED_IDEA_KEPT']);
    expect(
      await fail('post', ideas(`/${idea.id}/move`), { stageId: await stage('CAPTURED') }),
    ).toEqual([403, 'IDEA_ACTION_DENIED']);
    expect((await ok('get', ideas('/stats'))).converted).toBe(1);
  });

  it('runs scheduled conversions once, after approval or on time, and reports blocks', async () => {
    as('alice');
    const soon = await capture('Scheduled one', {
      visibility: 'WORKSPACE',
      conversion: { mode: 'AFTER_DAYS', afterDays: 2 },
    });
    expect(soon.conversionState).toBe('SCHEDULED');
    expect(
      await fail('put', ideas(`/${soon.id}/conversion`), {
        mode: 'AT_DATETIME',
        at: '2020-01-01T00:00:00Z',
      }),
    ).toEqual([400, 'SCHEDULE_IN_PAST']);
    await conversion.runDueConversions();
    expect(await taskCount(soon.id)).toBe(0);
    await conversion.runDueConversions(new Date(Date.now() + 1.5 * 86_400_000));
    expect(
      await prisma.notification.count({
        where: { resourceId: soon.id, type: 'IDEA_CONVERSION_REMINDER' },
      }),
    ).toBeGreaterThan(0);
    const later = new Date(Date.now() + 3 * 86_400_000);
    await prisma.workspaceIdea.update({
      where: { id: soon.id },
      data: { conversionScheduledAt: new Date(Date.now() - 1000) },
    });
    await Promise.all([conversion.runOne(soon.id, later), conversion.runOne(soon.id, later)]);
    await conversion.runDueConversions(later);
    expect(await taskCount(soon.id)).toBe(1);
    expect((await ok('get', ideas(`/${soon.id}`))).conversionState).toBe('SUCCEEDED');

    // A retry after a crash between task creation and linking reuses the task
    await prisma.workspaceIdea.update({
      where: { id: soon.id },
      data: {
        linkedTaskId: null,
        conversionState: 'PROCESSING',
        conversionClaimedAt: new Date(Date.now() - 3_600_000),
      },
    });
    await conversion.runDueConversions();
    expect(await taskCount(soon.id)).toBe(1);
    expect((await ok('get', ideas(`/${soon.id}`))).conversionState).toBe('SUCCEEDED');

    const gated = await capture('After approval', {
      visibility: 'WORKSPACE',
      conversion: { mode: 'AFTER_APPROVAL' },
    });
    expect([gated.conversionState, gated.requiresApproval]).toEqual(['WAITING_APPROVAL', true]);
    await ok('post', ideas(`/${gated.id}/review/submit`), {});
    as('ada');
    await ok('post', ideas(`/${gated.id}/review/decision`), { decision: 'APPROVE' });
    expect(await taskCount(gated.id)).toBe(1);

    as('alice');
    const blocked = await capture('Will be blocked', {
      visibility: 'WORKSPACE',
      conversion: { mode: 'AFTER_DAYS', afterDays: 1 },
    });
    await prisma.workspaceIdea.update({
      where: { id: blocked.id },
      data: { requiresApproval: true, conversionScheduledAt: new Date(Date.now() - 1000) },
    });
    await conversion.runDueConversions();
    let state = await ok('get', ideas(`/${blocked.id}`));
    expect([state.conversionState, state.conversionError.startsWith('APPROVAL_REQUIRED')]).toEqual([
      'BLOCKED',
      true,
    ]);
    expect(
      await prisma.notification.count({
        where: { resourceId: blocked.id, type: 'IDEA_CONVERSION_FAILED' },
      }),
    ).toBeGreaterThan(0);
    await ok('delete', ideas(`/${blocked.id}/conversion`));
    state = await ok('get', ideas(`/${blocked.id}`));
    expect([state.conversionState, await taskCount(blocked.id)]).toEqual(['CANCELLED', 0]);
  });
});
