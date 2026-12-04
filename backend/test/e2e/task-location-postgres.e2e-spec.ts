/**
 * Location-based task management over HTTP on a REAL PostgreSQL test database:
 * configuration, saved locations, check-in/out, checkpoints, start and completion
 * gates, boundary uncertainty, replay/duplicate/concurrency protection, exceptions,
 * privacy of coordinates, retention and the nearby view. Normal tasks must behave
 * exactly as before.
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

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });

const SITE = { latitude: 25.204849, longitude: 55.270783 };
const north = (m: number) => SITE.latitude + m / 111_195;
let seq = 0;
const reading = (metersNorth: number, accuracy = 10, extra: object = {}) => ({
  latitude: north(metersNorth),
  longitude: SITE.longitude,
  accuracyMeters: accuracy,
  capturedAt: new Date(Date.now() - 1000 - seq++).toISOString(),
  deviceSource: 'MOBILE',
  ...extra,
});

describe('Task location (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let ws: string;
  const u: Record<string, { token: string; id: string }> = {};
  let token = '';
  const server: string[] = [];
  const bad: string[] = [];

  const call = async (
    who: string,
    method: 'get' | 'post' | 'put' | 'patch',
    p: string,
    body?: object,
  ): Promise<any> => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)
      [method](`/api/v1${p}`)
      .set('Authorization', `Bearer ${who === '_' ? token : u[who].token}`);
    if (body) r = r.send(body);
    const res = await r;
    if (res.status >= 500)
      server.push(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    return res;
  };
  const ok = async (
    who: string,
    method: 'get' | 'post' | 'put' | 'patch',
    p: string,
    body?: object,
  ): Promise<any> => {
    const res = await call(who, method, p, body);
    if (res.status >= 400)
      throw new Error(`${who} ${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const code = (res: any) => [
    res.status,
    res.body?.error?.code ?? res.body?.code ?? res.body?.errors?.[0]?.code ?? res.body?.message,
  ];
  const create = async (title: string, extra: object = {}) => {
    const r = await ok('owner', 'post', `/workspaces/${ws}/tasks/unified`, { title, ...extra });
    return r.task || r.tasks?.[0] || r.primaryTask || r;
  };
  const statusOf = async (category: string) =>
    (
      await prisma.taskStatus.findFirstOrThrow({
        where: { workspaceId: ws, category },
        orderBy: { sortOrder: 'asc' },
      })
    ).id;
  const policy = (mode: string, extra: object = {}) => ({
    version: 2,
    mode,
    site: { name: 'Dubai Depot', address: 'Sheikh Zayed Rd', ...SITE, radiusMeters: 100 },
    maxAccuracyMeters: 50,
    maxReadingAgeSeconds: 120,
    ...extra,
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
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } =
      await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } =
      await import('../../src/modules/auth/services/rate-limiter.service');
    const { PrismaService } = await import('../../src/core/database/prisma.service');
    const { EntitlementsService } =
      await import('../../src/modules/saas/core/entitlements.service');
    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: q, error: process.env.E2E_LOG ? console.error : q, warn: q })
      .compile();
    app = mod.createNestApplication();
    (app.get(PrismaService) as any).$use(async (p: any, next: any) => {
      try {
        return await next(p);
      } catch (e: any) {
        if (
          e.name === 'PrismaClientValidationError' ||
          ['P2021', 'P2022', 'P2003'].includes(e.code)
        )
          bad.push(`${p.model}.${p.action}: ${e.code || ''} ${String(e.message).slice(-300)}`);
        throw e;
      }
    });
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
    const owner = await login('+14155770001');
    u.owner = { token: owner.tokens.accessToken, id: owner.user.id };
    await ok('owner', 'post', '/users/me/onboarding', {
      displayName: 'Olive Owner',
      workspaceName: 'Field Co',
      workspaceType: 'BUSINESS',
    });
    ws = (await ok('owner', 'get', '/me/context')).workspaces.find(
      (w: any) => w.type !== 'PERSONAL',
    ).id;
    await prisma.workspaceSubscription.update({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          limits: { seats: null },
          features: { location_verification: true, completion_proof: true },
        }),
      },
    });
    app.get(EntitlementsService).invalidate(ws);
    let n = 2;
    for (const key of ['emma', 'evan']) {
      const phoneNumber = `+1415577000${n++}`;
      await ok('owner', 'post', `/workspaces/${ws}/people/accounts`, {
        accountType: 'EMPLOYEE',
        fullName: `${key} field`,
        phoneNumber,
        activationMethod: 'DIRECT',
      });
      const s = await login(phoneNumber);
      u[key] = { token: s.tokens.accessToken, id: s.user.id };
    }
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  afterEach(() => {
    const found = [...new Set([...server.splice(0), ...bad.splice(0)])];
    expect(found).toEqual([]);
  });

  it('leaves normal tasks exactly as before', async () => {
    const t = await create('Plain task', { assigneeIds: [u.emma.id] });
    const d = await ok('owner', 'get', `/tasks/${t.id}`);
    expect(d.requiresLocationVerification).toBe(false);
    expect(d.locationVerificationConfig).toBeNull();
    await ok('emma', 'patch', `/tasks/${t.id}`, { statusId: await statusOf('ACTIVE') });
    await ok('emma', 'post', `/tasks/${t.id}/complete`, {});
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: t.id }, include: { status: true } }))
        .status.category,
    ).toBe('DONE');
    expect(
      code(await call('emma', 'post', `/tasks/${t.id}/location/check-in`, reading(0)))[0],
    ).toBeGreaterThanOrEqual(400);
  });

  it('validates location configuration on the server', async () => {
    const r1 = await call('owner', 'post', `/workspaces/${ws}/tasks/unified`, {
      title: 'No site',
      locationVerificationConfig: { version: 2, mode: 'COMPLETION' },
    });
    expect(code(r1)).toEqual([400, 'LOCATION_SITE_REQUIRED']);
    const r2 = await call('owner', 'post', `/workspaces/${ws}/tasks/unified`, {
      title: 'Bad',
      locationVerificationConfig: {
        version: 2,
        mode: 'START',
        site: { latitude: 120, longitude: 0 },
      },
    });
    expect(code(r2)).toEqual([400, 'LOCATION_COORDINATES_INVALID']);
    const t = await create('Clamped', {
      locationVerificationConfig: policy('COMPLETION', { site: { ...SITE, radiusMeters: 1 } }),
    });
    const stored = await prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(stored.requiresLocationVerification).toBe(true);
    expect(JSON.parse(stored.locationVerificationConfig!).site.radiusMeters).toBe(20);
    const info = await create('Informational', {
      locationVerificationConfig: policy('INFORMATIONAL'),
    });
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: info.id } }))
        .requiresLocationVerification,
    ).toBe(false);
  });

  it('manages saved locations without changing existing tasks', async () => {
    expect(
      (
        await call('emma', 'post', `/workspaces/${ws}/locations`, {
          name: 'X',
          latitude: 1,
          longitude: 1,
        })
      ).status,
    ).toBe(403);
    const depot = await ok('owner', 'post', `/workspaces/${ws}/locations`, {
      name: 'Main Depot',
      kind: 'WAREHOUSE',
      ...SITE,
      defaultRadiusMeters: 150,
    });
    expect(
      (await ok('emma', 'get', `/workspaces/${ws}/locations`)).map((l: any) => l.id),
    ).toContain(depot.id);
    // Client-sent coordinates are ignored for a saved location; the server copies the saved ones.
    const t = await create('From saved', {
      locationVerificationConfig: {
        version: 2,
        mode: 'COMPLETION',
        site: { savedLocationId: depot.id, latitude: 0, longitude: 0 },
      },
    });
    const snap = () =>
      prisma.task
        .findUniqueOrThrow({ where: { id: t.id } })
        .then((x) => JSON.parse(x.locationVerificationConfig!).site);
    expect(await snap()).toMatchObject({
      savedLocationId: depot.id,
      latitude: SITE.latitude,
      radiusMeters: 150,
      name: 'Main Depot',
    });
    await ok('owner', 'patch', `/workspaces/${ws}/locations/${depot.id}`, {
      latitude: 1,
      longitude: 1,
      expectedVersion: depot.version,
    });
    expect((await snap()).latitude).toBe(SITE.latitude);
    expect(
      code(
        await call('owner', 'patch', `/workspaces/${ws}/locations/${depot.id}`, {
          name: 'Stale',
          expectedVersion: depot.version,
        }),
      ),
    ).toEqual([409, 'SAVED_LOCATION_VERSION_CONFLICT']);
    await ok('owner', 'patch', `/workspaces/${ws}/locations/${depot.id}`, { archived: true });
    expect(
      (await ok('owner', 'get', `/workspaces/${ws}/locations`)).map((l: any) => l.id),
    ).not.toContain(depot.id);
    expect(
      (await ok('owner', 'get', `/workspaces/${ws}/locations?includeArchived=true`)).map(
        (l: any) => l.id,
      ),
    ).toContain(depot.id);
    expect(
      code(
        await call('owner', 'post', `/workspaces/${ws}/tasks/unified`, {
          title: 'Archived',
          locationVerificationConfig: {
            version: 2,
            mode: 'COMPLETION',
            site: { savedLocationId: depot.id },
          },
        }),
      ),
    ).toEqual([400, 'SAVED_LOCATION_ARCHIVED']);
  });

  it('runs check-in → start → checkpoint → check-out → complete with every rule enforced', async () => {
    const t = await create('Field visit', {
      assigneeIds: [u.emma.id],
      locationVerificationConfig: policy('START_AND_COMPLETION', {
        requireMobileDevice: true,
        checkpoints: [
          {
            id: 'gate',
            name: 'Loading gate',
            latitude: north(400),
            longitude: SITE.longitude,
            radiusMeters: 60,
          },
        ],
      }),
    });
    const base = `/tasks/${t.id}/location`;
    expect((await ok('emma', 'get', base)).me.nextAction).toBe('CHECK_IN');

    // Only assignees record location
    expect(code(await call('owner', 'post', `${base}/check-in`, reading(0)))).toEqual([
      403,
      'LOCATION_NOT_ASSIGNEE',
    ]);
    // Cannot start without checking in, through any API
    expect(
      code(await call('emma', 'patch', `/tasks/${t.id}`, { statusId: await statusOf('ACTIVE') })),
    ).toEqual([422, 'LOCATION_CHECK_IN_REQUIRED']);
    expect(code(await call('emma', 'post', `${base}/check-out`, reading(0)))).toEqual([
      409,
      'LOCATION_CHECK_IN_FIRST',
    ]);
    // Browser readings refused when the task needs the mobile app
    expect(
      code(
        await call('emma', 'post', `${base}/check-in`, reading(0, 10, { deviceSource: 'BROWSER' })),
      ),
    ).toEqual([422, 'LOCATION_MOBILE_DEVICE_REQUIRED']);

    // Failed readings are recorded, not passed
    expect((await ok('emma', 'post', `${base}/check-in`, reading(300))).status).toBe(
      'OUTSIDE_RADIUS',
    );
    expect((await ok('emma', 'post', `${base}/check-in`, reading(90, 20))).status).toBe(
      'UNCERTAIN',
    );
    expect((await ok('emma', 'post', `${base}/check-in`, reading(0, 80))).status).toBe(
      'LOW_ACCURACY',
    );
    expect(
      (
        await ok(
          'emma',
          'post',
          `${base}/check-in`,
          reading(0, 10, { capturedAt: new Date(Date.now() - 600_000).toISOString() }),
        )
      ).status,
    ).toBe('STALE');
    expect(
      (
        await ok(
          'emma',
          'post',
          `${base}/check-in`,
          reading(0, 10, { capturedAt: new Date(Date.now() + 600_000).toISOString() }),
        )
      ).status,
    ).toBe('CLOCK_INVALID');
    expect(
      (await ok('emma', 'post', `${base}/check-in`, reading(0, 10, { isMocked: true }))).status,
    ).toBe('RISK_FLAGGED');
    expect(
      (
        await ok('emma', 'post', `${base}/check-in`, {
          permissionDenied: true,
          deviceSource: 'MOBILE',
        })
      ).status,
    ).toBe('PERMISSION_DENIED');

    // Success, idempotent retry, duplicate and replay protection
    const good = reading(20, 10, { clientEventId: 'evt_checkin_0001' });
    const ci = await ok('emma', 'post', `${base}/check-in`, good);
    expect(ci.status).toBe('VERIFIED');
    expect(ci.phase).toBe('CHECK_IN');
    const again = await ok('emma', 'post', `${base}/check-in`, good);
    expect(again.id).toBe(ci.id);
    expect(code(await call('emma', 'post', `${base}/check-in`, reading(10)))).toEqual([
      409,
      'LOCATION_ALREADY_CHECKED_IN',
    ]);
    expect(
      code(
        await call('emma', 'post', `${base}/checkpoints/gate/verify`, {
          ...good,
          clientEventId: 'evt_replay_0001',
        }),
      ),
    ).toEqual([409, 'LOCATION_READING_REPLAYED']);

    // Server timestamps are authoritative
    const row = await prisma.taskLocationVerification.findUniqueOrThrow({ where: { id: ci.id } });
    expect(Math.abs(row.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
    expect(row.deviceSource).toBe('MOBILE');

    await ok('emma', 'patch', `/tasks/${t.id}`, { statusId: await statusOf('ACTIVE') });

    // Completion needs the checkpoint and a check-out
    const ready = await ok('emma', 'get', `/tasks/${t.id}/completion-readiness`);
    expect(ready.canComplete).toBe(false);
    expect(ready.blockers.find((b: any) => b.category === 'LOCATION')).toBeTruthy();
    expect(
      (await call('emma', 'post', `/tasks/${t.id}/complete`, {})).status,
    ).toBeGreaterThanOrEqual(400);
    expect(
      code(await call('emma', 'post', `${base}/checkpoints/nope/verify`, reading(400))),
    ).toEqual([404, 'LOCATION_CHECKPOINT_NOT_FOUND']);
    expect((await ok('emma', 'post', `${base}/checkpoints/gate/verify`, reading(400))).status).toBe(
      'VERIFIED',
    );
    expect(
      code(await call('emma', 'post', `${base}/checkpoints/gate/verify`, reading(400))),
    ).toEqual([409, 'LOCATION_CHECKPOINT_ALREADY_VERIFIED']);
    const blocker = (await ok('emma', 'get', `/tasks/${t.id}/completion-readiness`)).blockers.find(
      (b: any) => b.category === 'LOCATION',
    );
    expect(blocker.code).toBe('LOCATION_VERIFICATION_REQUIRED');
    expect((await ok('emma', 'post', `${base}/check-out`, reading(15))).status).toBe('VERIFIED');
    expect(code(await call('emma', 'post', `${base}/check-out`, reading(15)))).toEqual([
      409,
      'LOCATION_ALREADY_CHECKED_OUT',
    ]);
    await ok('emma', 'post', `/tasks/${t.id}/complete`, {});
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: t.id }, include: { status: true } }))
        .status.category,
    ).toBe('DONE');
    expect(code(await call('emma', 'post', `${base}/check-in`, reading(0)))).toEqual([
      409,
      'TASK_CLOSED',
    ]);

    // History: the subject and reviewers see coordinates; others do not
    const mine = await ok('emma', 'get', `${base}/verifications`);
    expect(mine.some((r: any) => r.capturedLatitude !== null)).toBe(true);
    const asOwner = await ok('owner', 'get', `${base}/verifications`);
    expect(asOwner.some((r: any) => r.capturedLatitude !== null)).toBe(true);
    const asEvan = await call('evan', 'get', `${base}/verifications`);
    if (asEvan.status === 200) {
      expect(
        asEvan.body.data.every(
          (r: any) =>
            r.capturedLatitude === null && r.accuracyMeters === null && r.coordinatesRestricted,
        ),
      ).toBe(true);
    } else {
      expect([403, 404]).toContain(asEvan.status);
    }
    // Activity feed carries no coordinates
    const acts = await prisma.taskActivity.findMany({
      where: { taskId: t.id, activityType: { startsWith: 'task.location' } },
    });
    expect(acts.length).toBeGreaterThan(0);
    expect(acts.every((a) => !String(a.metadata).includes(String(north(20)).slice(0, 8)))).toBe(
      true,
    );
  });

  it('lets only one of two simultaneous check-ins succeed', async () => {
    const t = await create('Race', {
      assigneeIds: [u.emma.id],
      locationVerificationConfig: policy('START'),
    });
    const [a, b] = await Promise.all([
      call('emma', 'post', `/tasks/${t.id}/location/check-in`, reading(5)),
      call('emma', 'post', `/tasks/${t.id}/location/check-in`, reading(6)),
    ]);
    const outcomes = [a, b].map((r) => (r.status === 200 ? r.body.data.status : code(r)[1])).sort();
    expect(outcomes).toEqual(['LOCATION_ALREADY_CHECKED_IN', 'VERIFIED']);
    expect(
      await prisma.taskLocationVerification.count({ where: { taskId: t.id, status: 'VERIFIED' } }),
    ).toBe(1);
  });

  it('routes failures through an authorized exception that the requester cannot decide', async () => {
    const t = await create('Basement job', {
      assigneeIds: [u.emma.id],
      locationVerificationConfig: policy('COMPLETION'),
    });
    const base = `/tasks/${t.id}/location`;
    expect((await ok('emma', 'post', `${base}/check-out`, reading(500))).status).toBe(
      'OUTSIDE_RADIUS',
    );
    await ok('emma', 'post', `${base}/exceptions`, {
      reason: 'Underground car park, no GPS',
      phase: 'CHECK_OUT',
    });
    expect(
      code(
        await call('emma', 'post', `${base}/exceptions`, { reason: 'again', phase: 'CHECK_OUT' }),
      ),
    ).toEqual([409, 'LOCATION_EXCEPTION_PENDING']);
    expect(
      (await ok('emma', 'get', `/tasks/${t.id}/completion-readiness`)).blockers.find(
        (b: any) => b.category === 'LOCATION',
      ).nextAction,
    ).toBe('AWAIT_LOCATION_EXCEPTION');
    expect(
      (await call('emma', 'post', `${base}/exception/review`, { decision: 'APPROVE' })).status,
    ).toBe(403);
    const decided = await ok('owner', 'post', `${base}/exception/review`, {
      decision: 'APPROVE',
      note: 'Known dead zone',
    });
    expect(decided.status).toBe('EXCEPTION_APPROVED');
    expect(
      code(await call('owner', 'post', `${base}/exception/review`, { decision: 'REJECT' })),
    ).toEqual([404, 'LOCATION_EXCEPTION_NOT_FOUND']);
    await ok('emma', 'post', `/tasks/${t.id}/complete`, {});
  });

  it('records late offline readings as pending, never verified', async () => {
    const t = await create('Remote site', {
      assigneeIds: [u.emma.id],
      locationVerificationConfig: policy('COMPLETION', { allowOfflinePending: true }),
    });
    const r = await ok(
      'emma',
      'post',
      `/tasks/${t.id}/location/check-out`,
      reading(0, 10, {
        capturedAt: new Date(Date.now() - 3600_000).toISOString(),
        queuedOffline: true,
      }),
    );
    expect(r.status).toBe('PENDING_REVIEW');
    expect((await ok('emma', 'get', `/tasks/${t.id}/completion-readiness`)).canComplete).toBe(
      false,
    );
    expect(
      (
        await ok('owner', 'post', `/tasks/${t.id}/location/exception/review`, {
          decision: 'APPROVE',
        })
      ).status,
    ).toBe('EXCEPTION_APPROVED');
    expect(
      (await ok('emma', 'get', `/tasks/${t.id}/completion-readiness`)).blockers.some(
        (b: any) => b.category === 'LOCATION',
      ),
    ).toBe(false);
  });

  it('keeps the old flat config and /location/verify route working', async () => {
    const t = await create('Legacy', {
      assigneeIds: [u.emma.id],
      requiresLocationVerification: true,
      locationVerificationConfig: {
        ...SITE,
        radiusMeters: 100,
        maxAccuracyMeters: 150,
        locationLabel: 'Station Alpha',
      },
    });
    const v = await ok('emma', 'post', `/tasks/${t.id}/location/verify`, reading(10, 20));
    expect(v.status).toBe('VERIFIED');
    expect(v.phase).toBe('CHECK_OUT');
    await ok('emma', 'post', `/tasks/${t.id}/complete`, {});
  });

  it('shows only assigned open tasks in the nearby view', async () => {
    const t = await create('Nearby job', {
      assigneeIds: [u.emma.id],
      locationVerificationConfig: policy('INFORMATIONAL'),
    });
    const near = await ok(
      'emma',
      'get',
      `/workspaces/${ws}/location-tasks/nearby?latitude=${north(500)}&longitude=${SITE.longitude}&radiusMeters=2000`,
    );
    expect(near.map((x: any) => x.id)).toContain(t.id);
    expect(near.find((x: any) => x.id === t.id).distanceMeters).toBeGreaterThan(450);
    expect(
      (
        await ok(
          'evan',
          'get',
          `/workspaces/${ws}/location-tasks/nearby?latitude=${SITE.latitude}&longitude=${SITE.longitude}`,
        )
      ).length,
    ).toBe(0);
    expect(
      (
        await call(
          'emma',
          'get',
          `/workspaces/${ws}/location-tasks/nearby?latitude=200&longitude=0`,
        )
      ).status,
    ).toBe(400);
  });

  it('erases coordinates past the retention period and keeps the outcome', async () => {
    expect(
      (await call('emma', 'put', `/workspaces/${ws}/location-settings`, { retentionDays: 30 }))
        .status,
    ).toBe(403);
    expect(
      (await call('owner', 'put', `/workspaces/${ws}/location-settings`, { retentionDays: 1 }))
        .status,
    ).toBe(400);
    expect(
      (await ok('owner', 'put', `/workspaces/${ws}/location-settings`, { retentionDays: 30 }))
        .retentionDays,
    ).toBe(30);
    const old = await prisma.taskLocationVerification.findFirstOrThrow({
      where: { workspaceId: ws, capturedLatitude: { not: null } },
    });
    await prisma.taskLocationVerification.update({
      where: { id: old.id },
      data: { createdAt: new Date(Date.now() - 40 * 86400_000) },
    });
    const { purged } = await ok('owner', 'post', `/workspaces/${ws}/location-settings/purge`);
    expect(purged).toBeGreaterThanOrEqual(1);
    const after = await prisma.taskLocationVerification.findUniqueOrThrow({
      where: { id: old.id },
    });
    expect(after).toMatchObject({
      capturedLatitude: null,
      capturedLongitude: null,
      accuracyMeters: null,
      status: old.status,
      phase: old.phase,
    });
    expect(after.coordinatesPurgedAt).not.toBeNull();
    expect(
      await prisma.taskLocationVerification.count({
        where: { workspaceId: ws, coordinatesPurgedAt: null, capturedLatitude: { not: null } },
      }),
    ).toBeGreaterThan(0);
  });
});
