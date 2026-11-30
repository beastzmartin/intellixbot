/**
 * Owner-controlled accounts over HTTP on a REAL PostgreSQL test database (never the development one).
 * WhatsApp and e-mail are real HTTP deliveries to a local capture server.
 * Requires <DATABASE_URL database>_test style database: TEST_DATABASE_URL, or the *_dev URL in backend/.env
 * with the name ending in _test. Skipped when that database is unreachable.
 */
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const m = fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8').match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_test');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_)) throw new Error('Refusing to run against a non-test database.');

const sent: Array<{ channel: 'whatsapp' | 'email'; to: string; template?: string; text: string; html?: string }> = [];
let failSends = false;
const sink = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const j = JSON.parse(b || '{}');
    if (failSends) return void res.writeHead(500, { 'content-type': 'application/json' }).end('{"message":"provider down"}');
    if (j.messaging_product)
      sent.push({ channel: 'whatsapp', to: /^\d+$/.test(j.to) ? `+${j.to}` : `INVALID ${j.to}`, template: j.template.name, text: j.template.components.flatMap((c: any) => c.parameters.map((p: any) => p.text)).join(' | ') });
    else sent.push({ channel: 'email', to: j.to, text: j.text, html: j.html });
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"id":"m","messages":[{"id":"m"}]}');
  });
});

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const PW = 'violet kettle orbit nine';

describe('Owner-controlled people & accounts (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let owner: any;
  let ws: string;
  let dept: string;
  let dept2: string;
  let project: string;
  let project2: string;
  let presets: any[];

  const api = () => request(app.getHttpServer());
  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, token?: string, body?: object) => {
    limiter.memoryStore.clear();
    let r = (api() as any)[method](`/api/v1${p}`);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const tok = (x: any) => x.tokens.accessToken;
  const ok = async (r: any, status = [200, 201]) => {
    const res = await r;
    if (!status.includes(res.status)) throw new Error(`${res.req.method} ${res.req.path} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const err = async (r: any) => {
    const res = await r;
    return [res.status, res.body.error?.code];
  };
  const code = (to: string) => {
    const m = [...sent].reverse().find((s) => s.to === to && /\b\d{6}\b/.test(s.text) && (s.channel === 'email' || s.template === 'authentication_template'));
    if (!m) throw new Error(`no code for ${to}`);
    return (m.text.match(/\b\d{6}\b/) as RegExpMatchArray)[0];
  };
  const login = async (phone: string) => {
    const c = await ok(call('post', '/auth/send-otp', undefined, { phoneNumber: phone }));
    return ok(call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: code(phone) }));
  };
  const create = (body: object, t = tok(owner)) => call('post', `/workspaces/${ws}/people/accounts`, t, body);
  const tokenOf = (url: string) => decodeURIComponent(url.split('token=')[1]);
  const activate = async (url: string, channel: 'WHATSAPP' | 'EMAIL', to: string) => {
    const token = tokenOf(url);
    const c = await ok(call('post', '/account-activation/start', undefined, { token, channel }));
    const s = await ok(call('post', '/account-activation/verify', undefined, { token, challengeId: c.challengeId, otp: code(to), acceptTerms: true }));
    const a = await ok(call('post', `/invitations/${s.invitationId}/accept`, tok(s), { token }));
    return { ...s, accepted: a };
  };
  const ctx = (s: any) => ok(call('get', '/me/context', tok(s)));
  const people = (tab = 'all', t = tok(owner)) => ok(call('get', `/workspaces/${ws}/people?tab=${tab}`, t));

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    await new Promise<void>((r) => sink.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(sink.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      NODE_ENV: 'test', DATABASE_URL: URL_, REDIS_HOST: '127.0.0.1', REDIS_PORT: '1',
      INTELLIX_API_URL: url, INTELLIX_ACCESS_TOKEN: 'x', INTELLIX_INVITATION_TEMPLATE: 'invite_tpl',
      INTELLIX_CLIENT_INVITATION_TEMPLATE: 'client_tpl', INTELLIX_ACCOUNT_NOTICE_TEMPLATE: 'notice_tpl',
      EMAIL_API_URL: url, EMAIL_API_KEY: 'x', DEFAULT_TEST_OTP: '', ADMIN_PHONE_NUMBER: '', OTP_RESEND_SECONDS: '10',
    });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage).useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: q, error: process.env.E2E_LOG ? console.error : q, warn: q }).compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    limiter = app.get(RateLimiterService);

    owner = await login('+14155560001');
    await ok(call('post', '/users/me/onboarding', tok(owner), { displayName: 'Olga Owner', workspaceName: 'BeastTech', workspaceType: 'BUSINESS' }));
    const c = await ctx(owner);
    ws = c.workspaces.find((w: any) => w.type !== 'PERSONAL').id;
    // This suite adds more people than the default plan's seats
    await prisma.workspaceSubscription.update({ where: { workspaceId: ws }, data: { overrides: JSON.stringify({ limits: { seats: null } }) } });
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    app.get(EntitlementsService).invalidate(ws);
    dept = (await ok(call('post', `/workspaces/${ws}/departments`, tok(owner), { name: 'Engineering', code: 'ENG' }))).id;
    dept2 = (await ok(call('post', `/workspaces/${ws}/departments`, tok(owner), { name: 'Support', code: 'SUP' }))).id;
    project = (await ok(call('post', `/workspaces/${ws}/projects`, tok(owner), { name: 'Apollo', identifierPrefix: 'APO' }))).id;
    project2 = (await ok(call('post', `/workspaces/${ws}/projects`, tok(owner), { name: 'Zephyr', identifierPrefix: 'ZEP' }))).id;
    presets = await ok(call('get', `/workspaces/${ws}/people/presets`, tok(owner)));
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => sink.close(r));
  });

  it('offers every account type with a real role', () => {
    expect(presets.map((p) => p.type)).toEqual(expect.arrayContaining(['ADMINISTRATOR', 'HR_MANAGER', 'DEPARTMENT_HEAD', 'PROJECT_MANAGER', 'GUEST', 'EXTERNAL_CLIENT']));
    for (const p of presets.filter((x) => x.roleKey)) expect(p.roleId).toBeTruthy();
    expect(presets.every((p) => p.allowed)).toBe(true);
  });

  describe('employee lifecycle', () => {
    let res: any;
    let emp: any;
    const phone = '+14155560010';

    it('creates a pending account: no verified identity, no access, one employee profile', async () => {
      res = await ok(create({
        accountType: 'EMPLOYEE', fullName: 'Eli Employee', phoneNumber: '+1 (415) 556-0010', designation: 'Engineer',
        departmentId: dept, additionalDepartmentIds: [dept2], projectIds: [project], employeeCode: 'BT-7',
        customPermissions: [{ permissionKey: 'task.assign', effect: 'ALLOW', scope: 'ALL' }, { permissionKey: 'attendance.create', effect: 'DENY' }],
        moduleAccess: { reports: false }, idempotencyKey: 'emp-1',
      }));
      expect(res.outcome).toBe('CREATED');
      const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: res.memberId }, include: { user: true, employee: true } });
      expect(m).toMatchObject({ status: 'INVITED', memberType: 'EMPLOYEE', accountType: 'EMPLOYEE' });
      expect(m.user).toMatchObject({ status: 'PENDING_ACTIVATION', phoneNumber: null, phoneVerifiedAt: null });
      expect(m.employee).toMatchObject({ status: 'PENDING', employeeCode: 'BT-7', phoneNumber: phone });
      expect(await prisma.departmentMember.count({ where: { userId: m.userId } })).toBe(0);
      expect(await prisma.projectMember.count({ where: { userId: m.userId } })).toBe(0);
      const p = await people('activations');
      expect(p.items[0]).toMatchObject({ name: 'Eli Employee', state: 'PENDING_VERIFICATION' });
      const assignable = await ok(call('get', `/workspaces/${ws}/members?status=ACTIVE`, tok(owner)));
      expect(assignable.some((x: any) => x.userId === m.userId)).toBe(false);
    });

    it('sends the invitation template, never the OTP template, and never a password', () => {
      const msg = sent.filter((s) => s.to === phone);
      expect(msg).toHaveLength(1);
      expect(msg[0].template).toBe('invite_tpl');
      expect(msg[0].text).toContain('/activate?token=');
      expect(msg[0].text.toLowerCase()).not.toContain('password');
    });

    it('is idempotent and refuses duplicates', async () => {
      expect((await ok(create({ accountType: 'EMPLOYEE', fullName: 'Eli Employee', phoneNumber: phone, idempotencyKey: 'emp-1' }))).outcome).toBe('ALREADY_PROCESSED');
      expect(await err(create({ accountType: 'EMPLOYEE', fullName: 'Again', phoneNumber: phone }))).toEqual([409, 'ACCOUNT_ALREADY_PENDING']);
      expect(await err(create({ accountType: 'EMPLOYEE', fullName: 'Other', phoneNumber: '+14155560019', employeeCode: 'BT-7' }))).toEqual([409, 'EMPLOYEE_ID_TAKEN']);
      const both = await Promise.all([1, 2, 3].map(() => create({ accountType: 'EMPLOYEE', fullName: 'Race', phoneNumber: '+14155560018' })));
      expect(both.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await prisma.invitation.count({ where: { recipientPhoneNumber: '+14155560018' } })).toBe(1);
    });

    it('cannot be activated by the link alone, a reactivate call, or another contact', async () => {
      const token = tokenOf(res.activationUrl);
      expect(await err(call('post', `/workspaces/${ws}/members/${res.memberId}/reactivate`, tok(owner)))).toEqual([400, 'CANNOT_REACTIVATE']);
      const bulk = await ok(call('post', `/workspaces/${ws}/members/bulk`, tok(owner), { memberIds: [res.memberId], action: 'REACTIVATE' }));
      expect(bulk.affectedCount).toBe(0);
      const stranger = await login('+14155560011');
      const prev = await ok(call('post', '/account-activation/preview', undefined, { token }));
      expect(JSON.stringify(prev)).not.toContain(phone);
      expect((await err(call('post', `/invitations/${prev.invitationId}/accept`, tok(stranger), { token })))[1]).toBe('INVITATION_RECIPIENT_MISMATCH');
      const c = await ok(call('post', '/account-activation/start', undefined, { token, channel: 'WHATSAPP' }));
      expect(await err(call('post', '/account-activation/verify', undefined, { token, challengeId: c.challengeId, otp: code(phone) }))).toEqual([400, 'TERMS_REQUIRED']);
      const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: res.memberId } });
      expect(m.status).toBe('INVITED');
      // A code issued for activation is useless for signing in
      expect((await err(call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: code(phone) })))[1]).toBe('OTP_CHALLENGE_INVALID');
    });

    it('activates through WhatsApp: same records, configured access, My Work dashboard', async () => {
      emp = await activate(res.activationUrl, 'WHATSAPP', phone);
      expect(emp).toMatchObject({ isNewUser: true });
      const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: res.memberId }, include: { user: true, employee: true } });
      expect(m.status).toBe('ACTIVE');
      expect(m.userId).toBe(emp.user.id);
      expect(m.user.phoneNumber).toBe(phone);
      expect(m.employee).toMatchObject({ status: 'ACTIVE', employeeCode: 'BT-7', departmentId: dept });
      expect(await prisma.employee.count({ where: { workspaceId: ws, userId: m.userId } })).toBe(1);
      expect((await prisma.departmentMember.findMany({ where: { userId: m.userId } })).map((d) => d.departmentId).sort()).toEqual([dept, dept2].sort());
      expect(await prisma.projectMember.count({ where: { userId: m.userId, projectId: project } })).toBe(1);
      const c = await ctx(emp);
      expect(c.activeContext.activeDashboard).toBe('MY_WORK');
      expect(c.activePermissions).toContain('task.assign');
      expect(c.activePermissions).not.toContain('attendance.create');
      expect(c.activePermissions.some((p: string) => p.startsWith('reports.'))).toBe(false);
      // Team members have no personal workspace (DEC-046)
      expect(c.workspaces.some((w: any) => w.type === 'PERSONAL')).toBe(false);
      expect((await err(call('post', '/account-activation/preview', undefined, { token: tokenOf(res.activationUrl) })))[1]).toBe('ACTIVATION_USED');
    });

    it('appears in assignee, project, department, and employee selectors, and can be assigned work', async () => {
      const assignable = await ok(call('get', `/workspaces/${ws}/members?status=ACTIVE`, tok(owner)));
      expect(assignable.some((x: any) => x.userId === emp.user.id && x.taskAssignmentEligible)).toBe(true);
      expect((await ok(call('get', `/workspaces/${ws}/employees?status=ACTIVE`, tok(owner)))).some((e: any) => e.userId === emp.user.id)).toBe(true);
      expect((await ok(call('get', `/departments/${dept}/members`, tok(owner)))).some((x: any) => (x.userId || x.user?.id) === emp.user.id)).toBe(true);
      const t = await ok(call('post', `/workspaces/${ws}/tasks/unified`, tok(owner), { projectId: project, title: 'Ship it', assigneeIds: [emp.user.id] }));
      const taskId = t.primaryTask.id;
      expect(await prisma.taskAssignment.count({ where: { taskId, userId: emp.user.id } })).toBe(1);
      const seen = await ok(call('get', `/tasks/${taskId}`, tok(emp)));
      expect(seen.id).toBe(taskId);
    });

    it('lets the person set their own password; nobody else can read or set it', async () => {
      await ok(call('put', '/account/password', tok(emp), { newPassword: PW }));
      const s = await ok(call('post', '/auth/login/password', undefined, { identifier: phone, password: PW }));
      expect(s.user.id).toBe(emp.user.id);
      const d = await ok(call('get', `/workspaces/${ws}/people/${res.memberId}`, tok(owner)));
      expect(JSON.stringify(d)).not.toMatch(/passwordHash|scrypt|otpHash|secretEncrypted|codeHash|tokenHash/);
      sent.length = 0;
      const r = await ok(call('post', `/workspaces/${ws}/people/${res.memberId}/password-reset-request`, tok(owner)));
      expect(r.sent).toBe(true);
      expect(sent.find((x) => x.to === phone)).toMatchObject({ template: 'notice_tpl' });
      expect(sent.every((x) => !/token=/.test(x.text))).toBe(true);
      await ok(call('post', '/auth/login/password', undefined, { identifier: phone, password: PW }));
      expect((await err(call('post', `/workspaces/${ws}/people/${res.memberId}/password-reset-request`, tok(emp))))[0]).toBe(403);
    });

    it('suspends immediately in this workspace only, and restores', async () => {
      await ok(call('post', `/workspaces/${ws}/members/${res.memberId}/suspend`, tok(owner)));
      expect((await err(call('get', `/workspaces/${ws}/members`, tok(emp))))[0]).toBe(403);
      const c = await ctx(emp);
      expect(c.workspaces.some((w: any) => w.id === ws)).toBe(false);
      expect(c.workspaces.some((w: any) => w.type === 'PERSONAL')).toBe(true);
      expect((await people('suspended')).items.map((i: any) => i.id)).toContain(res.memberId);
      await ok(call('post', `/workspaces/${ws}/members/${res.memberId}/reactivate`, tok(owner)));
      expect((await ctx(emp)).workspaces.some((w: any) => w.id === ws)).toBe(true);
    });

    it('updates departments, projects, role, and expiry with immediate effect', async () => {
      await ok(call('put', `/workspaces/${ws}/people/${res.memberId}/departments`, tok(owner), { primaryDepartmentId: dept2, departments: [{ departmentId: dept2, role: 'HEAD' }] }));
      expect((await ctx(emp)).activeContext.activeDashboard).toBe('DEPARTMENT_HEAD_OVERVIEW');
      const d = await ok(call('put', `/workspaces/${ws}/people/${res.memberId}/projects`, tok(owner), { projects: [{ projectId: project2, role: 'MANAGER' }] }));
      expect(d.projects.map((p: any) => [p.id, p.role])).toEqual([[project2, 'MANAGER']]);
      const mgr = presets.find((p) => p.type === 'MANAGER');
      await ok(call('patch', `/workspaces/${ws}/members/${res.memberId}/role`, tok(owner), { roleId: mgr.roleId }));
      expect((await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: res.memberId } })).memberType).toBe('MANAGER');
      expect((await ctx(emp)).activeContext.activeDashboard).toBe('MANAGER_OVERVIEW');
      expect((await err(call('patch', `/workspaces/${ws}/members/${res.memberId}/role`, tok(owner), { roleId: presets.find((p) => p.type === 'GUEST').roleId })))[1]).toBe('USE_CONVERSION');
      await ok(call('patch', `/workspaces/${ws}/people/${res.memberId}/access`, tok(owner), { accessExpiresAt: new Date(Date.now() + 1500).toISOString() }));
      await new Promise((r) => setTimeout(r, 1700));
      expect((await err(call('get', `/workspaces/${ws}/members`, tok(emp))))[0]).toBe(403);
      await ok(call('patch', `/workspaces/${ws}/people/${res.memberId}/access`, tok(owner), { accessExpiresAt: null }));
      await ok(call('get', `/workspaces/${ws}/members`, tok(emp)));
    });

    it('never lets an owner change a verified identity', async () => {
      const before = await prisma.user.findUniqueOrThrow({ where: { id: emp.user.id } });
      await ok(call('patch', `/workspaces/${ws}/members/${res.memberId}`, tok(owner), { email: 'hijack@example.com', fullName: 'Eli E.' }));
      const after = await prisma.user.findUniqueOrThrow({ where: { id: emp.user.id } });
      expect([after.email, after.phoneNumber, after.displayName]).toEqual([before.email, before.phoneNumber, before.displayName]);
      expect((await err(call('patch', `/workspaces/${ws}/people/accounts/${res.memberId}/contact`, tok(owner), { phoneNumber: '+14155569999' })))[1]).toBe('ACCOUNT_NOT_PENDING');
    });

    it('removes with impact and reassignment, keeping history and the global account', async () => {
      const impact = await ok(call('get', `/workspaces/${ws}/members/${res.memberId}/impact`, tok(owner)));
      expect(impact.impact.openTasks).toBe(1);
      await ok(call('delete', `/workspaces/${ws}/members/${res.memberId}`, tok(owner), { reassignTasksToUserId: owner.user.id }));
      const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: res.memberId } });
      expect(m.status).toBe('REMOVED');
      expect(await prisma.taskAssignment.count({ where: { workspaceId: ws, userId: owner.user.id } })).toBe(1);
      expect(await prisma.task.count({ where: { workspaceId: ws } })).toBe(1);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: emp.user.id } })).status).toBe('ACTIVE');
      await ok(call('get', '/auth/me', tok(emp)));
      expect((await people('archived')).items.map((i: any) => i.id)).toContain(res.memberId);
      expect((await err(call('post', `/workspaces/${ws}/members/${res.memberId}/reactivate`, tok(owner))))[1]).toBe('CANNOT_REACTIVATE');
    });

    it('re-joins by invitation with the existing account and the same membership row', async () => {
      const again = await ok(create({ accountType: 'EMPLOYEE', fullName: 'Eli', phoneNumber: phone, departmentId: dept }));
      expect(again.outcome).toBe('EXISTING_USER_INVITED');
      const inv = (await ctx(emp)).pendingInvitations[0];
      await ok(call('post', `/invitations/${inv.id}/accept`, tok(emp), {}));
      const rows = await prisma.workspaceMembership.findMany({ where: { workspaceId: ws, userId: emp.user.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: res.memberId, status: 'ACTIVE' });
      expect(await prisma.employee.count({ where: { workspaceId: ws, userId: emp.user.id } })).toBe(1);
      expect(await err(create({ accountType: 'EMPLOYEE', fullName: 'Eli', phoneNumber: phone }))).toEqual([409, 'ALREADY_MEMBER']);
    });
  });

  describe('management roles', () => {
    const make = async (accountType: string, phone: string, extra: object = {}) => {
      const r = await ok(create({ accountType, fullName: `${accountType} Person`, phoneNumber: phone, ...extra }));
      return { r, s: await activate(r.activationUrl, 'WHATSAPP', phone) };
    };
    let admin: any;

    it('administrator -> Administration dashboard, bounded by the owner', async () => {
      admin = await make('ADMINISTRATOR', '+14155560020');
      expect((await ctx(admin.s)).activeContext.activeDashboard).toBe('ADMIN_OVERVIEW');
      const t = tok(admin.s);
      const ownerMember = (await people('administrators')).items.find((i: any) => i.isOwner);
      for (const [m, p, b] of [['post', `${ownerMember.id}/suspend`, {}], ['delete', ownerMember.id, {}]] as const)
        expect((await err(call(m, `/workspaces/${ws}/members/${p}`, t, b)))[0]).toBe(403);
      const peer = await make('ADMINISTRATOR', '+14155560021');
      expect((await err(call('post', `/workspaces/${ws}/members/${peer.r.memberId}/suspend`, t)))[1]).toBe('ADMIN_PROTECTED');
      expect((await err(call('post', `/workspaces/${ws}/members/${admin.r.memberId}/suspend`, t)))[1]).toBe('CANNOT_MANAGE_SELF');
      expect((await err(call('put', `/workspaces/${ws}/members/${admin.r.memberId}/permission-overrides`, t, { overrides: [] })))[1]).toBe('CANNOT_MANAGE_SELF');
      const bulk = await ok(call('post', `/workspaces/${ws}/members/bulk`, t, { memberIds: [peer.r.memberId, admin.r.memberId], action: 'SUSPEND' }));
      expect(bulk.affectedCount).toBe(0);
      // Cannot hand out a privilege they do not hold
      expect((await err(create({ accountType: 'EMPLOYEE', fullName: 'Esc', phoneNumber: '+14155560029', customPermissions: [{ permissionKey: 'workspace.delete', effect: 'ALLOW' }] }, t)))[0]).toBe(403);
    });

    it('manager -> Team dashboard with managed departments, projects, and reports', async () => {
      const eli = (await people('employees')).items.find((i: any) => i.name.startsWith('Eli'));
      const m = await make('MANAGER', '+14155560022', { managedDepartmentIds: [dept], managedProjectIds: [project], reportingUserIds: [eli.userId] });
      const c = await ctx(m.s);
      expect(c.activeContext.activeDashboard).toBe('MANAGER_OVERVIEW');
      expect(c.securityContext.managedDepartmentIds).toEqual([dept]);
      expect(c.securityContext.managedTeamScope).toEqual([eli.userId]);
      expect(c.securityContext.projectAccess).toEqual([expect.objectContaining({ projectId: project, role: 'MANAGER' })]);
      expect((await err(create({ accountType: 'EMPLOYEE', fullName: 'Nope', phoneNumber: '+14155560028' }, tok(m.s))))[0]).toBe(403);
    });

    it('department head -> Department dashboard and fills a vacant head', async () => {
      const h = await make('DEPARTMENT_HEAD', '+14155560023', { managedDepartmentIds: [dept2] });
      expect((await ctx(h.s)).activeContext.activeDashboard).toBe('DEPARTMENT_HEAD_OVERVIEW');
      expect((await prisma.department.findUniqueOrThrow({ where: { id: dept2 } })).managerId).toBe(h.s.user.id);
    });

    it('project manager -> Project dashboard', async () => {
      const p = await make('PROJECT_MANAGER', '+14155560024', { managedProjectIds: [project2] });
      expect((await ctx(p.s)).activeContext.activeDashboard).toBe('PROJECT_MANAGER_OVERVIEW');
    });

    it('HR manager -> Attendance dashboard without task administration', async () => {
      const h = await make('HR_MANAGER', '+14155560025');
      const c = await ctx(h.s);
      expect(c.activeContext.activeDashboard).toBe('HR_ATTENDANCE_OVERVIEW');
      expect(c.activePermissions).toEqual(expect.arrayContaining(['attendance.manage', 'leave.approve', 'employees.edit']));
      for (const p of ['task.create', 'task.delete', 'task.assign', 'task_settings.view', 'workspace.update', 'billing.view']) expect(c.activePermissions).not.toContain(p);
      expect((await err(call('post', `/workspaces/${ws}/tasks/unified`, tok(h.s), { title: 'x' })))[0]).toBe(403);
      await ok(call('get', `/workspaces/${ws}/employees`, tok(h.s)));
      expect((await people('all', tok(h.s))).items.length).toBeGreaterThan(3);
    });
  });

  describe('restricted accounts', () => {
    it('guest: e-mail activation, project scope, expiry, no employee profile', async () => {
      const email = 'gina@example.com';
      expect((await err(create({ accountType: 'GUEST', fullName: 'Gina Guest', email })))[1]).toBe('SCOPE_REQUIRED');
      expect((await err(create({ accountType: 'GUEST', fullName: 'Gina Guest', email, projectIds: [project], departmentId: dept })))[1]).toBe('SCOPED_ACCOUNT_LIMIT');
      expect((await err(create({ accountType: 'GUEST', fullName: 'Gina Guest', email, projectIds: [project], customPermissions: [{ permissionKey: 'employees.view', effect: 'ALLOW' }] })))[1]).toBe('SCOPED_ACCOUNT_LIMIT');
      const admin = presets.find((p) => p.type === 'ADMINISTRATOR');
      const expires = new Date(Date.now() + 5 * 86_400_000);
      const r = await ok(create({ accountType: 'GUEST', fullName: 'Gina Guest', email, projectIds: [project], roleId: admin.roleId, accessExpiresAt: expires.toISOString(), activationMethod: 'EMAIL' }));
      expect(sent.some((s) => s.to === email && s.html?.includes('/activate?token='))).toBe(true);
      const g = await activate(r.activationUrl, 'EMAIL', email);
      const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: r.memberId }, include: { role: true } });
      expect(m.role.key).toBe('GUEST'); // the smuggled admin role was ignored
      expect(m.expiresAt?.getTime()).toBe(expires.getTime());
      expect(await prisma.employee.count({ where: { userId: g.user.id } })).toBe(0);
      const c = await ctx(g);
      expect(c.activeContext.activeDashboard).toBe('GUEST_WORKSPACE');
      for (const p of [`/workspaces/${ws}/employees`, `/workspaces/${ws}/people`, `/workspaces/${ws}/attendance`, `/workspaces/${ws}/auth-policy`])
        expect((await err(call('get', p, tok(g))))[0]).toBe(403);
      expect((await err(call('get', `/projects/${project2}`, tok(g))))[0]).toBe(403);
    });

    it('collaborator is limited to the selected project; viewer cannot write', async () => {
      const r = await ok(create({ accountType: 'PROJECT_COLLABORATOR', fullName: 'Cole', phoneNumber: '+14155560030', projectIds: [project] }));
      const s = await activate(r.activationUrl, 'WHATSAPP', '+14155560030');
      await ok(call('get', `/projects/${project}`, tok(s)));
      expect((await err(call('get', `/projects/${project2}`, tok(s))))[0]).toBe(403);
      const loose = await prisma.task.findFirstOrThrow({ where: { workspaceId: ws } });
      await prisma.task.update({ where: { id: loose.id }, data: { projectId: null } });
      for (const p of [`/tasks/${loose.id}`, `/tasks/${loose.id}/checklists`, `/tasks/${loose.id}/comments`])
        expect((await err(call('get', p, tok(s))))[0]).toBe(403);
      const v = await ok(create({ accountType: 'VIEWER', fullName: 'Vera', phoneNumber: '+14155560031' }));
      const vs = await activate(v.activationUrl, 'WHATSAPP', '+14155560031');
      expect((await err(call('post', `/workspaces/${ws}/tasks/unified`, tok(vs), { title: 'x' })))[0]).toBe(403);
      expect(await prisma.employee.count({ where: { userId: vs.user.id } })).toBe(0);
    });

    it('client: portal only, several projects from one acceptance, no employee or membership, no duplicates', async () => {
      const email = 'cara@client.co';
      expect((await err(create({ accountType: 'EXTERNAL_CLIENT', fullName: 'Cara Client', email })))[1]).toBe('CLIENT_PROJECT_REQUIRED');
      const r = await ok(create({ accountType: 'EXTERNAL_CLIENT', fullName: 'Cara Client', companyName: 'Client Co', email, projectIds: [project, project2], clientPermissions: { uploadFiles: false } }));
      expect(r.outcome).toBe('CLIENT_INVITED');
      expect(sent.filter((s) => s.to === email && s.html?.includes('/client/accept'))).toHaveLength(1);
      await ok(create({ accountType: 'EXTERNAL_CLIENT', fullName: 'Cara Client', companyName: 'client co', email, projectIds: [project] }));
      expect(await prisma.client.count({ where: { workspaceId: ws } })).toBe(1);
      expect(await prisma.clientContact.count({ where: { workspaceId: ws } })).toBe(1);

      const c0 = await ok(call('post', '/auth/email-otp/send', undefined, { email }));
      const v = await ok(call('post', '/auth/verify-otp', undefined, { challengeId: c0.challengeId, otp: code(email) }));
      const s = await ok(call('post', '/auth/register/complete', undefined, { registrationToken: v.registrationToken, displayName: 'Cara', acceptTerms: true }));
      const inv = await prisma.clientInvitation.findFirstOrThrow({ where: { email, status: 'PENDING', projectId: project2 } });
      expect(inv).toBeTruthy();
      const url = (await ok(create({ accountType: 'EXTERNAL_CLIENT', fullName: 'Cara Client', email, projectIds: [project, project2] }))).activationUrl;
      await ok(call('post', `/client-invitations/token/${tokenOf(url)}/accept`, tok(s), {}));
      const ctxC = await ctx(s);
      expect(ctxC.isExternalClientOnly).toBe(true);
      expect(ctxC.clientPortalAccess.map((p: any) => p.projectId).sort()).toEqual([project, project2].sort());
      expect(ctxC.dashboardContext.redirectPath).toContain('client-portal');
      expect(await prisma.employee.count({ where: { userId: s.user.id } })).toBe(0);
      expect(await prisma.workspaceMembership.count({ where: { userId: s.user.id, workspaceId: ws } })).toBe(0);
      for (const p of [`/workspaces/${ws}/members`, `/workspaces/${ws}/employees`, `/workspaces/${ws}/people`, `/workspaces/${ws}/departments`, `/workspaces/${ws}/attendance`, `/workspaces/${ws}/subscription`])
        expect((await err(call('get', p, tok(s))))[0]).toBe(403);
      expect((await people('clients')).items[0]).toMatchObject({ state: 'ACTIVE', client: { companyName: 'Client Co' } });
      expect((await people('employees')).items.some((i: any) => i.userId === s.user.id)).toBe(false);
    });
  });

  describe('identity, multiple workspaces, isolation', () => {
    it('one pending account per contact; registration without the link claims it but grants nothing', async () => {
      const phone = '+14155560040';
      const r = await ok(create({ accountType: 'EMPLOYEE', fullName: 'Pat Pending', phoneNumber: phone, activationMethod: 'LINK' }));
      const o2 = await login('+14155560041');
      await ok(call('post', '/users/me/onboarding', tok(o2), { displayName: 'Oscar', workspaceName: 'ACME' }));
      const ws2 = (await ctx(o2)).workspaces.find((w: any) => w.type !== 'PERSONAL').id;
      const r2 = await ok(call('post', `/workspaces/${ws2}/people/accounts`, tok(o2), { accountType: 'EMPLOYEE', fullName: 'P. Pending', phoneNumber: phone, activationMethod: 'LINK' }));
      const [a, b] = await Promise.all([r.memberId, r2.memberId].map((id) => prisma.workspaceMembership.findUniqueOrThrow({ where: { id } })));
      expect(a.userId).toBe(b.userId);
      const s = await login(phone); // ordinary sign-in, no activation link
      expect(s.user.id).toBe(a.userId);
      expect(await prisma.user.count({ where: { phoneNumber: phone } })).toBe(1);
      const c = await ctx(s);
      expect(c.workspaces.filter((w: any) => w.type !== 'PERSONAL')).toHaveLength(0);
      expect(c.pendingInvitations).toHaveLength(2);
      const mine = c.pendingInvitations.find((i: any) => i.workspace.id === ws);
      await ok(call('post', `/invitations/${mine.id}/accept`, tok(s), {}));
      const after = await ctx(s);
      expect(after.workspaces.filter((w: any) => w.type !== 'PERSONAL').map((w: any) => w.id)).toEqual([ws]);
      // Cross-tenant attempts
      expect((await err(call('get', `/workspaces/${ws2}/people`, tok(s))))[0]).toBe(403);
      expect((await err(call('get', `/workspaces/${ws2}/people/${r2.memberId}`, tok(owner))))[0]).toBe(403);
      expect((await err(call('get', `/workspaces/${ws}/people/${r2.memberId}`, tok(owner))))[0]).toBe(404);
      const d2 = await ok(call('post', `/workspaces/${ws2}/departments`, tok(o2), { name: 'Secret', code: 'SEC' }));
      expect((await err(create({ accountType: 'EMPLOYEE', fullName: 'X Ref', phoneNumber: '+14155560049', departmentId: d2.id })))[1]).toBe('INVALID_WORKSPACE_REFERENCE');
      expect((await err(call('post', `/workspaces/${ws}/invitations`, tok(owner), { recipientPhoneNumber: '+14155560048', departmentIds: [d2.id] })))[1]).toBe('INVALID_WORKSPACE_REFERENCE');
    });

    it('existing account joins by accepting; password and identity untouched; identity check reveals nothing else', async () => {
      const phone = '+14155560042';
      const s = await login(phone);
      await ok(call('post', '/users/me/onboarding', tok(s), { displayName: 'Ivy Existing', workspaceName: 'Ivy Co' }));
      await ok(call('put', '/account/password', tok(s), { newPassword: PW }));
      const chk = await ok(call('post', `/workspaces/${ws}/people/check-identity`, tok(owner), { phoneNumber: phone }));
      expect(chk).toEqual({ result: 'EXISTING_ACCOUNT' });
      const r = await ok(create({ accountType: 'EMPLOYEE', fullName: 'Ivy', phoneNumber: phone, departmentId: dept }));
      expect(r.outcome).toBe('EXISTING_USER_INVITED');
      expect(await prisma.workspaceMembership.count({ where: { workspaceId: ws, userId: s.user.id } })).toBe(0);
      const inv = (await ctx(s)).pendingInvitations[0];
      await ok(call('post', `/invitations/${inv.id}/accept`, tok(s), {}));
      const c = await ctx(s);
      expect(c.workspaces.map((w: any) => w.memberType).sort()).toEqual(['EMPLOYEE', 'OWNER', 'OWNER']);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: s.user.id } })).displayName).toBe('Ivy Existing');
      await ok(call('post', '/auth/login/password', undefined, { identifier: phone, password: PW }));
      // The business owner sees nothing of Ivy's own workspaces
      const d = await ok(call('get', `/workspaces/${ws}/people?search=ivy`, tok(owner)));
      expect(JSON.stringify(d)).not.toContain('Ivy Co');
    });

    it('a second contact proves ownership and adopts the pending records without a duplicate account', async () => {
      const phone = '+14155560043';
      const email = 'nora@example.com';
      const s = await login(phone);
      const r = await ok(create({ accountType: 'EMPLOYEE', fullName: 'Nora', email, employeeCode: 'NORA-1', activationMethod: 'LINK' }));
      const c = await ok(call('post', '/account/identifiers', tok(s), { type: 'EMAIL', value: email }));
      await ok(call('post', '/account/identifiers/verify', tok(s), { challengeId: c.challengeId, otp: code(email) }));
      const inv = (await ctx(s)).pendingInvitations[0];
      await ok(call('post', `/invitations/${inv.id}/accept`, tok(s), {}));
      const m = await prisma.workspaceMembership.findUniqueOrThrow({ where: { id: r.memberId }, include: { employee: true } });
      expect([m.userId, m.status, m.employee?.employeeCode, m.employee?.userId]).toEqual([s.user.id, 'ACTIVE', 'NORA-1', s.user.id]);
    });

    it('honours per-account login methods without locking other workspaces', async () => {
      const phone = '+14155560044';
      const r = await ok(create({ accountType: 'EMPLOYEE', fullName: 'Lou', phoneNumber: phone, allowedLoginMethods: ['PASSWORD'], activationMethod: 'PASSWORD_SETUP' }));
      const s = await activate(r.activationUrl, 'WHATSAPP', phone);
      expect((await err(call('get', `/workspaces/${ws}/members`, tok(s))))[1]).toBe('WORKSPACE_SIGN_IN_POLICY');
      await ok(call('put', '/account/password', tok(s), { newPassword: PW }));
      await ok(call('get', `/workspaces/${ws}/members`, tok(s)));
      const otp = await login(phone);
      expect((await err(call('get', `/workspaces/${ws}/members`, tok(otp))))[1]).toBe('WORKSPACE_SIGN_IN_POLICY');
      await ok(call('get', '/auth/me', tok(otp)));
    });
  });

  describe('drafts, corrections, cancellation, failures', () => {
    it('saves a draft silently, then sends it', async () => {
      const phone = '+14155560050';
      const before = sent.length;
      const r = await ok(create({ accountType: 'EMPLOYEE', fullName: 'Drew Draft', phoneNumber: phone, activationMethod: 'NONE' }));
      expect([r.outcome, r.activationUrl, sent.length]).toEqual(['DRAFT_SAVED', null, before]);
      expect((await people('activations')).items.find((i: any) => i.id === r.memberId).state).toBe('DRAFT');
      const re = await ok(call('post', `/workspaces/${ws}/people/accounts/${r.memberId}/resend`, tok(owner), { sendViaWhatsapp: true }));
      expect(re.delivery.status).toBe('SENT');
      await activate(re.activationUrl, 'WHATSAPP', phone);
    });

    it('corrects an unproven contact, killing the old link, and cancels cleanly', async () => {
      const r = await ok(create({ accountType: 'EMPLOYEE', fullName: 'Typo', phoneNumber: '+14155560051' }));
      await ok(call('patch', `/workspaces/${ws}/people/accounts/${r.memberId}/contact`, tok(owner), { phoneNumber: '+14155560052' }));
      expect((await err(call('post', '/account-activation/preview', undefined, { token: tokenOf(r.activationUrl) })))[1]).toBe('ACTIVATION_INVALID');
      const re = await ok(call('post', `/workspaces/${ws}/people/accounts/${r.memberId}/resend`, tok(owner), {}));
      await ok(call('delete', `/workspaces/${ws}/members/${r.memberId}`, tok(owner), {}));
      expect((await err(call('post', '/account-activation/preview', undefined, { token: tokenOf(re.activationUrl) })))[1]).toBe('ACTIVATION_INVALID');
      expect(await prisma.workspaceMembership.findUnique({ where: { id: r.memberId } })).toBeNull();
      await ok(create({ accountType: 'EMPLOYEE', fullName: 'Typo Again', phoneNumber: '+14155560052' }));
    });

    it('expires links and records real delivery failures while the link stays usable', async () => {
      failSends = true;
      const r = await ok(create({ accountType: 'EMPLOYEE', fullName: 'Fay Failed', phoneNumber: '+14155560053' }));
      failSends = false;
      expect(r.delivery).toMatchObject({ status: 'FAILED', error: expect.any(String) });
      await ok(call('post', '/account-activation/preview', undefined, { token: tokenOf(r.activationUrl) }));
      await prisma.invitation.updateMany({ where: { membershipId: r.memberId }, data: { expiresAt: new Date(Date.now() - 1) } });
      expect((await err(call('post', '/account-activation/preview', undefined, { token: tokenOf(r.activationUrl) })))[1]).toBe('ACTIVATION_EXPIRED');
      expect((await people('activations')).items.find((i: any) => i.id === r.memberId).state).toBe('ACTIVATION_EXPIRED');
    });

    it('rolls everything back when creation fails half way', async () => {
      const count = async () => [await prisma.user.count(), await prisma.workspaceMembership.count(), await prisma.employee.count(), await prisma.invitation.count()];
      const before = await count();
      expect((await err(create({ accountType: 'EMPLOYEE', fullName: 'Bad Perm', phoneNumber: '+14155560054', customPermissions: [{ permissionKey: 'no.such', effect: 'DENY' }] })))[0]).toBe(400);
      expect(await count()).toEqual(before);
    });
  });

  describe('bulk', () => {
    const rows = [
      { fullName: 'Bulk One', phoneNumber: '+14155560060', department: 'engineering' },
      { fullName: 'Bulk Two', email: 'bulk.two@example.com', accountType: 'Team Member' },
      { fullName: 'Bulk Dup', phoneNumber: '+1 415 556 0060' },
      { fullName: 'Bulk Bad', email: 'not-an-email' },
      { fullName: 'Bulk Dept', phoneNumber: '+14155560061', department: 'Nowhere' },
      { fullName: 'Bulk Member', phoneNumber: '+14155560001' },
      { fullName: 'Bulk Ivy', phoneNumber: '+14155560099' },
    ];
    const common = { accountType: 'EMPLOYEE', activationMethod: 'WHATSAPP' };
    const run = (dryRun: boolean) => ok(call('post', `/workspaces/${ws}/people/accounts/bulk`, tok(owner), { rows, common, dryRun, batchKey: 'batch-0001' }));

    it('previews without writing, imports once, and is safe to repeat', async () => {
      await login('+14155560099');
      const before = await prisma.invitation.count();
      const p = await run(true);
      expect(p.rows.map((r: any) => r.status)).toEqual(['READY', 'READY', 'SKIPPED', 'ERROR', 'ERROR', 'SKIPPED', 'EXISTING_ACCOUNT']);
      expect(await prisma.invitation.count()).toBe(before);
      const r = await run(false);
      expect(r).toMatchObject({ created: 3, skipped: 2, failed: 2, total: 7 });
      const again = await run(false);
      expect(again.created).toBe(0 + (again.rows[6].outcome === 'EXISTING_USER_INVITED' ? 1 : 0));
      expect(await prisma.workspaceMembership.count({ where: { workspaceId: ws, employee: { fullName: 'Bulk One' } } })).toBe(1);
      const one = await prisma.employee.findFirstOrThrow({ where: { fullName: 'Bulk One' } });
      expect(one.departmentId).toBe(dept);
    });

    it('respects the seat limit', async () => {
      const used = await prisma.workspaceMembership.count({ where: { workspaceId: ws, status: { in: ['ACTIVE', 'INVITED'] } } });
      await prisma.workspaceSubscription.update({ where: { workspaceId: ws }, data: { overrides: JSON.stringify({ limits: { seats: used } }) } });
      const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
      app.get(EntitlementsService).invalidate(ws);
      expect((await err(create({ accountType: 'EMPLOYEE', fullName: 'Over', phoneNumber: '+14155560070' })))[1]).toBe('SUBSCRIPTION_SEAT_LIMIT_REACHED');
    });
  });
});
