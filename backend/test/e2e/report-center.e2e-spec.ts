/** Report center over HTTP on a REAL PostgreSQL test database: accuracy, privacy, sharing, background work and files. */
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

describe('Report center (PostgreSQL)', () => {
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
    const s = await login('+14155590001');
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

  beforeEach(async () => {
    token = owner;
    await wipe();
    jest.restoreAllMocks();
  });

  it('counts each task once, however many people and departments it has', async () => {
    await task('Shared', { assignees: [u.alice.id, u.bob.id], departments: [eng, sales] });
    await task('Other', {});
    const r = await make({ columns: cols('title', 'assigned_to', 'department') });
    expect(r).toMatchObject({ status: 'COMPLETED', recordCount: 2, progress: 100 });
    const shared = (await rows(r.id)).find((x: any) => x.cells[0] === 'Shared');
    expect(shared.cells[1].split(', ').sort()).toEqual(['alice person', 'bob person']);
    expect(shared.cells[2].split(', ').sort()).toEqual(['Engineering', 'Sales']);
  });

  it('keeps preview, snapshot and file the same, and never changes an old report', async () => {
    const t = await task('Before, "quoted"\nline', {});
    const config = cfg({ columns: cols('title', 'task_key').reverse() });
    const p = await ok('post', `/workspaces/${ws}/report-builder/preview`, { config });
    expect(p.estimatedCount).toBe(1);
    const r = await make({ columns: config.columns });
    expect((await rows(r.id))[0].cells).toEqual(p.rows[0]);
    const csv = (await file(r.id)).body.toString('utf8');
    expect(csv).toBe(`\ufeffTask ID,Task Title\r\n${t.taskKey},"Before, ""quoted""\nline"\r\n`);

    await prisma.task.update({ where: { id: t.id }, data: { title: 'After' } });
    expect((await rows(r.id))[0].cells[1]).toContain('Before');
    const again = await ok('post', base(`/${r.id}/regenerate`), {});
    await worker.drain();
    expect(again).toMatchObject({ versionNumber: 2 });
    expect(again.id).not.toBe(r.id);
    expect((await rows(again.id))[0].cells[1]).toBe('After');
    expect((await rows(r.id))[0].cells[1]).toContain('Before');
  });

  it('writes workbooks with native dates, numbers and durations, and neutralises formulas', async () => {
    const t = await task('=HYPERLINK("http://x")', {
      dueDate: new Date('2026-03-01T10:30:00Z'),
      estimatedMinutes: 90,
    });
    await prisma.timeEntry.create({
      data: {
        workspaceId: ws,
        taskId: t.id,
        userId: ownerId,
        startedAt: day(-1),
        endedAt: day(-1),
        durationSeconds: 3600,
        entryType: 'TIMER',
        approvalStatus: 'APPROVED',
      },
    });
    const r = await make({
      columns: [
        { key: 'title', label: '=1+1' },
        ...cols('due_at', 'estimated_time', 'actual_time', 'comment_count'),
      ],
      output: { format: 'XLSX' },
    });
    const res = await file(r.id);
    expect(res.headers['cache-control']).toContain('no-store');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(res.body);
    const s = book.worksheets[0];
    expect(book.worksheets.map((w) => w.name)).toEqual(['Report', 'Summary', 'Report information']);
    expect(s.getCell('A1').value).toBe("'=1+1");
    expect(s.getCell('A2').value).toBe(`'=HYPERLINK("http://x")`);
    expect(s.getCell('B2').value).toBeInstanceOf(Date);
    expect(+(s.getCell('C2').value as Date) - Date.UTC(1899, 11, 30)).toBe(90 * 60_000);
    expect(s.getCell('C2').numFmt).toBe('[h]:mm:ss');
    expect(s.getCell('E2').value).toBe(0);
    expect(s.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(s.autoFilter).toBeTruthy();
  });

  it('filters by status, priority, dates, people and departments', async () => {
    await task('Open late', {
      dueDate: day(-3),
      priority: 'HIGH',
      assignees: [u.alice.id],
      departmentId: eng,
    });
    await task('Done late', { category: 'DONE', dueDate: day(-5), completedAt: day(-2) });
    await task('Done on time', {
      category: 'DONE',
      dueDate: day(5),
      completedAt: day(-1),
      createdAt: day(-200),
    });
    await task('Cancelled late', { category: 'CANCELLED', dueDate: day(-3) });
    await task('Archived', { isArchived: true, archivedAt: day(-1) });
    await task('No project', { projectId: null, departmentId: sales });
    expect(await titlesOf({ filters: { statusKeys: ['OVERDUE'] } })).toEqual(['Open late']);
    expect(await titlesOf({ reportType: 'OVERDUE' })).toEqual(['Done late', 'Open late']);
    expect(await titlesOf({ filters: { statusKeys: ['COMPLETED'] } })).toEqual([
      'Done late',
      'Done on time',
    ]);
    expect(await titlesOf({ filters: { statusKeys: ['ARCHIVED'] } })).toEqual(['Archived']);
    expect(await titlesOf({ filters: { archived: 'ONLY' } })).toEqual(['Archived']);
    expect(await titlesOf({ filters: { priorities: ['HIGH'] } })).toEqual(['Open late']);
    expect(await titlesOf({ scope: { memberIds: [u.alice.id], relation: 'ASSIGNED_TO' } })).toEqual(
      ['Open late'],
    );
    expect(await titlesOf({ scope: { memberIds: [u.alice.id], relation: 'CREATED_BY' } })).toEqual(
      [],
    );
    expect(await titlesOf({ scope: { departmentIds: [eng] } })).toEqual(['Open late']);
    expect(await titlesOf({ scope: { withoutProject: true } })).toEqual(['No project']);
    expect(
      await titlesOf({
        scope: { projectIds: [project] },
        filters: { priorities: ['HIGH', 'LOW'] },
      }),
    ).toEqual(['Open late']);
    // Completed in the period, whenever it was created
    expect(await titlesOf({ period: { preset: 'LAST_30_DAYS', basis: 'COMPLETED' } })).toEqual([
      'Done late',
      'Done on time',
    ]);
    expect(await titlesOf({ filters: { titleSearch: '%' } })).toEqual([]);
    expect(await titlesOf({ filters: { titleSearch: "'; DROP TABLE tasks; --" } })).toEqual([]);
    expect(await titlesOf({ filters: { overdueDays: { min: 2, max: 4 } } })).toEqual(['Open late']);
  });

  it('cuts periods at midnight of the workspace time zone', async () => {
    await prisma.workspace.update({ where: { id: ws }, data: { timezone: 'Asia/Kolkata' } });
    try {
      await task('Last minute of Jan 31', { createdAt: new Date('2026-01-31T18:29:00Z') });
      await task('First minute of Feb 1', { createdAt: new Date('2026-01-31T18:30:00Z') });
      await task('Feb 28', { createdAt: new Date('2026-02-28T18:29:59Z') });
      await task('Mar 1', { createdAt: new Date('2026-02-28T18:30:00Z') });
      const period = {
        preset: 'CUSTOM',
        basis: 'CREATED',
        startDate: '2026-02-01',
        endDate: '2026-02-28',
      };
      expect(await titlesOf({ period })).toEqual(['Feb 28', 'First minute of Feb 1']);
      expect(
        await titlesOf({
          period: { ...period, endDate: '2026-02-01', startTime: '00:00', endTime: '00:00' },
        }),
      ).toEqual(['First minute of Feb 1']);
      const r = await make({ period });
      expect(r).toMatchObject({
        timezone: 'Asia/Kolkata',
        periodLabel: '2026-02-01 to 2026-02-28',
      });
    } finally {
      await prisma.workspace.update({ where: { id: ws }, data: { timezone: 'UTC' } });
    }
    expect(
      await fail('post', base(), {
        config: cfg({
          period: { preset: 'CUSTOM', startDate: '2026-03-02', endDate: '2026-03-01' },
        }),
      }),
    ).toEqual([400, 'REPORT_CONFIG_INVALID']);
    expect(
      await fail('post', base(), {
        config: cfg({
          period: { preset: 'CUSTOM', startDate: '2026-02-30', endDate: '2026-03-01' },
        }),
      }),
    ).toEqual([400, 'REPORT_CONFIG_INVALID']);
  });

  it('refuses anything a configuration should not contain', async () => {
    for (const [extra, code] of [
      [{ where: '1=1' }, 'REPORT_CONFIG_INVALID'],
      [{ filters: { sql: 'x' } }, 'REPORT_CONFIG_INVALID'],
      [{ columns: [] }, 'REPORT_COLUMNS_REQUIRED'],
      [{ columns: cols('password_hash') }, 'REPORT_COLUMN_UNKNOWN'],
      [{ reportType: 'USERS' }, 'REPORT_CONFIG_INVALID'],
      [{ filters: { priorities: ["HIGH' OR 1=1"] } }, 'REPORT_CONFIG_INVALID'],
      [{ scope: { projectIds: ["x' OR '1'='1"] } }, 'REPORT_CONFIG_INVALID'],
    ] as Array<[object, string]>) {
      expect(await fail('post', base(), { config: cfg(extra) })).toEqual([400, code]);
    }
  });

  it('protects private self-assigned tasks at every step', async () => {
    const mine = { projectId: null, createdBy: u.alice.id, assignees: [u.alice.id] };
    await task('Alice secret', mine);
    await task('Alice public', { createdBy: u.alice.id, assignees: [u.alice.id] });
    for (const who of [undefined, 'ada', 'mia', 'bob']) {
      as(who);
      expect(await titlesOf({ columns: cols('title') })).not.toContain('Alice secret');
      expect(
        await titlesOf({ scope: { includePrivateTasks: true }, columns: cols('title') }),
      ).not.toContain('Alice secret');
    }
    as('alice');
    expect(await titlesOf()).toEqual(['Alice public']);
    const p = await make({
      scope: { includePrivateTasks: true },
      output: { format: 'CSV', name: 'Hidden name' },
    });
    expect(p).toMatchObject({ recordCount: 2, visibility: 'PRIVATE', includesPrivate: true });
    for (const sharing of [
      { visibility: 'WORKSPACE' },
      { visibility: 'RESTRICTED', userIds: [u.bob.id] },
    ]) {
      expect(
        await fail('post', base(), {
          config: cfg({ scope: { includePrivateTasks: true }, sharing }),
        }),
      ).toEqual([400, 'PRIVATE_REPORT_CANNOT_BE_SHARED']);
    }
    expect(await fail('post', base(`/${p.id}/share`), { visibility: 'WORKSPACE' })).toEqual([
      403,
      'PRIVATE_REPORT_CANNOT_BE_SHARED',
    ]);
    // Kept through rename, duplicate and regenerate
    await ok('patch', base(`/${p.id}`), { name: 'Renamed' });
    expect((await ok('post', base(`/${p.id}/duplicate`))).config.scope.includePrivateTasks).toBe(
      true,
    );
    const v2 = await ok('post', base(`/${p.id}/regenerate`), {});
    expect(v2).toMatchObject({ includesPrivate: true, visibility: 'PRIVATE' });
    // Even a direct write cannot open it
    await expect(
      prisma.generatedReport.update({ where: { id: p.id }, data: { visibility: 'WORKSPACE' } }),
    ).rejects.toThrow();
    await worker.drain();
    const assetId = (await prisma.generatedReportFile.findFirst({ where: { reportId: p.id } }))!
      .assetId;
    for (const who of [undefined, 'ada', 'mia', 'bob']) {
      as(who);
      for (const [m, s] of [
        ['get', ''],
        ['get', '/data'],
        ['get', '/status'],
        ['post', '/download-link'],
        ['post', '/favourite'],
        ['delete', ''],
      ] as Array<[Method, string]>) {
        expect((await call(m, base(`/${p.id}${s}`))).status).toBe(404);
      }
      expect(
        (await ok('get', base('?archived=false'))).items.filter((x: any) => x.id === p.id),
      ).toEqual([]);
      expect((await ok('get', base('/summary'))).private).toBe(
        (await ok('get', base('?view=mine&visibility=PRIVATE'))).meta.total,
      );
      expect((await call('get', `/files/assets/${assetId}/download`)).status).toBe(403);
    }
    as();
    const audit = JSON.stringify(
      (await ok('get', `/workspaces/${ws}/report-builder/audit?pageSize=200`)).items,
    );
    expect(audit).not.toContain(p.id);
    const logs = await prisma.auditLog.findMany({ where: { resourceId: p.id } });
    expect(JSON.stringify(logs)).not.toMatch(/Hidden name|Renamed|secret/);
    const notes = await prisma.notification.findMany({ where: { resourceId: p.id } });
    expect(notes.length).toBeGreaterThan(0);
    expect(JSON.stringify(notes)).not.toMatch(/Hidden name|Renamed|secret/);
  });

  it('does not let the owner report on a private project without membership, also in live analytics', async () => {
    const priv = await prisma.project.create({
      data: {
        workspaceId: ws,
        name: 'Quiet',
        slug: 'quiet',
        ownerId: u.mia.id,
        createdBy: u.mia.id,
        visibility: 'PRIVATE',
        identifierPrefix: 'QT',
      },
    });
    await task('In quiet project', {
      projectId: priv.id,
      createdBy: u.mia.id,
      assignees: [u.mia.id],
    });
    await task('Mia own inbox', { projectId: null, createdBy: u.mia.id, assignees: [u.mia.id] });
    await task('Normal');
    for (const who of [undefined, 'ada']) {
      as(who);
      expect(await titlesOf()).toEqual(['Normal']);
      expect(
        await fail('post', base(), { config: cfg({ scope: { projectIds: [priv.id] } }) }),
      ).toEqual([403, 'REPORT_SCOPE_DENIED']);
      const live = JSON.stringify(
        await ok('get', `/workspaces/${ws}/reports/tasks?datePreset=ALL`),
      );
      expect(live).toContain('Normal');
      expect(live).not.toMatch(/In quiet project|Mia own inbox/);
    }
    as('mia');
    expect(await titlesOf()).toContain('In quiet project');
    await prisma.project.delete({ where: { id: priv.id } });
  });

  it('limits employees to their own work and fields', async () => {
    await task('Alice task', { assignees: [u.alice.id] });
    await task('Bob task', { assignees: [u.bob.id] });
    as('alice');
    expect(await titlesOf()).toEqual(['Alice task']);
    expect(await titlesOf({ reportType: 'MY_TASKS', scope: { relation: 'ASSIGNED_TO' } })).toEqual([
      'Alice task',
    ]);
    expect(
      await fail('post', base(), { config: cfg({ scope: { memberIds: [u.bob.id] } }) }),
    ).toEqual([403, 'REPORT_SCOPE_DENIED']);
    expect(
      await fail('post', base(), {
        config: cfg({ columns: cols('title', 'assignee_employee_id') }),
      }),
    ).toEqual([403, 'REPORT_COLUMN_DENIED']);
    expect(
      await fail('post', base(), { config: cfg({ sharing: { visibility: 'WORKSPACE' } }) }),
    ).toEqual([403, 'REPORT_SHARE_DENIED']);
    const o = await ok('get', `/workspaces/${ws}/report-builder/filter-options`);
    expect(o.members.map((m: any) => m.id)).toEqual([u.alice.id]);
    expect(o.personalOnly).toBe(true);
    // A personal report never follows a user id in the request
    as();
    await task('Owner task', { assignees: [ownerId] });
    expect(await titlesOf({ reportType: 'MY_TASKS', scope: { memberIds: [u.bob.id] } })).toEqual([
      'Owner task',
    ]);
    as('mia');
    expect(await titlesOf()).toEqual([]);
    await task('Engineering task', { departmentId: eng, assignees: [u.alice.id] });
    expect(await titlesOf()).toEqual(['Engineering task']);
    expect(
      await fail('post', base(), { config: cfg({ scope: { departmentIds: [sales] } }) }),
    ).toEqual([403, 'REPORT_SCOPE_DENIED']);
    as('vic');
    expect(await fail('post', base(), { config: cfg() })).toEqual([403, 'REPORT_EXPORT_DENIED']);
  });

  it('isolates workspaces', async () => {
    await task('Inside');
    const r = await make();
    as('bob');
    const other = await prisma.workspace.create({
      data: {
        name: 'Foreign',
        slug: 'foreign-rep',
        ownerId: u.bob.id,
        createdBy: u.bob.id,
        type: 'TEAM',
      },
    });
    const foreign = (s: string) => `/workspaces/${other.id}/generated-reports${s}`;
    for (const s of ['', '/data', '/status'])
      expect((await call('get', foreign(`/${r.id}${s}`))).status).toBe(404);
    expect(
      await fail('post', foreign(''), { config: cfg({ scope: { projectIds: [project] } }) }),
    ).toEqual([403, 'REPORT_SCOPE_DENIED']);
    expect(
      await fail('post', foreign(''), { config: cfg({ scope: { departmentIds: [eng] } }) }),
    ).toEqual([403, 'REPORT_SCOPE_DENIED']);
    expect(
      await fail('post', foreign(''), { config: cfg({ scope: { memberIds: [u.alice.id] } }) }),
    ).toEqual([403, 'REPORT_SCOPE_DENIED']);
    const own = await ok('post', foreign(''), { config: cfg() });
    await worker.drain();
    expect((await ok('get', foreign(`/${own.id}`))).recordCount).toBe(0);
    as('alice');
    expect((await call('get', foreign(''))).status).toBe(403);
    expect((await call('post', foreign(''), { config: cfg() })).status).toBe(403);
    await prisma.workspaceSubscription.deleteMany({ where: { workspaceId: other.id } });
    await prisma.workspace.delete({ where: { id: other.id } });
  });

  it('shares only with people who can already see everything in the report', async () => {
    await task('Eng one', { departmentId: eng, assignees: [u.alice.id] });
    await task('Sales one', { departmentId: sales });
    const all = await make();
    expect(
      await fail('post', base(`/${all.id}/share`), {
        visibility: 'RESTRICTED',
        userIds: [u.mia.id],
      }),
    ).toEqual([403, 'REPORT_SHARE_EXCEEDS_ACCESS']);
    const engReport = await make({ scope: { departmentIds: [eng] } });
    const shared = await ok('post', base(`/${engReport.id}/share`), {
      visibility: 'RESTRICTED',
      userIds: [u.mia.id],
    });
    expect(shared.grants).toHaveLength(1);
    expect(
      await prisma.notification.count({
        where: { recipientUserId: u.mia.id, type: 'REPORT_SHARED', resourceId: engReport.id },
      }),
    ).toBe(1);
    as('mia');
    expect((await rows(engReport.id)).length).toBe(1);
    expect((await file(engReport.id)).status).toBe(200);
    expect((await call('get', base(`/${all.id}`))).status).toBe(404);
    as('max');
    expect((await call('get', base(`/${engReport.id}`))).status).toBe(404);
    // Access that narrows later closes the report
    await prisma.departmentMember.deleteMany({ where: { departmentId: eng, userId: u.mia.id } });
    await prisma.department.update({ where: { id: eng }, data: { managerId: null } });
    as('mia');
    expect((await call('get', base(`/${engReport.id}/data`))).status).toBe(404);
    await prisma.department.update({ where: { id: eng }, data: { managerId: u.mia.id } });
    await prisma.departmentMember.create({
      data: { departmentId: eng, userId: u.mia.id, departmentRole: 'MANAGER', addedBy: ownerId },
    });
    expect((await call('get', base(`/${engReport.id}`))).status).toBe(200);
    as();
    await ok('delete', base(`/${engReport.id}/share/${shared.grants[0].id}`));
    as('mia');
    expect((await call('get', base(`/${engReport.id}`))).status).toBe(404);
    // Workspace visibility still depends on each person's data
    as();
    await ok('post', base(`/${all.id}/share`), { visibility: 'WORKSPACE' });
    as('ada');
    expect((await call('get', base(`/${all.id}`))).status).toBe(200);
    expect((await ok('get', base())).items.map((x: any) => x.id)).toEqual([all.id]);
    as('mia');
    expect((await ok('get', base())).items).toEqual([]);
    expect((await ok('get', base('/summary'))).all).toBe(0);
    // Chosen when the report is created, checked when it is finished
    as();
    const r = await make({ sharing: { visibility: 'RESTRICTED', userIds: [u.ada.id, u.mia.id] } });
    expect(r.grants.map((g: any) => g.name)).toEqual(['ada person']);
    expect(r.notice).toContain('mia person');
  });

  it('rechecks permissions in the worker and when old reports are opened', async () => {
    await task('Alice task', { assignees: [u.alice.id] });
    as('ada');
    const before = await make();
    const queued = await queue();
    const member = await prisma.workspaceMembership.findFirstOrThrow({
      where: { workspaceId: ws, userId: u.ada.id },
    });
    const employee = await prisma.workspaceMembership.findFirstOrThrow({
      where: { workspaceId: ws, userId: u.alice.id },
    });
    await prisma.workspaceMembership.update({
      where: { id: member.id },
      data: { roleId: employee.roleId },
    });
    authz.invalidatePermissionCache(ws, u.ada.id, false);
    expect(await fail('get', base(`/${before.id}/data`))).toEqual([403, 'REPORT_ACCESS_CHANGED']);
    expect(await fail('post', base(`/${before.id}/download-link`))).toEqual([
      403,
      'REPORT_ACCESS_CHANGED',
    ]);
    await worker.drain();
    // Generated again with today's rights: nothing of what an administrator saw
    expect((await ok('get', base(`/${queued.id}`))).recordCount).toBe(0);

    const q2 = await queue();
    await prisma.workspaceMembership.update({
      where: { id: member.id },
      data: { status: 'REMOVED' },
    });
    authz.invalidatePermissionCache(ws, u.ada.id, false);
    await worker.drain();
    expect((await prisma.generatedReport.findUniqueOrThrow({ where: { id: q2.id } })).status).toBe(
      'FAILED',
    );
    expect((await call('get', base(`/${before.id}`))).status).toBe(403);
    await prisma.workspaceMembership.update({
      where: { id: member.id },
      data: { roleId: member.roleId, status: 'ACTIVE' },
    });
    authz.invalidatePermissionCache(ws, u.ada.id, false);
  });

  it('binds download links to person, report and time', async () => {
    await task('X');
    const r = await make();
    const l = await ok('post', base(`/${r.id}/download-link`));
    const path_ = l.url as string;
    expect((await call('get', base(`/${r.id}/download`))).status).toBe(403);
    expect((await call('get', `${path_}x`)).status).toBe(403);
    expect((await (request(app.getHttpServer()) as any).get(`/api/v1${path_}`)).status).toBe(401);
    as('ada');
    expect((await call('get', path_)).status).toBe(403);
    as();
    process.env.REPORT_DOWNLOAD_LINK_TTL_SECONDS = '1';
    const short = await ok('post', base(`/${r.id}/download-link`));
    delete process.env.REPORT_DOWNLOAD_LINK_TTL_SECONDS;
    await new Promise((x) => setTimeout(x, 1100));
    expect(await fail('get', short.url)).toEqual([410, 'REPORT_LINK_EXPIRED']);
    // A vanished file is reported, not served empty
    const f = await prisma.generatedReportFile.findFirstOrThrow({ where: { reportId: r.id } });
    fs.unlinkSync(path.resolve(process.cwd(), 'uploads', f.storageKey));
    expect(await fail('get', path_)).toEqual([404, 'REPORT_FILE_MISSING']);
  });

  it('makes file names safe', async () => {
    await task('X');
    const r = await make({ output: { format: 'CSV', name: '../../etc/pass"wd.csv.csv' } });
    expect(r.fileName).toBe('etc-pass-wd.csv');
    const res = await file(r.id);
    expect(res.headers['content-disposition']).toContain('filename="etc-pass-wd.csv"');
    expect(
      (await prisma.generatedReportFile.findFirstOrThrow({ where: { reportId: r.id } })).storageKey,
    ).not.toContain('pass');
    const auto = await make({
      period: { preset: 'LAST_30_DAYS' },
      scope: { departmentIds: [eng] },
    });
    expect(auto.fileName).toBe('Report Co - Engineering - Task Report - Last 30 Days.csv');
  });

  it('creates one report per request key, also for simultaneous requests', async () => {
    const body = { config: cfg(), idempotencyKey: 'same-key-12345' };
    limiter.memoryStore.clear();
    const results = await Promise.all([1, 2, 3, 4].map(() => call('post', base(), body)));
    expect(new Set(results.map((r) => r.body.data?.id)).size).toBe(1);
    expect(await prisma.generatedReport.count()).toBe(1);
    expect(await prisma.reportGenerationJob.count()).toBe(1);
  });

  it('limits how much one person can queue', async () => {
    process.env.REPORT_MAX_ACTIVE_PER_USER = '2';
    await queue();
    await queue();
    expect(await fail('post', base(), { config: cfg() })).toEqual([429, 'REPORT_LIMIT_REACHED']);
    process.env.REPORT_MAX_ACTIVE_PER_USER = '50';
  });

  it('retries passing failures with a delay, then gives up cleanly, then lets people retry', async () => {
    await task('X');
    const spy = jest
      .spyOn(storage, 'storeGeneratedFile')
      .mockRejectedValue(new Error('disk on fire at /secret/path'));
    const r = await queue();
    for (let i = 0; i < 6; i++) {
      await worker.drain();
      await new Promise((x) => setTimeout(x, 60));
    }
    expect(spy).toHaveBeenCalledTimes(3);
    const failed = await ok('get', base(`/${r.id}`));
    expect(failed).toMatchObject({ status: 'FAILED', recordCount: null });
    expect(JSON.stringify(failed)).not.toContain('secret');
    expect(await prisma.generatedReportRow.count({ where: { reportId: r.id } })).toBe(0);
    expect((await call('get', base(`/${r.id}/data`))).status).toBe(404);
    spy.mockRestore();
    await ok('post', base(`/${r.id}/retry`));
    await worker.drain();
    expect((await ok('get', base(`/${r.id}`))).status).toBe('COMPLETED');
  });

  it('is completed only when the stored file was verified', async () => {
    await task('X');
    const { LocalStorageDriver } =
      await import('../../src/modules/integrations/local-storage.driver');
    jest
      .spyOn(LocalStorageDriver.prototype, 'headObject')
      .mockResolvedValue({ exists: true, sizeBytes: 1 });
    const r = await queue();
    await worker.drain();
    expect((await ok('get', base(`/${r.id}`))).status).not.toBe('COMPLETED');
    expect(await prisma.generatedReportFile.count()).toBe(0);
  });

  it('cancels queued and running reports and leaves nothing behind', async () => {
    await task('X');
    const q = await queue();
    expect((await ok('post', base(`/${q.id}/cancel`))).status).toBe('CANCELLED');
    expect(await worker.drain()).toBe(0);

    const running = await queue();
    const { ReportQueryService } =
      await import('../../src/modules/reports/center/report-query.service');
    const query = app.get(ReportQueryService);
    const real = query.rows.bind(query);
    jest.spyOn(query, 'rows').mockImplementation(async (...args: any[]) => {
      await ok('post', base(`/${running.id}/cancel`));
      return (real as any)(...args);
    });
    await worker.drain();
    expect((await ok('get', base(`/${running.id}`))).status).toBe('CANCELLED');
    expect(await prisma.generatedReportRow.count()).toBe(0);
    expect(await prisma.generatedReportFile.count()).toBe(0);
    expect(
      fs.readdirSync(require('os').tmpdir()).filter((n: string) => n.startsWith('atmp-report-')),
    ).toEqual([]);
  });

  it('takes over from a worker that stopped, and shuts out the one that comes back', async () => {
    await task('X');
    const r = await queue();
    const lost = await worker.claim();
    expect(await worker.claim()).toBeNull();
    await prisma.reportGenerationJob.update({
      where: { id: lost.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    await worker.drain();
    expect((await ok('get', base(`/${r.id}`))).status).toBe('COMPLETED');
    await worker.process(lost); // The old worker wakes up
    const after = await ok('get', base(`/${r.id}`));
    expect(after).toMatchObject({ status: 'COMPLETED', recordCount: 1 });
    expect(await prisma.generatedReportFile.count({ where: { reportId: r.id } })).toBe(1);
    expect((await rows(r.id)).length).toBe(1);
  });

  it('two workers never run the same job', async () => {
    await queue();
    await queue();
    const [x, y] = await Promise.all([worker.claim(), worker.claim()]);
    expect(x.id).not.toBe(y.id);
  });

  it('generates thousands of rows in batches and refuses more than the limit', async () => {
    await prisma.task.createMany({
      data: Array.from({ length: 5000 }, (_, i) => ({
        workspaceId: ws,
        projectId: project,
        taskNumber: 10_000 + i,
        taskKey: `BIG-${i}`,
        title: `Row ${String(i).padStart(5, '0')}`,
        statusId: statusBy.NOT_STARTED,
        createdBy: ownerId,
        ownerId,
      })),
    });
    const r = await make({ output: { format: 'XLSX' } });
    expect(r).toMatchObject({ status: 'COMPLETED', recordCount: 5000 });
    const p2 = await ok('get', base(`/${r.id}/data?page=2&pageSize=100&sort=title&direction=asc`));
    expect(p2.meta).toMatchObject({ total: 5000, totalPages: 50 });
    expect(p2.rows[0].cells[1]).toBe('Row 00100');
    expect((await ok('get', base(`/${r.id}/data?search=Row%2000042`))).meta.total).toBe(1);
    process.env.REPORT_MAX_ROWS = '4999';
    const big = await make();
    delete process.env.REPORT_MAX_ROWS;
    expect(big).toMatchObject({ status: 'FAILED' });
    expect(big.failureMessage).toContain('4,999');
  }, 120_000);

  it('reports time without inventing or doubling it', async () => {
    const t = await task('Timed', { assignees: [u.alice.id] });
    const none = await task('Untimed', {});
    void none;
    const at = (h: number) => new Date(Date.UTC(2026, 4, 4, h));
    const entry = (d: any) =>
      prisma.timeEntry.create({
        data: {
          workspaceId: ws,
          taskId: t.id,
          userId: u.alice.id,
          entryType: 'TIMER',
          approvalStatus: 'APPROVED',
          ...d,
        },
      });
    await entry({ startedAt: at(9), endedAt: at(11), durationSeconds: 7200 });
    await entry({ startedAt: at(10), endedAt: at(12), durationSeconds: 7200 }); // Overlaps by one hour
    await entry({
      startedAt: at(9),
      endedAt: at(10),
      durationSeconds: 1800,
      entryType: 'MANUAL',
      isBillable: true,
    });
    await entry({
      startedAt: at(14),
      endedAt: at(15),
      durationSeconds: 3600,
      approvalStatus: 'REJECTED',
    });
    await entry({ startedAt: at(16) }); // Running
    await entry({
      startedAt: at(17),
      endedAt: at(18),
      durationSeconds: 3600,
      deletedAt: new Date(),
    });
    const r = await make({
      columns: cols('title', 'actual_time', 'billable_time', 'session_count'),
    });
    const by = Object.fromEntries(
      (await rows(r.id)).map((x: any) => [x.cells[0], x.cells.slice(1)]),
    );
    expect(by.Timed).toEqual([3 * 3600 + 1800, 1800, 4]);
    expect(by.Untimed).toEqual([null, null, 0]);
    const log = await make({
      reportType: 'TIME_LOG',
      columns: cols('session_person', 'session_duration', 'session_state'),
      period: {
        preset: 'CUSTOM',
        basis: 'SESSION',
        startDate: '2026-05-04',
        endDate: '2026-05-04',
      },
    });
    const sessions = await rows(log.id);
    expect(sessions).toHaveLength(5);
    expect(sessions.find((x: any) => x.cells[2] === 'Running').cells[1]).toBeNull();
    // Bob works on the same task but sees only his own sessions
    await prisma.taskAssignment.create({
      data: { workspaceId: ws, taskId: t.id, userId: u.bob.id, assignedBy: ownerId },
    });
    await entry({ userId: u.bob.id, startedAt: at(9), endedAt: at(10), durationSeconds: 60 });
    as('bob');
    const own = await make({
      reportType: 'TIME_LOG',
      columns: cols('session_person', 'session_duration'),
    });
    expect((await rows(own.id)).map((x: any) => x.cells)).toEqual([['bob person', 60]]);
  });

  it('keeps approval requests, attempts and tasks apart', async () => {
    const t = await task('Needs approval', { requiresApproval: true, approvalStatus: 'APPROVED' });
    const q = await prisma.approvalRequest.create({
      data: {
        workspaceId: ws,
        taskId: t.id,
        requestedById: u.alice.id,
        title: 'Sign off',
        status: 'APPROVED',
        submissionVersion: 2,
        requestedAt: day(-3),
        resolvedAt: day(-1),
        resolvedById: ownerId,
        submissions: {
          create: [1, 2].map((version) => ({
            version,
            submittedById: u.alice.id,
            submittedAt: day(-4 + version),
          })),
        },
        decisions: {
          create: [
            {
              stageIndex: 1,
              approverId: ownerId,
              decision: 'REJECT',
              rejectionReason: 'Too short',
              submissionVersion: 1,
              decidedAt: day(-2.5),
            },
            {
              stageIndex: 1,
              approverId: ownerId,
              decision: 'APPROVE',
              submissionVersion: 2,
              decidedAt: day(-1),
            },
          ],
        },
      },
    });
    void q;
    const req = await make({
      reportType: 'APPROVAL',
      mode: 'REQUESTS',
      columns: cols('request_title', 'request_status', 'request_attempts', 'request_turnaround'),
    });
    expect((await rows(req.id)).map((x: any) => x.cells)).toEqual([
      ['Sign off', 'Approved', 2, 2 * 86400],
    ]);
    const att = await make({
      reportType: 'APPROVAL',
      mode: 'ATTEMPTS',
      columns: cols('request_attempt', 'request_status', 'request_rejection_reason'),
    });
    expect((await rows(att.id)).map((x: any) => x.cells)).toEqual([
      [2, 'Approve', null],
      [1, 'Reject', 'Too short'],
    ]);
    const tasks = await make({ columns: cols('title', 'approval_attempts', 'rejection_reason') });
    expect((await rows(tasks.id)).map((x: any) => x.cells)).toEqual([
      ['Needs approval', 2, 'Too short'],
    ]);
  });

  it('tells recurring templates from their occurrences', async () => {
    const tpl = await task('Weekly template', {});
    const rule = await prisma.recurrenceRule.create({
      data: {
        workspaceId: ws,
        sourceTaskId: tpl.id,
        recurrenceType: 'WEEKLY',
        startsAt: day(-14),
        nextOccurrenceAt: day(7),
        occurrenceCount: 2,
      },
    });
    for (const i of [1, 2]) {
      const o = await task(`Occurrence ${i}`, {
        category: i === 1 ? 'DONE' : 'NOT_STARTED',
        isRecurrenceOccurrence: true,
        recurrenceSeriesId: rule.id,
      });
      await prisma.taskOccurrence.create({
        data: {
          workspaceId: ws,
          recurrenceRuleId: rule.id,
          taskId: o.id,
          occurrenceIndex: i,
          scheduledFor: day(-14 + 7 * i),
        },
      });
    }
    const occ = await make({
      reportType: 'RECURRING',
      mode: 'OCCURRENCES',
      columns: cols('title', 'recurrence_template', 'occurrence_number'),
    });
    expect((await rows(occ.id)).map((x: any) => x.cells)).toEqual([
      ['Occurrence 2', tpl.taskKey, 2],
      ['Occurrence 1', tpl.taskKey, 1],
    ]);
    const conf = await make({
      reportType: 'RECURRING',
      mode: 'CONFIGURATION',
      columns: cols('title', 'recurrence_frequency', 'occurrence_count'),
    });
    expect((await rows(conf.id)).map((x: any) => x.cells)).toEqual([
      ['Weekly template', 'Weekly', 2],
    ]);
    expect(
      await titlesOf({
        reportType: 'RECURRING',
        mode: 'OCCURRENCES',
        filters: { statusKeys: ['COMPLETED'] },
      }),
    ).toEqual(['Occurrence 1']);
  });

  it('keeps clients inside their projects, shared tasks and safe columns', async () => {
    const userC = await prisma.user.create({
      data: {
        phoneNumber: '+14155590099',
        displayName: 'Cleo Client',
        accountType: 'EXTERNAL_CLIENT',
      },
    });
    const client = await prisma.client.create({
      data: { workspaceId: ws, name: 'Cleo Co', userId: userC.id, createdBy: ownerId },
    });
    const link = await prisma.projectClient.create({
      data: {
        workspaceId: ws,
        projectId: project,
        clientId: client.id,
        userId: userC.id,
        status: 'ACTIVE',
        permissionsJson: '{}',
      },
    });
    const other = await prisma.project.create({
      data: {
        workspaceId: ws,
        name: 'Other',
        slug: 'other-p',
        ownerId,
        createdBy: ownerId,
        identifierPrefix: 'OTH',
      },
    });
    await task('Shared with client', { visibility: 'CLIENT_VISIBLE', assignees: [u.alice.id] });
    await task('Selected client', {
      visibility: 'SELECTED_CLIENTS',
      visibleClientIds: JSON.stringify([client.id]),
    });
    await task('Other client', {
      visibility: 'SELECTED_CLIENTS',
      visibleClientIds: JSON.stringify(['someone-else']),
    });
    await task('Internal');
    await task('Elsewhere', { projectId: other.id, visibility: 'CLIENT_VISIBLE' });
    limiter.memoryStore.clear();
    const c = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/send-otp')
        .send({ phoneNumber: '+14155590099' })
    ).body.data;
    limiter.memoryStore.clear();
    const s = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/verify-otp')
        .send({ challengeId: c.challengeId, otp: '246810' })
    ).body.data;
    token = s.tokens.accessToken;
    expect(await titlesOf({ columns: cols('title', 'status') })).toEqual([
      'Selected client',
      'Shared with client',
    ]);
    for (const key of [
      'assigned_to',
      'actual_time',
      'description',
      'comment_count',
      'created_by',
    ]) {
      expect(await fail('post', base(), { config: cfg({ columns: cols(key) }) })).toEqual([
        403,
        'REPORT_COLUMN_DENIED',
      ]);
    }
    expect(
      await fail('post', base(), {
        config: cfg({ reportType: 'TIME_LOG', columns: cols('title') }),
      }),
    ).toEqual([403, 'REPORT_TYPE_DENIED']);
    expect(
      await fail('post', base(), {
        config: cfg({ columns: cols('title'), scope: { projectIds: [other.id] } }),
      }),
    ).toEqual([403, 'REPORT_SCOPE_DENIED']);
    expect(
      await fail('post', base(), {
        config: cfg({ columns: cols('title'), sharing: { visibility: 'WORKSPACE' } }),
      }),
    ).toEqual([403, 'REPORT_SHARE_DENIED']);
    const o = await ok('get', `/workspaces/${ws}/report-builder/filter-options`);
    expect([o.members, o.departments, o.recipients.members, o.labels]).toEqual([[], [], [], []]);
    await prisma.projectClient.update({
      where: { id: link.id },
      data: { permissionsJson: '{"viewSharedTasks":false}' },
    });
    expect((await call('get', base())).status).toBe(403);
    await prisma.project.delete({ where: { id: other.id } });
  });

  it('saves templates that recalculate periods and never keep rights', async () => {
    await task('X', { departmentId: eng, assignees: [u.alice.id] });
    const tpl = `/workspaces/${ws}/report-templates`;
    const config = cfg({ period: { preset: 'LAST_7_DAYS', basis: 'CREATED' } });
    const t = await ok('post', tpl, { name: 'Weekly', config, scope: 'WORKSPACE' });
    const r = await ok('post', `${tpl}/${t.id}/generate`, {});
    await prisma.reportTemplate.update({ where: { id: t.id }, data: { createdAt: day(-90) } });
    await worker.drain();
    const done = await prisma.generatedReport.findUniqueOrThrow({ where: { id: r.id } });
    expect(+done.periodEnd!).toBeGreaterThan(Date.now());
    expect(+done.periodEnd! - +done.periodStart!).toBe(7 * 86_400_000);
    as('alice');
    const list = await ok('get', tpl);
    expect(list.map((x: any) => [x.name, x.canEdit])).toEqual([['Weekly', false]]);
    expect(await fail('patch', `${tpl}/${t.id}`, { name: 'Mine' })).toEqual([
      403,
      'REPORT_TEMPLATE_DENIED',
    ]);
    expect(await fail('post', tpl, { name: 'W', config, scope: 'WORKSPACE' })).toEqual([
      403,
      'REPORT_TEMPLATE_DENIED',
    ]);
    const mine = await ok('post', `${tpl}/${t.id}/generate`, {});
    await worker.drain();
    expect((await ok('get', base(`/${mine.id}`))).recordCount).toBe(1); // Her own task, by her own rights
    const p = await ok('post', tpl, {
      name: 'Private',
      config: cfg({ scope: { includePrivateTasks: true } }),
    });
    as();
    expect((await call('get', `${tpl}/${p.id}`)).status).toBe(404);
    await ok('post', `${tpl}/${t.id}/favourite`);
    expect((await ok('get', tpl))[0]).toMatchObject({ isFavourite: true });
    await ok('delete', `${tpl}/${t.id}`);
    expect((await call('post', `${tpl}/${t.id}/generate`, {})).status).toBe(404);
  });

  it('searches, sorts, filters, archives and deletes', async () => {
    await task('X');
    const a1 = await make({ output: { format: 'CSV', name: 'Alpha 100%' } });
    const b1 = await make({
      output: { format: 'XLSX', name: 'Beta' },
      scope: { projectIds: [project] },
    });
    const ids = async (q: string) => (await ok('get', base(q))).items.map((x: any) => x.id);
    expect(await ids('?search=alp')).toEqual([a1.id]);
    expect(await ids('?search=100%25')).toEqual([a1.id]);
    expect(await ids('?sort=name_desc')).toEqual([b1.id, a1.id]);
    expect(await ids('?sort=oldest')).toEqual([a1.id, b1.id]);
    expect(await ids('?format=XLSX')).toEqual([b1.id]);
    expect(await ids(`?projectId=${project}`)).toEqual([b1.id]);
    expect(await ids('?types=TIME_LOG')).toEqual([]);
    expect(await ids('?pageSize=1&page=2&sort=oldest')).toEqual([b1.id]);
    await ok('post', base(`/${b1.id}/favourite`));
    expect(await ids('?favourite=true')).toEqual([b1.id]);
    await rows(a1.id);
    await ok('get', base(`/${a1.id}/data`));
    expect(await ids('?view=recent')).toEqual([a1.id]);
    await ok('post', base(`/${a1.id}/archive`));
    expect(await ids('')).toEqual([b1.id]);
    expect(await ids('?archived=true')).toEqual([a1.id]);
    expect((await ok('get', base('/summary'))).all).toBe(1);
    await ok('post', base(`/${a1.id}/restore`));
    const f = await prisma.generatedReportFile.findFirstOrThrow({ where: { reportId: b1.id } });
    const disk = path.resolve(process.cwd(), 'uploads', f.storageKey);
    expect(fs.existsSync(disk)).toBe(true);
    await ok('delete', base(`/${b1.id}`));
    expect(fs.existsSync(disk)).toBe(false);
    expect(await prisma.generatedReportRow.count({ where: { reportId: b1.id } })).toBe(0);
    expect((await call('get', base(`/${b1.id}`))).status).toBe(404);
    const actions = (
      await prisma.auditLog.findMany({ where: { resourceId: { in: [a1.id, b1.id] } } })
    ).map((l) => l.action);
    for (const x of [
      'REPORT_CREATED',
      'REPORT_GENERATION_STARTED',
      'REPORT_GENERATION_COMPLETED',
      'REPORT_OPENED',
      'REPORT_ARCHIVED',
      'REPORT_RESTORED',
      'REPORT_DELETED',
    ]) {
      expect(actions).toContain(x);
    }
  });

  it('expires reports, removes their files, and respects settings', async () => {
    await task('X');
    const r = await make();
    const f = await prisma.generatedReportFile.findFirstOrThrow({ where: { reportId: r.id } });
    await worker.maintain(day(28));
    expect(
      await prisma.notification.count({ where: { resourceId: r.id, type: 'REPORT_EXPIRING' } }),
    ).toBe(1);
    await worker.maintain(day(31));
    expect((await ok('get', base(`/${r.id}`))).status).toBe('EXPIRED');
    expect(fs.existsSync(path.resolve(process.cwd(), 'uploads', f.storageKey))).toBe(false);
    expect((await call('get', base(`/${r.id}/data`))).status).toBe(404);
    await ok('put', `/workspaces/${ws}/report-builder/settings`, {
      retentionDays: 7,
      expiryNoticeDays: 1,
      weekStartsOn: 0,
    });
    const s = await make();
    expect(Math.round((+new Date(s.expiresAt) - +new Date(s.completedAt)) / 86_400_000)).toBe(7);
    as('alice');
    expect(
      (await call('put', `/workspaces/${ws}/report-builder/settings`, { retentionDays: 1 })).status,
    ).toBe(403);
    expect((await call('get', `/workspaces/${ws}/report-builder/audit`)).status).toBe(403);
    await prisma.reportCenterSettings.deleteMany({});
  });

  it('follows the subscription', async () => {
    const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
      where: { workspaceId: ws },
    });
    const { EntitlementsService } =
      await import('../../src/modules/saas/core/entitlements.service');
    await prisma.workspaceSubscription.update({
      where: { workspaceId: ws },
      data: { overrides: JSON.stringify({ limits: { seats: null, report_exports: 0 } }) },
    });
    app.get(EntitlementsService).invalidate(ws);
    expect(await fail('post', base(), { config: cfg() })).toEqual([403, 'PLAN_LIMIT_REACHED']);
    await prisma.workspaceSubscription.update({
      where: { workspaceId: ws },
      data: { overrides: sub.overrides },
    });
    app.get(EntitlementsService).invalidate(ws);
  });

  it('closes personal reports for the team when the owner turns them off', async () => {
    const policy = await ok('get', `/workspaces/${ws}/team-access`);
    expect(JSON.stringify(policy)).toContain('my_reports');
    await prisma.workspaceSettings.update({
      where: { workspaceId: ws },
      data: {
        accessPolicy: JSON.stringify({ teamAccess: { sections: { my_reports: { team: false } } } }),
      },
    });
    authz.invalidatePermissionCache(ws, undefined, false);
    as('alice');
    expect((await call('get', base())).status).toBe(403);
    await prisma.workspaceSettings.update({
      where: { workspaceId: ws },
      data: { accessPolicy: null },
    });
    authz.invalidatePermissionCache(ws, undefined, false);
    expect((await call('get', base())).status).toBe(200);
  });
});
