/** Custom fields and default due time over HTTP on a REAL PostgreSQL test database. */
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

describe('Custom fields and default due time (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let token: string;
  let owner: string;
  let ws: string;
  let ws2: string;
  let other: { token: string; ws: string; department: string; project: string };
  let support: string;
  let sales: string;
  let alpha: string;
  let beta: string;
  let statusBy: Record<string, string>;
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
    return [res.status, res.body?.error?.code];
  };
  const as = (who?: string) => (token = who ? u[who].token : owner);
  const field = (body: any, w = ws) =>
    ok('post', `/workspaces/${w}/custom-fields`, { fieldType: 'TEXT', ...body });
  const create = (body: any, w = ws) =>
    call('post', `/workspaces/${w}/tasks/unified`, { title: 'Task', ...body });
  const make = async (body: any = {}, w = ws) => {
    const r = await create(body, w);
    if (r.status >= 400) throw new Error(JSON.stringify(r.body));
    return r.body.data.primaryTask;
  };
  const issues = (r: any) => [r.status, r.body?.error?.code];
  const valuesOf = async (taskId: string) =>
    Object.fromEntries(
      (await prisma.taskCustomFieldValue.findMany({ where: { taskId } })).map((v) => [
        v.customFieldId,
        v.value,
      ]),
    );
  const due = async (taskId: string) =>
    (await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).dueDate?.toISOString() ?? null;
  const wipe = async () => {
    await prisma.task.deleteMany({});
    await prisma.customField.deleteMany({});
  };
  const dueSettings = (p = '', w = ws) => `/workspaces/${w}/task-settings/due-time${p}`;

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
    const rival = await company('+14155580001', 'Rival Co');
    other = {
      token,
      ws: rival.id,
      department: (await ok('post', `/workspaces/${rival.id}/departments`, { name: 'Secret', code: 'SEC' })).id,
      project: (await ok('post', `/workspaces/${rival.id}/projects`, { name: 'Hidden', identifierPrefix: 'HID', visibility: 'PUBLIC' })).id,
    };
    const mine = await company('+14155590001', 'Field Co');
    owner = token;
    ws = mine.id;
    u.owner = { token: owner, id: mine.user };
    await prisma.workspace.update({ where: { id: ws }, data: { timezone: 'Asia/Kolkata' } });
    const dept = async (name: string, code: string) =>
      (await ok('post', `/workspaces/${ws}/departments`, { name, code })).id;
    support = await dept('Support Team', 'SUP');
    sales = await dept('Sales', 'SAL');
    const proj = async (name: string, identifierPrefix: string) =>
      (await ok('post', `/workspaces/${ws}/projects`, { name, identifierPrefix, visibility: 'PUBLIC' })).id;
    alpha = await proj('Alpha', 'ALP');
    beta = await proj('Beta', 'BET');
    let n = 2;
    for (const [key, accountType] of [
      ['emma', 'EMPLOYEE'],
      ['mia', 'MANAGER'],
      ['ada', 'ADMINISTRATOR'],
      ['vic', 'VIEWER'],
    ]) {
      const phoneNumber = `+1415559000${n++}`;
      await ok('post', `/workspaces/${ws}/people/accounts`, {
        accountType,
        fullName: `${key} person`,
        phoneNumber,
        activationMethod: 'DIRECT',
      });
      const session = await login(phoneNumber);
      u[key] = { token: session.tokens.accessToken, id: session.user.id };
    }
    await prisma.department.update({ where: { id: support }, data: { managerId: u.mia.id } });
    await prisma.projectMember.createMany({
      data: [alpha, beta].flatMap((projectId) =>
        ['emma', 'mia', 'ada'].map((k) => ({ workspaceId: ws, projectId, userId: u[k].id, role: 'MEMBER' })),
      ),
      skipDuplicates: true,
    });
    const st = await prisma.taskStatus.findMany({ where: { workspaceId: ws } });
    statusBy = Object.fromEntries(st.map((s) => [s.category, s.id]));
    as();
    const second = await prisma.workspace.findFirst({ where: { ownerId: mine.user, type: 'PERSONAL' } });
    ws2 = second!.id;
  }, 120_000);

  beforeEach(async () => {
    as();
    await wipe();
    await prisma.userWorkspaceState.updateMany({ data: { defaultDueTimeOverride: null } });
    await ok('put', dueSettings('/workspace'), { time: '19:00', allowPersonal: true });
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  it('has no server errors at the end of any request', () => expect(server).toEqual([]));

  // ---------------------------------------------------------------- Definitions

  it('lets an administrator create a workspace-wide field, and everybody fill it in', async () => {
    as('ada');
    const f = await field({ name: 'Customer reference', placeholder: 'CRM-0000', description: 'From the CRM' });
    expect(f).toMatchObject({ scopeType: 'WORKSPACE', isRequired: false, placeholder: 'CRM-0000' });
    as('emma');
    const t = await make({ customFieldValues: [{ customFieldId: f.id, value: ' CRM-77 ' }] });
    expect(await valuesOf(t.id)).toEqual({ [f.id]: 'CRM-77' });
    const form = await ok('get', `/tasks/${t.id}/custom-field-form`);
    expect(form.fields).toMatchObject([{ id: f.id, value: 'CRM-77', display: 'CRM-77', canEdit: true }]);
    expect((await ok('get', `/tasks/${t.id}`)).customValues).toMatchObject([{ value: 'CRM-77' }]);
  });

  it('keeps management to people who may manage fields', async () => {
    const f = await field({ name: 'Budget' });
    for (const who of ['emma', 'vic', 'mia']) {
      as(who);
      expect((await create({ title: 'x' })).status).toBeLessThan(500);
      expect((await call('post', `/workspaces/${ws}/custom-fields`, { name: `By ${who}`, fieldType: 'TEXT' })).status).toBe(403);
      expect((await call('patch', `/custom-fields/${f.id}`, { name: 'Hacked' })).status).toBe(403);
      expect((await call('post', `/custom-fields/${f.id}/archive`)).status).toBe(403);
      expect((await call('post', `/custom-fields/${f.id}/duplicate`)).status).toBe(403);
      expect((await call('delete', `/custom-fields/${f.id}`)).status).toBe(403);
      expect((await call('put', `/workspaces/${ws}/custom-fields/order`, { fieldIds: [f.id] })).status).toBe(403);
      const c = await ok('get', `/workspaces/${ws}/custom-fields/context`);
      expect([c.canCreate, c.canUpdate, c.canArchive, c.canRestore]).toEqual([false, false, false, false]);
    }
    // A lead who was given the permission for their department, and nothing more
    as();
    const m = await prisma.workspaceMembership.findFirstOrThrow({ where: { workspaceId: ws, userId: u.mia.id } });
    for (const key of ['custom_field.create', 'custom_field.update', 'custom_field.archive']) {
      const p = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.memberPermissionOverride.create({
        data: { workspaceId: ws, membershipId: m.id, permissionId: p.id, effect: 'ALLOW', scope: 'DEPARTMENT', grantedBy: u.owner.id },
      });
    }
    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    (app.get(AuthorizationService) as any).matrixCache.clear();
    as('mia');
    const own = await field({ name: 'Support tier', scopeType: 'DEPARTMENT', scopeIds: [support] });
    await ok('patch', `/custom-fields/${own.id}`, { description: 'ok' });
    expect((await call('post', `/workspaces/${ws}/custom-fields`, { name: 'Wide', fieldType: 'TEXT' })).status).toBe(403);
    expect((await call('post', `/workspaces/${ws}/custom-fields`, { name: 'Sales one', fieldType: 'TEXT', scopeType: 'DEPARTMENT', scopeIds: [sales] })).status).toBe(403);
    expect((await call('patch', `/custom-fields/${own.id}`, { scopeType: 'WORKSPACE' })).status).toBe(403);
    expect((await call('patch', `/custom-fields/${f.id}`, { name: 'Mine' })).status).toBe(403);
    expect((await ok('get', `/workspaces/${ws}/custom-fields/context`)).onlyDepartmentIds).toEqual([support]);
    await prisma.memberPermissionOverride.deleteMany({ where: { membershipId: m.id } });
    (app.get(AuthorizationService) as any).matrixCache.clear();
  });

  it('isolates workspaces: fields, scopes, options, members and values', async () => {
    const f = await field({ name: 'Mine', fieldType: 'USER' });
    expect(await fail('post', `/workspaces/${ws}/custom-fields`, { name: 'A', fieldType: 'TEXT', scopeType: 'DEPARTMENT', scopeIds: [other.department] })).toEqual([400, 'INVALID_SCOPE']);
    expect(await fail('post', `/workspaces/${ws}/custom-fields`, { name: 'A', fieldType: 'TEXT', scopeType: 'PROJECT', scopeIds: [other.project] })).toEqual([400, 'INVALID_SCOPE']);
    const t = await make();
    expect(await fail('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: (await prisma.workspace.findUniqueOrThrow({ where: { id: other.ws } })).ownerId }] })).toEqual([400, 'INVALID_MEMBER']);
    token = other.token;
    expect((await call('get', `/workspaces/${ws}/custom-fields`)).status).toBe(403);
    expect((await call('get', `/workspaces/${ws}/custom-fields/applicable`)).status).toBe(403);
    for (const [m, p] of [['patch', ''], ['delete', ''], ['post', '/archive'], ['post', '/restore'], ['post', '/duplicate']] as Array<[Method, string]>)
      expect((await call(m, `/custom-fields/${f.id}${p}`, m === 'patch' ? { name: 'X' } : undefined)).status).toBe(404);
    expect((await call('get', `/tasks/${t.id}/custom-field-form`)).status).toBe(404);
    expect((await call('put', `/tasks/${t.id}/custom-fields`, { values: [] })).status).toBe(404);
    // A field of another workspace is unknown, not merely refused
    const foreign = await create({ customFieldValues: [{ customFieldId: f.id, value: 'x' }] }, other.ws);
    expect(issues(foreign)).toEqual([400, 'INVALID_CUSTOM_FIELD']);
    expect((await call('get', dueSettings())).status).toBe(403);
    expect((await call('put', dueSettings('/workspace'), { time: '08:00' })).status).toBe(403);
    expect((await call('put', dueSettings('/personal'), { time: '08:00' })).status).toBe(403);
  });

  it('shows department and project fields only on matching tasks, and keeps answers when a task moves', async () => {
    const dep = await field({ name: 'Ticket channel', scopeType: 'DEPARTMENT', scopeIds: [support] });
    const pro = await field({ name: 'Sprint', scopeType: 'PROJECT', scopeIds: [alpha, alpha] });
    const all = await field({ name: 'Everywhere' });
    expect(await fail('post', `/workspaces/${ws}/custom-fields`, { name: 'None', fieldType: 'TEXT', scopeType: 'PROJECT', scopeIds: [] })).toEqual([400, 'SCOPE_REQUIRED']);
    const names = async (q: string) =>
      (await ok('get', `/workspaces/${ws}/custom-fields/applicable?${q}`)).fields.map((f: any) => f.name);
    expect(await names('')).toEqual(['Everywhere']);
    expect(await names(`departmentIds=${sales}`)).toEqual(['Everywhere']);
    // The second department counts as well, and nothing is listed twice
    expect(await names(`departmentIds=${sales},${support}&projectId=${alpha}`)).toEqual(['Ticket channel', 'Sprint', 'Everywhere']);
    expect(await names(`projectId=${beta}`)).toEqual(['Everywhere']);

    expect(issues(await create({ departmentId: sales, customFieldValues: [{ customFieldId: dep.id, value: 'Email' }] }))).toEqual([400, 'CUSTOM_FIELD_NOT_APPLICABLE']);
    const t = await make({
      projectId: alpha,
      departmentIds: [sales, support],
      customFieldValues: [{ customFieldId: dep.id, value: 'Email' }, { customFieldId: pro.id, value: 'S-9' }, { customFieldId: all.id, value: 'A' }],
    });
    await ok('patch', `/tasks/${t.id}`, { projectId: beta, departmentIds: [sales] });
    const moved = await ok('get', `/tasks/${t.id}/custom-field-form`);
    expect(moved.fields.map((f: any) => f.name)).toEqual(['Everywhere']);
    expect(moved.history.map((h: any) => [h.name, h.display, h.reason])).toEqual([
      ['Ticket channel', 'Email', 'OUT_OF_SCOPE'],
      ['Sprint', 'S-9', 'OUT_OF_SCOPE'],
    ]);
    expect(await fail('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: pro.id, value: 'S-10' }] })).toEqual([400, 'CUSTOM_FIELD_NOT_APPLICABLE']);
    await ok('patch', `/tasks/${t.id}`, { projectId: alpha });
    expect((await ok('get', `/tasks/${t.id}/custom-field-form`)).fields.find((f: any) => f.id === pro.id).value).toBe('S-9');
  });

  it('checks every type on the server and stores typed values', async () => {
    const tag = (label: string, key: string) => ({ label, key, color: '#16a34a' });
    const defs: Array<[string, any, Array<[string, string]>, string[]]> = [
      ['TEXT', { config: { minLength: 2, maxLength: 5 } }, [['abc', 'abc']], ['a', 'abcdef']],
      ['TEXT', { config: { format: 'MASK', mask: 'AA-999' } }, [['xy-123', 'xy-123']], ['xyz-12', 'x1-123']],
      ['LONG_TEXT', {}, [['line\nline', 'line\nline']], []],
      ['NUMBER', { config: { min: 0, max: 10, precision: 1 } }, [['0', '0'], ['007.50', '7.5'], ['10', '10']], ['-1', '11', '1.25', '1e3', 'abc', 'NaN']],
      ['CURRENCY', { config: { currency: 'INR', min: 1 } }, [['1250.50', '1250.5']], ['0', '1.005']],
      ['PERCENTAGE', {}, [['100', '100'], ['0', '0']], ['101', '-1']],
      ['CHECKBOX', {}, [['false', 'false'], ['Yes', 'true']], ['maybe']],
      ['SINGLE_SELECT', { options: [tag('Regular', 'reg'), tag('VIP', 'vip')] }, [['vip', 'vip']], ['VVIP']],
      ['MULTI_SELECT', { options: [tag('One', 'one'), tag('Two', 'two')] }, [['["two","one","two"]', '["one","two"]'], ['["one"]', '["one"]']], ['["three"]']],
      ['DATE', { config: { minDate: '2026-01-01', maxDate: '2026-12-31' } }, [['2026-02-28', '2026-02-28']], ['2026-02-30', '2025-12-31', 'tomorrow']],
      ['DATETIME', {}, [['2026-12-15T19:00', '2026-12-15T13:30:00.000Z'], ['2026-12-15T19:00:00Z', '2026-12-15T19:00:00.000Z']], ['2026-13-01T10:00', '2026-12-15T25:00']],
      ['URL', {}, [['https://example.com/a?b=1', 'https://example.com/a?b=1']], ['example.com', 'javascript:alert(1)', 'http://']],
      ['EMAIL', {}, [['a.b@example.co', 'a.b@example.co']], ['a@b', '@example.com', 'a b@example.com']],
      ['PHONE', {}, [['+91 98765 43210', '+91 98765 43210']], ['12', 'call me']],
      ['USER', {}, [[u.emma.id, u.emma.id]], ['nobody', 'emma person']],
    ];
    let i = 0;
    for (const [fieldType, extra, good, bad] of defs) {
      const f = await field({ name: `F${i++} ${fieldType}`, fieldType, ...extra });
      const t = await make();
      for (const [raw, stored] of good) {
        await ok('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: raw }] });
        expect([fieldType, (await valuesOf(t.id))[f.id]]).toEqual([fieldType, stored]);
      }
      const before = await valuesOf(t.id);
      for (const raw of bad) {
        const r = await call('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: raw }] });
        expect([fieldType, raw, r.status]).toEqual([fieldType, raw, 400]);
        expect(r.body.error.fieldIssues[0]).toMatchObject({ customFieldId: f.id, name: f.name });
        expect((await create({ customFieldValues: [{ customFieldId: f.id, value: raw }] })).status).toBe(400);
      }
      expect(await valuesOf(t.id)).toEqual(before);
    }
    const row = await prisma.taskCustomFieldValue.findFirstOrThrow({ where: { customField: { fieldType: 'DATETIME' } } });
    expect(row.dateValue?.toISOString()).toBe('2026-12-15T19:00:00.000Z');
    expect((await prisma.taskCustomFieldValue.findFirstOrThrow({ where: { customField: { fieldType: 'CURRENCY' } } })).numberValue?.toString()).toBe('1250.5');
    expect(await fail('post', `/workspaces/${ws}/custom-fields`, { name: 'Bad', fieldType: 'NUMBER', config: { min: 5, max: 1 } })).toEqual([400, 'INVALID_FIELD_CONFIGURATION']);
    expect(await fail('post', `/workspaces/${ws}/custom-fields`, { name: 'Bad', fieldType: 'SINGLE_SELECT', options: [{ label: 'A' }, { label: 'a ' }] })).toEqual([400, 'DUPLICATE_OPTION']);
    expect(await fail('post', `/workspaces/${ws}/custom-fields`, { name: 'Bad', fieldType: 'SINGLE_SELECT' })).toEqual([400, 'OPTIONS_REQUIRED']);
    expect(await fail('post', `/workspaces/${ws}/custom-fields`, { name: 'Bad', fieldType: 'NUMBER', defaultValue: 'x' })).toEqual([400, 'INVALID_DEFAULT_VALUE']);
    expect(await fail('post', `/workspaces/${ws}/custom-fields`, { name: 'f0 text', fieldType: 'TEXT' })).toEqual([409, 'FIELD_NAME_EXISTS']);
  });

  it('cannot be bypassed: required fields on every way to create a task', async () => {
    const f = await field({ name: 'Customer type', isRequired: true });
    const n = await field({ name: 'Cost', fieldType: 'NUMBER', isRequired: true });
    const answered = [{ customFieldId: f.id, value: 'VIP' }, { customFieldId: n.id, value: '0' }];
    const r = await create({});
    expect(r.status).toBe(400);
    expect(r.body.error.fieldIssues.map((x: any) => [x.name, x.code])).toEqual([
      ['Customer type', 'CUSTOM_FIELD_REQUIRED'],
      ['Cost', 'CUSTOM_FIELD_REQUIRED'],
    ]);
    expect(issues(await create({ customFieldValues: [answered[0], { customFieldId: n.id, value: '  ' }] }))).toEqual([400, 'CUSTOM_FIELD_REQUIRED']);
    expect((await call('post', `/projects/${alpha}/tasks`, { title: 'x' })).status).toBe(400);
    const list = await prisma.taskList.findFirstOrThrow({ where: { workspaceId: ws } });
    expect((await call('post', `/task-lists/${list.id}/tasks`, { title: 'x' })).status).toBe(400);
    expect(await prisma.task.count()).toBe(0);
    // Zero is an answer
    const t = await make({ customFieldValues: answered });
    expect((await valuesOf(t.id))[n.id]).toBe('0');
    // A required answer cannot be cleared, by any route
    expect(await fail('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: '' }] })).toEqual([400, 'CUSTOM_FIELD_REQUIRED']);
    expect(await fail('delete', `/tasks/${t.id}/custom-fields/${f.id}/value`)).toEqual([400, 'CUSTOM_FIELD_REQUIRED']);
    expect(await fail('patch', `/tasks/${t.id}`, { title: 'New', customFieldValues: [{ customFieldId: f.id, value: '' }] })).toEqual([400, 'CUSTOM_FIELD_REQUIRED']);
    expect((await ok('get', `/tasks/${t.id}`)).title).toBe('Task');
    // Saved together or not at all
    expect((await call('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: 'Regular' }, { customFieldId: n.id, value: 'x' }] })).status).toBe(400);
    expect((await valuesOf(t.id))[f.id]).toBe('VIP');
  });

  it('tells an answered checkbox from one that must be ticked', async () => {
    const answer = await field({ name: 'Insured?', fieldType: 'CHECKBOX', isRequired: true, config: { requiredRule: 'ANSWER' } });
    const tick = await field({ name: 'Terms accepted', fieldType: 'CHECKBOX', isRequired: true, config: { requiredRule: 'CHECKED' } });
    const go = (a: string | null, b: string | null) =>
      create({
        customFieldValues: [
          ...(a === null ? [] : [{ customFieldId: answer.id, value: a }]),
          ...(b === null ? [] : [{ customFieldId: tick.id, value: b }]),
        ],
      });
    expect((await go('false', 'true')).status).toBe(201);
    expect((await go(null, 'true')).status).toBe(400);
    expect((await go('false', 'false')).body.error.message).toBe('"Terms accepted" must be ticked.');
  });

  it('does not force older tasks to answer a field that becomes required, or block other edits', async () => {
    const f = await field({ name: 'Region' });
    const old = await make();
    await ok('patch', `/custom-fields/${f.id}`, { isRequired: true });
    await ok('patch', `/tasks/${old.id}`, { title: 'Still editable', priority: 'HIGH' });
    await ok('patch', `/tasks/${old.id}`, { customFieldValues: [{ customFieldId: f.id, value: '' }] });
    await ok('post', `/tasks/${old.id}/complete`);
    expect((await create({})).status).toBe(400);
    // A task that slips past the form is asked when it is completed
    const t = await make({ customFieldValues: [{ customFieldId: f.id, value: 'North' }] });
    await prisma.taskCustomFieldValue.deleteMany({ where: { taskId: t.id } });
    const r = await call('post', `/tasks/${t.id}/complete`);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('REQUIRED_CUSTOM_FIELD_MISSING');
    // Moving into a department whose field is required asks for it on the same form
    const d = await field({ name: 'Queue', isRequired: true, scopeType: 'DEPARTMENT', scopeIds: [support] });
    const s = await make({ customFieldValues: [{ customFieldId: f.id, value: 'South' }] });
    const move = (v: string) => call('patch', `/tasks/${s.id}`, { departmentIds: [support], customFieldValues: [{ customFieldId: d.id, value: v }] });
    expect((await move('')).status).toBe(400);
    expect((await prisma.taskDepartment.count({ where: { taskId: s.id } }))).toBe(0);
    expect((await move('Tier 2')).status).toBe(200);
  });

  it('uses defaults for answers that were left out, never over an answer', async () => {
    const f = await field({ name: 'Type', fieldType: 'SINGLE_SELECT', options: [{ key: 'reg', label: 'Regular' }, { key: 'vip', label: 'VIP' }], defaultValue: 'reg' });
    const c = await field({ name: 'Flag', fieldType: 'CHECKBOX', defaultValue: 'true' });
    const d = await field({ name: 'Day', fieldType: 'DATE', defaultValue: 'TODAY' });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    expect(await valuesOf((await make()).id)).toEqual({ [f.id]: 'reg', [c.id]: 'true', [d.id]: today });
    const t = await make({ customFieldValues: [{ customFieldId: f.id, value: 'vip' }, { customFieldId: c.id, value: 'false' }, { customFieldId: d.id, value: '' }] });
    expect(await valuesOf(t.id)).toEqual({ [f.id]: 'vip', [c.id]: 'false' });
    expect((await ok('get', `/workspaces/${ws}/custom-fields/applicable`)).fields.map((x: any) => x.initialValue)).toEqual(['reg', 'true', today]);
  });

  it('archives without losing answers, restores, duplicates, reorders, and refuses unsafe changes', async () => {
    const f = await field({ name: 'Stage', fieldType: 'SINGLE_SELECT', options: [{ key: 'a', label: 'Open' }, { key: 'b', label: 'Closed' }, { key: 'c', label: 'Unused' }], defaultValue: 'a' });
    const t = await make({ customFieldValues: [{ customFieldId: f.id, value: 'b' }] });
    // Renaming keeps the answer; a used option is archived, an unused one removed
    await ok('patch', `/custom-fields/${f.id}`, { options: [{ key: 'a', label: 'New' }] });
    const opts = await prisma.customFieldOption.findMany({ where: { customFieldId: f.id }, orderBy: { key: 'asc' } });
    expect(opts.map((o) => [o.key, o.label, o.isActive])).toEqual([['a', 'New', true], ['b', 'Closed', false]]);
    expect((await ok('get', `/tasks/${t.id}/custom-field-form`)).fields[0].display).toBe('Closed');
    expect(issues(await create({ customFieldValues: [{ customFieldId: f.id, value: 'b' }] }))).toEqual([400, 'ARCHIVED_OPTION']);
    await ok('patch', `/tasks/${t.id}`, { title: 'Same answer sent back', customFieldValues: [{ customFieldId: f.id, value: 'b' }] });

    expect(await fail('patch', `/custom-fields/${f.id}`, { fieldType: 'NUMBER', forceTypeChange: true })).toEqual([409, 'UNSAFE_FIELD_TYPE_CONVERSION']);
    expect(await fail('delete', `/custom-fields/${f.id}`)).toEqual([409, 'CUSTOM_FIELD_HAS_VALUES']);

    const copy = await ok('post', `/custom-fields/${f.id}/duplicate`);
    expect(copy.name).toBe('Stage (copy)');
    expect(copy.options.map((o: any) => o.label)).toEqual(['New']);
    expect(copy.options[0].key).not.toBe('a');
    expect(copy.defaultValue).toBe(copy.options[0].key);
    const order = await ok('put', `/workspaces/${ws}/custom-fields/order`, { fieldIds: [copy.id, f.id] });
    expect(order.map((x: any) => x.id)).toEqual([copy.id, f.id]);
    await ok('delete', `/custom-fields/${copy.id}`);

    await ok('post', `/custom-fields/${f.id}/archive`);
    expect((await ok('get', `/workspaces/${ws}/custom-fields/applicable`)).fields).toEqual([]);
    expect(issues(await create({ customFieldValues: [{ customFieldId: f.id, value: 'a' }] }))).toEqual([400, 'CUSTOM_FIELD_ARCHIVED']);
    expect(await fail('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: 'a' }] })).toEqual([400, 'CUSTOM_FIELD_ARCHIVED']);
    expect(await fail('patch', `/custom-fields/${f.id}`, { name: 'X' })).toEqual([409, 'CUSTOM_FIELD_ARCHIVED']);
    expect((await ok('get', `/tasks/${t.id}/custom-field-form`)).history).toMatchObject([{ display: 'Closed', reason: 'ARCHIVED' }]);
    const again = await field({ name: 'stage' });
    expect(await fail('post', `/custom-fields/${f.id}/restore`)).toEqual([409, 'FIELD_NAME_EXISTS']);
    await ok('delete', `/custom-fields/${again.id}`);
    await ok('post', `/custom-fields/${f.id}/restore`);
    expect((await ok('get', `/tasks/${t.id}/custom-field-form`)).fields[0].value).toBe('b');
    expect((await prisma.taskSettingsAuditLog.findMany({ where: { workspaceId: ws, section: 'FIELDS' } })).map((a) => a.action)).toEqual(
      expect.arrayContaining(['custom_field.created', 'custom_field.updated', 'custom_field.archived', 'custom_field.restored']),
    );
  });

  it('writes readable history and hides restricted fields from people and feeds', async () => {
    const f = await field({ name: 'Customer Type', fieldType: 'SINGLE_SELECT', options: [{ key: 'r', label: 'Regular' }, { key: 'v', label: 'VIP' }] });
    const t = await make({ customFieldValues: [{ customFieldId: f.id, value: 'r' }], assigneeIds: [u.emma.id] });
    await ok('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: 'v' }] });
    const entry = async () =>
      (await ok('get', `/tasks/${t.id}/activity`)).find((a: any) => a.activityType === 'task.custom_field.updated');
    expect(await entry()).toMatchObject({ changedField: 'customField:Customer Type', previousValue: 'Regular', newValue: 'VIP' });
    await ok('patch', `/custom-fields/${f.id}`, { viewRoleKeys: ['ADMIN'] });
    as('emma');
    expect(await entry()).toMatchObject({ previousValue: null, newValue: null });
    expect((await ok('get', `/tasks/${t.id}/custom-field-form`)).fields).toEqual([]);
    expect((await ok('get', `/tasks/${t.id}`)).customValues).toEqual([]);
    expect(await ok('get', `/tasks/${t.id}/custom-fields`)).toEqual([]);
    expect((await ok('get', `/workspaces/${ws}/custom-fields`)).length).toBe(0);
    expect(await fail('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: 'r' }] })).toEqual([400, 'INVALID_CUSTOM_FIELD']);
    const q = await call('post', '/tasks/query', { workspaceId: ws, customFieldFilters: [{ customFieldId: f.id, operator: 'EQUALS', value: 'v' }] });
    expect(q.status).toBe(400);
    as('ada');
    expect(await entry()).toMatchObject({ newValue: 'VIP' });
    as();
    await ok('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: 'r' }] });
    const rows = await prisma.taskActivity.findMany({ where: { taskId: t.id, activityType: 'task.custom_field.updated' }, orderBy: { createdAt: 'desc' } });
    expect(rows[0].newValue).toBeNull();
    // Read-only for some roles
    await ok('patch', `/custom-fields/${f.id}`, { viewRoleKeys: [], editRoleKeys: ['ADMIN'] });
    as('emma');
    expect((await ok('get', `/tasks/${t.id}/custom-field-form`)).fields[0].canEdit).toBe(false);
    expect(await fail('put', `/tasks/${t.id}/custom-fields`, { values: [{ customFieldId: f.id, value: 'v' }] })).toEqual([400, 'CUSTOM_FIELD_EDIT_RESTRICTED']);
  });

  it('filters and sorts the task list by type, and reports show labels', async () => {
    const n = await field({ name: 'Score', fieldType: 'NUMBER' });
    const s = await field({ name: 'Kind', fieldType: 'SINGLE_SELECT', options: [{ key: 'k1', label: 'Alpha kind' }, { key: 'k2', label: 'Beta kind' }] });
    const who = await field({ name: 'Reviewer', fieldType: 'USER' });
    const v = (a: string, k: string, p: string) => [{ customFieldId: n.id, value: a }, { customFieldId: s.id, value: k }, { customFieldId: who.id, value: p }];
    await make({ projectId: alpha, title: 'nine', customFieldValues: v('9', 'k2', u.emma.id) });
    await make({ projectId: alpha, title: 'ten', customFieldValues: v('10', 'k1', u.ada.id) });
    await make({ projectId: alpha, title: 'zero', customFieldValues: v('0', 'k1', '') });
    await make({ projectId: alpha, title: 'none' });
    const list = async (q: any) => (await ok('post', '/tasks/query', { workspaceId: ws, ...q })).data.map((t: any) => t.title);
    expect(await list({ sortBy: `cf_${n.id}`, sortDirection: 'asc' })).toEqual(['zero', 'nine', 'ten', 'none']);
    expect(await list({ sortBy: `cf_${n.id}`, sortDirection: 'desc' })).toEqual(['ten', 'nine', 'zero', 'none']);
    const by = (customFieldId: string, operator: string, value?: string) => list({ sortBy: 'ALPHABETICAL', customFieldFilters: [{ customFieldId, operator, value }] });
    expect(await by(n.id, 'GTE', '9')).toEqual(['nine', 'ten']);
    expect(await by(n.id, 'EQUALS', '0')).toEqual(['zero']);
    expect(await by(n.id, 'EMPTY')).toEqual(['none']);
    expect(await by(s.id, 'ANY_OF', '["k1"]')).toEqual(['ten', 'zero']);
    expect(await by(s.id, 'CONTAINS', 'beta')).toEqual(['nine']);
    expect(await by(who.id, 'EQUALS', u.ada.id)).toEqual(['ten']);
    expect((await call('post', '/tasks/query', { workspaceId: ws, customFieldFilters: [{ customFieldId: n.id, operator: 'DROP' }] })).status).toBe(400);

    const { ReportWorkerService } = await import('../../src/modules/reports/center/report-worker.service');
    const run = async (filters: any) => {
      const r = await ok('post', `/workspaces/${ws}/generated-reports`, {
        config: { reportType: 'TASK', columns: [{ key: 'title' }, { key: `cf_${n.id}` }, { key: `cf_${s.id}` }, { key: `cf_${who.id}` }], output: { format: 'CSV' }, filters },
      });
      await (app.get(ReportWorkerService) as any).drain();
      const done = await ok('get', `/workspaces/${ws}/generated-reports/${r.id}`);
      expect([done.status, done.failureMessage]).toEqual(['COMPLETED', null]);
      return (await ok('get', `/workspaces/${ws}/generated-reports/${r.id}/data?pageSize=200`)).rows.map((x: any) => x.cells).sort();
    };
    expect(await run({ customFields: [{ fieldId: s.id, operator: 'EQUALS', value: 'beta kind' }] })).toEqual([['nine', 9, 'Beta kind', 'emma person']]);
    expect((await run({ customFields: [{ fieldId: who.id, operator: 'CONTAINS', value: 'ada' }] })).map((r: any) => r[0])).toEqual(['ten']);
  });

  it('copies answers to duplicates and to the next occurrence', async () => {
    const f = await field({ name: 'Client code', isRequired: true });
    const t = await make({
      dueDate: '2026-12-10T16:30',
      hasExplicitTime: true,
      customFieldValues: [{ customFieldId: f.id, value: 'C-1' }],
      recurrenceRule: { recurrenceType: 'DAILY', frequency: 1, timezone: 'Asia/Kolkata', skipMissedOccurrences: false },
    });
    const copy = await ok('post', `/tasks/${t.id}/duplicate`, {});
    expect(await valuesOf(copy.id)).toEqual({ [f.id]: 'C-1' });
    expect(await due(copy.id)).toBe('2026-12-10T11:00:00.000Z');
    const { TasksService } = await import('../../src/modules/tasks/services/tasks.service');
    const next = await (app.get(TasksService) as any).generateNextRecurrenceOccurrence(u.owner.id, t.id, { skipPermissionCheck: true });
    expect(await valuesOf(next.id)).toEqual({ [f.id]: 'C-1' });
  });

  it('lets approval rules use stored answers, defaults included', async () => {
    const f = await field({ name: 'Risk', fieldType: 'SINGLE_SELECT', options: [{ key: 'hi', label: 'High' }, { key: 'lo', label: 'Low' }], defaultValue: 'hi' });
    await ok('post', `/workspaces/${ws}/task-settings/approval-rules`, {
      name: 'High risk', matchConditions: { customFieldFilters: [{ customFieldId: f.id, operator: 'EQUALS', value: 'hi' }] },
    });
    const risky = await make();
    const safe = await make({ customFieldValues: [{ customFieldId: f.id, value: 'lo' }] });
    const needs = async (id: string) => (await ok('get', `/tasks/${id}/approval`)).required;
    expect([await needs(risky.id), await needs(safe.id)]).toEqual([true, false]);
    await prisma.taskApprovalRule.deleteMany({});
  });

  // ---------------------------------------------------------------- Due time

  it('gives date-only tasks the workspace time in the workspace time zone', async () => {
    const t = await make({ dueDate: '2026-12-15' });
    expect(await due(t.id)).toBe('2026-12-15T13:30:00.000Z');
    expect(await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({ defaultDueTimeApplied: true, dueTimezone: 'Asia/Kolkata' });
    expect(await due((await make({})).id)).toBeNull();
    expect(await due((await make({ dueDate: '2026-12-15', hasExplicitTime: false, dueTimezone: 'Asia/Kolkata' })).id)).toBe('2026-12-15T13:30:00.000Z');
  });

  it('follows the order: picked time, own time, workspace time', async () => {
    await ok('put', dueSettings('/workspace'), { time: '15:00' });
    as('emma');
    const mine = await ok('put', dueSettings('/personal'), { time: '17:00' });
    expect(mine).toMatchObject({ personal: { time: '17:00', preset: '5PM' }, effective: { time: '17:00', source: 'PERSONAL' }, workspace: { time: '15:00', canManage: false } });
    expect(await due((await make({ dueDate: '2026-12-15', assigneeIds: [u.emma.id] })).id)).toBe('2026-12-15T11:30:00.000Z');
    expect(await due((await make({ dueDate: '2026-12-15T16:30', hasExplicitTime: true })).id)).toBe('2026-12-15T11:00:00.000Z');
    expect(await due((await make({ dueDate: '2026-12-15T16:30:00.000Z' })).id)).toBe('2026-12-15T16:30:00.000Z');
    // The creator's preference counts, not the assignee's
    as();
    expect(await due((await make({ dueDate: '2026-12-15', assigneeIds: [u.emma.id] })).id)).toBe('2026-12-15T09:30:00.000Z');
    // Same as workspace follows later workspace changes
    as('emma');
    expect(await ok('put', dueSettings('/personal'), { time: null })).toMatchObject({ personal: { time: null }, effective: { time: '15:00', source: 'WORKSPACE' } });
    as();
    await ok('put', dueSettings('/workspace'), { time: '09:00' });
    as('emma');
    expect((await ok('get', dueSettings())).effective).toEqual({ time: '09:00', source: 'WORKSPACE' });
  });

  it('keeps personal times per workspace and per person', async () => {
    await ok('put', dueSettings('/personal'), { time: '08:15' });
    expect((await ok('get', dueSettings())).personal.time).toBe('08:15');
    expect((await ok('get', dueSettings('', ws2))).personal.time).toBeNull();
    await ok('put', dueSettings('/personal', ws2), { time: '21:45' });
    expect((await ok('get', dueSettings())).personal.time).toBe('08:15');
    expect((await make({ dueDate: '2026-12-15' }, ws2)) && true).toBe(true);
    as('emma');
    expect((await ok('get', dueSettings())).personal.time).toBeNull();
    expect(await prisma.userWorkspaceState.count({ where: { userId: u.owner.id, workspaceId: ws } })).toBe(1);
  });

  it('limits the workspace setting to administrators, validates times and records changes', async () => {
    for (const who of ['emma', 'mia', 'vic']) {
      as(who);
      expect((await call('put', dueSettings('/workspace'), { time: '10:00' })).status).toBe(403);
      expect((await call('get', dueSettings())).status).toBe(200);
      expect((await call('put', dueSettings('/personal'), { time: '10:00' })).status).toBe(200);
    }
    as('ada');
    for (const time of ['25:00', '7 PM', '19:60', '', '9:00'])
      expect([time, (await call('put', dueSettings('/workspace'), { time })).status, (await call('put', dueSettings('/personal'), { time })).status]).toEqual([time, 400, 400]);
    expect((await call('put', dueSettings('/personal'), { time: '10:00', userId: u.emma.id })).status).toBe(400);
    expect((await call('put', dueSettings('/personal'), {})).status).toBe(400);
    expect(await ok('put', dueSettings('/workspace'), { time: '18:20' })).toMatchObject({ workspace: { time: '18:20', preset: 'CUSTOM', updatedBy: 'ada person' } });
    const log = await prisma.taskSettingsAuditLog.findFirstOrThrow({ where: { workspaceId: ws, section: 'DUE_TIME' }, orderBy: { createdAt: 'desc' } });
    expect([log.actorId, JSON.parse(log.previousValues!).defaultDueTime, JSON.parse(log.newValues!).defaultDueTime]).toEqual([u.ada.id, '19:00', '18:20']);
    // An administrator may switch personal times off
    await ok('put', dueSettings('/workspace'), { allowPersonal: false });
    as('emma');
    expect((await ok('get', dueSettings())).effective).toEqual({ time: '18:20', source: 'WORKSPACE' });
    expect(await fail('put', dueSettings('/personal'), { time: '10:00' })).toEqual([403, 'PERSONAL_DUE_TIME_RESTRICTED']);
  });

  it('never changes tasks that exist', async () => {
    const t = await make({ dueDate: '2026-12-15' });
    const picked = await make({ dueDate: '2026-12-15T16:30', hasExplicitTime: true });
    await ok('put', dueSettings('/workspace'), { time: '09:00' });
    await ok('put', dueSettings('/personal'), { time: '08:00' });
    await ok('patch', `/tasks/${t.id}`, { title: 'Renamed' });
    // The edit form sends the saved date and time back
    await ok('patch', `/tasks/${t.id}`, { title: 'Again', dueDate: '2026-12-15T19:00:00', hasExplicitTime: true, dueTimezone: 'Asia/Kolkata' });
    expect([await due(t.id), await due(picked.id)]).toEqual(['2026-12-15T13:30:00.000Z', '2026-12-15T11:00:00.000Z']);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).defaultDueTimeApplied).toBe(true);
    // Asking for the default on purpose uses today's setting; clearing removes the deadline
    await ok('patch', `/tasks/${t.id}`, { dueDate: '2026-12-16' });
    expect(await due(t.id)).toBe('2026-12-16T13:30:00.000Z');
    await ok('patch', `/tasks/${picked.id}`, { dueDate: '2026-12-17' });
    expect(await due(picked.id)).toBe('2026-12-17T11:00:00.000Z');
    await ok('patch', `/tasks/${t.id}`, { dueDate: '2026-12-16', applyDefaultDueTime: true });
    expect(await due(t.id)).toBe('2026-12-16T02:30:00.000Z');
    await ok('patch', `/tasks/${t.id}`, { dueDate: null });
    expect(await due(t.id)).toBeNull();
  });

  it('handles daylight saving, other zones and bad input', async () => {
    await prisma.workspace.update({ where: { id: ws }, data: { timezone: 'America/New_York' } });
    const { TaskConfigurationService } = await import('../../src/modules/task-settings/services/task-configuration.service');
    app.get(TaskConfigurationService).invalidateWorkspaceCache(ws);
    await ok('put', dueSettings('/workspace'), { time: '02:30' });
    expect(await due((await make({ dueDate: '2026-03-07' })).id)).toBe('2026-03-07T07:30:00.000Z');
    // 02:30 does not exist on 8 March: the clock jumps to 03:30
    expect(await due((await make({ dueDate: '2026-03-08' })).id)).toBe('2026-03-08T07:30:00.000Z');
    expect(await due((await make({ dueDate: '2026-03-09' })).id)).toBe('2026-03-09T06:30:00.000Z');
    // 01:30 happens twice on 1 November: the first one
    expect(await due((await make({ dueDate: '2026-11-01T01:30', hasExplicitTime: true })).id)).toBe('2026-11-01T05:30:00.000Z');
    expect(await ok('get', dueSettings('/resolve?date=2026-12-15&time=16:30'))).toMatchObject({ dueDate: '2026-12-15T21:30:00.000Z', source: 'EXPLICIT', time: '16:30' });
    expect(await ok('get', dueSettings('/resolve?date=2026-12-15'))).toMatchObject({ source: 'WORKSPACE', time: '02:30' });
    for (const [body, code] of [
      [{ dueDate: '2026-02-30' }, 'INVALID_DUE_DATE'],
      [{ dueDate: '2026-12-15T25:00', hasExplicitTime: true }, 'INVALID_DUE_TIME'],
      [{ dueDate: '2026-12-15', dueTimezone: 'Mars/Base' }, 'INVALID_TIMEZONE'],
    ] as Array<[any, string]>) {
      const r = await create(body);
      expect(r.status).toBe(400);
      expect([code, 'VALIDATION_FAILED']).toContain(r.body.error.code);
    }
    // All-day tasks end with the day, and starts never get a default time
    const all = await make({ dueDate: '2026-12-15', isAllDay: true, startDate: '2026-12-15' });
    const row = await prisma.task.findUniqueOrThrow({ where: { id: all.id } });
    expect([row.dueDate?.toISOString(), row.startDate?.toISOString(), row.defaultDueTimeApplied]).toEqual(['2026-12-16T04:59:00.000Z', '2026-12-15T05:00:00.000Z', false]);
    await prisma.workspace.update({ where: { id: ws }, data: { timezone: 'Asia/Kolkata' } });
    app.get(TaskConfigurationService).invalidateWorkspaceCache(ws);
  });

  it('keeps picked times in a series and resolves date-only series when each task is made', async () => {
    const { TasksService } = await import('../../src/modules/tasks/services/tasks.service');
    const next = async (id: string) => due((await (app.get(TasksService) as any).generateNextRecurrenceOccurrence(u.owner.id, id, { skipPermissionCheck: true })).id);
    const rule = { recurrenceType: 'DAILY', frequency: 1, timezone: 'Asia/Kolkata', skipMissedOccurrences: false };
    const picked = await make({ dueDate: '2026-12-15T16:30', hasExplicitTime: true, recurrenceRule: rule });
    const dateOnly = await make({ dueDate: '2026-12-15', recurrenceRule: rule });
    await ok('put', dueSettings('/workspace'), { time: '10:00' });
    expect(await next(picked.id)).toBe('2026-12-16T11:00:00.000Z');
    expect(await next(dateOnly.id)).toBe('2026-12-16T04:30:00.000Z');
    expect(await due(dateOnly.id)).toBe('2026-12-15T13:30:00.000Z');
    // Completion-based: the day follows completion, the time stays
    const after = await make({ dueDate: '2026-12-15T16:30', hasExplicitTime: true, recurrenceRule: { ...rule, behavior: 'COMPLETION_BASED' } });
    await prisma.task.update({ where: { id: after.id }, data: { completedAt: new Date('2026-12-20T03:00:00Z') } });
    expect(await next(after.id)).toBe('2026-12-21T11:00:00.000Z');
  });

  it('uses the saved deadline for subtasks, reminders and overdue, on every route', async () => {
    const t = await make({ dueDate: '2026-12-15', subtasks: [{ title: 'Child', dueDate: '2026-12-14' }], assigneeIds: [u.emma.id], reminders: [{ reminderType: 'BEFORE_DUE_DATE', offsetMinutes: 60 }] });
    const child = await prisma.task.findFirstOrThrow({ where: { parentTaskId: t.id } });
    expect(child.dueDate?.toISOString()).toBe('2026-12-14T13:30:00.000Z');
    const sub = await ok('post', `/tasks/${t.id}/subtasks`, { title: 'Later', dueDate: '2026-12-13' });
    expect(await due(sub.id)).toBe('2026-12-13T13:30:00.000Z');
    const reminders = await prisma.taskReminder.findMany({ where: { taskId: t.id } });
    expect(reminders.length).toBeGreaterThan(0);
    expect(reminders.map((r) => r.scheduledAt.toISOString())).toContain('2026-12-15T12:30:00.000Z');
    const direct = await ok('post', `/projects/${alpha}/tasks`, { title: 'Project route', dueDate: '2026-12-15' });
    expect(await due(direct.id)).toBe('2026-12-15T13:30:00.000Z');
    await ok('post', '/tasks/bulk', { taskIds: [t.id, direct.id], dueDate: '2026-12-18' });
    expect([await due(t.id), await due(direct.id)]).toEqual(['2026-12-18T13:30:00.000Z', '2026-12-18T13:30:00.000Z']);
    // Overdue is judged against the stored moment
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() - 86_400_000));
    await make({ title: 'late', dueDate: day });
    const late = await ok('post', '/tasks/query', { workspaceId: ws, statusFilter: 'OVERDUE' });
    expect(late.data.map((x: any) => x.title)).toContain('late');
  });

  it('keeps templates, drafts and the create context in step', async () => {
    const f = await field({ name: 'Account', scopeType: 'PROJECT', scopeIds: [alpha] });
    const tpl = await ok('post', `/workspaces/${ws}/task-templates`, {
      name: 'Onboarding', templateData: { title: 'Onboard', projectId: alpha, dueTime: '11:45', customFieldValues: { [f.id]: 'Acme', gone: 'x' } },
    });
    const r = await ok('post', `/workspaces/${ws}/task-templates/${tpl.id}/resolve`, { projectId: alpha });
    expect(r.resolvedFields).toMatchObject({ dueTime: '11:45', customFieldValues: { [f.id]: 'Acme' } });
    const b = await ok('post', `/workspaces/${ws}/task-templates/${tpl.id}/resolve`, { projectId: beta });
    expect(b.resolvedFields.customFieldValues).toEqual({});
    expect((await ok('get', `/workspaces/${ws}/tasks/create-context?projectId=${alpha}`)).customFields.map((x: any) => x.name)).toEqual(['Account']);
  });
  it('ended without a single server error', () => expect(server).toEqual([]));
});
