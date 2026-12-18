/** Report pages, figures, drill-downs, PDF and settings over HTTP on a REAL PostgreSQL test database. */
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
import * as ExcelJS from 'exceljs';
import * as request from 'supertest';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

jest.setTimeout(60_000);

describe('Report insights (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let worker: any;
  let storage: any;
  let authz: any;
  let ownerTask: any;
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
  const base = (s = '') => `/workspaces/${ws}/generated-reports${s}`;
  const cols = (...keys: string[]) => keys.map((key) => ({ key }));
  const cfg = (extra: any = {}) => ({
    reportType: 'TASK',
    columns: cols('task_key', 'title', 'status', 'assigned_to'),
    output: { format: 'CSV' },
    ...extra,
  });
  const queue = (extra: any = {}) => ok('post', base(), { config: cfg(extra) });
  /** Creates a report and runs the worker, as the background process would. */
  const make = async (extra: any = {}) => {
    const r = await queue(extra);
    await worker.drain();
    return ok('get', base(`/${r.id}`));
  };
  const rows = async (id: string, q = '') =>
    (await ok('get', base(`/${id}/data?pageSize=200${q}`))).rows;
  const titlesOf = async (extra: any = {}) => {
    const r = await make(extra);
    if (r.status !== 'COMPLETED') throw new Error(`${r.status} ${r.failureMessage}`);
    const i = r.columns.findIndex((c: any) => c.key === 'title');
    return (await rows(r.id)).map((x: any) => x.cells[i]).sort();
  };
  const file = async (id: string) => {
    const l = await ok('post', base(`/${id}/download-link`));
    const res = await (request(app.getHttpServer()) as any)
      .get(`/api/v1${l.url}`)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((r: any, cb: any) => {
        const b: Buffer[] = [];
        r.on('data', (c: Buffer) => b.push(c));
        r.on('end', () => cb(null, Buffer.concat(b)));
      });
    return res;
  };
  let keyNo = 0;
  let statusBy: Record<string, string>;
  /** Straight into the database: exact dates, people and states without side effects. */
  const task = async (title: string, d: any = {}) => {
    const { assignees = [], departments = [], category = 'NOT_STARTED', ...data } = d;
    const createdBy = data.createdBy ?? ownerId;
    return prisma.task.create({
      data: {
        workspaceId: ws,
        taskNumber: ++keyNo,
        taskKey: `RPT-${keyNo}`,
        title,
        statusId: statusBy[category],
        createdBy,
        ownerId: createdBy,
        projectId: project,
        ...data,
        assignments: {
          create: assignees.map((userId: string) => ({
            workspaceId: ws,
            userId,
            assignedBy: createdBy,
          })),
        },
        departments: {
          create: departments.map((departmentId: string) => ({
            workspaceId: ws,
            departmentId,
            assignedBy: createdBy,
          })),
        },
      },
    });
  };
  const day = (n: number) => new Date(Date.now() + n * 86_400_000);
  const wipe = async () => {
    await prisma.generatedReport.deleteMany({});
    await prisma.task.deleteMany({});
  };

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
      REPORT_JOB_BACKOFF_MS: '10',
      REPORT_MAX_ACTIVE_PER_USER: '50',
      REPORT_MAX_ACTIVE_PER_WORKSPACE: '200',
      ADMIN_PHONE_NUMBER: '',
      INTELLIX_ACCESS_TOKEN: '',
    });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } =
      await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } =
      await import('../../src/modules/auth/services/rate-limiter.service');
    const { ReportWorkerService } =
      await import('../../src/modules/reports/center/report-worker.service');
    const { PlatformStorageService } =
      await import('../../src/modules/integrations/platform-storage.service');
    const { AuthorizationService } =
      await import('../../src/modules/rbac/services/authorization.service');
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
    worker = app.get(ReportWorkerService);
    storage = app.get(PlatformStorageService);
    authz = app.get(AuthorizationService);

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
    const s = await login('+14155570001');
    token = owner = s.tokens.accessToken;
    ownerId = s.user.id;
    await ok('post', '/users/me/onboarding', {
      displayName: 'Olga Owner',
      workspaceName: 'Report Co',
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
        'time_tracking',
        'clients',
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
      const phoneNumber = `+1415557000${n++}`;
      await ok('post', `/workspaces/${ws}/people/accounts`, {
        accountType,
        fullName: `${key} person`,
        phoneNumber,
        activationMethod: 'DIRECT',
      });
      const session = await login(phoneNumber);
      u[key] = { token: session.tokens.accessToken, id: session.user.id };
    }
    await prisma.department.update({ where: { id: eng }, data: { managerId: u.mia.id } });
    await prisma.department.update({ where: { id: sales }, data: { managerId: u.max.id } });
    await prisma.projectDepartment.createMany({
      data: [eng, sales].map((departmentId) => ({
        workspaceId: ws,
        projectId: project,
        departmentId,
        assignedBy: ownerId,
      })),
    });
    const st = await prisma.taskStatus.findMany({ where: { workspaceId: ws } });
    statusBy = Object.fromEntries(
      ['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'].map((c) => [
        c,
        st.find((s) => s.category === c)?.id as string,
      ]),
    );
    for (const c of Object.keys(statusBy)) {
      statusBy[c] =
        statusBy[c] ||
        (await prisma.taskStatus.create({ data: { workspaceId: ws, name: c, category: c } })).id;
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

  const cfg2 = (extra: any = {}) => ({ reportType: 'TASK', ...extra });
  const view = (v: string, extra: any = {}, o: any = {}) =>
    ok('post', `/workspaces/${ws}/report-insights/query/${v}`, { config: cfg2(extra), ...o });
  const m = (r: any, key: string) => r.metrics.find((x: any) => x.key === key)?.value;
  const chart = (r: any, key: string) =>
    Object.fromEntries(
      (r.charts.find((c: any) => c.key === key)?.points ?? []).map((p: any) => [
        p.label,
        p.value2 === undefined ? p.value : [p.value, p.value2],
      ]),
    );
  const cells = (r: any, label: string) => {
    const row = r.table.rows.find((x: any) => x.label === label);
    return (
      row && Object.fromEntries(r.table.columns.map((c: any, n: number) => [c.key, row.cells[n]]))
    );
  };
  const drill = async (v: string, d: any, extra: any = {}) => {
    const r = await ok('post', `/workspaces/${ws}/report-insights/query/drill`, {
      view: v,
      config: cfg2(extra),
      drill: d,
      pageSize: 100,
    });
    const n = r.columns.findIndex((c: any) => c.key === 'title');
    return r.rows.map((x: any) => x.cells[n]).sort();
  };

  beforeEach(async () => {
    token = owner;
    await wipe();
    jest.restoreAllMocks();
  });

  it('uses one definition for pages, drill-downs and generated reports', async () => {
    await task('Open late', {
      dueDate: day(-2),
      assignees: [u.alice.id, u.bob.id],
      estimatedMinutes: 60,
      priority: 'HIGH',
    });
    await task('Open later', { dueDate: day(3), category: 'ACTIVE', assignees: [u.alice.id] });
    await task('Done on time', {
      category: 'DONE',
      dueDate: day(1),
      completedAt: day(-1),
      createdAt: day(-3),
      assignees: [u.bob.id],
    });
    await task('Done late', {
      category: 'DONE',
      dueDate: day(-4),
      completedAt: day(-3),
      createdAt: day(-5),
    });
    await task('Done no date', { category: 'DONE', completedAt: day(-1), createdAt: day(-2) });
    await task('Cancelled', { category: 'CANCELLED', dueDate: day(-9) });
    const r = await view('overview');
    expect([
      m(r, 'total'),
      m(r, 'completed'),
      m(r, 'pending'),
      m(r, 'inProgress'),
      m(r, 'overdue'),
      m(r, 'delayed'),
      m(r, 'unassigned'),
    ]).toEqual([6, 3, 1, 1, 1, 1, 3]);
    expect(m(r, 'completionRate')).toBe(60); // 3 of 5: cancelled tasks are not eligible
    expect(m(r, 'onTimeRate')).toBe(50); // Without a deadline neither on time nor late
    expect(m(r, 'estimated')).toBe(3600);
    expect(m(r, 'recorded')).toBeNull(); // Not available, not zero
    expect(m(r, 'variance')).toBeNull();
    expect(chart(r, 'priority')).toMatchObject({ High: 1, Medium: 5 });
    expect(chart(r, 'overdue')).toMatchObject({ '1–3 days': 1, 'More than 30 days': 0 });
    for (const x of r.metrics.filter((y: any) => y.drill)) {
      expect([x.key, (await drill('overview', x.drill)).length]).toEqual([x.key, x.value]);
    }
    for (const c of r.charts.filter((y: any) =>
      ['status', 'priority', 'overdue'].includes(y.key),
    )) {
      for (const p of c.points)
        expect([p.label, (await drill('overview', p.drill)).length]).toEqual([p.label, p.value]);
    }
    const done = r.charts.find((c: any) => c.key === 'trend').points.filter((p: any) => p.value2);
    for (const p of done) expect((await drill('overview', p.drill)).length).toBe(p.value2);

    const g = await make({ columns: cols('title', 'status') });
    const s = g.summaryData;
    for (const k of ['total', 'completed', 'overdue', 'delayed', 'completionRate', 'onTimeRate']) {
      expect([k, s.metrics.find((x: any) => x.key === k).value]).toEqual([k, m(r, k)]);
    }
    expect(s.metrics.some((x: any) => x.key === 'recorded')).toBe(false); // No time column selected
    await prisma.task.deleteMany({});
    expect(
      (await ok('get', base(`/${g.id}`))).summaryData.metrics.find((x: any) => x.key === 'total')
        .value,
    ).toBe(6);
  });

  it('shows "not available" without a denominator', async () => {
    await task('Only cancelled', { category: 'CANCELLED' });
    const r = await view('overview');
    expect([m(r, 'completionRate'), m(r, 'onTimeRate'), m(r, 'avgCompletion')]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('reports workload per person without counting a task twice in totals', async () => {
    await task('Shared', {
      assignees: [u.alice.id, u.bob.id],
      estimatedMinutes: 120,
      dueDate: day(0.0001),
    });
    await task('Alice late', { assignees: [u.alice.id], dueDate: day(-1), priority: 'URGENT' });
    await task('Bob done', {
      assignees: [u.bob.id],
      category: 'DONE',
      completedAt: day(-1),
      dueDate: day(1),
    });
    await task('Nobody');
    const r = await view('workload');
    expect([
      m(r, 'assigned'),
      m(r, 'active'),
      m(r, 'completed'),
      m(r, 'overdue'),
      m(r, 'unassigned'),
    ]).toEqual([3, 3, 1, 1, 1]);
    expect(m(r, 'members')).toBe(7);
    expect(m(r, 'withTasks')).toBe(2);
    expect(m(r, 'withoutActive')).toBe(5);
    expect(cells(r, 'alice person')).toMatchObject({
      total: 2,
      overdue: 1,
      highOpen: 1,
      completionRate: 0,
      estimated: 7200,
      actual: null,
    });
    expect(cells(r, 'bob person')).toMatchObject({ total: 2, completed: 1, completionRate: 50 });
    expect(r.table.columns.some((c: any) => c.key === 'utilization')).toBe(false); // No calendar, no capacity
    expect(await drill('workload', { employeeId: u.alice.id, metric: 'OVERDUE' })).toEqual([
      'Alice late',
    ]);
    expect((await view('workload', {}, { search: 'bob' })).table.rows).toHaveLength(1);
    expect(
      (await view('workload', {}, { sort: 'total', direction: 'desc', pageSize: 1 })).table.meta,
    ).toMatchObject({ total: 7, totalPages: 7 });

    await prisma.workingCalendar.create({
      data: { workspaceId: ws, dailyCapacityMinutes: 60, workingDays: '[1,2,3,4,5,6,7]' },
    });
    const cap = await view('workload', { period: { preset: 'THIS_WEEK', basis: 'CREATED' } });
    expect(cells(cap, 'alice person').utilization).toBeCloseTo((120 / 420) * 100, 0);
    await prisma.workingCalendar.deleteMany({});
  });

  it('keeps private tasks and private projects out of every figure', async () => {
    const priv = await prisma.project.create({
      data: {
        workspaceId: ws,
        name: 'Quiet2',
        slug: 'quiet2',
        ownerId: u.mia.id,
        createdBy: u.mia.id,
        visibility: 'PRIVATE',
        identifierPrefix: 'Q2',
      },
    });
    await task('Alice secret', {
      projectId: null,
      createdBy: u.alice.id,
      assignees: [u.alice.id],
      dueDate: day(-1),
    });
    await task('Quiet task', {
      projectId: priv.id,
      createdBy: u.mia.id,
      assignees: [u.mia.id],
      dueDate: day(-1),
    });
    await task('Normal', { assignees: [u.alice.id] });
    for (const who of [undefined, 'ada']) {
      as(who);
      for (const v of [
        'overview',
        'workload',
        'employees',
        'projects',
        'departments',
        'deadlines',
        'recurring',
        'time',
        'approvals',
      ]) {
        const text = JSON.stringify(await view(v, { scope: { includePrivateTasks: true } }));
        expect(text).not.toMatch(/Alice secret|Quiet2|Quiet task/);
      }
      const r = await view('workload', { scope: { includePrivateTasks: true } });
      expect([m(r, 'active'), m(r, 'overdue')]).toEqual([1, 0]);
      expect(cells(r, 'alice person')).toMatchObject({ total: 1, overdue: 0 });
      expect(
        await drill(
          'overview',
          { employeeId: u.alice.id },
          { scope: { includePrivateTasks: true } },
        ),
      ).toEqual(['Normal']);
      expect(await drill('overview', { projectId: priv.id })).toEqual([]);
    }
    as('alice');
    const mine = await view('mine');
    expect([m(mine, 'assignedToMe'), m(mine, 'private'), m(mine, 'overdue')]).toEqual([1, 1, 0]);
    expect(await drill('mine', { metric: 'PRIVATE' })).toEqual(['Alice secret']);
    const open = await view('mine', { scope: { includePrivateTasks: true } });
    expect([m(open, 'assignedToMe'), m(open, 'overdue')]).toEqual([2, 1]);
    as('bob');
    expect(await drill('mine', { metric: 'PRIVATE' })).toEqual([]);
    await prisma.project.delete({ where: { id: priv.id } });
  });

  it('gives each person only the pages of their role', async () => {
    const views = async () =>
      (await ok('get', `/workspaces/${ws}/report-builder/filter-options`)).views;
    expect(await views()).toEqual([
      'overview',
      'workload',
      'mine',
      'employees',
      'departments',
      'projects',
      'time',
      'approvals',
      'recurring',
      'deadlines',
    ]);
    as('alice');
    const own = await views();
    for (const v of ['workload', 'employees', 'departments']) {
      expect(own).not.toContain(v);
      expect(
        await fail('post', `/workspaces/${ws}/report-insights/query/${v}`, { config: cfg2() }),
      ).toEqual([403, 'REPORT_VIEW_DENIED']);
    }
    expect(
      await fail('post', `/workspaces/${ws}/report-insights/query/drill`, {
        view: 'workload',
        config: cfg2(),
        drill: { employeeId: u.bob.id },
      }),
    ).toEqual([403, 'REPORT_VIEW_DENIED']);
    expect(
      (
        await call('post', base(), {
          config: {
            reportType: 'EMPLOYEE_SUMMARY',
            columns: cols('s_label'),
            output: { format: 'CSV' },
          },
        })
      ).status,
    ).toBe(403);
    as('mia');
    await task('Eng', { departmentId: eng, assignees: [u.alice.id] });
    await task('Sales', { departmentId: sales, assignees: [u.bob.id] });
    const r = await view('workload');
    expect(m(r, 'active')).toBe(1);
    expect(r.table.rows.map((x: any) => x.label)).not.toContain('bob person');
    expect((await view('departments')).table.rows.map((x: any) => x.label)).toEqual([
      'Engineering',
    ]);
    expect(
      await fail('post', `/workspaces/${ws}/report-insights/query/workload`, {
        config: cfg2({ scope: { memberIds: [u.bob.id] } }),
      }),
    ).toEqual([403, 'REPORT_SCOPE_DENIED']);
  });

  it('keeps workspaces apart', async () => {
    await task('Inside');
    as('bob');
    const other = await prisma.workspace.create({
      data: {
        name: 'Foreign',
        slug: 'foreign-ins',
        ownerId: u.bob.id,
        createdBy: u.bob.id,
        type: 'TEAM',
      },
    });
    const q = (v: string, config: any) =>
      call('post', `/workspaces/${other.id}/report-insights/query/${v}`, { config });
    expect((await q('overview', cfg2())).body.data.metrics[0].value).toBe(0);
    expect((await q('overview', cfg2({ scope: { projectIds: [project] } }))).status).toBe(403);
    expect((await q('overview', cfg2({ filters: { createdByIds: [u.alice.id] } }))).status).toBe(
      403,
    );
    as('alice');
    expect((await q('overview', cfg2())).status).toBe(403);
    await prisma.workspaceSubscription.deleteMany({ where: { workspaceId: other.id } });
    await prisma.workspace.delete({ where: { id: other.id } });
  });

  it('summarises departments and projects', async () => {
    const ms = await prisma.milestone.create({
      data: {
        workspaceId: ws,
        projectId: project,
        title: 'Beta',
        targetDate: day(9),
        status: 'COMPLETED',
        createdBy: ownerId,
      },
    });
    await task('A', {
      departmentId: eng,
      departments: [eng, sales],
      milestoneId: ms.id,
      requiresApproval: true,
      approvalStatus: 'PENDING',
      assignees: [u.alice.id],
    });
    await task('B', { departmentId: sales, category: 'DONE', completedAt: day(-1) });
    await task('No project', { projectId: null, departmentId: eng, assignees: [u.alice.id] });
    const d = await view('departments');
    expect(cells(d, 'Engineering')).toMatchObject({
      manager: 'mia person',
      total: 2,
      open: 2,
      approvalRequired: 1,
      awaitingApproval: 1,
      completionRate: 0,
    });
    expect(cells(d, 'Sales')).toMatchObject({
      total: 2,
      completed: 1,
      unassigned: 1,
      completionRate: 50,
    });
    expect(m(d, 'total')).toBe(3);
    expect(await drill('departments', { departmentId: sales, metric: 'COMPLETED' })).toEqual(['B']);
    const one = await view('departments', { scope: { departmentIds: [eng] } });
    expect(one.table.rows).toHaveLength(1);
    expect(chart(one, 'members')).toEqual({ 'alice person': [2, 0] });
    expect(chart(one, 'projects')).toEqual({ Roadmap: 1 });
    const p = await view('projects', { scope: { projectIds: [project] } });
    expect(cells(p, 'Roadmap')).toMatchObject({
      total: 2,
      completed: 1,
      milestonesDone: 1,
      milestonesPending: 0,
      owner: 'Olga Owner',
    });
    expect(chart(p, 'milestones')).toEqual({ Beta: [1, 0] });
    expect(await drill('projects', { milestoneId: ms.id })).toEqual(['A']);
  });

  it('groups time, marks corrected and running sessions, and shows subtotals that add up', async () => {
    const t1 = await task('T1', { estimatedMinutes: 30, assignees: [u.alice.id] });
    const t2 = await task('T2', {});
    const at = (d: number, h: number) => new Date(Date.UTC(2026, 4, d, h));
    const entry = (d: any) =>
      prisma.timeEntry.create({
        data: {
          workspaceId: ws,
          taskId: t1.id,
          userId: u.alice.id,
          entryType: 'TIMER',
          approvalStatus: 'APPROVED',
          ...d,
        },
      });
    await entry({
      startedAt: at(4, 9),
      endedAt: at(4, 10),
      durationSeconds: 3600,
      isBillable: true,
    });
    await entry({
      startedAt: at(5, 9),
      endedAt: at(5, 10),
      durationSeconds: 1800,
      revisionHistory: '[]',
      userId: u.bob.id,
    });
    await entry({ startedAt: at(11, 9), endedAt: at(11, 10), durationSeconds: 600, taskId: t2.id });
    await entry({ startedAt: at(12, 9) });
    const r = await view('time');
    expect([
      m(r, 'recorded'),
      m(r, 'sessions'),
      m(r, 'average'),
      m(r, 'running'),
      m(r, 'corrected'),
      m(r, 'billable'),
    ]).toEqual([6000, 4, 2000, 1, 1, 3600]);
    expect([m(r, 'estimated'), m(r, 'variance')]).toEqual([1800, 5400 - 1800]);
    expect(cells(r, 'alice person')).toMatchObject({ recorded: 4200, sessions: 3 });
    for (const g of ['EMPLOYEE', 'PROJECT', 'TASK', 'DAY', 'WEEK', 'MONTH']) {
      const x = await view('time', {}, { groupBy: g });
      expect([g, x.table.rows.reduce((n: number, y: any) => n + (y.cells[0] ?? 0), 0)]).toEqual([
        g,
        6000,
      ]);
    }
    expect(
      (await view('time', {}, { groupBy: 'WEEK' })).table.rows.map((x: any) => x.label),
    ).toEqual(['2026-05-04', '2026-05-11']);
    const state = r.detail.columns.findIndex((c: any) => c.key === 'session_state');
    expect(r.detail.rows.map((x: any) => x.cells[state]).sort()).toEqual([
      'Completed',
      'Completed',
      'Corrected',
      'Running',
    ]);
    expect(
      (
        await view('time', {
          period: {
            preset: 'CUSTOM',
            basis: 'SESSION',
            startDate: '2026-05-04',
            endDate: '2026-05-05',
          },
        })
      ).metrics[0].value,
    ).toBe(5400);
    as('bob');
    await prisma.taskAssignment.create({
      data: { workspaceId: ws, taskId: t1.id, userId: u.bob.id, assignedBy: ownerId },
    });
    expect(m(await view('time'), 'recorded')).toBe(1800);
    as();
    const g = await make({
      reportType: 'TIME_LOG',
      columns: cols('session_person', 'session_duration'),
      output: { format: 'XLSX', groupBy: 'EMPLOYEE' },
    });
    expect(g.summaryData.groups.rows).toHaveLength(2);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await file(g.id)).body);
    expect(book.worksheets.map((w) => w.name)).toEqual(['Report', 'Summary', 'Report information']);
  });

  it('separates approval requests, attempts, revisions and tasks', async () => {
    const t = await task('Doc', {
      requiresApproval: true,
      approvalStatus: 'APPROVED',
      assignees: [u.alice.id],
    });
    const t2 = await task('Doc 2', {});
    await prisma.approvalRequest.create({
      data: {
        workspaceId: ws,
        taskId: t.id,
        requestedById: u.alice.id,
        title: 'One',
        status: 'APPROVED',
        submissionVersion: 2,
        requestedAt: new Date(Date.now() - 100 * 3600_000),
        resolvedAt: new Date(),
        submissions: {
          create: [
            {
              version: 1,
              submittedById: u.alice.id,
              submittedAt: new Date(Date.now() - 100 * 3600_000),
            },
            {
              version: 2,
              submittedById: u.alice.id,
              submittedAt: new Date(Date.now() - 50 * 3600_000),
            },
          ],
        },
        decisions: {
          create: [
            {
              stageIndex: 1,
              approverId: ownerId,
              decision: 'REQUEST_CHANGES',
              submissionVersion: 1,
              decidedAt: new Date(Date.now() - 90 * 3600_000),
            },
            {
              stageIndex: 1,
              approverId: ownerId,
              decision: 'APPROVE',
              submissionVersion: 2,
              decidedAt: new Date(Date.now() - 30 * 3600_000),
            },
          ],
        },
      },
    });
    await prisma.approvalRequest.create({
      data: {
        workspaceId: ws,
        taskId: t.id,
        requestedById: u.alice.id,
        title: 'Two',
        status: 'PENDING',
      },
    });
    await prisma.approvalRequest.create({
      data: {
        workspaceId: ws,
        taskId: t2.id,
        requestedById: u.alice.id,
        title: 'Three',
        status: 'REJECTED',
      },
    });
    const r = await view('approvals');
    expect(
      [
        'requests',
        'tasks',
        'pending',
        'approved',
        'rejected',
        'revisions',
        'resubmitted',
        'attempts',
        'duration',
      ].map((k) => m(r, k)),
    ).toEqual([3, 2, 1, 1, 1, 1, 1, 4, 15 * 3600]);
    expect(await drill('approvals', { approvalStatus: 'PENDING' })).toEqual(['Doc']);
    const c = r.detail.columns.map((x: any) => x.key);
    const one = r.detail.rows.find((x: any) => x.cells[c.indexOf('request_title')] === 'One').cells;
    expect([
      one[c.indexOf('assigned_to')],
      one[c.indexOf('request_approved_by')],
      one[c.indexOf('request_revisions')],
    ]).toEqual(['alice person', 'Olga Owner', 1]);
  });

  it('counts occurrences, templates and until-done tasks apart, and does not invent missed ones', async () => {
    const tpl = await task('Template');
    const rule = await prisma.recurrenceRule.create({
      data: {
        workspaceId: ws,
        sourceTaskId: tpl.id,
        recurrenceType: 'DAILY',
        startsAt: day(-9),
        nextOccurrenceAt: day(1),
      },
    });
    const tpl2 = await task('Paused template');
    await prisma.recurrenceRule.create({
      data: {
        workspaceId: ws,
        sourceTaskId: tpl2.id,
        recurrenceType: 'DAILY',
        startsAt: day(-9),
        status: 'PAUSED',
      },
    });
    for (const [i, d] of [
      { category: 'DONE', completedAt: day(-1), dueDate: day(-2) },
      { dueDate: day(-1) },
      { dueDate: day(2) },
      { category: 'CANCELLED' },
    ].entries()) {
      const o = await task(`Occ ${i}`, {
        isRecurrenceOccurrence: true,
        recurrenceSeriesId: rule.id,
        ...d,
      });
      await prisma.taskOccurrence.create({
        data: {
          workspaceId: ws,
          recurrenceRuleId: rule.id,
          taskId: o.id,
          occurrenceIndex: i,
          scheduledFor: day(i - 4),
        },
      });
    }
    await task('Until', { untilDone: true, carriedForwardCount: 2 });
    const r = await view('recurring');
    expect(
      [
        'active',
        'paused',
        'generated',
        'completed',
        'pending',
        'overdue',
        'missed',
        'upcoming',
        'rate',
        'untilDone',
      ].map((k) => m(r, k)),
    ).toEqual([1, 1, 4, 1, 1, 1, null, 1, 33.3, 1]);
    expect(await drill('recurring', { metric: 'OPEN_NOT_OVERDUE' })).toEqual(['Occ 2']);
    expect(r.detail.meta.total).toBe(4);
    expect((await view('recurring', {}, { section: 'templates' })).detail.meta.total).toBe(2);
    expect((await view('recurring', {}, { section: 'until_done' })).detail.rows).toHaveLength(1);
    expect(
      await titlesOf({
        reportType: 'UNTIL_DONE',
        columns: cols('title', 'carried_forward', 'reminder_count'),
      }),
    ).toEqual(['Until']);
  });

  it('tells deadlines apart and groups how late tasks are', async () => {
    const h = (n: number) => new Date(Date.now() + n * 3600_000);
    for (const [title, n] of [
      ['20h', -20],
      ['30h', -30],
      ['100h', -100],
      ['200h', -200],
      ['400h', -400],
      ['800h', -800],
    ] as Array<[string, number]>)
      await task(title, { dueDate: h(n) });
    await task('Late done', { category: 'DONE', dueDate: h(-50), completedAt: h(-10) });
    await task('In 3 days', { dueDate: h(72) });
    await task('No date');
    const r = await view('deadlines');
    expect(['overdue', 'delayed', 'next7', 'noDueDate'].map((k) => m(r, k))).toEqual([6, 1, 1, 1]);
    expect(Object.values(chart(r, 'overdue'))).toEqual([1, 1, 1, 1, 1, 1]);
    expect(await drill('deadlines', { bucket: 'D4_7' })).toEqual(['100h']);
    expect(await drill('deadlines', { metric: 'NO_DUE_DATE' })).toEqual(['No date']);
    expect(r.detail.meta.total).toBe(7);
    expect(
      await titlesOf({ reportType: 'OVERDUE', filters: { overdueBuckets: ['LT_24H', 'GT_30'] } }),
    ).toEqual(['20h', '800h']);
    expect(
      await titlesOf({ reportType: 'OVERDUE', filters: { statusKeys: ['DUE_NEXT_7_DAYS'] } }),
    ).toEqual(['In 3 days']);
  });

  it('applies the shared filters to figures, charts and lists alike', async () => {
    await task('By owner', { assignees: [u.alice.id] });
    await task('By mia', { createdBy: u.mia.id, assignees: [u.alice.id], category: 'CANCELLED' });
    const f = { filters: { createdByIds: [u.mia.id] } };
    expect(m(await view('overview', f), 'total')).toBe(1);
    expect(await drill('overview', { metric: 'ALL' }, f)).toEqual(['By mia']);
    expect(m(await view('overview', { filters: { assignedByIds: [ownerId] } }), 'total')).toBe(1);
    expect(m(await view('overview', { filters: { cancelled: 'EXCLUDE' } }), 'total')).toBe(1);
  });

  it('generates summaries of people, departments and projects, shared only with those who see everything', async () => {
    await task('A', { departmentId: eng, assignees: [u.alice.id] });
    const r = await make({
      reportType: 'EMPLOYEE_SUMMARY',
      columns: cols('s_label', 's_total', 's_actual'),
    });
    expect(r).toMatchObject({ status: 'COMPLETED', isSummary: true });
    const alice = (await rows(r.id)).find((x: any) => x.cells[0] === 'alice person');
    expect(alice.cells).toEqual(['alice person', 1, null]);
    expect(
      (await make({ reportType: 'DEPARTMENT_SUMMARY', columns: cols('s_label', 's_total') }))
        .recordCount,
    ).toBe(2);
    expect(
      (await make({ reportType: 'PROJECT_SUMMARY', columns: cols('s_label', 's_total') }))
        .recordCount,
    ).toBe(1);
    expect(
      await fail('post', base(`/${r.id}/share`), { visibility: 'RESTRICTED', userIds: [u.mia.id] }),
    ).toEqual([403, 'REPORT_SHARE_EXCEEDS_ACCESS']);
    await ok('post', base(`/${r.id}/share`), { visibility: 'WORKSPACE' });
    as('mia');
    expect((await call('get', base(`/${r.id}`))).status).toBe(404);
    as('ada');
    expect((await call('get', base(`/${r.id}/data`))).status).toBe(200);
    // A figure that includes a project the administrator cannot open is closed to them
    as();
    const own = await prisma.project.create({
      data: {
        workspaceId: ws,
        name: 'Owners only',
        slug: 'own-only',
        ownerId,
        createdBy: ownerId,
        visibility: 'PRIVATE',
        identifierPrefix: 'OO',
      },
    });
    await task('Hidden', { projectId: own.id, assignees: [ownerId] });
    const r2 = await make({ reportType: 'EMPLOYEE_SUMMARY', columns: cols('s_label', 's_total') });
    await ok('post', base(`/${r2.id}/share`), { visibility: 'WORKSPACE' });
    as('ada');
    expect((await call('get', base(`/${r2.id}`))).status).toBe(404);
    await prisma.project.delete({ where: { id: own.id } });
  });

  it('closes time totals to people who see only their own sessions', async () => {
    const t = await task('Timed', { assignees: [u.alice.id], createdBy: u.alice.id });
    await prisma.timeEntry.create({
      data: {
        workspaceId: ws,
        taskId: t.id,
        userId: ownerId,
        startedAt: day(-1),
        endedAt: day(-1),
        durationSeconds: 60,
        entryType: 'TIMER',
        approvalStatus: 'APPROVED',
      },
    });
    const r = await make({ columns: cols('title', 'actual_time') });
    expect(
      await fail('post', base(`/${r.id}/share`), {
        visibility: 'RESTRICTED',
        userIds: [u.alice.id],
      }),
    ).toEqual([403, 'REPORT_SHARE_EXCEEDS_ACCESS']);
    const plain = await make({ columns: cols('title') });
    expect(
      (
        await ok('post', base(`/${plain.id}/share`), {
          visibility: 'RESTRICTED',
          userIds: [u.alice.id],
        })
      ).grants,
    ).toHaveLength(1);
  });

  it('exports PDF from the same snapshot in every layout, with any alphabet and long text', async () => {
    const long = 'A very long description that must wrap and never be cut. '.repeat(120);
    await task('مرحبا بالعالم Hello', { description: long, dueDate: day(-1) });
    await task('Привет мир – नमस्ते दुनिया – Łódź – 日本語', { description: 'x'.repeat(400) });
    for (let i = 0; i < 60; i++)
      await task(`Row ${i}`, {
        assignees: [u.alice.id],
        category: i % 2 ? 'DONE' : 'ACTIVE',
        completedAt: i % 2 ? day(-1) : null,
      });
    const pages = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length;
    const pdf = (
      o: any,
      columns = cols('task_key', 'title', 'description', 'status', 'assigned_to', 'due_at'),
    ) => make({ columns, output: { format: 'PDF', pdf: o } });
    const detailed = await pdf({ orientation: 'LANDSCAPE' });
    expect(detailed).toMatchObject({ status: 'COMPLETED', recordCount: 62 });
    const res = await file(detailed.id);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(res.body)).toBeGreaterThan(3);
    if (process.env.PDF_OUT) fs.writeFileSync(`${process.env.PDF_OUT}/landscape.pdf`, res.body);
    const summary = await pdf({ orientation: 'PORTRAIT', detail: 'SUMMARY' });
    const sb = (await file(summary.id)).body;
    expect(pages(sb)).toBeLessThanOrEqual(3);
    if (process.env.PDF_OUT) fs.writeFileSync(`${process.env.PDF_OUT}/summary.pdf`, sb);
    const wide = await pdf(
      { orientation: 'PORTRAIT', charts: false, statistics: false, branding: false },
      cols(
        'task_key',
        'title',
        'status',
        'priority',
        'project_name',
        'department',
        'assigned_to',
        'assigned_by',
        'created_at',
        'due_at',
        'completed_at',
        'completion_pct',
        'checklist_pct',
        'approval_status',
      ),
    );
    expect(wide.status).toBe('COMPLETED');
    if (process.env.PDF_OUT)
      fs.writeFileSync(`${process.env.PDF_OUT}/wide.pdf`, (await file(wide.id)).body);
    expect((await rows(detailed.id)).length).toBe(62);
    process.env.REPORT_PDF_MAX_ROWS = '10';
    const p = await ok('post', `/workspaces/${ws}/report-builder/preview`, {
      config: cfg({ output: { format: 'PDF' } }),
    });
    expect(p.maxRows).toBe(10);
    const big = await pdf({});
    expect(big.status).toBe('FAILED');
    expect(big.failureMessage).toContain('Excel or CSV');
    expect((await pdf({ detail: 'SUMMARY' })).status).toBe('COMPLETED');
    delete process.env.REPORT_PDF_MAX_ROWS;
  });

  it('follows workspace settings and personal preferences without widening access', async () => {
    await task('X');
    const st = `/workspaces/${ws}/report-builder/settings`;
    const old = await make({ output: { format: 'PDF' } });
    const queued = await queue({ output: { format: 'PDF' } });
    const s = await ok('put', st, {
      allowedFormats: ['CSV'],
      defaultFormat: 'CSV',
      defaultPeriod: 'THIS_MONTH',
      defaultColumns: ['title'],
      includeCancelled: false,
    });
    expect(s).toMatchObject({
      allowedFormats: ['CSV'],
      defaultPeriod: 'THIS_MONTH',
      includeCancelled: false,
    });
    expect(await fail('post', base(), { config: cfg({ output: { format: 'PDF' } }) })).toEqual([
      403,
      'REPORT_FORMAT_DISABLED',
    ]);
    await worker.drain();
    expect((await ok('get', base(`/${queued.id}`))).status).toBe('FAILED');
    expect((await file(old.id)).status).toBe(200); // Finished reports stay as they are
    expect((await ok('get', `/workspaces/${ws}/report-builder/filter-options`)).formats).toEqual([
      'CSV',
    ]);
    expect((await call('put', st, { allowedFormats: [] })).status).toBe(400);
    expect((await call('put', st, { allowedFormats: ['EXE'] })).status).toBe(400);
    as('alice');
    expect((await call('put', st, { retentionDays: 1 })).status).toBe(403);
    const pr = `/workspaces/${ws}/report-builder/preferences`;
    await ok('put', pr, {
      period: 'LAST_30_DAYS',
      format: 'XLSX',
      reportView: 'summary',
      filters: { priorities: ['HIGH'] },
    });
    expect(await ok('get', pr)).toMatchObject({
      period: 'LAST_30_DAYS',
      filters: { priorities: ['HIGH'] },
    });
    expect((await call('put', pr, { filters: { sql: '1=1' } })).status).toBe(400);
    expect((await call('put', pr, { role: 'OWNER' })).status).toBe(400);
    expect(await fail('post', base(), { config: cfg({ output: { format: 'XLSX' } }) })).toEqual([
      403,
      'REPORT_FORMAT_DISABLED',
    ]);
    as('bob');
    expect(await ok('get', pr)).toEqual({});
    await prisma.reportCenterSettings.deleteMany({});
  });

  it('refuses selections that are too large for a live page', async () => {
    await task('1');
    await task('2');
    process.env.REPORT_INSIGHT_MAX_TASKS = '1';
    expect(
      await fail('post', `/workspaces/${ws}/report-insights/query/overview`, { config: cfg2() }),
    ).toEqual([422, 'REPORT_SELECTION_TOO_LARGE']);
    delete process.env.REPORT_INSIGHT_MAX_TASKS;
    expect(
      await fail('post', `/workspaces/${ws}/report-insights/query/drill`, {
        view: 'overview',
        config: cfg2(),
        drill: { metric: 'DROP_TABLE' },
      }),
    ).toEqual([400, 'REPORT_DRILL_INVALID']);
  });
});
