/** Onboarding over HTTP on a REAL PostgreSQL test database: tracks, resume, duplicates, roles and isolation. */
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

describe('Onboarding (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  const server: string[] = [];
  let seq = 0;

  interface Person {
    token: string;
    id: string;
    phone: string;
  }

  const call = async (method: Method, p: string, who: Person, body?: object): Promise<any> => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)
      [method](`/api/v1${p}`)
      .set('Authorization', `Bearer ${who.token}`);
    if (body) r = r.send(body);
    const res = await r;
    if (res.status >= 500)
      server.push(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    return res;
  };
  const ok = async (method: Method, p: string, who: Person, body?: object): Promise<any> => {
    const res = await call(method, p, who, body);
    if (res.status >= 400)
      throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const fail = async (method: Method, p: string, who: Person, body?: object) => {
    const res = await call(method, p, who, body);
    return [res.status, JSON.stringify(res.body).match(/"code":"([A-Z_0-9]+)"/)?.[1]];
  };
  const login = async (phone: string): Promise<Person & { onboardingRequired: boolean }> => {
    limiter.memoryStore.clear();
    const c = (
      await request(app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: phone })
    ).body.data;
    const s = (
      await request(app.getHttpServer())
        .post('/api/v1/auth/verify-otp')
        .send({ challengeId: c.challengeId, otp: '246810' })
    ).body.data;
    return {
      token: s.tokens.accessToken,
      id: s.user.id,
      phone,
      onboardingRequired: s.onboardingRequired,
    };
  };
  const person = () => login(`+1415559${String(1000 + seq++)}`);
  const step = (who: Person, name: string, body: object = {}) =>
    ok('post', `/me/onboarding/${name}`, who, body);
  const state = (who: Person) => ok('get', '/me/onboarding', who);
  const owned = (who: Person) =>
    prisma.workspace.count({ where: { ownerId: who.id, type: { not: 'PERSONAL' } } });

  const seats = async (ws: string) => {
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: { overrides: JSON.stringify({ limits: { seats: null } }) },
    });
    const { EntitlementsService } =
      await import('../../src/modules/saas/core/entitlements.service');
    app.get(EntitlementsService).invalidate(ws);
  };
  /** An owner who has finished onboarding. */
  const company = async (name: string) => {
    const o = await person();
    await step(o, 'welcome', { displayName: 'Olga Owner', timezone: 'Asia/Kolkata' });
    const ws = (await step(o, 'workspace', { name })).workspace.id as string;
    for (const s of ['BUSINESS', 'TEAM', 'FIRST_ACTION']) await step(o, 'skip', { step: s });
    await seats(ws);
    return { o, ws };
  };
  const invite = async (o: Person, ws: string, invitationType: string, extra: object = {}) => {
    const phone = `+1415558${String(1000 + seq++)}`;
    const res = await ok('post', `/workspaces/${ws}/invitations`, o, {
      invitationType,
      recipientPhoneNumber: phone,
      allowLinkOnly: true,
      ...extra,
    });
    return { phone, id: res.invitation.id as string, url: res.inviteUrl as string };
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
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    expect(server).toEqual([]);
  });

  describe('owner', () => {
    let o: Person;
    let ws: string;

    it('starts at welcome with the full path and needs a name', async () => {
      const p = await person();
      expect(p.onboardingRequired).toBe(true);
      o = p;
      const s = await state(o);
      expect(s).toMatchObject({
        required: true,
        track: 'OWNER',
        currentStep: 'WELCOME',
        workspace: null,
      });
      expect(s.steps).toEqual([
        'WELCOME',
        'WORKSPACE',
        'BUSINESS',
        'TEAM',
        'FIRST_ACTION',
        'SUCCESS',
      ]);
      expect(await fail('post', '/me/onboarding/welcome', o, {})).toEqual([
        400,
        'DISPLAY_NAME_REQUIRED',
      ]);
      expect((await call('post', '/me/onboarding/welcome', o, { displayName: 'A' })).status).toBe(
        400,
      );
    });

    it('cannot jump ahead or skip what is required', async () => {
      expect(
        await fail('post', '/me/onboarding/business', o, { businessName: 'X Co', timezone: 'UTC' }),
      ).toEqual([409, 'ONBOARDING_STEP_LOCKED']);
      expect(
        await fail('post', '/me/onboarding/first-action', o, { type: 'TASK', title: 'Early' }),
      ).toEqual([409, 'ONBOARDING_STEP_LOCKED']);
      expect(await fail('patch', '/me/onboarding', o, { currentStep: 'TEAM' })).toEqual([
        409,
        'ONBOARDING_STEP_LOCKED',
      ]);
      expect(await fail('post', '/me/onboarding/skip', o, { step: 'WELCOME' })).toEqual([
        400,
        'ONBOARDING_STEP_REQUIRED',
      ]);
      expect(
        await fail('post', '/me/onboarding/profile', o, { displayName: 'Xa', timezone: 'UTC' }),
      ).toEqual([403, 'ONBOARDING_STEP_NOT_AVAILABLE']);
      expect(await owned(o)).toBe(0);
    });

    it('saves the welcome step and adopts the browser timezone once', async () => {
      const s = await step(o, 'welcome', {
        displayName: '  Priya Sharma ',
        timezone: 'Asia/Kolkata',
      });
      expect(s).toMatchObject({
        currentStep: 'WORKSPACE',
        profile: { displayName: 'Priya Sharma', timezone: 'Asia/Kolkata', termsAccepted: true },
      });
      const again = await step(o, 'welcome', { timezone: 'Europe/London' });
      expect(again.profile.timezone).toBe('Asia/Kolkata');
    });

    it('creates exactly one workspace under parallel submits', async () => {
      const all = await Promise.all(
        Array.from({ length: 6 }, () =>
          call('post', '/me/onboarding/workspace', o, { name: 'Acme Ops' }),
        ),
      );
      expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
      expect(await owned(o)).toBe(1);
      const s = await state(o);
      ws = s.workspace.id;
      expect(new Set(all.map((r) => r.body.data.workspace.id))).toEqual(new Set([ws]));
      expect(s).toMatchObject({
        currentStep: 'BUSINESS',
        workspace: { name: 'Acme Ops', timezone: 'Asia/Kolkata' },
      });
      const member = await prisma.workspaceMembership.findFirstOrThrow({
        where: { workspaceId: ws, userId: o.id },
        include: { role: true },
      });
      expect(member.role.key).toBe('OWNER');
      expect(
        await prisma.employee.count({ where: { workspaceId: ws, fullName: 'Priya Sharma' } }),
      ).toBe(1);
    });

    it('renames instead of creating when the step is repeated after going back', async () => {
      const back = await ok('patch', '/me/onboarding', o, { currentStep: 'WORKSPACE' });
      expect(back.currentStep).toBe('WORKSPACE');
      const s = await step(o, 'workspace', { name: 'Acme Operations' });
      expect(s).toMatchObject({
        currentStep: 'BUSINESS',
        workspace: { id: ws, name: 'Acme Operations' },
      });
      expect(await owned(o)).toBe(1);
    });

    it('is held by the database even without the request lock', async () => {
      const { WorkspacesService } =
        await import('../../src/modules/workspaces/services/workspaces.service');
      const svc = app.get(WorkspacesService, { strict: false });
      const p = await person();
      const made = await Promise.all(
        Array.from({ length: 5 }, () =>
          svc.createWorkspace(p.id, { name: 'Raced' }, false, `onboarding:${p.id}`),
        ),
      );
      expect(new Set(made.map((m: any) => m.id)).size).toBe(1);
      expect(await owned(p)).toBe(1);
      // The flow picks that workspace up instead of asking for another
      const s = await state(p);
      expect(s).toMatchObject({
        track: 'OWNER',
        workspace: { name: 'Raced' },
        completedSteps: ['WORKSPACE'],
      });
    });

    it('creates one personal workspace under parallel first requests', async () => {
      const p = await person();
      await Promise.all(Array.from({ length: 5 }, () => call('get', '/me/context', p)));
      expect(await prisma.workspace.count({ where: { ownerId: p.id, type: 'PERSONAL' } })).toBe(1);
    });

    it('resumes in a new session with the unsent input', async () => {
      await ok('patch', '/me/onboarding', o, {
        draftStep: 'BUSINESS',
        draft: { businessName: 'Acme Pvt', teamSize: '11-50' },
      });
      o = { ...(await login(o.phone)) };
      const s = await state(o);
      expect(s).toMatchObject({
        currentStep: 'BUSINESS',
        draft: { BUSINESS: { businessName: 'Acme Pvt', teamSize: '11-50' } },
      });
      expect(
        await fail('patch', '/me/onboarding', o, {
          draftStep: 'BUSINESS',
          draft: { x: 'y'.repeat(9000) },
        }),
      ).toEqual([400, 'DRAFT_TOO_LARGE']);
    });

    it('validates and stores business details, and clears that draft', async () => {
      expect(
        await fail('post', '/me/onboarding/business', o, {
          businessName: 'Acme',
          timezone: 'Mars/Base',
        }),
      ).toEqual([400, 'INVALID_TIMEZONE']);
      expect(
        (
          await call('post', '/me/onboarding/business', o, {
            businessName: 'Acme',
            timezone: 'UTC',
            teamSize: 'lots',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call('post', '/me/onboarding/business', o, {
            businessName: 'Acme',
            timezone: 'UTC',
            ownerId: 'x',
          })
        ).status,
      ).toBe(400);
      const s = await step(o, 'business', {
        businessName: 'Acme Pvt Ltd',
        industry: 'Software & Technology',
        teamSize: '11-50',
        timezone: 'Asia/Dubai',
      });
      expect(s.currentStep).toBe('TEAM');
      expect(s.draft.BUSINESS).toBeUndefined();
      expect(await prisma.workspace.findUniqueOrThrow({ where: { id: ws } })).toMatchObject({
        businessName: 'Acme Pvt Ltd',
        industryType: 'Software & Technology',
        workspaceSize: '11-50',
        timezone: 'Asia/Dubai',
      });
    });

    it('stores a logo through the existing upload', async () => {
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      );
      const res = await request(app.getHttpServer())
        .post(`/api/v1/workspaces/${ws}/branding/logo/upload`)
        .set('Authorization', `Bearer ${o.token}`)
        .attach('file', png, { filename: 'logo.png', contentType: 'image/png' });
      expect(res.status).toBe(200);
      const url = (await state(o)).workspace.logoUrl;
      expect(url).toContain('/files/assets/');
      const img = await request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${o.token}`);
      expect([img.status, img.headers['content-type']]).toEqual([200, 'image/png']);
      const other = await person();
      expect(
        (await request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${other.token}`))
          .status,
      ).toBe(403);
    });

    it('sends invitations with roles and departments through the existing endpoints', async () => {
      await seats(ws);
      const dept = await ok('post', `/workspaces/${ws}/departments`, o, { name: 'Sales' });
      const res = await ok('post', `/workspaces/${ws}/invitations/bulk`, o, {
        invitations: [
          {
            invitationType: 'MANAGER',
            recipientEmail: 'mia@example.com',
            sendViaEmail: true,
            departmentIds: [dept.id],
          },
          {
            invitationType: 'EMPLOYEE',
            recipientPhoneNumber: '+14155570001',
            sendViaWhatsapp: true,
          },
        ],
      });
      expect(res).toMatchObject({ total: 2, succeeded: 2, failed: 0 });
      for (const r of res.results) expect(r.data.inviteUrl).toContain('/invitations/accept?token=');
      expect((await step(o, 'team')).currentStep).toBe('FIRST_ACTION');
    });

    it('creates the first task once, even under parallel submits, and finishes', async () => {
      const all = await Promise.all(
        Array.from({ length: 4 }, () =>
          call('post', '/me/onboarding/first-action', o, {
            type: 'TASK',
            title: 'Plan the launch',
            dueDate: '2027-01-15',
          }),
        ),
      );
      for (const r of all) expect([r.status, r.body.data.status]).toEqual([200, 'COMPLETED']);
      const tasks = await prisma.task.findMany({
        where: { workspaceId: ws },
        include: { assignments: true },
      });
      expect(tasks).toHaveLength(1);
      expect(tasks[0].assignments.map((a) => a.userId)).toEqual([o.id]);
      expect(all[0].body.data.firstAction).toEqual({
        type: 'TASK',
        id: tasks[0].id,
        title: 'Plan the launch',
      });
    });

    it('never shows again and is final', async () => {
      expect(await state(o)).toMatchObject({
        required: false,
        status: 'COMPLETED',
        redirectTo: '/dashboard',
        workspaceId: ws,
      });
      expect((await ok('get', '/users/me', o)).onboardingCompleted).toBe(true);
      const again = await login(o.phone);
      expect(again.onboardingRequired).toBe(false);
      expect(await step(o, 'workspace', { name: 'Second' })).toMatchObject({ status: 'COMPLETED' });
      expect(await step(o, 'skip', { step: 'TEAM' })).toMatchObject({ status: 'COMPLETED' });
      expect(await owned(o)).toBe(1);
      const row = await prisma.userOnboarding.findUniqueOrThrow({ where: { userId: o.id } });
      expect(row).toMatchObject({ status: 'COMPLETED', lockedAt: null, draft: null });
      expect((await ok('get', '/me/context', o)).activeContext.activeWorkspaceId).toBe(ws);
      expect(
        await prisma.auditLog.count({
          where: { userId: o.id, action: 'auth.onboarding.completed' },
        }),
      ).toBe(1);
    });

    it('does not create a workspace through the older endpoint either', async () => {
      await ok('post', '/users/me/onboarding', o, {
        displayName: 'Priya Sharma',
        workspaceName: 'Third',
      });
      expect(await owned(o)).toBe(1);
    });

    it('shows a checklist from real data until it is dismissed', async () => {
      const q = `/me/onboarding/checklist?workspaceId=${ws}`;
      const list = await ok('get', q, o);
      const done = Object.fromEntries(list.items.map((i: any) => [i.key, i.done]));
      expect(list.visible).toBe(true);
      expect(done).toEqual({
        BUSINESS_PROFILE: true,
        LOGO: true,
        DEPARTMENT: true,
        INVITE: true,
        PROJECT: false,
        TASK: true,
        COMPLETE_TASK: false,
        PHOTO: false,
      });
      await ok('post', `/workspaces/${ws}/projects`, o, { name: 'Launch' });
      expect((await ok('get', q, o)).items.find((i: any) => i.key === 'PROJECT').done).toBe(true);
      const stranger = await person();
      expect((await call('get', q, stranger)).status).toBe(403);
      expect(
        (await call('post', '/me/onboarding/checklist/dismiss', stranger, { workspaceId: ws }))
          .status,
      ).toBe(403);
      await ok('post', '/me/onboarding/checklist/dismiss', o, { workspaceId: ws });
      expect((await ok('get', q, { ...(await login(o.phone)) })).visible).toBe(false);
    });
  });

  describe('owner choices', () => {
    it('can skip every optional step and start with a project', async () => {
      const p = await person();
      await step(p, 'welcome', { displayName: 'Skip Per' });
      await step(p, 'workspace', { name: 'Skippers' });
      expect((await step(p, 'skip', { step: 'BUSINESS' })).skippedSteps).toEqual(['BUSINESS']);
      await step(p, 'skip', { step: 'TEAM' });
      const s = await step(p, 'first-action', {
        type: 'PROJECT',
        title: 'Website launch',
        dueDate: '2027-02-01',
      });
      expect(s).toMatchObject({
        status: 'COMPLETED',
        firstAction: { type: 'PROJECT', title: 'Website launch' },
      });
      expect(
        await prisma.project.count({ where: { id: s.firstAction.id, workspaceId: s.workspaceId } }),
      ).toBe(1);
    });

    it('can work alone: personal track without a business workspace', async () => {
      const p = await person();
      await step(p, 'welcome', { displayName: 'Solo Sam' });
      const s = await step(p, 'skip', { step: 'WORKSPACE' });
      expect(s).toMatchObject({
        track: 'PERSONAL',
        currentStep: 'FIRST_ACTION',
        workspace: { type: 'PERSONAL' },
      });
      expect(s.steps).not.toContain('TEAM');
      const done = await step(p, 'first-action', { type: 'TASK', title: 'Buy milk' });
      expect(done).toMatchObject({ status: 'COMPLETED', track: 'PERSONAL' });
      expect(await owned(p)).toBe(0);
    });

    it('can change from alone to a team by going back', async () => {
      const p = await person();
      await step(p, 'welcome', { displayName: 'Change Mind' });
      await step(p, 'skip', { step: 'WORKSPACE' });
      await ok('patch', '/me/onboarding', p, { currentStep: 'WORKSPACE' });
      const s = await step(p, 'workspace', { name: 'Minded' });
      expect(s).toMatchObject({
        track: 'OWNER',
        currentStep: 'BUSINESS',
        workspace: { name: 'Minded', type: 'ORGANIZATION' },
      });
      expect(s.steps).toContain('TEAM');
    });

    it('respects the platform switch and offers joining instead', async () => {
      const { PlatformSettingsService } =
        await import('../../src/modules/saas/core/platform-settings.service');
      const settings = app.get(PlatformSettingsService, { strict: false });
      const real = await settings.all();
      const spy = jest
        .spyOn(settings, 'all')
        .mockResolvedValue({ ...real, 'saas.workspaceCreationEnabled': false } as any);
      try {
        const p = await person();
        const s = await step(p, 'welcome', { displayName: 'Switched Off' });
        expect(s.permissions.createWorkspace).toBe(false);
        expect(await fail('post', '/me/onboarding/workspace', p, { name: 'Nope' })).toEqual([
          403,
          'WORKSPACE_CREATION_DISABLED',
        ]);
        // A failed change must not leave the person locked out
        expect(
          (await prisma.userOnboarding.findUniqueOrThrow({ where: { userId: p.id } })).lockedAt,
        ).toBeNull();
        expect((await state(p)).currentStep).toBe('WORKSPACE');
      } finally {
        spy.mockRestore();
      }
    });

    it('recovers when the workspace disappears half way', async () => {
      const p = await person();
      await step(p, 'welcome', { displayName: 'Gone Guy' });
      const id = (await step(p, 'workspace', { name: 'Vanishing' })).workspace.id;
      await prisma.workspace.update({
        where: { id },
        data: { status: 'DELETED', deletedAt: new Date() },
      });
      const s = await state(p);
      expect(s).toMatchObject({ required: true, workspace: null, currentStep: 'WELCOME' });
      await step(p, 'welcome');
      expect((await step(p, 'workspace', { name: 'Vanishing' })).workspace.id).not.toBe(id);
    });

    it('recovers from a lock left behind by a crashed request', async () => {
      const p = await person();
      await state(p);
      await prisma.userOnboarding.update({
        where: { userId: p.id },
        data: { lockedAt: new Date(Date.now() - 60_000) },
      });
      expect((await step(p, 'welcome', { displayName: 'Locked Out' })).currentStep).toBe(
        'WORKSPACE',
      );
    });
  });

  describe('invited members', () => {
    let o: Person;
    let ws: string;
    beforeAll(async () => {
      ({ o, ws } = await company('Beta Co'));
    });

    const roles: Array<[string, string, string[]]> = [
      ['EMPLOYEE', 'MEMBER', ['WELCOME', 'PROFILE', 'FIRST_ACTION', 'SUCCESS']],
      // Managers cannot invite under the default access policy, so they are not asked to
      ['MANAGER', 'MANAGER', ['WELCOME', 'PROFILE', 'FIRST_ACTION', 'SUCCESS']],
      ['ADMIN', 'ADMIN', ['WELCOME', 'PROFILE', 'TEAM', 'FIRST_ACTION', 'SUCCESS']],
      ['GUEST', 'GUEST', ['WELCOME', 'PROFILE', 'SUCCESS']],
    ];

    it.each(roles)(
      '%s bypasses workspace creation and follows its own path',
      async (type, roleKey, expected) => {
        const inv = await invite(o, ws, type, { designation: 'Specialist' });
        const p = await login(inv.phone);
        const before = await state(p);
        expect(before).toMatchObject({ track: 'MEMBER', currentStep: 'WELCOME', workspace: null });
        expect(before.steps).not.toContain('WORKSPACE');
        expect(before.invitations).toHaveLength(1);
        expect(before.invitations[0]).toMatchObject({
          id: inv.id,
          workspace: { name: 'Beta Co' },
          inviter: 'Olga Owner',
        });
        expect(JSON.stringify(before)).not.toMatch(/tokenHash/i);
        expect(await fail('post', '/me/onboarding/welcome', p, { displayName: 'Mem Ber' })).toEqual(
          [400, 'ONBOARDING_JOIN_REQUIRED'],
        );
        const s = await step(p, 'join', { invitationId: inv.id, displayName: 'Mem Ber' });
        if (type !== 'GUEST')
          expect(
            await prisma.employee.count({
              where: { workspaceId: ws, userId: p.id, fullName: 'Mem Ber' },
            }),
          ).toBe(1);
        expect(s).toMatchObject({
          track: 'MEMBER',
          currentStep: 'PROFILE',
          workspace: { id: ws },
          membership: { role: { key: roleKey }, inviter: 'Olga Owner' },
        });
        expect(s.steps).toEqual(expected);
        // Joining twice (double submit) is harmless
        expect((await step(p, 'join', { invitationId: inv.id })).workspace.id).toBe(ws);
        expect(await fail('post', '/me/onboarding/workspace', p, { name: 'Sneaky' })).toEqual([
          403,
          'ONBOARDING_STEP_NOT_AVAILABLE',
        ]);
        expect(
          await fail('post', '/me/onboarding/business', p, {
            businessName: 'Hacked',
            timezone: 'UTC',
          }),
        ).toEqual([403, 'ONBOARDING_STEP_NOT_AVAILABLE']);
        let now = await step(p, 'profile', { displayName: 'Mem Ber', timezone: 'Asia/Kolkata' });
        if (expected.includes('TEAM')) now = await step(p, 'team');
        if (expected.includes('FIRST_ACTION'))
          now = await step(p, 'first-action', { type: 'TASK', title: `First by ${type}` });
        else
          expect(await step(p, 'first-action', { type: 'TASK', title: 'No' })).toMatchObject({
            status: 'COMPLETED',
          });
        expect(now).toMatchObject({ status: 'COMPLETED', track: 'MEMBER', workspaceId: ws });
        expect(await owned(p)).toBe(0);
        const list = await ok('get', `/me/onboarding/checklist?workspaceId=${ws}`, p);
        const keys = list.items.map((i: any) => i.key);
        expect(keys.includes('LOGO')).toBe(type === 'ADMIN');
        expect(keys.includes('INVITE')).toBe(expected.includes('TEAM'));
        expect(keys.includes('TASK')).toBe(expected.includes('FIRST_ACTION'));
      },
    );

    it('accepts through the normal link, then continues as a member', async () => {
      const inv = await invite(o, ws, 'EMPLOYEE');
      const p = await login(inv.phone);
      await ok('post', `/invitations/${inv.id}/accept`, p, {});
      const s = await state(p);
      expect(s).toMatchObject({
        track: 'MEMBER',
        currentStep: 'WELCOME',
        workspace: { id: ws },
        invitations: [],
      });
      expect((await step(p, 'welcome', { displayName: 'Link Er' })).currentStep).toBe('PROFILE');
    });

    it('may set up an own workspace instead, and joins later from the account', async () => {
      const inv = await invite(o, ws, 'EMPLOYEE');
      const p = await login(inv.phone);
      const s = await step(p, 'welcome', { displayName: 'Own Way', startOwn: true });
      expect(s).toMatchObject({ track: 'OWNER', currentStep: 'WORKSPACE' });
      await step(p, 'workspace', { name: 'Own Way Ltd' });
      expect(await fail('post', '/me/onboarding/join', p, { invitationId: inv.id })).toEqual([
        409,
        'ONBOARDING_WORKSPACE_EXISTS',
      ]);
    });

    it('joins with a pasted reusable link, whole or token only', async () => {
      const link = await ok('post', `/workspaces/${ws}/invitations`, o, {
        invitationType: 'EMPLOYEE',
        isReusableLink: true,
        maxUses: 5,
      });
      for (const text of [link.inviteUrl, link.shareToken]) {
        const p = await person();
        await step(p, 'welcome', { displayName: 'Pas Ted' });
        expect(await step(p, 'join', { link: text })).toMatchObject({
          track: 'MEMBER',
          currentStep: 'PROFILE',
          workspace: { id: ws },
        });
      }
    });

    it('rejects bad, foreign, revoked and expired invitations without losing progress', async () => {
      const p = await person();
      await step(p, 'welcome', { displayName: 'Re Jected' });
      expect(await fail('post', '/me/onboarding/join', p, { link: 'hello' })).toEqual([
        400,
        'INVITATION_LINK_INVALID',
      ]);
      expect(await fail('post', '/me/onboarding/join', p, { link: 'f'.repeat(64) })).toEqual([
        404,
        'INVITATION_NOT_FOUND',
      ]);
      const foreign = await invite(o, ws, 'ADMIN');
      expect(await fail('post', '/me/onboarding/join', p, { invitationId: foreign.id })).toEqual([
        403,
        'INVITATION_RECIPIENT_MISMATCH',
      ]);
      expect(await fail('post', '/me/onboarding/join', p, { link: foreign.url })).toEqual([
        403,
        'INVITATION_RECIPIENT_MISMATCH',
      ]);
      const revoked = await invite(o, ws, 'EMPLOYEE');
      const r = await login(revoked.phone);
      await ok('post', `/invitations/${revoked.id}/revoke`, o, {});
      expect((await state(r)).track).toBe('OWNER');
      expect(await fail('post', '/me/onboarding/join', r, { invitationId: revoked.id })).toEqual([
        400,
        'INVITATION_REVOKED',
      ]);
      const expired = await invite(o, ws, 'EMPLOYEE');
      const e = await login(expired.phone);
      await prisma.invitation.update({
        where: { id: expired.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect(await fail('post', '/me/onboarding/join', e, { invitationId: expired.id })).toEqual([
        400,
        'INVITATION_EXPIRED',
      ]);
      expect((await state(p)).currentStep).toBe('WORKSPACE');
      expect(
        await prisma.workspaceMembership.count({
          where: { workspaceId: ws, userId: { in: [p.id, r.id, e.id] } },
        }),
      ).toBe(0);
    });

    it('someone removed half way is not left in that workspace', async () => {
      const inv = await invite(o, ws, 'MANAGER');
      const p = await login(inv.phone);
      await step(p, 'join', { invitationId: inv.id });
      await prisma.workspaceMembership.updateMany({
        where: { workspaceId: ws, userId: p.id },
        data: { status: 'REMOVED' },
      });
      expect(await state(p)).toMatchObject({
        track: 'OWNER',
        workspace: null,
        membership: null,
        currentStep: 'WELCOME',
      });
    });

    it('a person added directly by the owner gets the member path at first sign-in', async () => {
      const phone = `+1415557${String(1000 + seq++)}`;
      await ok('post', `/workspaces/${ws}/people/accounts`, o, {
        accountType: 'EMPLOYEE',
        fullName: 'Dee Rect',
        phoneNumber: phone,
        activationMethod: 'DIRECT',
      });
      const p = await login(phone);
      expect(p.onboardingRequired).toBe(true);
      const s = await state(p);
      expect(s).toMatchObject({
        track: 'MEMBER',
        workspace: { id: ws },
        profile: { displayName: 'Dee Rect' },
        permissions: { createWorkspace: false },
      });
      await step(p, 'welcome');
      await step(p, 'skip', { step: 'PROFILE' });
      expect(await step(p, 'skip', { step: 'FIRST_ACTION' })).toMatchObject({
        status: 'COMPLETED',
        track: 'MEMBER',
      });
    });

    it('people who already finished are untouched by a later invitation', async () => {
      const { o: other } = await company('Gamma Co');
      const res = await ok('post', `/workspaces/${ws}/invitations`, o, {
        invitationType: 'EMPLOYEE',
        recipientPhoneNumber: other.phone,
        allowLinkOnly: true,
      });
      await ok('post', `/invitations/${res.invitation.id}/accept`, other, {});
      expect(await state(other)).toMatchObject({ required: false, status: 'COMPLETED' });
    });
  });

  describe('isolation', () => {
    it('never acts on a workspace of someone else', async () => {
      const a = await company('Alpha One');
      const p = await person();
      await step(p, 'welcome', { displayName: 'In Truder' });
      // Even a tampered row does not give access
      await prisma.userOnboarding.update({
        where: { userId: p.id },
        data: {
          track: 'OWNER',
          workspaceId: a.ws,
          completedSteps: ['WELCOME', 'WORKSPACE'],
          currentStep: 'BUSINESS',
        },
      });
      const s = await state(p);
      expect(s.workspace).toBeNull();
      expect(
        await fail('post', '/me/onboarding/business', p, {
          businessName: 'Taken over',
          timezone: 'UTC',
        }),
      ).toEqual([409, 'ONBOARDING_STEP_LOCKED']);
      expect((await call('get', `/workspaces/${a.ws}/invitations`, p)).status).toBe(403);
      expect(
        (await prisma.workspace.findUniqueOrThrow({ where: { id: a.ws } })).businessName,
      ).toBeNull();
    });

    it('two owners can use the same workspace name', async () => {
      const [x, y] = [await company('Same Name'), await company('Same Name')];
      expect(x.ws).not.toBe(y.ws);
    });

    it('needs a session', async () => {
      for (const [m, p] of [
        ['get', ''],
        ['patch', ''],
        ['post', '/welcome'],
        ['post', '/workspace'],
        ['get', '/checklist'],
      ] as const) {
        expect(
          (await (request(app.getHttpServer()) as any)[m](`/api/v1/me/onboarding${p}`)).status,
        ).toBe(401);
      }
    });

    it('external clients are sent to their portal', async () => {
      const p = await person();
      await prisma.user.update({ where: { id: p.id }, data: { accountType: 'EXTERNAL_CLIENT' } });
      expect(await state(p)).toEqual({
        required: false,
        status: 'NOT_APPLICABLE',
        redirectTo: '/client-portal',
      });
    });
  });
});
