/**
 * SaaS platform over HTTP on a REAL PostgreSQL test database (never the development one).
 * Payment providers are local servers that speak the Razorpay and Stripe APIs; webhooks are really signed.
 * No real money moves. Skipped from touching anything but a database whose name ends in _test.
 */
import * as crypto from 'crypto';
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

const sent: Array<{ channel: string; to: string; template?: string; text: string }> = [];
const gateway = { links: new Map<string, any>(), refunds: [] as any[], failRefund: false, n: 0 };
const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const json = (o: any, status = 200) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    const url = req.url || '';
    if (url.startsWith('/razorpay/payment_links')) {
      if (req.method === 'POST') {
        const j = JSON.parse(b);
        const id = `plink_${++gateway.n}`;
        gateway.links.set(id, { id, status: 'created', amount: j.amount, currency: j.currency, reference_id: j.reference_id, short_url: `https://pay.test/${id}`, payments: [] });
        return json(gateway.links.get(id));
      }
      return json(gateway.links.get(url.split('/').pop() as string) || {}, 200);
    }
    if (/\/razorpay\/payments\/.+\/refund/.test(url)) {
      if (gateway.failRefund) return json({ error: { description: 'refund declined' } }, 400);
      const r = { id: `rfnd_${++gateway.n}`, status: 'processed', amount: JSON.parse(b).amount };
      gateway.refunds.push(r);
      return json(r);
    }
    const j = JSON.parse(b || '{}');
    if (j.messaging_product) sent.push({ channel: 'whatsapp', to: `+${j.to}`, template: j.template.name, text: j.template.components.flatMap((c: any) => c.parameters.map((p: any) => p.text)).join(' | ') });
    else sent.push({ channel: 'email', to: j.to, text: j.text });
    json({ id: 'm', messages: [{ id: 'm' }] });
  });
});

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as express from 'express';
import * as request from 'supertest';

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const REASON = 'Automated test reason';
const HOOK = 'whsec_test_razorpay';

describe('SaaS platform (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let subs: any;
  let ents: any;
  let wallets: any;
  let settings: any;
  let totpAt: (s: string, step: number) => string;
  const secrets = new Map<string, { secret: string; userId: string }>();

  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, token?: string, body?: object, headers: Record<string, string> = {}) => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`).set(headers);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const ok = async (r: any) => {
    const res = await r;
    if (![200, 201].includes(res.status)) throw new Error(`${res.req.method} ${res.req.path} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data;
  };
  const err = async (r: any) => {
    const res = await r;
    return [res.status, res.body.error?.code];
  };
  const code = (to: string) => {
    const m = [...sent].reverse().find((s) => s.to === to && /\b\d{6}\b/.test(s.text) && s.template === 'authentication_template');
    if (!m) throw new Error(`no code for ${to}`);
    return (m.text.match(/\b\d{6}\b/) as RegExpMatchArray)[0];
  };
  const login = async (phone: string) => {
    const c = await ok(call('post', '/auth/send-otp', undefined, { phoneNumber: phone }));
    const s = await ok(call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: code(phone) }));
    return { token: s.tokens.accessToken as string, userId: s.user.id as string };
  };
  const customer = async (phone: string, name: string, workspaceName?: string) => {
    const s = await login(phone);
    await ok(call('post', '/users/me/onboarding', s.token, { displayName: name, ...(workspaceName ? { workspaceName, workspaceType: 'BUSINESS' } : { skipWorkspaceCreation: true }) }));
    const ctx = await ok(call('get', '/me/context', s.token));
    return { ...s, ws: ctx.workspaces.find((w: any) => w.type !== 'PERSONAL')?.id as string, personal: ctx.workspaces.find((w: any) => w.type === 'PERSONAL')?.id as string };
  };
  const enableMfa = async (s: { token: string; userId: string }) => {
    const setup = await ok(call('post', '/account/mfa/totp', s.token));
    await ok(call('post', '/account/mfa/totp/confirm', s.token, { code: totpAt(setup.secret, Math.floor(Date.now() / 30000)) }));
    secrets.set(s.token, { secret: setup.secret, userId: s.userId });
  };
  const makeAdmin = async (s: { userId: string }, roleKey: string, primary = false) => {
    const role = await prisma.platformRole.findUniqueOrThrow({ where: { key: roleKey } });
    return prisma.platformAdmin.create({ data: { userId: s.userId, roleId: role.id, isPrimaryOwner: primary } });
  };
  const webhook = (body: object, opts: { secret?: string; id?: string } = {}) => {
    const raw = JSON.stringify(body);
    return request(app.getHttpServer())
      .post('/api/v1/payments/webhooks/razorpay')
      .set('content-type', 'application/json')
      .set('x-razorpay-signature', crypto.createHmac('sha256', opts.secret || HOOK).update(raw).digest('hex'))
      .set('x-razorpay-event-id', opts.id || `evt_${++gateway.n}`)
      .send(raw);
  };
  const paidEvent = (linkId: string, amount: number, currency = 'INR') => ({
    event: 'payment_link.paid',
    payload: { payment_link: { entity: { id: linkId, amount_paid: amount, currency } }, payment: { entity: { id: `pay_${linkId}`, amount, currency } } },
  });
  const pay = async (workspaceId: string, token: string, planId: string, extra: object = {}) => {
    const c = await ok(call('post', `/workspaces/${workspaceId}/billing/checkout`, token, { planId, cycle: 'MONTHLY', ...extra }));
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: c.paymentId } });
    await webhook(paidEvent(p.providerOrderId as string, p.amountMinor)).expect(200);
    return prisma.payment.findUniqueOrThrow({ where: { id: c.paymentId } });
  };
  const billing = (w: string, t: string) => ok(call('get', `/workspaces/${w}/billing`, t));
  const clear = () => {
    ents.invalidate();
    settings.invalidate();
  };
  const setSub = async (workspaceId: string, data: object) => {
    await prisma.workspaceSubscription.update({ where: { workspaceId }, data });
    clear();
  };
  const everything = ['tasks', 'projects', 'ideas', 'templates', 'checklists', 'approvals', 'automation', 'time_tracking', 'calendar', 'reports', 'employees', 'departments', 'clients', 'attendance', 'leave', 'integrations', 'custom_fields', 'location_verification', 'completion_proof', 'whatsapp_reminders', 'advanced_reports', 'advanced_security'];

  let owner: any;
  let a: any;
  let b: any;
  let pro: any;

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      NODE_ENV: 'test', DATABASE_URL: URL_, REDIS_HOST: '127.0.0.1', REDIS_PORT: '1',
      INTELLIX_API_URL: url, INTELLIX_ACCESS_TOKEN: 'x', INTELLIX_INVITATION_TEMPLATE: 'invite_tpl', INTELLIX_ACCOUNT_NOTICE_TEMPLATE: 'notice_tpl',
      EMAIL_API_URL: url, EMAIL_API_KEY: 'x', DEFAULT_TEST_OTP: '', ADMIN_PHONE_NUMBER: '', OTP_RESEND_SECONDS: '10',
      RAZORPAY_API_URL: `${url}/razorpay`, RAZORPAY_KEY_ID: 'rzp_test', RAZORPAY_KEY_SECRET: 'rzp_test_value', RAZORPAY_WEBHOOK_SECRET: HOOK,
      STRIPE_WEBHOOK_SECRET: 'whsec_test_stripe', PLATFORM_ADMIN_ALLOWED_IPS: '', PLATFORM_ADMIN_MFA_OPTIONAL: 'false',
    });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { SubscriptionsService } = await import('../../src/modules/saas/core/subscriptions.service');
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const { WalletsService } = await import('../../src/modules/saas/core/wallets.service');
    const { PlatformSettingsService } = await import('../../src/modules/saas/core/platform-settings.service');
    ({ totpAt } = await import('../../src/modules/auth/services/mfa.service'));
    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage).useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: q, error: process.env.E2E_LOG ? console.error : q, warn: q }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    app.use(express.json({ verify: (r: any, _s, buf) => { if (r.originalUrl.includes('/payments/webhooks/')) r.rawBody = Buffer.from(buf); } }));
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    limiter = app.get(RateLimiterService);
    subs = app.get(SubscriptionsService);
    ents = app.get(EntitlementsService);
    wallets = app.get(WalletsService);
    settings = app.get(PlatformSettingsService);

    owner = await customer('+14155570001', 'Pat Platform');
    await enableMfa(owner);
    await makeAdmin(owner, 'PLATFORM_OWNER', true);
    a = await customer('+14155570002', 'Ana Alpha', 'Alpha Co');
    b = await customer('+14155570003', 'Ben Beta', 'Beta Co');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => server.close(r));
  });

  describe('platform access', () => {
    it('rejects visitors, customers, and workspace owners', async () => {
      expect((await err(call('get', '/platform/me')))[0]).toBe(401);
      expect(await err(call('get', '/platform/me', a.token))).toEqual([403, 'PLATFORM_ACCESS_DENIED']);
      expect(await err(call('get', '/platform/users', a.token))).toEqual([403, 'PLATFORM_ACCESS_DENIED']);
      expect(await err(call('post', '/platform/admins', a.token, { userId: a.userId, roleId: a.userId, reason: REASON }))).toEqual([403, 'PLATFORM_ACCESS_DENIED']);
    });
    it('requires two-factor authentication, proven in this session', async () => {
      const s = await customer('+14155570010', 'Nia NoMfa');
      await makeAdmin(s, 'SUPER_ADMIN');
      expect(await err(call('get', '/platform/me', s.token))).toEqual([403, 'PLATFORM_MFA_REQUIRED']);
      process.env.PLATFORM_ADMIN_MFA_OPTIONAL = 'true'; // local development switch
      expect((await ok(call('get', '/platform/me', s.token))).roleKey).toBe('SUPER_ADMIN');
      expect(await err(call('get', '/platform/me', a.token))).toEqual([403, 'PLATFORM_ACCESS_DENIED']);
      process.env.NODE_ENV = 'production';
      expect(await err(call('get', '/platform/me', s.token))).toEqual([403, 'PLATFORM_MFA_REQUIRED']);
      process.env.NODE_ENV = 'test';
      process.env.PLATFORM_ADMIN_MFA_OPTIONAL = 'false';
      await enableMfa(s);
      expect((await ok(call('get', '/platform/me', s.token))).roleKey).toBe('SUPER_ADMIN');
      await prisma.session.updateMany({ where: { userId: s.userId }, data: { mfaVerifiedAt: new Date(Date.now() - 13 * 3600e3) } });
      expect(await err(call('get', '/platform/me', s.token))).toEqual([403, 'REAUTH_REQUIRED']);
    });
    it('requires a fresh credential for sensitive actions', async () => {
      await prisma.session.updateMany({ where: { userId: owner.userId }, data: { lastAuthenticatedAt: new Date(Date.now() - 3600e3) } });
      expect(await err(call('post', `/platform/workspaces/${a.ws}/suspend`, owner.token, { reason: REASON }))).toEqual([403, 'REAUTH_REQUIRED']);
      await prisma.session.updateMany({ where: { userId: owner.userId }, data: { lastAuthenticatedAt: new Date(Date.now() + 3600e3) } });
    });
    it('can be limited to a network', async () => {
      process.env.PLATFORM_ADMIN_ALLOWED_IPS = '203.0.113.9';
      expect(await err(call('get', '/platform/me', owner.token))).toEqual([403, 'PLATFORM_NETWORK_DENIED']);
      process.env.PLATFORM_ADMIN_ALLOWED_IPS = '';
      expect((await ok(call('get', '/platform/me', owner.token))).isPrimaryOwner).toBe(true);
    });
  });

  describe('administrators', () => {
    let auditor: any;
    let support: any;
    it('gives each role only its permissions', async () => {
      auditor = await customer('+14155570011', 'Ada Auditor');
      await enableMfa(auditor);
      const roles = (await ok(call('get', '/platform/roles', owner.token))).roles;
      const role = (k: string) => roles.find((r: any) => r.key === k);
      await ok(call('post', '/platform/admins', owner.token, { userId: auditor.userId, roleId: role('AUDITOR').id, reason: REASON }));
      await ok(call('get', '/platform/users', auditor.token));
      for (const [m, p] of [['post', '/platform/users'], ['put', '/platform/settings'], ['post', `/platform/workspaces/${a.ws}/suspend`]] as const) {
        expect((await call(m, p, auditor.token, { reason: REASON })).status).toBe(403);
      }
      support = await customer('+14155570012', 'Sam Support');
      await enableMfa(support);
      await ok(call('post', '/platform/admins', owner.token, { userId: support.userId, roleId: role('SUPPORT_ADMIN').id, reason: REASON }));
      expect(await err(call('get', '/platform/payments', support.token))).toEqual([403, 'PLATFORM_PERMISSION_DENIED']);
      expect(await err(call('post', `/platform/workspaces/${a.ws}/wallet/adjust`, support.token, { kind: 'CASH', direction: 'CREDIT', amountMinor: 100, idempotencyKey: 'abcdefgh', reason: REASON }))).toEqual([403, 'PLATFORM_PERMISSION_DENIED']);
    });
    it('prevents escalation and protects the owner', async () => {
      const roles = (await ok(call('get', '/platform/roles', owner.token))).roles;
      const custom = await ok(call('post', '/platform/roles', owner.token, { name: 'Team lead', permissions: ['admins.manage', 'admins.read'], reason: REASON }));
      const lead = custom.roles.find((r: any) => r.name === 'Team lead');
      const l = await customer('+14155570013', 'Lee Lead');
      await enableMfa(l);
      await ok(call('post', '/platform/admins', owner.token, { userId: l.userId, roleId: lead.id, reason: REASON }));
      const superRole = roles.find((r: any) => r.key === 'SUPER_ADMIN');
      const ownerRole = roles.find((r: any) => r.key === 'PLATFORM_OWNER');
      expect(await err(call('post', '/platform/admins', l.token, { userId: b.userId, roleId: superRole.id, reason: REASON }))).toEqual([403, 'PERMISSION_ESCALATION']);
      expect(await err(call('post', '/platform/admins', owner.token, { userId: b.userId, roleId: ownerRole.id, reason: REASON }))).toEqual([403, 'OWNER_PROTECTED']);
      const team = await ok(call('get', '/platform/admins', owner.token));
      const me = team.find((t: any) => t.user.id === l.userId);
      expect(await err(call('patch', `/platform/admins/${me.id}`, l.token, { roleId: lead.id, reason: REASON }))).toEqual([403, 'SELF_ACTION']);
      const root = team.find((t: any) => t.isPrimaryOwner);
      expect(await err(call('patch', `/platform/admins/${root.id}`, l.token, { status: 'REVOKED', reason: REASON }))).toEqual([403, 'OWNER_PROTECTED']);
      expect(await err(call('put', `/platform/roles/${lead.id}`, l.token, { name: 'Team lead', permissions: ['admins.manage'], reason: REASON }))).toEqual([403, 'SELF_ACTION']);
      expect(await err(call('post', `/platform/users/${owner.userId}/suspend`, l.token, { reason: REASON }))).toEqual([403, 'PLATFORM_PERMISSION_DENIED']);
      await expect(prisma.platformAdmin.update({ where: { id: me.id }, data: { isPrimaryOwner: true } })).rejects.toThrow();
      await ok(call('patch', `/platform/admins/${me.id}`, owner.token, { status: 'REVOKED', reason: REASON }));
      expect((await call('get', '/platform/me', l.token)).status).toBe(401);
    });
  });

  describe('plans and entitlements', () => {
    it('starts new workspaces on the configured default plan without charging', async () => {
      const x = await billing(a.ws, a.token);
      expect(x.subscription).toMatchObject({ planCode: 'FREE', status: 'ACTIVE' });
      expect(await prisma.payment.count()).toBe(0);
    });
    it('publishes a plan only with a price and refuses features that do not exist', async () => {
      expect(await err(call('post', '/platform/plans', owner.token, { name: 'Bad', entitlements: [{ key: 'webhooks', enabled: true }] }))).toEqual([400, 'FEATURE_NOT_BUILT']);
      pro = await ok(call('post', '/platform/plans', owner.token, {
        name: 'Pro Test', code: 'PRO_TEST', currency: 'INR', includedSeats: 3, trialDays: 14, entitlements: everything.filter((k) => k !== 'ideas').map((key) => ({ key, enabled: true })).concat([{ key: 'projects_max', limitValue: 2 } as any]),
      }));
      expect(await err(call('post', `/platform/plans/${pro.id}/status`, owner.token, { status: 'PUBLISHED', reason: REASON }))).toEqual([400, 'PRICE_REQUIRED']);
      await ok(call('put', `/platform/plans/${pro.id}`, owner.token, { name: 'Pro Test', monthlyMinor: 100000, annualMinor: 1000000, seatMonthlyMinor: 10000, maxSeats: 10, reason: REASON }));
      await ok(call('post', `/platform/plans/${pro.id}/status`, owner.token, { status: 'PUBLISHED', reason: REASON }));
      const pub = await ok(call('get', '/public/plans'));
      expect(pub.plans.map((p: any) => p.code)).toEqual(expect.arrayContaining(['FREE', 'PRO_TEST']));
      expect(pub.plans.some((p: any) => ['GRANDFATHERED', 'PERSONAL', 'STARTER'].includes(p.code))).toBe(false);
    });
    it('closes the old free self-upgrade', async () => {
      expect(await err(call('patch', `/workspaces/${a.ws}/subscription`, a.token, { planCode: 'ENTERPRISE' }))).toEqual([400, 'USE_BILLING_PORTAL']);
      expect((await billing(a.ws, a.token)).subscription.planCode).toBe('FREE');
    });
    it('keeps workspaces that existed before plans, unpaid, with the platform member allowance', async () => {
      const c = await customer('+14155570020', 'Olly Old', 'Old Co');
      const existingSubs = await prisma.workspaceSubscription.findMany({
        where: { workspaceId: c.ws },
        select: { id: true },
      });
      if (existingSubs.length) {
        const subIds = existingSubs.map((s) => s.id);
        await prisma.subscriptionEvent.deleteMany({ where: { subscriptionId: { in: subIds } } });
        await prisma.subscriptionItem.deleteMany({ where: { subscriptionId: { in: subIds } } });
      }
      await prisma.workspaceSubscription.deleteMany({ where: { workspaceId: c.ws } });
      await prisma.workspace.update({ where: { id: c.ws }, data: { createdAt: new Date('2025-01-01') } });
      clear();
      const x = await billing(c.ws, c.token);
      expect(x.subscription).toMatchObject({ planCode: 'GRANDFATHERED', status: 'COMPLIMENTARY', access: 'FULL' });
      expect(x.usage.find((u: any) => u.key === 'seats').limit).toBe(await settings.get('billing.allowance.freeMembers'));
    });
    it('asking whether something is allowed answers no; only asserting it explains the plan', async () => {
      const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
      const authz = app.get(AuthorizationService);
      const m = await prisma.workspace.findUniqueOrThrow({ where: { id: a.personal } });
      expect(await authz.can(m.ownerId, 'employees.view', { workspaceId: a.personal })).toBe(false);
      await expect(authz.assertPermission(m.ownerId, 'employees.view', { workspaceId: a.personal })).rejects.toMatchObject({ response: { code: 'FEATURE_NOT_AVAILABLE' } });
    });
    it('gives personal workspaces no subscription and full access', async () => {
      await ok(call('get', `/workspaces/${a.personal}`, a.token));
      expect((await ents.forWorkspace(a.personal)).access).toBe('FULL');
      expect(await prisma.workspaceSubscription.count({ where: { workspaceId: a.personal } })).toBe(0);
    });
  });

  describe('payments', () => {
    it('activates nothing until the provider confirms', async () => {
      const c = await ok(call('post', `/workspaces/${a.ws}/billing/checkout`, a.token, { planId: pro.id, cycle: 'MONTHLY' }, { 'idempotency-key': 'k1' }));
      expect(c).toMatchObject({ status: 'PENDING', amountMinor: 100000 });
      expect(c.checkoutUrl).toContain('https://pay.test/');
      const again = await ok(call('post', `/workspaces/${a.ws}/billing/checkout`, a.token, { planId: pro.id, cycle: 'MONTHLY' }, { 'idempotency-key': 'k1' }));
      expect(again.paymentId).toBe(c.paymentId);
      await ok(call('get', `/workspaces/${a.ws}/billing/payments/${c.paymentId}`, a.token));
      expect((await billing(a.ws, a.token)).subscription.planCode).toBe('FREE');
      const p = await prisma.payment.findUniqueOrThrow({ where: { id: c.paymentId } });
      // forged, wrong amount, wrong currency
      expect((await webhook(paidEvent(p.providerOrderId as string, 100000), { secret: 'guess' })).status).toBe(400);
      await webhook(paidEvent(p.providerOrderId as string, 100)).expect(200);
      await webhook(paidEvent(p.providerOrderId as string, 100000, 'USD')).expect(200);
      expect((await billing(a.ws, a.token)).subscription.planCode).toBe('FREE');
      // genuine, delivered many times at once
      const e = paidEvent(p.providerOrderId as string, 100000);
      await Promise.all([1, 2, 3, 4].map((n) => webhook(e, { id: n < 3 ? 'same' : `other${n}` })));
      const x = await billing(a.ws, a.token);
      expect(x.subscription).toMatchObject({ planCode: 'PRO_TEST', status: 'ACTIVE', access: 'FULL' });
      expect(x.invoices).toHaveLength(1);
      expect(await prisma.subscriptionEvent.count({ where: { workspaceId: a.ws, type: 'PLAN_CHANGED' } })).toBe(1);
    });
    it('verifies Stripe signatures and rejects stale ones', async () => {
      const raw = JSON.stringify({ id: 'evt_s', type: 'checkout.session.completed', data: { object: { id: 'cs_unknown', payment_status: 'paid', amount_total: 1, currency: 'inr' } } });
      const post = (t: number, secret: string) => request(app.getHttpServer()).post('/api/v1/payments/webhooks/stripe').set('content-type', 'application/json').set('stripe-signature', `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`).send(raw);
      const now = Math.floor(Date.now() / 1000);
      expect((await post(now, 'wrong')).status).toBe(400);
      expect((await post(now - 4000, 'whsec_test_stripe')).status).toBe(400);
      const r = await post(now, 'whsec_test_stripe');
      expect([r.status, r.body.data.status]).toEqual([200, 'IGNORED']);
    });
    it('recovers a missed webhook by asking the provider', async () => {
      const c = await ok(call('post', `/workspaces/${b.ws}/billing/checkout`, b.token, { planId: pro.id, cycle: 'MONTHLY' }));
      const p = await prisma.payment.findUniqueOrThrow({ where: { id: c.paymentId } });
      const link = gateway.links.get(p.providerOrderId as string);
      Object.assign(link, { status: 'paid', payments: [{ status: 'captured', payment_id: 'pay_rec', amount: p.amountMinor }] });
      expect((await ok(call('get', `/workspaces/${b.ws}/billing/payments/${c.paymentId}`, b.token))).status).toBe('SUCCEEDED');
      expect((await billing(b.ws, b.token)).subscription.planCode).toBe('PRO_TEST');
    });
    it('sells extra seats for the rest of the period and enforces the limit', async () => {
      const q = await ok(call('post', `/workspaces/${a.ws}/billing/seats/quote`, a.token, { seats: 2 }));
      expect(q.totalMinor).toBeGreaterThan(0);
      expect(q.totalMinor).toBeLessThanOrEqual(20000);
      expect(await err(call('post', `/workspaces/${a.ws}/billing/seats/quote`, a.token, { seats: 50 }))).toEqual([400, 'TOO_MANY_SEATS']);
      const c = await ok(call('post', `/workspaces/${a.ws}/billing/seats/checkout`, a.token, { seats: 2 }));
      const p = await prisma.payment.findUniqueOrThrow({ where: { id: c.paymentId } });
      await webhook(paidEvent(p.providerOrderId as string, p.amountMinor)).expect(200);
      expect((await billing(a.ws, a.token)).usage.find((u: any) => u.key === 'seats').limit).toBe(5);
    });
    it('refuses cross-tenant billing access', async () => {
      const p = await prisma.payment.findFirstOrThrow({ where: { workspaceId: a.ws } });
      expect((await call('get', `/workspaces/${a.ws}/billing`, b.token)).status).toBe(403);
      expect((await call('get', `/workspaces/${b.ws}/billing/payments/${p.id}`, b.token)).status).toBe(404);
      const inv = await prisma.workspaceInvoice.findFirstOrThrow({ where: { workspaceId: a.ws } });
      expect((await call('get', `/workspaces/${b.ws}/billing/invoices/${inv.id}/pdf`, b.token)).status).toBe(404);
      const pdf = await call('get', `/workspaces/${a.ws}/billing/invoices/${inv.id}/pdf`, a.token);
      expect([pdf.status, pdf.headers['content-type']]).toEqual([200, 'application/pdf']);
    });
    it('refunds once, never beyond the payment, and records failures', async () => {
      const p = await prisma.payment.findFirstOrThrow({ where: { workspaceId: b.ws, status: 'SUCCEEDED' } });
      const body = { amountMinor: 40000, reason: REASON, idempotencyKey: 'refund-0001' };
      await Promise.all([1, 2, 3].map(() => call('post', `/platform/payments/${p.id}/refund`, owner.token, body)));
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: p.id } }))).toMatchObject({ refundedMinor: 40000, status: 'PARTIALLY_REFUNDED' });
      expect(gateway.refunds).toHaveLength(1);
      expect(await err(call('post', `/platform/payments/${p.id}/refund`, owner.token, { ...body, amountMinor: 60001, idempotencyKey: 'refund-0002' }))).toEqual([400, 'INVALID_AMOUNT']);
      gateway.failRefund = true;
      expect((await call('post', `/platform/payments/${p.id}/refund`, owner.token, { ...body, amountMinor: 1000, idempotencyKey: 'refund-0003' })).status).toBe(400);
      gateway.failRefund = false;
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: p.id } })).refundedMinor).toBe(40000);
    });
    it('records offline payments once per reference', async () => {
      const c = await customer('+14155570021', 'Ola Offline', 'Offline Co');
      const body = { purpose: 'SUBSCRIPTION', planId: pro.id, cycle: 'YEARLY', reference: 'NEFT-778', reason: REASON };
      expect(await err(call('post', `/platform/workspaces/${c.ws}/subscription/assign`, owner.token, { planId: pro.id, cycle: 'MONTHLY', status: 'ACTIVE', reason: REASON }))).toEqual([400, 'PAYMENT_REQUIRED']);
      await ok(call('post', `/platform/workspaces/${c.ws}/offline-payments`, owner.token, body));
      expect(await err(call('post', `/platform/workspaces/${c.ws}/offline-payments`, owner.token, body))).toEqual([409, 'DUPLICATE_REFERENCE']);
      expect((await billing(c.ws, c.token)).subscription).toMatchObject({ planCode: 'PRO_TEST', billingCycle: 'YEARLY', status: 'ACTIVE' });
    });
    it('calculates GST by place of supply', async () => {
      await ok(call('put', '/platform/settings', owner.token, { reason: REASON, values: { 'billing.taxMode': 'GST', 'billing.taxRateBps': 1800, 'billing.sellerStateCode': '27' } }));
      await ok(call('patch', `/workspaces/${a.ws}/billing/details`, a.token, { companyName: 'Alpha Pvt', address: { stateCode: '27' } }));
      const intra = await ok(call('post', `/workspaces/${a.ws}/billing/quote`, a.token, { planId: pro.id, cycle: 'MONTHLY', seats: 0 }));
      expect(intra).toMatchObject({ subtotalMinor: 100000, taxMinor: 18000, totalMinor: 118000 });
      expect(intra.taxDetails.map((t: any) => t.name)).toEqual(['CGST', 'SGST']);
      await ok(call('patch', `/workspaces/${a.ws}/billing/details`, a.token, { address: { stateCode: '29' } }));
      expect((await ok(call('post', `/workspaces/${a.ws}/billing/quote`, a.token, { planId: pro.id, cycle: 'MONTHLY', seats: 0 }))).taxDetails.map((t: any) => t.name)).toEqual(['IGST']);
      await ok(call('put', '/platform/settings', owner.token, { reason: REASON, values: { 'billing.taxMode': 'NONE' } }));
    });
  });

  describe('enforcement in the backend', () => {
    it('blocks modules the plan leaves out, even for the workspace owner', async () => {
      expect(await err(call('get', `/workspaces/${a.ws}/ideas`, a.token))).toEqual([403, 'FEATURE_NOT_AVAILABLE']);
      const ctx = await ok(call('get', '/me/context', a.token));
      const nav = JSON.stringify(ctx.navigation);
      expect([nav.includes('"/ideas"'), nav.includes('"/projects"')]).toEqual([false, true]);
      expect(ctx.workspaces.find((w: any) => w.id === a.ws).enabledModules).not.toContain('ideas');
      expect(ctx.workspaces.find((w: any) => w.id === a.ws).enabledModules).toContain('tasks');
    });
    it('enforces numeric limits and keeps existing records', async () => {
      await ok(call('post', `/workspaces/${a.ws}/projects`, a.token, { name: 'One', identifierPrefix: 'ONE' }));
      await ok(call('post', `/workspaces/${a.ws}/projects`, a.token, { name: 'Two', identifierPrefix: 'TWO' }));
      const r = await call('post', `/workspaces/${a.ws}/projects`, a.token, { name: 'Three', identifierPrefix: 'THR' });
      expect([r.status, r.body.error.code, r.body.error.limit, r.body.error.upgradeRequired]).toEqual([403, 'PLAN_LIMIT_REACHED', 2, true]);
      expect(await prisma.project.count({ where: { workspaceId: a.ws } })).toBe(2);
    });
    it('applies per-workspace overrides immediately', async () => {
      await ok(call('put', `/platform/workspaces/${a.ws}/subscription/overrides`, owner.token, { reason: REASON, limits: { projects_max: 3 }, grant: ['ideas'] }));
      await ok(call('post', `/workspaces/${a.ws}/projects`, a.token, { name: 'Three', identifierPrefix: 'THR' }));
      expect((await ents.forWorkspace(a.ws)).modules.has('ideas')).toBe(true);
      expect(await err(call('put', `/platform/workspaces/${a.ws}/subscription/overrides`, owner.token, { reason: REASON, grant: ['webhooks'] }))).toEqual([400, 'UNKNOWN_ENTITLEMENT']);
    });
    it('keeps agreed terms when a plan changes, unless migration is authorized', async () => {
      await ok(call('put', `/platform/plans/${pro.id}`, owner.token, { name: 'Pro Test', monthlyMinor: 200000, includedSeats: 1, reason: REASON, existing: 'KEEP' }));
      let x = await billing(a.ws, a.token);
      expect(x.subscription.terms.prices.MONTHLY).toBe(100000);
      expect(x.usage.find((u: any) => u.key === 'seats').limit).toBe(5);
      expect((await ok(call('post', `/workspaces/${a.ws}/billing/quote`, a.token, { planId: pro.id, cycle: 'MONTHLY', seats: 0 }))).subtotalMinor).toBe(100000);
      await ok(call('put', `/platform/plans/${pro.id}`, owner.token, { name: 'Pro Test', includedSeats: 4, reason: REASON, existing: 'MIGRATE' }));
      x = await billing(a.ws, a.token);
      expect(x.subscription.terms).toMatchObject({ includedSeats: 4, prices: { MONTHLY: 100000 } });
    });
    it('feature flags switch off, roll out, and roll back without deleting data', async () => {
      const flag = (await ok(call('get', '/platform/flags', owner.token))).find((f: any) => f.key === 'projects');
      const list = () => call('get', `/workspaces/${a.ws}/projects`, a.token);
      await ok(list());
      await ok(call('put', `/platform/flags/${flag.id}`, owner.token, { mode: 'OFF', reason: REASON }));
      expect(await err(list())).toEqual([403, 'FEATURE_NOT_AVAILABLE']);
      await ok(call('put', `/platform/flags/${flag.id}`, owner.token, { mode: 'RULES', workspaceIds: [b.ws], reason: REASON }));
      expect((await list()).status).toBe(403);
      await ok(call('get', `/workspaces/${b.ws}/projects`, b.token));
      await ok(call('post', `/platform/flags/${flag.id}/rollback`, owner.token, { version: 1, reason: REASON }));
      await ok(list());
      expect(await prisma.project.count({ where: { workspaceId: a.ws } })).toBe(3);
    });
    it('a flag never grants what the plan or the person does not have', async () => {
      const e = ents.evaluate({ key: 'x', mode: 'RULES', rules: JSON.stringify({ rolloutPercent: 0 }) }, a.ws, 'PRO_TEST');
      expect(e).toBe('OFF');
      await ok(call('put', `/platform/workspaces/${a.ws}/subscription/overrides`, owner.token, { reason: REASON, revoke: ['ideas'] }));
      expect((await ents.forWorkspace(a.ws)).modules.has('ideas')).toBe(false);
    });
  });

  describe('lifecycle', () => {
    it('goes past due, then read-only, and returns with a renewal', async () => {
      await setSub(a.ws, { currentPeriodEnd: new Date(Date.now() - 86400e3) });
      await subs.sweep();
      expect((await billing(a.ws, a.token)).subscription).toMatchObject({ status: 'PAST_DUE', access: 'FULL' });
      await setSub(a.ws, { graceEndsAt: new Date(Date.now() - 1000) });
      await subs.sweep();
      await subs.sweep();
      expect((await billing(a.ws, a.token)).subscription).toMatchObject({ status: 'EXPIRED', access: 'READ_ONLY' });
      expect(await prisma.subscriptionEvent.count({ where: { workspaceId: a.ws, type: 'EXPIRED' } })).toBe(1);
      await ok(call('get', `/workspaces/${a.ws}/projects`, a.token));
      expect(await err(call('post', `/workspaces/${a.ws}/projects`, a.token, { name: 'Nope', identifierPrefix: 'NOP' }))).toEqual([403, 'WORKSPACE_READ_ONLY']);
      const proj = await prisma.project.findFirstOrThrow({ where: { workspaceId: a.ws } });
      expect(await err(call('patch', `/projects/${proj.id}`, a.token, { name: 'Nope' }))).toEqual([403, 'WORKSPACE_READ_ONLY']);
      await pay(a.ws, a.token, pro.id, { seats: 0 });
      expect((await billing(a.ws, a.token)).subscription).toMatchObject({ status: 'ACTIVE', access: 'FULL' });
      expect(await prisma.project.count({ where: { workspaceId: a.ws } })).toBe(3);
    });
    it('schedules a downgrade for the period end and deletes nothing', async () => {
      const free = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { code: 'FREE' } });
      const x = await ok(call('post', `/workspaces/${a.ws}/billing/change`, a.token, { planId: free.id, cycle: 'MONTHLY' }));
      expect(x.subscription).toMatchObject({ planCode: 'PRO_TEST', pendingChange: { planId: free.id } });
      await setSub(a.ws, { currentPeriodEnd: new Date(Date.now() - 1000) });
      await subs.sweep();
      expect((await billing(a.ws, a.token)).subscription).toMatchObject({ planCode: 'FREE', status: 'ACTIVE', access: 'FULL' });
      expect(await prisma.project.count({ where: { workspaceId: a.ws } })).toBe(3);
    });
    it('allows one trial per customer, and administrators can extend it', async () => {
      const t = await customer('+14155570022', 'Tia Trial', 'Trial Co');
      const x = await ok(call('post', `/workspaces/${t.ws}/billing/trial`, t.token, { planId: pro.id }));
      expect(x.subscription).toMatchObject({ status: 'TRIAL', trialDaysLeft: 14 });
      expect(await err(call('post', `/workspaces/${t.ws}/billing/trial`, t.token, { planId: pro.id }))).toEqual([400, 'TRIAL_ALREADY_USED']);
      const second = await ok(call('post', '/workspaces', t.token, { name: 'Trial Two', type: 'ORGANIZATION' }));
      expect(await err(call('post', `/workspaces/${second.id}/billing/trial`, t.token, { planId: pro.id }))).toEqual([400, 'TRIAL_ALREADY_USED']);
      expect((await billing(second.id, t.token)).subscription.planCode).toBe('FREE');
      await ok(call('post', `/platform/workspaces/${t.ws}/subscription/extend-trial`, owner.token, { days: 10, reason: REASON }));
      expect((await billing(t.ws, t.token)).subscription.trialDaysLeft).toBe(24);
      await setSub(t.ws, { trialEndsAt: new Date(Date.now() - 30 * 86400e3) });
      await subs.sweep();
      await subs.sweep();
      expect((await billing(t.ws, t.token)).subscription.status).toBe('EXPIRED');
    });
    it('grants and ends complimentary access, cancels, and resumes', async () => {
      const ends = new Date(Date.now() + 30 * 86400e3).toISOString();
      await ok(call('post', `/platform/workspaces/${a.ws}/subscription/assign`, owner.token, { planId: pro.id, cycle: 'MONTHLY', status: 'COMPLIMENTARY', endsAt: ends, reason: REASON }));
      expect((await billing(a.ws, a.token)).subscription).toMatchObject({ status: 'COMPLIMENTARY', planCode: 'PRO_TEST' });
      expect((await ok(call('post', `/workspaces/${a.ws}/billing/cancel`, a.token, { reason: 'x' }))).subscription.cancelAtPeriodEnd).toBe(true);
      expect((await ok(call('post', `/workspaces/${a.ws}/billing/resume`, a.token, {}))).subscription.cancelAtPeriodEnd).toBe(false);
    });
    it('reminds the owner once per step before a period ends', async () => {
      const { SaasSchedulerService } = await import('../../src/modules/saas/platform/saas-scheduler.service');
      const endsAt = new Date(Date.now() + 5 * 86400e3);
      await setSub(b.ws, { currentPeriodEnd: endsAt, cancelAtPeriodEnd: false });
      const s = app.get(SaasSchedulerService);
      await Promise.all([s.remind(), s.remind()]);
      await s.remind();
      const notes = await prisma.notification.findMany({
        where: { recipientUserId: b.userId, type: 'SUBSCRIPTION_ENDING' },
      });
      expect(notes).toHaveLength(1);
      expect(notes[0].body).toContain(endsAt.toISOString().slice(0, 10));
      expect(notes[0].body).not.toContain('  ');

      // Moving to the 1-day step issues the second step reminder, still deduplicated under concurrent calls
      const step1Clock = new Date(endsAt.getTime() - 12 * 3600e3);
      await Promise.all([s.remind(step1Clock), s.remind(step1Clock)]);
      expect(
        await prisma.notification.count({
          where: { recipientUserId: b.userId, workspaceId: b.ws, type: 'SUBSCRIPTION_ENDING' },
        }),
      ).toBe(2);
      // Owner of workspace A never receives workspace B's reminder
      expect(
        await prisma.notification.count({
          where: { recipientUserId: a.userId, workspaceId: b.ws, type: 'SUBSCRIPTION_ENDING' },
        }),
      ).toBe(0);
    });
    it('enforces timezone boundaries, skips cancelled/expired/renewed subs, and suppresses obsolete deferred reminders', async () => {
      const { SaasSchedulerService } = await import('../../src/modules/saas/platform/saas-scheduler.service');
      const { NotificationEngineService } = await import('../../src/modules/notifications/services/notification-engine.service');
      const s = app.get(SaasSchedulerService);
      const engine = app.get(NotificationEngineService);
      const tzWs = await customer('+14155570088', 'Zoe Zone', 'Zone Co');
      const targetEnd = new Date('2030-05-10T20:00:00.000Z'); // 2030-05-11 01:30 IST
      await prisma.workspace.update({ where: { id: tzWs.ws }, data: { timezone: 'Asia/Kolkata' } });
      await setSub(tzWs.ws, { status: 'ACTIVE', cancelAtPeriodEnd: false, currentPeriodEnd: targetEnd });

      // Clock 3 days before expiry in UTC (2030-05-07T20:00Z -> local expiry date must resolve as 2030-05-11 in Asia/Kolkata)
      await s.remind(new Date('2030-05-07T20:00:00.000Z'));
      const tzNotes = await prisma.notification.findMany({
        where: { recipientUserId: tzWs.userId, workspaceId: tzWs.ws, type: 'SUBSCRIPTION_ENDING' },
      });
      expect(tzNotes).toHaveLength(1);
      expect(tzNotes[0].body).toContain('2030-05-11');

      // Deferred replay for an older period end must be suppressed once renewed
      const renewedEnd = new Date('2030-06-15T20:00:00.000Z');
      await setSub(tzWs.ws, { status: 'ACTIVE', cancelAtPeriodEnd: false, currentPeriodEnd: renewedEnd });
      const suppressedRenewed = await engine.dispatch({
        eventKey: 'subscription.expiring',
        workspaceId: tzWs.ws,
        targetUserId: tzWs.userId,
        recipientUserIds: [tzWs.userId],
        resourceType: 'WORKSPACE',
        resourceId: tzWs.ws,
        occurrenceKey: `ending:${tzWs.ws}:2030-05-11:7:qh`,
        metadata: { isDeferredReplay: true, expectedEndsAt: targetEnd.toISOString(), legacyType: 'SUBSCRIPTION_ENDING' },
      });
      expect(suppressedRenewed).toMatchObject({ dispatched: 0, suppressed: 1 });

      // Cancelled-at-period-end and EXPIRED subscriptions must not emit renewal reminders
      await setSub(tzWs.ws, { cancelAtPeriodEnd: true, currentPeriodEnd: new Date('2030-05-15T00:00:00.000Z') });
      await s.remind(new Date('2030-05-12T00:00:00.000Z'));
      await setSub(tzWs.ws, { status: 'EXPIRED', currentPeriodEnd: new Date('2030-05-15T00:00:00.000Z') });
      await s.remind(new Date('2030-05-12T00:00:00.000Z'));
      expect(
        await prisma.notification.count({
          where: { recipientUserId: tzWs.userId, workspaceId: tzWs.ws, type: 'SUBSCRIPTION_ENDING' },
        }),
      ).toBe(1);
    });
    it('refuses a change based on stale state', async () => {
      const s = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: a.ws } });
      await subs.change(s, 'TEST', {}, { source: 'SYSTEM' });
      await expect(subs.change(s, 'TEST', {}, { source: 'SYSTEM' })).rejects.toMatchObject({ response: { code: 'SUBSCRIPTION_CHANGED' } });
    });
  });

  describe('suspension', () => {
    it('suspends and restores a workspace without touching others or its data', async () => {
      await ok(call('post', `/platform/workspaces/${a.ws}/suspend`, owner.token, { reason: REASON }));
      for (const [m, p] of [['get', `/workspaces/${a.ws}/projects`], ['post', `/workspaces/${a.ws}/projects`], ['get', `/workspaces/${a.ws}/members`]] as const) {
        expect(await err(call(m, p, a.token, m === 'post' ? { name: 'x', identifierPrefix: 'XXX' } : undefined))).toEqual([403, 'WORKSPACE_SUSPENDED']);
      }
      const ctx = await ok(call('get', '/me/context', a.token));
      expect(ctx.workspaces.find((w: any) => w.id === a.ws)).toMatchObject({ status: 'SUSPENDED', access: 'BLOCKED' });
      expect(ctx.activeContext.activeWorkspaceId).not.toBe(a.ws);
      await billing(a.ws, a.token); // can still see billing
      await ok(call('get', `/workspaces/${a.personal}/projects`, a.token));
      await ok(call('get', `/workspaces/${b.ws}/projects`, b.token));
      await ok(call('post', `/platform/workspaces/${a.ws}/reactivate`, owner.token, { reason: REASON }));
      expect((await ok(call('get', `/workspaces/${a.ws}/projects`, a.token))).items?.length ?? 3).toBe(3);
      expect(await err(call('post', `/platform/workspaces/${a.personal}/suspend`, owner.token, { reason: REASON }))).toEqual([403, 'PERSONAL_WORKSPACE_PRIVATE']);
    });
    it('suspends and reactivates an account everywhere', async () => {
      const u = await customer('+14155570030', 'Sue Suspended', 'Sue Co');
      await ok(call('post', `/platform/users/${u.userId}/suspend`, owner.token, { reason: REASON }));
      expect((await call('get', '/me/context', u.token)).status).toBe(401);
      const c = await ok(call('post', '/auth/send-otp', undefined, { phoneNumber: '+14155570030' }));
      expect([400, 401, 403]).toContain((await call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: code('+14155570030') })).status);
      await ok(call('post', `/platform/users/${u.userId}/reactivate`, owner.token, { reason: REASON }));
      await login('+14155570030');
      expect(await err(call('post', `/platform/users/${owner.userId}/suspend`, owner.token, { reason: REASON }))).toEqual([403, 'SELF_ACTION']);
    });
  });

  describe('customer accounts created by the platform', () => {
    it('prepares an unverified account and workspace that only the contact owner can claim', async () => {
      const r = await ok(call('post', '/platform/workspaces', owner.token, { name: 'Gamma Co', reason: REASON, owner: { fullName: 'Gia Gamma', phone: '+14155570040', direct: false, reason: REASON } }));
      expect(r.invite.delivery).toEqual([{ channel: 'WHATSAPP', status: 'ACCEPTED' }]);
      expect(sent.filter((s) => s.to === '+14155570040').every((s) => s.template === 'notice_tpl' && !/\b\d{6}\b/.test(s.text))).toBe(true);
      const u = await prisma.user.findUniqueOrThrow({ where: { id: r.ownerId }, include: { passwordCredential: true } });
      expect(u).toMatchObject({ status: 'PENDING_ACTIVATION', phoneNumber: null, passwordCredential: null });
      const s = await login('+14155570040');
      expect(s.userId).toBe(r.ownerId);
      const ctx = await ok(call('get', '/me/context', s.token));
      expect(ctx.workspaces.some((w: any) => w.id === r.workspaceId && w.isOwner)).toBe(true);
      expect(await err(call('post', '/platform/users', owner.token, { fullName: 'Dup', phone: '+14155570040', reason: REASON }))).toEqual([409, 'ACCOUNT_EXISTS']);
    });
    it('creates an account that works at once with the number alone', async () => {
      const n = sent.length;
      const r = await ok(call('post', '/platform/users', owner.token, { fullName: 'Dee Direct', phone: '+14155570041', reason: REASON }));
      expect([r.status, sent.length]).toEqual(['ACTIVE', n]);
      expect(await prisma.user.findUniqueOrThrow({ where: { id: r.userId } })).toMatchObject({ phoneNumber: '+14155570041', phoneVerifiedAt: null });
      expect((await login('+14155570041')).userId).toBe(r.userId);
    });
    it('never returns secrets and hides personal workspaces', async () => {
      const d = await ok(call('get', `/platform/users/${a.userId}`, owner.token));
      expect(JSON.stringify(d)).not.toMatch(/passwordHash|secretEncrypted|refreshToken|codeHash/i);
      const personal = await ok(call('get', `/platform/workspaces/${a.personal}`, owner.token));
      expect(personal).toMatchObject({ private: true, name: 'Personal workspace' });
      expect(personal.usage).toBeUndefined();
      expect((await call('get', `/workspaces/${a.ws}/projects`, owner.token)).status).toBe(403);
      expect((await call('get', `/workspaces/${a.personal}/projects`, owner.token)).status).toBe(403);
    });
  });

  describe('wallets', () => {
    it('applies an adjustment once and records it', async () => {
      const body = { kind: 'PROMO', direction: 'CREDIT', amountMinor: 500, idempotencyKey: 'adjust-0001', reason: REASON };
      await Promise.all([1, 2, 3].map(() => call('post', `/platform/workspaces/${a.ws}/wallet/adjust`, owner.token, body)));
      const w = await prisma.wallet.findMany({ where: { workspaceId: a.ws } });
      expect(w.find((x) => x.kind === 'PROMO')?.balanceMinor).toBe(500);
      expect(await prisma.walletTransaction.count({ where: { workspaceId: a.ws } })).toBe(1);
      expect(await err(call('post', `/platform/workspaces/${a.ws}/wallet/adjust`, owner.token, { ...body, direction: 'DEBIT', amountMinor: 501, idempotencyKey: 'adjust-0002' }))).toEqual([400, 'INSUFFICIENT_BALANCE']);
    });
    it('spends promotional credit first, concurrently without overspending or double charging', async () => {
      await wallets.credit(a.ws, { kind: 'CASH', amountMinor: 1000, category: 'RECHARGE', reason: 'test', reference: 'cash-1' });
      const r = await Promise.all(Array.from({ length: 20 }, (_, i) => wallets.charge(a.ws, 100, 'use', `use-${i}`)));
      expect(r.filter((x: string) => x === 'CHARGED')).toHaveLength(15);
      expect(await wallets.charge(a.ws, 100, 'use', 'use-0')).toBe(r[0] === 'CHARGED' ? 'DUPLICATE' : 'INSUFFICIENT');
      expect(await wallets.available(a.ws)).toBe(0);
      for (const w of await prisma.wallet.findMany({ where: { workspaceId: a.ws }, include: { transactions: true } })) {
        expect(w.transactions.reduce((n, t) => n + (t.direction === 'CREDIT' ? t.amountMinor : -t.amountMinor), 0)).toBe(w.balanceMinor);
      }
    });
    it('cannot be edited behind the ledger', async () => {
      const t = await prisma.walletTransaction.findFirstOrThrow();
      await expect(prisma.walletTransaction.update({ where: { id: t.id }, data: { amountMinor: 1 } })).rejects.toThrow(/append-only/);
      await expect(prisma.walletTransaction.delete({ where: { id: t.id } })).rejects.toThrow(/append-only/);
      await expect(prisma.wallet.updateMany({ data: { balanceMinor: -1 } })).rejects.toThrow();
    });
    it('a recharge is credited only by the verified payment', async () => {
      const c = await ok(call('post', `/workspaces/${a.ws}/billing/wallet/checkout`, a.token, { amountMinor: 5000 }));
      expect(await wallets.available(a.ws)).toBe(0);
      const p = await prisma.payment.findUniqueOrThrow({ where: { id: c.paymentId } });
      await webhook(paidEvent(p.providerOrderId as string, p.amountMinor)).expect(200);
      expect(await wallets.available(a.ws)).toBe(5000);
    });
  });

  describe('usage and WhatsApp', () => {
    it('meters workspace messages once, logs no content, and never limits OTP', async () => {
      const rate = await ok(call('put', '/platform/usage-rates/whatsapp_messages', owner.token, { amountMinor: 100, unitSize: 1, restrictWhenEmpty: true, isActive: true, reason: REASON }));
      expect(rate.isActive).toBe(true);
      const before = await wallets.available(a.ws);
      await ok(call('post', `/workspaces/${a.ws}/invitations`, a.token, { roleId: (await prisma.role.findFirstOrThrow({ where: { key: 'MEMBER', scope: 'WORKSPACE', workspaceId: null } })).id, recipientPhoneNumber: '+14155570050', sendViaWhatsapp: true }));
      expect(await wallets.available(a.ws)).toBe(before - 100);
      const logs = await prisma.messageDelivery.findMany({ where: { workspaceId: a.ws, channel: 'WHATSAPP' } });
      expect(logs.length).toBeGreaterThan(0);
      expect(JSON.stringify(logs)).not.toContain('14155570050');
      expect(logs[0].recipientMasked.endsWith('0050')).toBe(true);
      const otp = await prisma.messageDelivery.findMany({ where: { category: 'OTP' } });
      expect(otp.length).toBeGreaterThan(0);
      expect(otp.every((o) => o.workspaceId === null)).toBe(true);
      expect((await billing(a.ws, a.token)).usage.find((u: any) => u.key === 'whatsapp_messages').used).toBeGreaterThan(0);
    });
    it('blocks workspace messages when credits run out, but sign-in still works', async () => {
      await ok(call('post', `/platform/workspaces/${a.ws}/wallet/adjust`, owner.token, { kind: 'CASH', direction: 'DEBIT', amountMinor: await wallets.available(a.ws), idempotencyKey: 'drain-00001', reason: REASON }));
      const n = sent.length;
      const r = await ok(call('post', `/workspaces/${a.ws}/invitations`, a.token, { roleId: (await prisma.role.findFirstOrThrow({ where: { key: 'MEMBER', scope: 'WORKSPACE', workspaceId: null } })).id, recipientPhoneNumber: '+14155570051', sendViaWhatsapp: true }));
      expect(sent.length).toBe(n);
      expect(JSON.stringify(r)).not.toMatch(/"DELIVERED"/);
      expect(await prisma.messageDelivery.count({ where: { workspaceId: a.ws, status: 'BLOCKED', errorCode: 'INSUFFICIENT_CREDITS' } })).toBe(1);
      await login('+14155570002');
      await ok(call('put', '/platform/usage-rates/whatsapp_messages', owner.token, { amountMinor: 0, unitSize: 1, restrictWhenEmpty: false, isActive: false, reason: REASON }));
    });
    it('reports WhatsApp and workspace usage to administrators', async () => {
      const w = await ok(call('get', '/platform/messaging/whatsapp', owner.token));
      expect(w.byCategory.OTP).toBeGreaterThan(0);
      expect(w.perWorkspace.some((x: any) => x.workspaceId === a.ws)).toBe(true);
      expect(JSON.stringify(w)).not.toContain(process.env.RAZORPAY_KEY_SECRET);
      const u = await ok(call('get', '/platform/usage?search=Alpha', owner.token));
      expect(u.items[0].metrics.projects_max.used).toBe(3);
    });
  });

  describe('coupons', () => {
    it('validates on the server and allows only the permitted redemptions', async () => {
      await ok(call('post', '/platform/coupons', owner.token, { code: 'half', type: 'PERCENT', value: 50, maxRedemptions: 1, planIds: [pro.id] }));
      expect(await err(call('post', '/platform/coupons', owner.token, { code: 'HALF', type: 'PERCENT', value: 10 }))).toEqual([409, 'COUPON_CODE_TAKEN']);
      expect(await err(call('post', '/platform/coupons', owner.token, { code: 'BAD', type: 'PERCENT', value: 500 }))).toEqual([400, 'INVALID_VALUE']);
      const c = await customer('+14155570060', 'Cleo Coupon', 'Coupon Co');
      expect(await err(call('post', `/workspaces/${c.ws}/billing/quote`, c.token, { planId: pro.id, cycle: 'MONTHLY', coupon: 'NOPE' }))).toEqual([400, 'COUPON_NOT_VALID']);
      const q = await ok(call('post', `/workspaces/${c.ws}/billing/quote`, c.token, { planId: pro.id, cycle: 'MONTHLY', coupon: 'half' }));
      expect(q).toMatchObject({ subtotalMinor: 200000, discountMinor: 100000, totalMinor: 100000 });
      await pay(c.ws, c.token, pro.id, { coupon: 'HALF' });
      expect(await prisma.couponRedemption.count()).toBe(1);
      const d = await customer('+14155570061', 'Dan Coupon', 'Dan Co');
      expect(await err(call('post', `/workspaces/${d.ws}/billing/quote`, d.token, { planId: pro.id, cycle: 'MONTHLY', coupon: 'HALF' }))).toEqual([400, 'COUPON_NOT_VALID']);
    });
  });

  describe('affiliates', () => {
    it('pays commission only on verified payments and reverses it on refund', async () => {
      await ok(call('put', '/platform/settings', owner.token, { reason: REASON, values: { 'affiliate.enabled': true, 'affiliate.defaultCommissionBps': 1000, 'affiliate.holdDays': 0 } }));
      const acc = await ok(call('post', '/affiliate/register', b.token));
      const n = await customer('+14155570070', 'Nora New', 'Nora Co');
      expect((await ok(call('post', '/affiliate/attribute', n.token, { code: acc.code }))).attributed).toBe(false); // not approved yet
      await ok(call('patch', `/platform/affiliates/${acc.id}`, owner.token, { status: 'APPROVED', reason: REASON }));
      expect((await ok(call('post', '/affiliate/attribute', b.token, { code: acc.code }))).attributed).toBe(false); // self
      expect((await ok(call('post', '/affiliate/attribute', n.token, { code: acc.code }))).attributed).toBe(true);
      const p = await pay(n.ws, n.token, pro.id);
      const c = await prisma.affiliateCommission.findUniqueOrThrow({ where: { paymentId: p.id } });
      expect(c).toMatchObject({ amountMinor: 20000, status: 'PENDING' });
      await ok(call('post', `/platform/commissions/${c.id}/approve`, owner.token, { reason: REASON }));
      const payout = await ok(call('post', '/affiliate/payouts', b.token));
      expect(payout).toMatchObject({ amountMinor: 20000, status: 'REQUESTED' });
      expect(await err(call('post', '/affiliate/payouts', b.token))).toEqual([400, 'PAYOUT_NOT_AVAILABLE']);
      expect(await err(call('post', `/platform/payouts/${payout.id}/decide`, owner.token, { status: 'PAID', reason: REASON }))).toEqual([400, 'INVALID_STATE']);
      await ok(call('post', `/platform/payments/${p.id}/refund`, owner.token, { amountMinor: p.amountMinor, reason: REASON, idempotencyKey: 'refund-aff1' }));
      expect((await prisma.affiliateCommission.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('REVERSED');
      expect((await prisma.affiliatePayout.findUniqueOrThrow({ where: { id: payout.id } })).status).toBe('REJECTED');
    });
  });

  describe('support', () => {
    let ticket: any;
    it('keeps tickets private to the customer and internal notes private to the team', async () => {
      ticket = await ok(call('post', '/support/tickets', a.token, { category: 'TECHNICAL', subject: 'Reminders', body: 'They are not arriving', workspaceId: a.ws }));
      expect((await call('get', `/support/tickets/${ticket.id}`, b.token)).status).toBe(404);
      expect(await err(call('post', '/support/tickets', a.token, { category: 'TECHNICAL', subject: 'Other', body: 'Other tenant', workspaceId: b.ws }))).toEqual([403, 'NOT_A_MEMBER']);
      await ok(call('post', `/platform/tickets/${ticket.id}/messages`, owner.token, { body: 'secret note', internal: true }));
      await ok(call('post', `/platform/tickets/${ticket.id}/messages`, owner.token, { body: 'Hello Ana' }));
      const mine = await ok(call('get', `/support/tickets/${ticket.id}`, a.token));
      expect(mine.status).toBe('WAITING_CUSTOMER');
      expect(mine.messages.map((m: any) => m.body)).toEqual(['They are not arriving', 'Hello Ana']);
      await ok(call('post', `/support/tickets/${ticket.id}/messages`, a.token, { body: 'Thanks' }));
      expect((await ok(call('get', `/platform/tickets/${ticket.id}`, owner.token))).status).toBe('OPEN');
    });
    it('gives scoped access only after the customer approves, until it expires or is revoked', async () => {
      const g = await ok(call('post', '/platform/support-access', owner.token, { workspaceId: a.ws, ticketId: ticket.id, scope: ['DELIVERY'], hours: 2, reason: REASON }));
      expect(await err(call('get', `/platform/support-access/${g.id}/diagnostics`, owner.token))).toEqual([403, 'ACCESS_NOT_ACTIVE']);
      expect((await call('post', `/workspaces/${a.ws}/support/access/${g.id}`, b.token, { decision: 'APPROVE' })).status).toBe(403);
      await ok(call('post', `/workspaces/${a.ws}/support/access/${g.id}`, a.token, { decision: 'APPROVE' }));
      const d = await ok(call('get', `/platform/support-access/${g.id}/diagnostics`, owner.token));
      expect(d.delivery.length).toBeGreaterThan(0);
      expect(d.members).toBeUndefined();
      await ok(call('post', `/workspaces/${a.ws}/support/access/${g.id}`, a.token, { decision: 'REVOKE' }));
      expect(await err(call('get', `/platform/support-access/${g.id}/diagnostics`, owner.token))).toEqual([403, 'ACCESS_NOT_ACTIVE']);
      expect(await err(call('post', '/platform/support-access', owner.token, { workspaceId: a.personal, scope: ['SETTINGS'], hours: 1, reason: REASON }))).toEqual([403, 'PERSONAL_WORKSPACE_PRIVATE']);
      const actions = (await ok(call('get', `/platform/audit-logs?workspaceId=${a.ws}&limit=100`, owner.token))).items.map((i: any) => i.action);
      expect(actions).toEqual(expect.arrayContaining(['support.access.requested', 'support.access.granted', 'support.access.used', 'support.access.revoked']));
    });
  });

  describe('announcements', () => {
    it('targets, respects consent, records real results, and never sends twice', async () => {
      const x = await ok(call('post', '/platform/announcements', owner.token, { type: 'PROMOTION', title: 'Offer', body: 'Half price this week', audience: 'WORKSPACES', targets: [a.ws], channels: ['IN_APP', 'WHATSAPP'] }));
      expect(x.recipients).toBe(1);
      await ok(call('post', `/platform/announcements/${x.id}/send`, owner.token));
      expect(await err(call('post', `/platform/announcements/${x.id}/send`, owner.token))).toEqual([400, 'ALREADY_SENT']);
      for (let i = 0; i < 40 && (await prisma.announcement.findUniqueOrThrow({ where: { id: x.id } })).status !== 'SENT'; i++) await new Promise((r) => setTimeout(r, 50));
      const rows = await prisma.announcementDelivery.findMany({ where: { announcementId: x.id } });
      expect(rows.map((r) => [r.channel, r.status]).sort()).toEqual([['IN_APP', 'SENT'], ['WHATSAPP', 'SKIPPED']]);
      const list = await ok(call('get', '/me/announcements', a.token));
      expect(list).toHaveLength(1);
      expect(await ok(call('get', '/me/announcements', b.token))).toHaveLength(0);
      await ok(call('post', `/me/announcements/${list[0].id}/dismiss`, b.token));
      expect(await ok(call('get', '/me/announcements', a.token))).toHaveLength(1);
      await ok(call('post', `/me/announcements/${list[0].id}/dismiss`, a.token));
      expect(await ok(call('get', '/me/announcements', a.token))).toHaveLength(0);
    });
  });

  describe('maintenance and configuration', () => {
    it('validates settings and keeps maintenance controls separate', async () => {
      expect(await err(call('put', '/platform/settings', owner.token, { reason: REASON, values: { 'maintenance.mode': 'FULL' } }))).toEqual([400, 'UNKNOWN_SETTING']);
      expect(await err(call('put', '/platform/settings', owner.token, { reason: REASON, values: { 'billing.taxRateBps': 99999 } }))).toEqual([400, 'INVALID_SETTING']);
      expect(await err(call('put', '/platform/settings', owner.token, { reason: REASON, values: { 'saas.defaultPlanCode': 'STARTER' } }))).toEqual([400, 'INVALID_SETTING']);
    });
    it('pauses customers but not administrators or payment webhooks', async () => {
      await ok(call('put', '/platform/maintenance', owner.token, { reason: REASON, values: { 'maintenance.mode': 'READ_ONLY', 'maintenance.message': 'Back soon' } }));
      await ok(call('get', `/workspaces/${a.ws}/projects`, a.token));
      expect(await err(call('post', `/workspaces/${a.ws}/projects`, a.token, { name: 'M', identifierPrefix: 'MMM' }))).toEqual([503, 'MAINTENANCE_MODE']);
      await ok(call('put', '/platform/maintenance', owner.token, { reason: REASON, values: { 'maintenance.mode': 'FULL' } }));
      expect((await call('get', `/workspaces/${a.ws}/projects`, a.token)).status).toBe(503);
      await ok(call('get', '/platform/overview', owner.token));
      expect((await webhook({ event: 'noop', payload: {} })).status).toBe(200);
      expect((await ok(call('get', '/public/site'))).maintenance).toMatchObject({ mode: 'FULL', message: 'Back soon' });
      await ok(call('put', '/platform/maintenance', owner.token, { reason: REASON, values: { 'maintenance.mode': 'OFF' } }));
    });
    it('can close registration and workspace creation without blocking invited people', async () => {
      await ok(call('put', '/platform/maintenance', owner.token, { reason: REASON, values: { 'saas.registrationEnabled': false, 'saas.workspaceCreationEnabled': false } }));
      const c = await ok(call('post', '/auth/send-otp', undefined, { phoneNumber: '+14155570090' }));
      expect(await err(call('post', '/auth/verify-otp', undefined, { challengeId: c.challengeId, otp: code('+14155570090') }))).toEqual([403, 'REGISTRATION_DISABLED']);
      expect(await err(call('post', '/workspaces', a.token, { name: 'Extra', type: 'ORGANIZATION' }))).toEqual([403, 'WORKSPACE_CREATION_DISABLED']);
      await login('+14155570050'); // invited earlier
      await ok(call('put', '/platform/maintenance', owner.token, { reason: REASON, values: { 'saas.registrationEnabled': true, 'saas.workspaceCreationEnabled': true } }));
    });
  });

  describe('dashboard, audit, and operations', () => {
    it('computes the dashboard from records', async () => {
      const o = await ok(call('get', '/platform/overview', owner.token));
      expect(o.users.total).toBe(await prisma.user.count());
      const paid = await prisma.payment.aggregate({ where: { succeededAt: { not: null }, amountMinor: { gt: 0 } }, _sum: { amountMinor: true, refundedMinor: true } });
      expect(o.revenue.collected.INR).toBe((paid._sum.amountMinor || 0) - (paid._sum.refundedMinor || 0));
      // b: 100000 + yearly 1000000/12 + coupon 200000 + affiliate 200000
      expect(o.revenue.mrr.INR).toBe(100000 + Math.round(1000000 / 12) + 200000 + 200000);
      expect(o.definitions.mrr).toBeTruthy();
      const t = await ok(call('get', '/platform/trends?limit=6', owner.token));
      expect(t.labels).toHaveLength(6);
      expect(t.users[5]).toBeGreaterThan(5);
    });
    it('reports real health and retries only safe jobs', async () => {
      const h = await ok(call('get', '/platform/health', owner.token));
      expect(h.database.status).toBe('up');
      expect(h.redis.status).toBe('down');
      const e = await prisma.outboxEvent.create({ data: { eventType: 'x', workspaceId: a.ws, aggregateType: 'T', aggregateId: 'x', payload: '{}', status: 'DEAD_LETTER', attempts: 5 } });
      await ok(call('post', `/platform/jobs/OUTBOX/${e.id}/retry`, owner.token, { reason: REASON }));
      expect(await err(call('post', `/platform/jobs/OUTBOX/${e.id}/retry`, owner.token, { reason: REASON }))).toEqual([400, 'NOT_RETRYABLE']);
      expect(await err(call('post', `/platform/jobs/AUTOMATION/${e.id}/retry`, owner.token, { reason: REASON }))).toEqual([400, 'NOT_RETRYABLE']);
    });
    it('keeps an unalterable, complete, secret-free audit history', async () => {
      const logs = await ok(call('get', '/platform/audit-logs?limit=100', owner.token));
      for (const x of ['plan.updated', 'subscription.plan.assigned', 'wallet.adjusted', 'flag.changed', 'maintenance.changed', 'settings.changed']) {
        const l = await prisma.platformAuditLog.findFirst({ where: { action: x } });
        expect([x, Boolean(l?.reason), Boolean(l?.adminLabel)]).toEqual([x, true, true]);
      }
      expect(logs.items[0].hash).toBeTruthy();
      expect(await ok(call('get', '/platform/audit-logs/verify', owner.token))).toMatchObject({ intact: true });
      const row = await prisma.platformAuditLog.findFirstOrThrow();
      await expect(prisma.platformAuditLog.update({ where: { id: row.id }, data: { action: 'x' } })).rejects.toThrow(/append-only/);
      await expect(prisma.platformAuditLog.deleteMany()).rejects.toThrow(/append-only/);
      // Tampering past the trigger is still detected
      await prisma.$executeRawUnsafe('ALTER TABLE platform_audit_logs DISABLE TRIGGER platform_audit_logs_append_only');
      await prisma.platformAuditLog.update({ where: { id: row.id }, data: { reason: 'tampered' } });
      await prisma.$executeRawUnsafe('ALTER TABLE platform_audit_logs ENABLE TRIGGER platform_audit_logs_append_only');
      expect((await ok(call('get', '/platform/audit-logs/verify', owner.token))).intact).toBe(false);
    });
    it('serves every read endpoint and the removed credential endpoint is gone', async () => {
      for (const p of ['users', 'workspaces', 'customers', 'customers?category=PAID', 'customers?category=EXPIRING', 'invitations', 'plans', 'entitlements', 'subscriptions', 'payments', 'payment-events', 'invoices', 'coupons', 'wallets', 'wallet-transactions', 'usage-rates', 'affiliates', 'commissions', 'payouts', 'flags', 'integrations', 'messaging/email', 'announcements', 'announcement-deliveries', 'tickets', 'tickets/assignees', 'support-access', 'admins', 'roles', 'jobs', 'jobs?type=REPORT', 'jobs?type=AUTOMATION', 'jobs?type=PAYMENT_WEBHOOK', 'security', 'settings', 'search?search=Alpha']) {
        await ok(call('get', `/platform/${p}`, owner.token));
      }
      const c = await prisma.billingCustomer.findFirstOrThrow({ where: { primaryUserId: a.userId } });
      expect((await ok(call('get', `/platform/customers/${c.id}`, owner.token))).subscriptions.length).toBe(1);
      await ok(call('post', `/platform/customers/${c.id}/notes`, owner.token, { body: 'Called today' }));
      await ok(call('get', `/platform/workspaces/${a.ws}`, owner.token));
      expect((await call('get', '/system/dev-credentials')).status).toBe(404);
    });
  });
});
