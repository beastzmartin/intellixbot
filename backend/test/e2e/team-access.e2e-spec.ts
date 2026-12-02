/** Team access over HTTP on a REAL PostgreSQL test database: who can open which section and project. */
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

describe('Team access (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let token: string;
  let owner: string;
  let ws: string;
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
    const c = (await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: '+14155590001' })).body.data;
    const s = (await request(app.getHttpServer()).post('/api/v1/auth/verify-otp').send({ challengeId: c.challengeId, otp: '246810' })).body.data;
    token = owner = s.tokens.accessToken;
    await ok('post', '/users/me/onboarding', { displayName: 'Olga Owner', workspaceName: 'Beast Co', workspaceType: 'BUSINESS' });
    ws = (await ok('get', '/me/context')).workspaces.find((w: any) => w.type !== 'PERSONAL').id;
    await prisma.workspaceSubscription.update({ where: { workspaceId: ws }, data: { overrides: JSON.stringify({ grant: ['automation'], limits: { seats: null } }) } });
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    app.get(EntitlementsService).invalidate(ws);
    const modules = ['tasks', 'projects', 'ideas', 'employees', 'departments', 'clients', 'templates', 'checklists', 'attendance', 'leave', 'approvals', 'automation', 'reports', 'activity', 'time_tracking', 'calendar'];
    await ok('patch', `/workspaces/${ws}/settings`, { enabledModules: modules, acknowledgeDependencyWarnings: true });

    for (const [key, name] of [['mine', 'Mine'], ['open', 'Open Public'], ['hidden', 'Hidden'], ['work', 'Has Work']]) {
      p[key] = (await ok('post', `/workspaces/${ws}/projects`, { name, identifierPrefix: key.slice(0, 3).toUpperCase(), visibility: key === 'hidden' ? 'PRIVATE' : 'PUBLIC' })).id;
    }
    dept = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Engineering', code: 'ENG' })).id;
    let n = 2;
    for (const type of ['EMPLOYEE', 'VIEWER', 'MANAGER', 'ADMINISTRATOR', 'GUEST']) {
      const phoneNumber = `+1415559000${n++}`;
      const r = await ok('post', `/workspaces/${ws}/people/accounts`, {
        accountType: type, fullName: `${type} Person`, phoneNumber, activationMethod: 'DIRECT',
        ...(['EMPLOYEE', 'GUEST'].includes(type) ? { projectIds: [p.mine] } : {}),
      });
      const c2 = (await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber })).body.data;
      limiter.memoryStore.clear();
      const s2 = (await request(app.getHttpServer()).post('/api/v1/auth/verify-otp').send({ challengeId: c2.challengeId, otp: '246810' })).body.data;
      u[type] = { token: s2.tokens.accessToken, id: s2.user.id, memberId: r.memberId };
    }
    secret = one(await create('Zebra secret plan', { projectId: p.open }));
    openTask = secret.id;
    await create('Zebra own job', { projectId: p.work, assigneeIds: [u.EMPLOYEE.id] });
    for (const [key, title] of [['archived', 'Old archived'], ['trashed', 'Old trashed']]) removed[key] = one(await create(title, { projectId: p.open })).id;
    await ok('post', `/tasks/${removed.archived}/archive`);
    await ok('delete', `/tasks/${removed.trashed}`);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  afterEach(() => {
    token = owner;
    expect([...new Set([...server.splice(0), ...bad.splice(0)])]).toEqual([]);
  });

  const p: Record<string, string> = {};
  const u: Record<string, { token: string; id: string; memberId: string }> = {};
  const removed: Record<string, string> = {};
  let dept: string;
  let secret: any;
  let openTask: string;
  const as = (type?: string) => (token = type ? u[type].token : owner);
  const status = async (path: string, method: 'get' | 'post' | 'put' = 'get', body?: object) => (await call(method, path, body)).status;
  const PAGES = ['people', 'departments', 'workload', 'reports', 'automations', 'activity', 'archive', 'trash', 'workspaces'];
  const nav = async () => {
    await ok('post', `/workspaces/${ws}/switch`).catch(() => null);
    const c = await ok('get', '/me/context');
    const items = (c.navigation?.items || []).map((i: any) => i.id);
    return PAGES.filter((x) => items.includes(x));
  };
  const endpoints = () => [
    `/workspaces/${ws}/people`, `/workspaces/${ws}/departments`, `/departments/${dept}`, `/workspaces/${ws}/workload`,
    `/workspaces/${ws}/reports/overview`, `/workspaces/${ws}/reports/tasks`, `/workspaces/${ws}/analytics/insights`,
    `/workspaces/${ws}/automations`, `/workspaces/${ws}/activity`, `/workspaces/${ws}/activity/counts`, `/workspaces/${ws}/activity/export?format=csv`,
    `/workspaces/${ws}/tasks/archived`, `/workspaces/${ws}/tasks/trash`, `/projects/${p.mine}/activity`, `/projects/${p.mine}/workload`,
    `/projects/${p.mine}/reports`, `/projects/${p.mine}/analytics`, `/projects/${p.mine}/export`, `/departments/${dept}/analytics`, `/workspaces/${ws}/team-access`,
  ];
  const projects = async () => (await ok('get', `/workspaces/${ws}/projects`)).map((x: any) => x.name).sort();

  it.each(['EMPLOYEE', 'VIEWER', 'GUEST'])('%s gets none of the sections, by menu or by link', async (type) => {
    as(type);
    // Personal reports only; workspace reporting stays closed below
    expect(await nav()).toEqual(type === 'GUEST' ? [] : ['reports']);
    for (const e of endpoints()) expect([e, await status(e)]).toEqual([e, 403]);
  });

  it('owner and administrator get every section', async () => {
    for (const type of [undefined, 'ADMINISTRATOR']) {
      as(type);
      expect(await nav()).toEqual(PAGES);
      for (const e of endpoints()) expect([e, await status(e)]).toEqual([e, 200]);
    }
    expect((await ok('get', `/workspaces/${ws}/tasks/archived`)).map((t: any) => t.id)).toEqual([removed.archived]);
    expect((await ok('get', `/workspaces/${ws}/tasks/trash`)).map((t: any) => t.id)).toEqual([removed.trashed]);
  });

  it('managers keep their team pages and nothing administrative', async () => {
    as('MANAGER');
    expect(await nav()).toEqual(['people', 'departments', 'workload', 'reports']);
    const w = await ok('get', `/workspaces/${ws}/workload`);
    expect(JSON.stringify(w)).toContain(u.MANAGER.id);
    expect(JSON.stringify(w)).not.toContain(u.EMPLOYEE.id); // not on this manager's team
    expect(await status(`/workspaces/${ws}/reports/overview`)).toBe(200);
    for (const e of ['activity', 'automations', 'tasks/archived', 'tasks/trash', 'team-access']) expect(await status(`/workspaces/${ws}/${e}`)).toBe(403);
  });

  it('shows people only the projects they were given', async () => {
    as('EMPLOYEE');
    expect(await projects()).toEqual(['Has Work', 'Mine']);
    for (const path of ['', '/overview', '/members', '/milestones', '/files', '/comments', '/eligible-assignees', '/task-groups']) {
      expect([path, await status(`/projects/${p.open}${path}`)]).toEqual([path, 403]);
      expect([path, await status(`/projects/${p.mine}${path}`)]).toEqual([path, 200]);
    }
    expect(await status(`/tasks/${openTask}`)).toBe(403);
    const q = await ok('post', '/tasks/query', { workspaceId: ws, scope: 'ALL', limit: 50 });
    expect(JSON.stringify(q)).not.toContain('secret plan');
    const s = await ok('get', `/search?workspaceId=${ws}&q=zebra`);
    expect(s.tasks.map((t: any) => t.title)).toEqual(['Zebra own job']);
    expect(s.employees).toEqual([]);
    const ctx = await ok('get', `/workspaces/${ws}/tasks/create-context`);
    expect(JSON.stringify(ctx)).not.toContain('Open Public');
    const d = await ok('get', `/workspaces/${ws}/dashboard-summary`);
    expect(JSON.stringify(d)).not.toContain('Open Public');
    expect(JSON.stringify(d)).not.toContain('secret plan');
    expect(d.projectWidgets).toMatchObject({ employeeWorkload: [], recentProjectActivity: [], departmentProjects: [] });
    as('VIEWER');
    expect(await projects()).toEqual([]);
    as('GUEST');
    expect(await projects()).toEqual(['Mine']);
    as('ADMINISTRATOR');
    expect(await projects()).toEqual(['Has Work', 'Mine', 'Open Public']);
    as();
    expect(await projects()).toEqual(['Has Work', 'Hidden', 'Mine', 'Open Public']);
  });

  it('lets members keep working: pick people by name, create and finish tasks', async () => {
    as('EMPLOYEE');
    const names = await ok('get', `/workspaces/${ws}/members?status=ACTIVE`);
    expect(names.some((m: any) => m.user.displayName === 'MANAGER Person')).toBe(true);
    for (const rows of [names, await ok('get', `/projects/${p.mine}/members`), (await ok('get', `/projects/${p.mine}/eligible-assignees`)).members]) {
      expect(JSON.stringify(rows)).not.toMatch(/\+1415559|phoneNumber":"|employeeCode":"/);
    }
    const t = one(await create('My job', { projectId: p.mine, assigneeIds: [u.EMPLOYEE.id] }));
    await ok('post', `/tasks/${t.id}/complete`, {});
    expect((await ok('get', `/tasks/${t.id}`)).title).toBe('My job');
  });

  it('the owner opens and closes sections and projects, effective at once', async () => {
    as('EMPLOYEE');
    expect(await status(`/workspaces/${ws}/team-access`, 'put', { sections: [{ key: 'reports', team: true }] })).toBe(403);
    as();
    expect(await status(`/workspaces/${ws}/team-access`, 'put', { sections: [{ key: 'nope', team: true }] })).toBe(400);
    await ok('put', `/workspaces/${ws}/team-access`, { sections: [{ key: 'reports', team: true }, { key: 'activity', leads: true }, { key: 'workload', leads: false }], projects: { team: 'WORKSPACE' } });
    as('EMPLOYEE');
    expect(await nav()).toEqual(['reports']);
    expect(await status(`/workspaces/${ws}/reports/overview`)).toBe(200);
    expect(await projects()).toEqual(['Has Work', 'Mine', 'Open Public']);
    as('GUEST');
    expect(await status(`/workspaces/${ws}/reports/overview`)).toBe(403);
    as('MANAGER');
    expect(await nav()).toEqual(['people', 'departments', 'reports', 'activity'].sort((a, b) => PAGES.indexOf(a) - PAGES.indexOf(b)));
    expect(await status(`/workspaces/${ws}/workload`)).toBe(403);
    // A settings save must not reset it
    as();
    await ok('patch', `/workspaces/${ws}/settings`, { accessPolicy: { note: 'x', teamAccess: { projects: { team: 'ASSIGNED' } } } });
    expect((await ok('get', `/workspaces/${ws}/team-access`)).projects.team).toBe('WORKSPACE');
    await ok('put', `/workspaces/${ws}/team-access`, { sections: [{ key: 'reports', team: false }, { key: 'activity', leads: false }, { key: 'workload', leads: true }], projects: { team: 'ASSIGNED' } });
    as('EMPLOYEE');
    expect(await nav()).toEqual(['reports']); // Personal reports
    expect(await projects()).toEqual(['Has Work', 'Mine']);
    expect(await prisma.auditLog.count({ where: { workspaceId: ws, action: 'workspace.team_access_updated' } })).toBe(2);
  });

  it('previews one person and follows project membership', async () => {
    const before = await ok('get', `/workspaces/${ws}/team-access/members/${u.EMPLOYEE.memberId}`);
    expect(before).toMatchObject({ tier: 'team' });
    expect(before.sections.filter((s: any) => s.allowed).map((s: any) => s.key)).toEqual(['my_reports']);
    expect(before.projects.filter((x: any) => x.allowed).map((x: any) => x.name)).toEqual(['Has Work', 'Mine']);
    await ok('post', `/projects/${p.open}/members`, { members: [{ userId: u.EMPLOYEE.id, role: 'MEMBER' }] });
    as('EMPLOYEE');
    expect(await projects()).toContain('Open Public');
    as();
    await ok('delete', `/projects/${p.open}/members/${u.EMPLOYEE.id}`);
    as('EMPLOYEE');
    expect(await projects()).not.toContain('Open Public');
    expect(await status(`/workspaces/${ws}/team-access/members/${u.EMPLOYEE.memberId}`)).toBe(403);
  });

  it.each(['EMPLOYEE', 'VIEWER', 'MANAGER', 'GUEST'])('%s cannot use the workspace system', async (type) => {
    as(type);
    const c = await ok('get', '/me/context');
    expect(c.workspaceSystem).toBe(false);
    expect(c.workspaces.map((w: any) => w.id)).toEqual([ws]);
    expect(c.activeContext).toMatchObject({ activeWorkspaceId: ws, personalWorkspaceId: null });
    for (const path of ['/workspaces', '/me/workspaces']) expect((await ok('get', path)).map((w: any) => w.id)).toEqual([ws]);
    expect((await call('post', '/workspaces', { name: 'Side Co', type: 'TEAM' })).body.error.code).toBe('WORKSPACE_SYSTEM_RESTRICTED');
    expect(await status(`/workspaces/${ws}/duplicate`, 'post', { name: 'Copy Co' })).toBe(403);
    expect(await status('/organizations', 'post', { name: 'Side Org' })).toBe(403);
    for (const path of ['overview', 'settings', 'subscription']) expect([path, await status(`/workspaces/${ws}/${path}`)]).toEqual([path, 403]);
    if (!['MANAGER'].includes(type)) expect(JSON.stringify(await ok('get', `/workspaces/${ws}`))).not.toContain('+14155590001');
    const personal = await prisma.workspace.findFirst({ where: { ownerId: u[type].id, type: 'PERSONAL' } });
    if (personal) expect((await call('post', '/me/context/switch-workspace', { workspaceId: personal.id })).body.error.code).toBe('WORKSPACE_SYSTEM_RESTRICTED');
    expect(await prisma.workspace.count({ where: { ownerId: u[type].id, type: { not: 'PERSONAL' } } })).toBe(0);
  });

  it('owner, administrator, and people it is opened for keep the workspace system', async () => {
    for (const type of [undefined, 'ADMINISTRATOR']) {
      as(type);
      const c = await ok('get', '/me/context');
      expect(c.workspaceSystem).toBe(true);
      expect(c.workspaces.some((w: any) => w.isPersonal)).toBe(true);
    }
    as();
    await ok('put', `/workspaces/${ws}/team-access`, { sections: [{ key: 'workspaces', team: true }] });
    as('EMPLOYEE');
    expect((await ok('get', '/me/context')).workspaceSystem).toBe(true);
    as();
    await ok('put', `/workspaces/${ws}/team-access`, { sections: [{ key: 'workspaces', team: false }] });
    as('EMPLOYEE');
    expect((await ok('get', '/me/context')).workspaceSystem).toBe(false);
  });
});
