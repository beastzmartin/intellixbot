/**
 * Data retention (DEC-344) on a REAL PostgreSQL test database: plan (report) → export + verify + notice (apply)
 * → delete after the notice period, with payroll-month protection, subtree protection, archive-only completed
 * tasks, legal hold, tenant isolation, export download authorization and the export-checksum safety stop.
 * Uses its own database (task_management_retention_test) — never the shared test database.
 */
import * as fs from 'fs';
import * as path from 'path';

function testUrl(): string {
  if (process.env.RETENTION_TEST_DATABASE_URL) return process.env.RETENTION_TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace(/\/[^/?]+(\?|$)/, '/task_management_retention_test$1');
}
const URL_ = testUrl();
if (!/_retention_test(\?|$)/.test(URL_))
  throw new Error('Refusing to run against a non-test database.');

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const DAY = 86_400_000;
const monthsAgo = (n: number) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 10));
};
const mk = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

describe('Data retention (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let retention: any;
  const users: Record<'a' | 'b', { token: string; id: string; ws: string }> = {} as never;
  const ids: Record<string, string> = {};

  const as = (who: 'a' | 'b') => ({
    call: async (method: 'get' | 'post' | 'put', p: string, body?: object) => {
      limiter.memoryStore.clear();
      let r = (request(app.getHttpServer()) as any)
        [method](`/api/v1${p}`)
        .set('Authorization', `Bearer ${users[who].token}`);
      if (body) r = r.send(body);
      return r;
    },
  });

  async function signUp(who: 'a' | 'b', phone: string, name: string) {
    const c = (
      await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: phone })
    ).body.data;
    const s = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/verify-otp')
        .send({ challengeId: c.challengeId, otp: '246810' })
    ).body.data;
    users[who] = { token: s.tokens.accessToken, id: s.user.id, ws: '' };
    await prisma.user.update({
      where: { id: s.user.id },
      data: { email: `${who}-owner@example.test` },
    });
    const on = await as(who).call('post', '/users/me/onboarding', {
      displayName: name,
      workspaceName: `${name} Co`,
      workspaceType: 'BUSINESS',
    });
    if (on.status >= 400) throw new Error(JSON.stringify(on.body));
    const ctx = (await as(who).call('get', '/me/context')).body.data;
    users[who].ws = ctx.workspaces.find((w: any) => w.type !== 'PERSONAL').id;
  }

  async function seed(who: 'a' | 'b') {
    const { ws, id: userId } = users[who];
    const e1 = await prisma.employee.create({
      data: { workspaceId: ws, employeeCode: `${who}-1`, fullName: `${who} One` },
    });
    const e2 = await prisma.employee.create({
      data: { workspaceId: ws, employeeCode: `${who}-2`, fullName: `${who} Two` },
    });
    const att = async (employeeId: string, date: Date, status = 'PRESENT', workMinutes = 480) =>
      prisma.attendanceRecord.create({
        data: { workspaceId: ws, employeeId, date, status, workMinutes, payableUnits: 1 },
      });
    await att(e1.id, monthsAgo(14), 'PRESENT');
    await att(e1.id, new Date(monthsAgo(14).getTime() + DAY), 'LATE', 400);
    await att(e2.id, monthsAgo(14), 'ABSENT', 0);
    await att(e2.id, monthsAgo(15), 'PRESENT'); // payroll for this month is still a draft → kept
    await att(e1.id, monthsAgo(2), 'PRESENT'); // recent → kept
    await prisma.hrmsPayrollRun.create({
      data: {
        workspaceId: ws,
        runNumber: `${who}-PR-1`,
        periodKey: mk(monthsAgo(15)),
        periodStart: monthsAgo(15),
        periodEnd: monthsAgo(15),
        preparedById: userId,
        status: 'DRAFT',
      },
    });
    const boot = await as(who).call('post', `/workspaces/${ws}/tasks/unified`, {
      title: 'bootstrap',
    });
    if (boot.status >= 400) throw new Error(JSON.stringify(boot.body));
    const bootTask = boot.body.data.task || boot.body.data.tasks?.[0] || boot.body.data;
    const statusId = (await prisma.task.findUniqueOrThrow({ where: { id: bootTask.id } })).statusId;
    let n = 100;
    const task = (title: string, extra: object = {}) =>
      prisma.task.create({
        data: {
          workspaceId: ws,
          title,
          taskNumber: ++n,
          taskKey: `${who.toUpperCase()}-${n}`,
          statusId,
          createdBy: userId,
          ownerId: userId,
          ...extra,
        },
      });
    const oldTrash = await task('old trash', { deletedAt: monthsAgo(13) });
    await prisma.taskComment.create({
      data: {
        workspaceId: ws,
        taskId: oldTrash.id,
        authorId: userId,
        content: '=SUM(A1) "quoted", comma',
      },
    });
    await task('recent trash', { deletedAt: monthsAgo(1) });
    await task('old completed', { completedAt: monthsAgo(13) });
    const open = await task('old open task', { createdAt: monthsAgo(20) });
    const parent = await task('old trashed parent', { deletedAt: monthsAgo(13) });
    await task('live child', { parentTaskId: parent.id });
    await prisma.taskActivity.create({
      data: {
        workspaceId: ws,
        taskId: open.id,
        actorId: userId,
        activityType: 'task.old',
        createdAt: monthsAgo(13),
      },
    });
    await prisma.taskActivity.create({
      data: { workspaceId: ws, taskId: open.id, actorId: userId, activityType: 'task.new' },
    });
    ids[`${who}OldTrash`] = oldTrash.id;
    ids[`${who}Parent`] = parent.id;
  }

  const counts = async (ws: string) => ({
    attendance: await prisma.attendanceRecord.count({ where: { workspaceId: ws } }),
    tasks: await prisma.task.count({ where: { workspaceId: ws } }),
    archived: await prisma.task.count({ where: { workspaceId: ws, isArchived: true } }),
    activity: await prisma.taskActivity.count({
      where: { workspaceId: ws, activityType: { in: ['task.old', 'task.new'] } },
    }),
  });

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
    delete process.env.DATA_RETENTION_MODE;
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } =
      await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } =
      await import('../../src/modules/auth/services/rate-limiter.service');
    const { DataRetentionService } =
      await import('../../src/modules/data-retention/data-retention.service');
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
    retention = app.get(DataRetentionService);
    await signUp('a', '+14155580101', 'Asha');
    await signUp('b', '+14155580102', 'Bilal');
    await seed('a');
    await seed('b');
  }, 180_000);

  afterAll(async () => {
    const exportsDir = path.join(process.cwd(), 'uploads', 'ws');
    for (const who of ['a', 'b'] as const) {
      if (users[who]?.ws)
        fs.rmSync(path.join(exportsDir, users[who].ws), { recursive: true, force: true });
    }
    await app?.close();
    await prisma.$disconnect();
  });

  it('report mode only counts', async () => {
    const before = await counts(users.a.ws);
    const run = await retention.processWorkspace(users.a.ws, new Date(), 'REPORT');
    expect(run.status).toBe('PLANNED');
    const items = JSON.parse(run.itemsJson);
    const due = (c: string) => items.find((i: any) => i.category === c).due;
    expect(due('ATTENDANCE')).toBe(3);
    expect(items.find((i: any) => i.category === 'ATTENDANCE').skipped).toBe(1);
    expect(due('TASK_TRASH')).toBe(1); // parent with a live child is not counted
    expect(due('TASK_ACTIVITY')).toBe(1);
    expect(due('COMPLETED_TASKS')).toBe(1);
    expect(await counts(users.a.ws)).toEqual(before);
    await prisma.dataRetentionRun.deleteMany({ where: { workspaceId: users.a.ws } });
  });

  it('only owners/admins see retention; other tenants get 403', async () => {
    expect((await as('a').call('get', `/workspaces/${users.a.ws}/data-retention`)).status).toBe(
      200,
    );
    expect((await as('b').call('get', `/workspaces/${users.a.ws}/data-retention`)).status).toBe(
      403,
    );
    expect(
      (
        await as('a').call('put', `/workspaces/${users.a.ws}/data-retention/periods`, {
          attendanceMonths: 6,
        })
      ).status,
    ).toBe(400);
  });

  it('apply: archives completed tasks, exports and verifies, then deletes only after the notice period', async () => {
    const now = new Date();
    const run = await retention.processWorkspace(users.a.ws, now, 'APPLY');
    expect(run.status).toBe('EXPORTED');
    expect((await counts(users.a.ws)).archived).toBe(1);
    expect((await counts(users.a.ws)).attendance).toBe(5); // nothing deleted yet

    const pkg = await prisma.dataExportPackage.findUniqueOrThrow({ where: { id: run.exportId } });
    expect(pkg.status).toBe('READY');
    const list = (
      await as('a').call('get', `/workspaces/${users.a.ws}/data-retention/exports/${pkg.id}/files`)
    ).body.data;
    const names = list.files.map((f: any) => f.originalFileName);
    expect(names).toEqual(
      expect.arrayContaining([
        'attendance_records.csv',
        'attendance_monthly_totals.csv',
        'tasks.csv',
        'task_comments.csv',
        'task_activity.csv',
        'manifest.json',
      ]),
    );
    const csvFile = list.files.find((f: any) => f.originalFileName === 'attendance_records.csv');
    const dl = await as('a').call(
      'get',
      `/workspaces/${users.a.ws}/data-retention/exports/${pkg.id}/files/${csvFile.id}/download`,
    );
    expect(dl.status).toBe(200);
    expect(dl.text.split('\r\n').filter(Boolean)).toHaveLength(4); // header + 3 rows
    const comments = list.files.find((f: any) => f.originalFileName === 'task_comments.csv');
    const ct = (
      await as('a').call(
        'get',
        `/workspaces/${users.a.ws}/data-retention/exports/${pkg.id}/files/${comments.id}/download`,
      )
    ).text;
    expect(ct).toContain(`"'=SUM(A1) ""quoted"", comma"`);
    expect(
      (
        await as('b').call(
          'get',
          `/workspaces/${users.a.ws}/data-retention/exports/${pkg.id}/files/${csvFile.id}/download`,
        )
      ).status,
    ).toBe(403);

    // a second call inside the notice period changes nothing
    await retention.processWorkspace(users.a.ws, new Date(now.getTime() + 3 * DAY), 'APPLY');
    expect((await counts(users.a.ws)).attendance).toBe(5);

    // after the notice period: delete (in report mode it would wait)
    await retention.processWorkspace(users.a.ws, new Date(now.getTime() + 15 * DAY), 'REPORT');
    expect((await counts(users.a.ws)).attendance).toBe(5);
    await retention.processWorkspace(users.a.ws, new Date(now.getTime() + 15 * DAY), 'APPLY');
    const done = await prisma.dataRetentionRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(done.status).toBe('COMPLETED');
    const after = await counts(users.a.ws);
    expect(after.attendance).toBe(2); // payroll-draft month + recent month
    expect(await prisma.task.findUnique({ where: { id: ids.aOldTrash } })).toBeNull();
    expect(await prisma.task.findUnique({ where: { id: ids.aParent } })).not.toBeNull();
    expect(
      await prisma.task.count({ where: { workspaceId: users.a.ws, title: 'recent trash' } }),
    ).toBe(1);
    expect(
      await prisma.task.count({
        where: { workspaceId: users.a.ws, title: 'old completed', isArchived: true },
      }),
    ).toBe(1);
    expect(after.activity).toBe(1);
    const totals = await prisma.attendanceMonthlySummary.findMany({
      where: { workspaceId: users.a.ws },
    });
    expect(totals.reduce((n, t) => n + t.recordCount, 0)).toBe(3);
    expect(totals.find((t) => t.lateDays === 1)?.workMinutes).toBe(880);
    // the other workspace is untouched
    expect(await counts(users.b.ws)).toMatchObject({ attendance: 5, archived: 0, activity: 2 });
  });

  it('a legal hold stops everything for the workspace', async () => {
    expect(
      (
        await as('b').call('put', `/workspaces/${users.b.ws}/data-retention/legal-hold`, {
          enabled: true,
          reason: 'Audit by labour office',
        })
      ).status,
    ).toBe(200);
    const run = await retention.processWorkspace(users.b.ws, new Date(), 'APPLY');
    expect(run.status).toBe('SKIPPED_LEGAL_HOLD');
    expect(await counts(users.b.ws)).toMatchObject({ attendance: 5, archived: 0 });
    await prisma.dataRetentionRun.deleteMany({ where: { workspaceId: users.b.ws } });
    await as('b').call('put', `/workspaces/${users.b.ws}/data-retention/legal-hold`, {
      enabled: false,
    });
  });

  it('an export that cannot be verified stops the deletion', async () => {
    const storage = (retention as any).storage;
    const spy = jest
      .spyOn(storage, 'hashStoredObject')
      .mockResolvedValue({ sha256: 'bad', sizeBytes: 1 });
    try {
      const run = await retention.processWorkspace(users.b.ws, new Date(), 'APPLY');
      expect(run.status).toBe('EXPORT_FAILED');
    } finally {
      spy.mockRestore();
    }
    await retention.processWorkspace(users.b.ws, new Date(Date.now() + 30 * DAY), 'APPLY');
    expect((await counts(users.b.ws)).attendance).toBe(5);
    const failed = await prisma.dataExportPackage.findFirstOrThrow({
      where: { workspaceId: users.b.ws, kind: 'RETENTION' },
    });
    expect(failed.status).toBe('FAILED');
    expect(
      await prisma.storedFileAsset.count({
        where: { entityType: 'DATA_EXPORT', entityId: failed.id, deletedAt: null },
      }),
    ).toBe(0);
  });

  it('"Export now" builds a full export and is limited to once a day', async () => {
    const first = await as('b').call('post', `/workspaces/${users.b.ws}/data-retention/exports`);
    expect(first.status).toBe(202);
    for (let i = 0; i < 50; i++) {
      const p = await prisma.dataExportPackage.findUniqueOrThrow({
        where: { id: first.body.data.id },
      });
      if (p.status !== 'BUILDING') break;
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(
      (await prisma.dataExportPackage.findUniqueOrThrow({ where: { id: first.body.data.id } }))
        .status,
    ).toBe('READY');
    expect(
      (await as('b').call('post', `/workspaces/${users.b.ws}/data-retention/exports`)).status,
    ).toBe(429);
  });

  it('cleans notifications older than 90 days platform-wide (report counts, apply deletes)', async () => {
    const base = {
      recipientUserId: users.a.id,
      workspaceId: users.a.ws,
      type: 'TASK_UPDATE',
      resourceType: 'TASK',
      resourceId: 'x',
      title: 't',
      body: 'b',
    };
    await prisma.notification.create({
      data: { ...base, createdAt: new Date(Date.now() - 120 * DAY) },
    });
    await prisma.notification.create({ data: base });
    await prisma.systemSetting.deleteMany({ where: { key: 'retention.notifications.lastRun' } });
    const report = await retention.cleanupNotifications(new Date(), 'REPORT');
    expect(report.due.notifications).toBeGreaterThanOrEqual(1);
    expect(await prisma.notification.count({ where: { title: 't' } })).toBe(2);
    const applied = await retention.cleanupNotifications(new Date(), 'APPLY');
    expect(applied.deleted.notifications).toBeGreaterThanOrEqual(1);
    expect(await prisma.notification.count({ where: { title: 't' } })).toBe(1);
  });
});
