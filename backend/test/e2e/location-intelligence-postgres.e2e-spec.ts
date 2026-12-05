/**
 * Location Intelligence over HTTP on a REAL PostgreSQL database (own disposable database):
 * platform → workspace availability, RBAC per permission, manager scope, workspace isolation,
 * consent and schedule enforcement at ingestion (no off-duty data), de-duplication, suspicious
 * readings, geofence entry/exit de-duplication, exports with audit, pause and erasure.
 */
import * as fs from 'fs';
import * as path from 'path';

function testUrl(): string {
  if (process.env.LI_TEST_DATABASE_URL) return process.env.LI_TEST_DATABASE_URL;
  const m = fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_location_intel_test');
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
const point = (metersNorth: number, secondsAgo: number, extra: object = {}) => ({
  clientPointId: `p-${seq++}-${Math.random().toString(36).slice(2, 8)}`,
  recordedAt: new Date(Date.now() - secondsAgo * 1000).toISOString(),
  latitude: north(metersNorth),
  longitude: SITE.longitude,
  accuracyMeters: 10,
  source: 'GPS',
  ...extra,
});
/** Every minute of every day (two windows per day, the second running to midnight) */
const ALWAYS = {
  windows: [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [
    { day, start: '00:00', end: '12:00' },
    { day, start: '12:00', end: '00:00' },
  ]),
};

jest.setTimeout(60_000);

describe('Location Intelligence (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let wsA: string;
  let wsB: string;
  const u: Record<string, { token: string; id: string }> = {};
  const server: string[] = [];
  const bad: string[] = [];
  const LI = (ws: string) => `/workspaces/${ws}/location-intelligence`;

  const call = async (who: string, method: 'get' | 'post' | 'put' | 'patch', p: string, body?: object): Promise<any> => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`).set('Authorization', `Bearer ${u[who].token}`);
    if (body) r = r.send(body);
    const res = await r;
    if (res.status >= 500) server.push(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 400)}`);
    return res;
  };
  const ok = async (who: string, method: 'get' | 'post' | 'put' | 'patch', p: string, body?: object): Promise<any> => {
    const res = await call(who, method, p, body);
    if (res.status >= 400) throw new Error(`${who} ${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const code = (res: any) => [res.status, res.body?.error?.code ?? res.body?.code ?? res.body?.errors?.[0]?.code ?? res.body?.message];

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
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
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { PrismaService } = await import('../../src/core/database/prisma.service');
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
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
        if (e.name === 'PrismaClientValidationError' || ['P2021', 'P2022', 'P2003'].includes(e.code)) {
          bad.push(`${p.model}.${p.action}: ${e.code || ''} ${String(e.message).slice(-300)}`);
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

    const login = async (phoneNumber: string) => {
      limiter.memoryStore.clear();
      const c = (await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber })).body.data;
      limiter.memoryStore.clear();
      return (await request(app.getHttpServer()).post('/api/v1/auth/verify-otp').send({ challengeId: c.challengeId, otp: '246810' })).body.data;
    };
    const setup = async (key: string, phone: string, wsName: string) => {
      const s = await login(phone);
      u[key] = { token: s.tokens.accessToken, id: s.user.id };
      await ok(key, 'post', '/users/me/onboarding', { displayName: `${key} owner`, workspaceName: wsName, workspaceType: 'BUSINESS' });
      const ws = (await ok(key, 'get', '/me/context')).workspaces.find((w: any) => w.type !== 'PERSONAL').id;
      await prisma.workspaceSubscription.update({ where: { workspaceId: ws }, data: { overrides: JSON.stringify({ limits: { seats: null } }) } });
      app.get(EntitlementsService).invalidate(ws);
      return ws;
    };
    wsA = await setup('owner', '+14155880001', 'Field Co');
    wsB = await setup('other', '+14155880009', 'Other Co');
    let n = 2;
    for (const [key, accountType] of [
      ['emma', 'EMPLOYEE'],
      ['evan', 'EMPLOYEE'],
      ['mia', 'MANAGER'],
    ] as const) {
      const phoneNumber = `+1415588000${n++}`;
      await ok('owner', 'post', `/workspaces/${wsA}/people/accounts`, { accountType, fullName: `${key} field`, phoneNumber, activationMethod: 'DIRECT' });
      const s = await login(phoneNumber);
      u[key] = { token: s.tokens.accessToken, id: s.user.id };
    }
    // mia manages emma (reporting line), not evan
    await prisma.employee.updateMany({ where: { workspaceId: wsA, userId: u.emma.id }, data: { reportingManagerId: u.mia.id } });
  }, 240_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  afterEach(() => {
    const found = [...new Set([...server.splice(0), ...bad.splice(0)])];
    expect(found).toEqual([]);
  });

  it('is unavailable until the platform allows the workspace, then off until the workspace turns it on', async () => {
    const cfg = await ok('owner', 'get', `${LI(wsA)}/config`);
    expect(cfg.module).toEqual({ platformEnabled: false, workspaceAllowed: false, workspaceEnabled: false, active: false });
    expect(code(await call('owner', 'put', `${LI(wsA)}/config`, { enabled: true }))).toEqual([403, 'LOCATION_MODULE_UNAVAILABLE']);
    expect(code(await call('owner', 'get', `${LI(wsA)}/live`))).toEqual([403, 'LOCATION_MODULE_UNAVAILABLE']);
    const r = await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: [point(0, 5)] });
    expect(r.accepted).toBe(0);
    expect(r.rejected).toEqual({ MODULE_OFF: 1 });

    // Normal users never reach platform controls
    expect(code(await call('owner', 'get', '/platform/location-intelligence/config'))[0]).toBe(403);

    // Platform: on, SELECTED mode, workspace A allowed (B is not)
    await prisma.locationPlatformConfig.update({ where: { id: 'global' }, data: { enabled: true, workspaceMode: 'SELECTED' } });
    await prisma.locationWorkspaceAccess.create({ data: { workspaceId: wsA, allowed: true } });
    await new Promise((res) => setTimeout(res, 5_100)); // platform row cache
    expect(code(await call('owner', 'get', `${LI(wsA)}/live`))).toEqual([403, 'LOCATION_MODULE_DISABLED']);
    expect(code(await call('evan', 'put', `${LI(wsA)}/config`, { enabled: true }))).toEqual([403, 'PERMISSION_DENIED']);
    const on = await ok('owner', 'put', `${LI(wsA)}/config`, { enabled: true, staleAfterSeconds: 900 });
    expect(on.module.active).toBe(true);
    expect(code(await call('other', 'put', `${LI(wsB)}/config`, { enabled: true }))).toEqual([403, 'LOCATION_MODULE_UNAVAILABLE']);
    expect(code(await call('owner', 'put', `${LI(wsA)}/config`, { movingIntervalSeconds: 5 }))[0]).toBe(400);
  });

  it('records only with a policy, consent and an open schedule window', async () => {
    // No policy yet
    expect((await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: [point(0, 5)] })).rejected).toEqual({ NO_POLICY: 1 });
    // Cross-workspace ids are refused in assignments
    expect(
      code(await call('owner', 'post', `${LI(wsA)}/policies`, { name: 'Bad', scheduleType: 'CUSTOM', schedule: ALWAYS, assignments: [{ targetType: 'MEMBER', targetId: u.other.id }] })),
    ).toEqual([400, 'ASSIGNMENT_NOT_IN_WORKSPACE']);
    await ok('owner', 'post', `${LI(wsA)}/policies`, {
      name: 'Field team',
      scheduleType: 'CUSTOM',
      schedule: ALWAYS,
      assignments: [{ targetType: 'MEMBER', targetId: u.emma.id }],
    });
    await ok('owner', 'post', `${LI(wsA)}/policies`, {
      name: 'While checked in',
      scheduleType: 'ATTENDANCE',
      assignments: [{ targetType: 'MEMBER', targetId: u.evan.id }],
    });

    const me = await ok('emma', 'get', `${LI(wsA)}/me`);
    expect(me.tracking.reason).toBe('NO_CONSENT');
    expect(me.tracking.policy.name).toBe('Field team');
    expect(me.tracking.disclosure.text.length).toBeGreaterThan(40);
    expect((await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: [point(0, 5)] })).rejected).toEqual({ NO_CONSENT: 1 });
    expect(code(await call('emma', 'post', `${LI(wsA)}/me/consent`, { granted: true, disclosureVersion: 99 }))).toEqual([400, 'DISCLOSURE_CHANGED']);
    const after = await ok('emma', 'post', `${LI(wsA)}/me/consent`, { granted: true, disclosureVersion: me.tracking.disclosure.version });
    expect(after.authorisedNow).toBe(true);

    // evan: ATTENDANCE policy but not checked in -> readings are refused and never stored
    await ok('evan', 'post', `${LI(wsA)}/me/consent`, { granted: true, disclosureVersion: me.tracking.disclosure.version });
    const ev = await ok('evan', 'post', `${LI(wsA)}/me/points`, { points: [point(0, 5), point(5, 3)] });
    expect(ev.rejected).toEqual({ OUTSIDE_SCHEDULE: 2 });
    expect(ev.settledClientPointIds).toHaveLength(2);
    expect(await prisma.locationPoint.count({ where: { userId: u.evan.id } })).toBe(0);
    expect((await ok('evan', 'get', `${LI(wsA)}/me`)).tracking.reason).toBe('NOT_CHECKED_IN');
  });

  it('ingests idempotently and flags suspicious readings instead of correcting them', async () => {
    const batch = [point(0, 600), point(10, 540), point(20, 480, { accuracyMeters: 400 }), point(30, 420, { isMocked: true })];
    const first = await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: batch, devicePlatform: 'android' });
    expect(first.accepted).toBe(4);
    const again = await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: batch });
    expect(again).toMatchObject({ accepted: 0, duplicates: 4 });
    const future = await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: [point(0, -600)] });
    expect(future.rejected).toEqual({ FUTURE_TIMESTAMP: 1 });
    // 50 km in one minute
    const jump = await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: [point(50_000, 360)] });
    expect(jump.accepted).toBe(1);
    const stored = await prisma.locationPoint.findMany({ where: { userId: u.emma.id }, orderBy: { recordedAt: 'asc' } });
    // Readings older than two minutes on arrival are also marked BUFFERED (sent from the offline queue)
    expect(stored.map((p) => p.flags)).toEqual(['BUFFERED', 'BUFFERED', 'LOW_ACCURACY,BUFFERED', 'MOCKED,BUFFERED', 'BUFFERED,IMPOSSIBLE_SPEED']);
    // The live position stays on the last plausible reading
    const state = await prisma.locationTrackerState.findUniqueOrThrow({ where: { workspaceId_userId: { workspaceId: wsA, userId: u.emma.id } } });
    expect(state.latitude).toBeCloseTo(north(30), 5);
    expect(code(await call('emma', 'post', `${LI(wsA)}/me/points`, { points: Array.from({ length: 501 }, () => point(0, 5)) }))).toEqual([400, 'BATCH_TOO_LARGE']);
  });

  it('enforces RBAC and manager scope on live, history, reports and exports', async () => {
    expect(code(await call('evan', 'get', `${LI(wsA)}/live`))[0]).toBe(403);
    expect(code(await call('evan', 'get', `${LI(wsA)}/people/${u.emma.id}/history`))[0]).toBe(403);
    expect(code(await call('evan', 'get', `${LI(wsA)}/reports/export?type=SUMMARY`))[0]).toBe(403);
    // Everyone sees their own history
    const mine = await ok('emma', 'get', `${LI(wsA)}/me/history`);
    expect(mine.points.length).toBe(5);

    const miaLive = await ok('mia', 'get', `${LI(wsA)}/live`);
    expect(miaLive.people.map((p: any) => p.userId)).toEqual([u.emma.id]);
    expect(code(await call('mia', 'get', `${LI(wsA)}/people/${u.evan.id}/history`))).toEqual([403, 'LOCATION_SCOPE_FORBIDDEN']);
    const hist = await ok('mia', 'get', `${LI(wsA)}/people/${u.emma.id}/history`);
    expect(hist.points.length).toBe(5);
    expect(await prisma.auditLog.count({ where: { action: 'location.history.viewed', userId: u.mia.id } })).toBe(1);

    const ownerLive = await ok('owner', 'get', `${LI(wsA)}/live`);
    expect(ownerLive.people.map((p: any) => p.userId).sort()).toEqual([u.emma.id, u.evan.id].sort());
    const evan = ownerLive.people.find((p: any) => p.userId === u.evan.id);
    expect(evan.status).toBe('OUTSIDE_SCHEDULE');
    expect(evan.location).toBeNull();

    // ADMINS_ONLY hides other people from scoped managers
    await ok('owner', 'put', `${LI(wsA)}/config`, { managerVisibility: 'ADMINS_ONLY' });
    expect((await ok('mia', 'get', `${LI(wsA)}/live`)).people).toEqual([]);
    await ok('owner', 'put', `${LI(wsA)}/config`, { managerVisibility: 'SCOPE' });

    const dash = await ok('mia', 'get', `${LI(wsA)}/dashboard`);
    expect(dash.counts.tracked).toBe(1);
  });

  it('isolates workspaces on every route', async () => {
    expect(code(await call('other', 'get', `${LI(wsA)}/live`))[0]).toBe(403);
    expect(code(await call('other', 'get', `${LI(wsA)}/people/${u.emma.id}/history`))[0]).toBe(403);
    expect(code(await call('other', 'post', `${LI(wsA)}/me/points`, { points: [point(0, 5)] }))[0]).toBe(403);
    expect(code(await call('other', 'get', `${LI(wsA)}/reports/export`))[0]).toBe(403);
    expect(code(await call('emma', 'get', `${LI(wsB)}/me`))[0]).toBe(403);
    const place = await ok('owner', 'post', `${LI(wsA)}/places`, { name: 'Depot A', kind: 'WAREHOUSE', ...SITE, radiusMeters: 100 });
    expect(code(await call('other', 'patch', `${LI(wsB)}/places/${place.id}`, { name: 'Taken' }))[0]).toBeGreaterThanOrEqual(403);
  });

  it('serves map settings without keys unless Google is the map, and gates Google features', async () => {
    const cfg = await ok('evan', 'get', `${LI(wsA)}/map-config`);
    expect(cfg).toMatchObject({ provider: 'NONE', browserApiKey: null, places: false, estimatedRoutes: false });
    expect(code(await call('other', 'get', `${LI(wsA)}/map-config`))[0]).toBe(403);
    expect(code(await call('owner', 'get', `${LI(wsA)}/places/google/autocomplete?input=Marina`))).toEqual([403, 'GOOGLE_PLACES_UNAVAILABLE']);
    expect(code(await call('owner', 'get', `${LI(wsA)}/people/${u.emma.id}/estimated-routes`))).toEqual([403, 'ESTIMATED_ROUTES_UNAVAILABLE']);
    // Only platform administrators may select Google or test Google services
    expect(code(await call('owner', 'put', '/platform/location-intelligence/providers', { tileProvider: 'GOOGLE_MAPS' }))[0]).toBe(403);
    // Workspace settings for Google are validated and saved
    const saved = await ok('owner', 'put', `${LI(wsA)}/config`, { googleMapsEnabled: false, estimatedRoutesEnabled: true });
    expect(saved.config).toMatchObject({ googleMapsEnabled: false, estimatedRoutesEnabled: true });
    await ok('owner', 'put', `${LI(wsA)}/config`, { googleMapsEnabled: true, estimatedRoutesEnabled: false });
  });

  it('detects geofence entry and exit once, even when a batch is replayed', async () => {
    const place = await ok('owner', 'post', `${LI(wsA)}/places`, {
      name: 'Customer site',
      kind: 'CLIENT_SITE',
      latitude: north(2000),
      longitude: SITE.longitude,
      radiusMeters: 150,
      geofenceEnabled: true,
      notifyOnEntry: true,
      notifyOnExit: true,
    });
    expect(code(await call('evan', 'post', `${LI(wsA)}/places`, { name: 'Nope', ...SITE }))[0]).toBe(403);
    const batch = [point(2000, 240), point(2010, 200), point(2005, 160), point(3000, 120)];
    await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: batch });
    await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: batch });
    const events = await prisma.locationGeofenceEvent.findMany({ where: { placeId: place.id }, orderBy: { occurredAt: 'asc' } });
    expect(events.map((e) => e.type)).toEqual(['ENTRY', 'EXIT']);
    const visits = await prisma.locationPlaceVisit.findMany({ where: { placeId: place.id } });
    expect(visits).toHaveLength(1);
    expect(visits[0].status).toBe('CLOSED');
    expect(visits[0].durationSeconds).toBe(120);
    const hist = await ok('emma', 'get', `${LI(wsA)}/me/history`);
    expect(hist.visits.map((v: any) => v.placeName)).toContain('Customer site');
  });

  it('exports CSV within scope and audits it', async () => {
    const res = await call('owner', 'get', `${LI(wsA)}/reports/export?type=SUMMARY&format=csv`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text).toContain('emma field');
    const visits = await call('mia', 'get', `${LI(wsA)}/reports/export?type=VISITS&format=csv`);
    // mia holds reports_view but not reports_export
    expect(visits.status).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: 'location.report.exported', userId: u.owner.id } })).toBe(1);
  });

  it('lets employees pause (when allowed) and explain gaps; reviewers cannot review their own', async () => {
    await ok('emma', 'post', `${LI(wsA)}/me/pause`, { reason: 'Lunch' });
    expect((await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: [point(0, 5)] })).rejected).toEqual({ PAUSED: 1 });
    const live = await ok('owner', 'get', `${LI(wsA)}/live`);
    expect(live.people.find((p: any) => p.userId === u.emma.id).status).toBe('PAUSED');
    await ok('emma', 'post', `${LI(wsA)}/me/resume`);
    await ok('owner', 'put', `${LI(wsA)}/config`, { allowEmployeePause: false });
    expect(code(await call('emma', 'post', `${LI(wsA)}/me/pause`, {}))).toEqual([403, 'PAUSE_NOT_ALLOWED']);

    const gap = await ok('emma', 'post', `${LI(wsA)}/me/gaps`, {
      fromAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      toAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      reason: 'GPS_UNAVAILABLE',
    });
    expect(code(await call('emma', 'patch', `${LI(wsA)}/gaps/${gap.id}`, { decision: 'ACCEPTED' }))[0]).toBe(403);
    expect(code(await call('evan', 'patch', `${LI(wsA)}/gaps/${gap.id}`, { decision: 'ACCEPTED' }))[0]).toBe(403);
    const reviewed = await ok('mia', 'patch', `${LI(wsA)}/gaps/${gap.id}`, { decision: 'ACCEPTED' });
    expect(reviewed.status).toBe('ACCEPTED');
    expect(code(await call('mia', 'patch', `${LI(wsA)}/gaps/${gap.id}`, { decision: 'REJECTED', note: 'x' }))).toEqual([409, 'GAP_ALREADY_REVIEWED']);
  });

  it('stops recording when consent is withdrawn or the module is switched off, and erases on request', async () => {
    await ok('emma', 'post', `${LI(wsA)}/me/consent`, { granted: false, disclosureVersion: 1 });
    expect((await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: [point(0, 5)] })).rejected).toEqual({ NO_CONSENT: 1 });
    await ok('owner', 'put', `${LI(wsA)}/config`, { enabled: false });
    expect((await ok('emma', 'post', `${LI(wsA)}/me/points`, { points: [point(0, 5)] })).rejected).toEqual({ MODULE_OFF: 1 });
    // Own history stays readable while the module is merely switched off
    expect((await ok('emma', 'get', `${LI(wsA)}/me/history`)).points.length).toBeGreaterThan(0);
    await ok('owner', 'put', `${LI(wsA)}/config`, { enabled: true });

    expect(code(await call('mia', 'post', `${LI(wsA)}/people/${u.emma.id}/erase`, { reason: 'Employee request' }))[0]).toBe(403);
    const erased = await ok('owner', 'post', `${LI(wsA)}/people/${u.emma.id}/erase`, { reason: 'Employee request' });
    expect(erased.erased.points).toBeGreaterThan(0);
    expect(await prisma.locationPoint.count({ where: { userId: u.emma.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'location.data.erased' } })).toBe(1);
  });
});
