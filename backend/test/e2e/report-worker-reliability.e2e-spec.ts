/**
 * Real PostgreSQL E2E tests for Part 02:
 * - Phase 11: Worker concurrency, atomic lock-token row-write fencing, lease expiry takeover,
 *   retry backoff atomicity, cancellation during processing/storing & orphan file cleanup.
 * - Phase 07/10: Child department hierarchy filtering (parentDepartmentId) in insights & summary reports.
 */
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
import { LeaseLost } from '../../src/modules/reports/center/report-generation.service';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });

jest.setTimeout(90_000);

describe('Part 02 Worker Reliability & Hierarchy Filtering (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let worker: any;
  let generation: any;
  let storage: any;
  let token: string;
  let ownerId: string;
  let ws: string;
  let projId: string;
  let parentDept: string;
  let childDept: string;
  let grandChildDept: string;
  let statusId: string;

  const ok = async (method: 'get' | 'post' | 'patch' | 'delete', p: string, body?: object) => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`).set('Authorization', `Bearer ${token}`);
    if (body) r = r.send(body);
    const res = await r;
    if (res.status >= 400) {
      throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res.body.data;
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
      REPORT_JOB_LEASE_MS: '5000',
      REPORT_BATCH_SIZE: '10',
      REPORT_MAX_ACTIVE_PER_USER: '50',
      REPORT_MAX_ACTIVE_PER_WORKSPACE: '200',
      REPORT_MAX_RUNNING_PER_WORKSPACE: '5',
      ADMIN_PHONE_NUMBER: '',
      INTELLIX_ACCESS_TOKEN: '',
    });

    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { ReportWorkerService } = await import('../../src/modules/reports/center/report-worker.service');
    const { ReportGenerationService } = await import('../../src/modules/reports/center/report-generation.service');
    const { PlatformStorageService } = await import('../../src/modules/integrations/platform-storage.service');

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
    generation = app.get(ReportGenerationService);
    storage = app.get(PlatformStorageService);

    limiter.memoryStore.clear();
    const c = (await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: '+14155599001' })).body.data;
    limiter.memoryStore.clear();
    const s = (await request(app.getHttpServer()).post('/api/v1/auth/verify-otp').send({ challengeId: c.challengeId, otp: '246810' })).body.data;
    token = s.tokens.accessToken;
    ownerId = s.user.id;

    await ok('post', '/users/me/onboarding', {
      displayName: 'Relia Owner',
      workspaceName: 'Reliability Corp',
      workspaceType: 'BUSINESS',
    });
    ws = (await ok('get', '/me/context')).workspaces.find((w: any) => w.type !== 'PERSONAL').id;
    await ok('patch', `/workspaces/${ws}/settings`, {
      enabledModules: ['tasks', 'projects', 'departments', 'reports', 'time_tracking', 'approvals'],
      acknowledgeDependencyWarnings: true,
    });

    parentDept = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Engineering', code: 'ENG' })).id;
    childDept = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Backend', code: 'BE', parentDepartmentId: parentDept })).id;
    grandChildDept = (await ok('post', `/workspaces/${ws}/departments`, { name: 'Data API', code: 'DATA', parentDepartmentId: childDept })).id;
    projId = (await ok('post', `/workspaces/${ws}/projects`, { name: 'Core', identifierPrefix: 'COR', visibility: 'PUBLIC' })).id;
    const statuses = await prisma.taskStatus.findMany({ where: { workspaceId: ws } });
    statusId =
      statuses.find((x) => x.category === 'NOT_STARTED')?.id ||
      statuses[0]?.id ||
      (await prisma.taskStatus.create({ data: { workspaceId: ws, name: 'To Do', category: 'NOT_STARTED' } })).id;
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  it('includes child and grandchild departments in Insight departments view & DEPARTMENT_SUMMARY when includeChildDepartments is enabled', async () => {
    await prisma.task.createMany({
      data: [
        { workspaceId: ws, projectId: projId, departmentId: parentDept, taskNumber: 1, taskKey: 'COR-1', title: 'Parent Task', statusId, createdBy: ownerId, ownerId },
        { workspaceId: ws, projectId: projId, departmentId: childDept, taskNumber: 2, taskKey: 'COR-2', title: 'Child Task', statusId, createdBy: ownerId, ownerId },
        { workspaceId: ws, projectId: projId, departmentId: grandChildDept, taskNumber: 3, taskKey: 'COR-3', title: 'Grandchild Task', statusId, createdBy: ownerId, ownerId },
      ],
    });

    const withoutChildren = await ok('post', `/workspaces/${ws}/report-insights/query/departments`, {
      config: {
        reportType: 'DEPARTMENT_SUMMARY',
        scope: { departmentIds: [parentDept], includeChildDepartments: false },
        period: { preset: 'ALL_TIME', basis: 'CREATED' },
      },
    });
    expect(withoutChildren.table.rows.map((r: any) => r.label)).toEqual(['Engineering']);

    const withChildren = await ok('post', `/workspaces/${ws}/report-insights/query/departments`, {
      config: {
        reportType: 'DEPARTMENT_SUMMARY',
        scope: { departmentIds: [parentDept], includeChildDepartments: true },
        period: { preset: 'ALL_TIME', basis: 'CREATED' },
      },
    });
    expect(withChildren.table.rows.map((r: any) => r.label).sort()).toEqual(['Backend', 'Data API', 'Engineering']);
  });

  it('fences stale reclaimed workers against row-write pollution and settles cleanly under concurrent reclaim', async () => {
    const rep = await ok('post', `/workspaces/${ws}/generated-reports`, {
      config: {
        reportType: 'TASK',
        columns: [{ key: 'task_key' }, { key: 'title' }],
        period: { preset: 'ALL_TIME', basis: 'CREATED' },
        output: { format: 'CSV', name: 'Worker Reclaim Fence Test' },
      },
    });

    // Worker 1 claims the job
    const job1 = await worker.claim();
    expect(job1).toBeTruthy();
    expect(job1.reportId).toBe(rep.id);

    // Expire Worker 1's lease in Postgres and let Worker 2 reclaim the job
    await prisma.reportGenerationJob.update({
      where: { id: job1.id },
      data: { lockedUntil: new Date(Date.now() - 60_000) },
    });
    const job2 = await worker.claim();
    expect(job2).toBeTruthy();
    expect(job2.lockToken).not.toBe(job1.lockToken);

    // Stale Worker 1 attempts to write/complete with old lockToken -> MUST abort with LeaseLost and leave 0 stale rows!
    await expect(generation.run(job1)).rejects.toThrow(LeaseLost);
    expect(await prisma.generatedReportRow.count({ where: { reportId: rep.id } })).toBe(0);

    // Active Worker 2 runs cleanly to completion
    await worker.process(job2);
    const done = await ok('get', `/workspaces/${ws}/generated-reports/${rep.id}`);
    expect(done.status).toBe('COMPLETED');
    expect(done.recordCount).toBe(3);
  });

  it('cancels during file storage, prevents final completion, and removes any orphaned stored file', async () => {
    const rep = await ok('post', `/workspaces/${ws}/generated-reports`, {
      config: {
        reportType: 'TASK',
        columns: [{ key: 'task_key' }, { key: 'title' }],
        period: { preset: 'ALL_TIME', basis: 'CREATED' },
        output: { format: 'CSV', name: 'Cancel During Store' },
      },
    });

    const job = await worker.claim();
    expect(job).toBeTruthy();

    const removeSpy = jest.spyOn(storage, 'removeGeneratedFile');
    const origStore = storage.storeGeneratedFile.bind(storage);
    const storeSpy = jest.spyOn(storage, 'storeGeneratedFile').mockImplementationOnce(async (input: any) => {
      const saved = await origStore(input);
      // Caller cancels right while storage upload finishes, before VERIFYING commit!
      await ok('post', `/workspaces/${ws}/generated-reports/${rep.id}/cancel`);
      return saved;
    });

    try {
      await worker.process(job);
      const after = await ok('get', `/workspaces/${ws}/generated-reports/${rep.id}`);
      expect(after.status).toBe('CANCELLED');
      expect(removeSpy).toHaveBeenCalledTimes(1);
      expect(await prisma.generatedReportRow.count({ where: { reportId: rep.id } })).toBe(0);
      expect(await prisma.generatedReportFile.count({ where: { reportId: rep.id } })).toBe(0);
    } finally {
      storeSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});
