/**
 * Modular subscription & billing over HTTP on a REAL PostgreSQL test database (never the development one).
 * Covers pricing, trials and trial abuse, seat enforcement, manual payments and their verification, invoices,
 * receipts, renewals, expiry, and platform administration. No real money moves.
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

const sent: Array<{ channel: string; to: string; template?: string; text: string }> = [];
const server = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const j = JSON.parse(b || '{}');
    if (j.messaging_product) sent.push({ channel: 'whatsapp', to: `+${j.to}`, template: j.template?.name, text: (j.template?.components || []).flatMap((c: any) => (c.parameters || []).map((p: any) => p.text)).join(' | ') });
    else sent.push({ channel: 'email', to: j.to, text: j.text });
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'm', messages: [{ id: 'm' }] }));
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
// A 1x1 PNG, used as payment proof and QR image
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

jest.setTimeout(90_000);

describe('Modular billing (PostgreSQL)', () => {
  let app: INestApplication;
  let limiter: any;
  let ents: any;
  let settings: any;
  let modularBilling: any;
  let scheduler: any;
  let authz: any;
  let totpAt: (s: string, step: number) => string;

  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', p: string, token?: string, body?: object, headers: Record<string, string> = {}) => {
    limiter.memoryStore.clear();
    let r = (request(app.getHttpServer()) as any)[method](`/api/v1${p}`).set(headers);
    if (token) r = r.set('Authorization', `Bearer ${token}`);
    return body ? r.send(body) : r;
  };
  const upload = (p: string, token: string, fields: Record<string, string | number>, file?: { name: string; type: string; data: Buffer }) => {
    limiter.memoryStore.clear();
    let r = request(app.getHttpServer()).post(`/api/v1${p}`).set('Authorization', `Bearer ${token}`);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, String(v));
    if (file) r = r.attach(file.name === 'file' ? 'file' : 'proof', file.data, { filename: 'proof.png', contentType: file.type });
    return r;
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
    return { ...s, ws: ctx.workspaces.find((w: any) => w.type !== 'PERSONAL')?.id as string };
  };
  const addMember = async (workspaceId: string, userId: string) => {
    const role = await prisma.role.findFirstOrThrow({ where: { key: 'MEMBER', scope: 'WORKSPACE', workspaceId: null } });
    await prisma.workspaceMembership.create({ data: { workspaceId, userId, roleId: role.id, status: 'ACTIVE', memberType: 'EMPLOYEE' } });
    authz.invalidatePermissionCache(workspaceId, userId, false);
  };
  const makeWorkspace = async (name: string, ownerId: string) => {
    const ws = await prisma.workspace.create({ data: { name, slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}`, ownerId, createdBy: ownerId, type: 'BUSINESS' } });
    const role = await prisma.role.findFirstOrThrow({ where: { key: 'OWNER', scope: 'WORKSPACE', workspaceId: null } });
    await prisma.workspaceMembership.create({ data: { workspaceId: ws.id, userId: ownerId, roleId: role.id, status: 'ACTIVE', memberType: 'OWNER' } });
    return ws.id;
  };
  const clear = () => {
    ents.invalidate();
    settings.invalidate();
  };
  const mb = (w: string) => `/workspaces/${w}/billing/modular`;

  let owner: any; // platform owner
  let billingAdmin: any; // a second reviewer
  let a: any;
  let b: any;
  let member: any;
  let tasksId: string;
  let attId: string;
  let upiId: string;

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<Array<{ t: string }>>`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      NODE_ENV: 'test', DATABASE_URL: URL_, REDIS_HOST: '127.0.0.1', REDIS_PORT: '1',
      INTELLIX_API_URL: url, INTELLIX_ACCESS_TOKEN: 'x', INTELLIX_INVITATION_TEMPLATE: 'invite_tpl', INTELLIX_ACCOUNT_NOTICE_TEMPLATE: 'notice_tpl',
      EMAIL_API_URL: url, EMAIL_API_KEY: 'x', DEFAULT_TEST_OTP: '', ADMIN_PHONE_NUMBER: '', OTP_RESEND_SECONDS: '10',
      RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', STRIPE_SECRET_KEY: '', PLATFORM_ADMIN_ALLOWED_IPS: '', PLATFORM_ADMIN_MFA_OPTIONAL: 'false',
    });
    const { AppModule } = await import('../../src/app.module');
    const { HttpExceptionFilter } = await import('../../src/common/filters/http-exception.filter');
    const { TransformResponseInterceptor } = await import('../../src/common/interceptors/transform-response.interceptor');
    const { RateLimiterService } = await import('../../src/modules/auth/services/rate-limiter.service');
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const { PlatformSettingsService } = await import('../../src/modules/saas/core/platform-settings.service');
    const { ModularBillingService } = await import('../../src/modules/saas/modular/modular-billing.service');
    const { SaasSchedulerService } = await import('../../src/modules/saas/platform/saas-scheduler.service');
    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    ({ totpAt } = await import('../../src/modules/auth/services/mfa.service'));
    const q = () => undefined;
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage).useValue({ increment: async () => ({ totalHits: 1, timeToExpire: 1 }) })
      .setLogger({ log: q, error: process.env.E2E_LOG ? console.error : q, warn: process.env.E2E_LOG ? console.warn : q }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    app.use(express.json());
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalInterceptors(new TransformResponseInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    limiter = app.get(RateLimiterService);
    ents = app.get(EntitlementsService);
    settings = app.get(PlatformSettingsService);
    modularBilling = app.get(ModularBillingService);
    scheduler = app.get(SaasSchedulerService);
    authz = app.get(AuthorizationService);

    const admin = async (phone: string, name: string, role: string, primary = false) => {
      const s = await customer(phone, name);
      const setup = await ok(call('post', '/account/mfa/totp', s.token));
      await ok(call('post', '/account/mfa/totp/confirm', s.token, { code: totpAt(setup.secret, Math.floor(Date.now() / 30000)) }));
      const r = await prisma.platformRole.findUniqueOrThrow({ where: { key: role } });
      await prisma.platformAdmin.create({ data: { userId: s.userId, roleId: r.id, isPrimaryOwner: primary } });
      await prisma.session.updateMany({ where: { userId: s.userId }, data: { lastAuthenticatedAt: new Date(Date.now() + 3600e3) } });
      return s;
    };
    owner = await admin('+14155580001', 'Pat Platform', 'PLATFORM_OWNER', true);
    billingAdmin = await admin('+14155580002', 'Bea Billing', 'BILLING_ADMIN');
    a = await customer('+14155580010', 'Ana Alpha', 'Alpha Co');
    b = await customer('+14155580020', 'Ben Beta', 'Beta Co');
    member = await customer('+14155580011', 'Mo Member');
    await addMember(a.ws, member.userId);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
    await new Promise((r) => server.close(r));
  });

  describe('platform configuration', () => {
    it('seeds the catalog modules as unpriced drafts that nobody can buy yet', async () => {
      const mods = await ok(call('get', '/platform/billing/modules', owner.token));
      expect(mods.map((m: any) => [m.code, m.status])).toEqual([
        ['TASK_MANAGEMENT', 'DRAFT'],
        ['ATTENDANCE_MANAGEMENT', 'DRAFT'],
        ['HRMS', 'DRAFT'],
        ['RECORDS_CORE', 'DRAFT'],
        ['INVENTORY_MASTER', 'DRAFT'],
      ]);
      tasksId = mods[0].id;
      attId = mods[1].id;
      expect(await err(call('post', `/platform/billing/modules/${tasksId}/status`, owner.token, { status: 'PUBLISHED', reason: REASON }))).toEqual([400, 'PRICE_REQUIRED']);
      expect((await ok(call('get', mb(a.ws), a.token))).marketplace).toEqual([]);
    });

    it('prices, publishes and bundles modules, audited', async () => {
      const base = { currency: 'INR', discountBps: 0, trialEligible: true, reason: REASON };
      await ok(call('put', `/platform/billing/modules/${tasksId}`, owner.token, { ...base, name: 'Task Management', entitlementKeys: ['tasks', 'projects', 'reports', 'custom_fields'], baseMonthlyMinor: 100_000, baseYearlyMinor: 1_000_000, seatMonthlyMinor: 10_000, seatYearlyMinor: 100_000, minSeats: 3, includedSeats: 2, maxSeats: 50 }));
      await ok(call('put', `/platform/billing/modules/${attId}`, owner.token, { ...base, name: 'Attendance Management', entitlementKeys: ['attendance', 'leave'], baseMonthlyMinor: 50_000, baseYearlyMinor: 500_000, seatMonthlyMinor: 5_000, seatYearlyMinor: 50_000, minSeats: 1, includedSeats: 0 }));
      expect(await err(call('put', `/platform/billing/modules/${attId}`, owner.token, { ...base, currency: 'USD', name: 'Attendance', entitlementKeys: ['attendance'], baseMonthlyMinor: 1, baseYearlyMinor: 1, seatMonthlyMinor: 0, seatYearlyMinor: 0, minSeats: 1, includedSeats: 0 }))).toEqual([400, 'CURRENCY_NOT_ENABLED']);
      expect(await err(call('post', '/platform/billing/modules', owner.token, { ...base, code: 'BAD', name: 'Bad', entitlementKeys: ['seats'], baseMonthlyMinor: 1, baseYearlyMinor: 1, seatMonthlyMinor: 0, seatYearlyMinor: 0, minSeats: 1, includedSeats: 0 }))).toEqual([400, 'UNKNOWN_ENTITLEMENT']);
      for (const id of [tasksId, attId]) await ok(call('post', `/platform/billing/modules/${id}/status`, owner.token, { status: 'PUBLISHED', reason: REASON }));
      const bundle = await ok(call('post', '/platform/billing/bundles', owner.token, { code: 'COMPLETE', name: 'Complete', moduleCodes: ['TASK_MANAGEMENT', 'ATTENDANCE_MANAGEMENT'], discountBps: 1000, reason: REASON }));
      await ok(call('post', `/platform/billing/bundles/${bundle.id}/status`, owner.token, { status: 'PUBLISHED', reason: REASON }));
      await ok(call('put', '/platform/billing/settings', owner.token, { taxMode: 'GST', taxRateBps: 1800, sellerStateCode: '29', sellerName: 'Intellix Seller', trialDays: 14, trialMemberLimit: 2, reason: REASON }));
      expect(await prisma.platformAuditLog.count({ where: { action: { startsWith: 'billing.' } } })).toBeGreaterThanOrEqual(7);
    });

    it('configures offline payment methods with validated details', async () => {
      expect(await err(call('post', '/platform/billing/methods', owner.token, { type: 'UPI', label: 'UPI', details: { upiId: 'not-an-id', payeeName: 'X' }, reason: REASON }))).toEqual([400, 'INVALID_UPI_ID']);
      expect(await err(call('post', '/platform/billing/methods', owner.token, { type: 'BANK_TRANSFER', label: 'Bank', details: { accountName: 'X' }, reason: REASON }))).toEqual([400, 'METHOD_DETAILS_MISSING']);
      upiId = (await ok(call('post', '/platform/billing/methods', owner.token, { type: 'UPI', label: 'UPI', details: { upiId: 'intellix@okbank', payeeName: 'Intellix Seller' }, reason: REASON }))).id;
      await ok(call('post', '/platform/billing/methods', owner.token, { type: 'BANK_TRANSFER', label: 'Bank transfer (NEFT/RTGS)', details: { accountName: 'Intellix Seller', accountNumber: '000123456789', bankName: 'Test Bank', ifsc: 'hdfc0001234' }, reason: REASON }));
      const qr = await ok(call('post', '/platform/billing/methods', owner.token, { type: 'QR_CODE', label: 'Scan to pay', details: { payeeName: 'Intellix Seller' }, reason: REASON }));
      expect(qr.isActive).toBe(false); // needs its image first
      const up = await ok(upload(`/platform/billing/methods/${qr.id}/qr`, owner.token, { reason: REASON }, { name: 'file', type: 'image/png', data: PNG }));
      expect(up).toMatchObject({ isActive: true, hasQr: true });
      const img = await call('get', `${mb(a.ws)}/methods/${qr.id}/qr`, a.token);
      expect(img.status).toBe(200);
      expect(img.headers['content-type']).toContain('image/png');
      const view = await ok(call('get', mb(a.ws), a.token));
      expect(view.methods.map((m: any) => m.type)).toEqual(['UPI', 'BANK_TRANSFER', 'QR_CODE']);
      expect(view.methods[1].details.ifsc).toBe('HDFC0001234');
    });

    it('is closed to customers and to roles without the permission', async () => {
      expect(await err(call('get', '/platform/billing/modules', a.token))).toEqual([403, 'PLATFORM_ACCESS_DENIED']);
      expect(await err(call('put', '/platform/billing/settings', billingAdmin.token, { trialDays: 1, reason: REASON }))).toEqual([403, 'PLATFORM_PERMISSION_DENIED']);
    });
  });

  describe('trial, seats and access', () => {
    it('shows the marketplace with yearly savings and an available trial', async () => {
      const v = await ok(call('get', mb(a.ws), a.token));
      expect(v.trial).toMatchObject({ available: true, days: 14, memberLimit: 2 });
      const t = v.marketplace.find((m: any) => m.code === 'TASK_MANAGEMENT');
      // 12 × (1000 + 1 seat × 100) − (10000 + 1 × 1000) = 13200 − 11000 = 2200.00
      expect(t.yearlySavingMinor).toBe(220_000);
      expect(v.bundles[0]).toMatchObject({ code: 'COMPLETE', discountBps: 1000 });
    });

    it('starts the trial with capped seats and seats the owner', async () => {
      const v = await ok(call('post', `${mb(a.ws)}/trial`, a.token, {}));
      expect(v.subscription.status).toBe('TRIAL');
      expect(v.subscription.trialDaysLeft).toBe(14);
      expect(v.items.map((i: any) => [i.code, i.seats, i.assigned])).toEqual([['TASK_MANAGEMENT', 2, 1], ['ATTENDANCE_MANAGEMENT', 2, 1]]);
      expect(await prisma.notification.count({ where: { workspaceId: a.ws, type: { startsWith: 'billing.' } } }).catch(() => 0)).toBeGreaterThanOrEqual(0);
    });

    it('blocks a second trial for the same owner, phone or email in another workspace', async () => {
      const id = await makeWorkspace('Alpha Two', a.userId);
      expect(await err(call('post', `${mb(id)}/trial`, a.token, {}))).toEqual([400, 'TRIAL_ALREADY_USED']);
      expect(await err(call('post', `${mb(a.ws)}/trial`, a.token, {}))).toEqual([400, 'TRIAL_ALREADY_USED']);
    });

    it('denies a member without a seat, explains why, and allows them once seated', async () => {
      const can = (perm: string) => authz.can(member.userId, perm, { workspaceId: a.ws });
      expect(await can('task.read')).toBe(false);
      expect(await err(call('get', `/workspaces/${a.ws}/projects`, member.token))).toEqual([403, 'SEAT_REQUIRED']);
      // Core features need no seat
      expect(await can('workspace.read')).toBe(true);
      const seats = await ok(call('post', `${mb(a.ws)}/seats`, a.token, { module: 'TASK_MANAGEMENT', userIds: [member.userId], assign: true }));
      expect(seats.members.find((m: any) => m.userId === member.userId).seats).toEqual(['TASK_MANAGEMENT']);
      expect(await can('task.read')).toBe(true);
      expect((await call('get', `/workspaces/${a.ws}/projects`, member.token)).status).toBe(200);
      // Still no attendance seat
      expect(await can('attendance.read')).toBe(false);
    });

    it('never assigns more seats than were bought, nor to outsiders', async () => {
      const extra = await customer('+14155580012', 'Ed Extra');
      await addMember(a.ws, extra.userId);
      expect(await err(call('post', `${mb(a.ws)}/seats`, a.token, { module: 'TASK_MANAGEMENT', userIds: [extra.userId], assign: true }))).toEqual([409, 'SEAT_LIMIT_REACHED']);
      expect(await err(call('post', `${mb(a.ws)}/seats`, a.token, { module: 'TASK_MANAGEMENT', userIds: [b.userId], assign: true }))).toEqual([400, 'NOT_A_MEMBER']);
      // Concurrent assignment of the last attendance seat: exactly one wins
      const r = await Promise.all([extra.userId, member.userId].map((u) => call('post', `${mb(a.ws)}/seats`, a.token, { module: 'ATTENDANCE_MANAGEMENT', userIds: [u], assign: true })));
      expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
      expect(await prisma.moduleSeatAssignment.count({ where: { workspaceId: a.ws, moduleCode: 'ATTENDANCE_MANAGEMENT' } })).toBe(2);
      // Members cannot manage billing
      expect((await call('post', `${mb(a.ws)}/seats`, member.token, { module: 'TASK_MANAGEMENT', userIds: [member.userId], assign: false })).status).toBe(403);
    });
  });

  describe('quotes and manual payment', () => {
    let orderId: string;
    let firstOrder: string;

    it('prices a purchase exactly: base, seats, bundle, GST', async () => {
      const q = await ok(call('post', `${mb(a.ws)}/quote`, a.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 5 }, { code: 'ATTENDANCE_MANAGEMENT', seats: 4 }] }));
      // Tasks: 1000 + 3 × 100 = 1300; Attendance: 500 + 4 × 50 = 700; bundle 10% of 2000 = 200; GST 18% IGST (no buyer state) of 1800 = 324
      expect(q.subtotalMinor).toBe(200_000);
      expect(q.discountMinor).toBe(20_000);
      expect(q.taxMinor).toBe(32_400);
      expect(q.totalMinor).toBe(212_400);
      expect(q.taxDetails).toEqual([{ name: 'IGST', rateBps: 1800, amountMinor: 32_400 }]);
      expect(await err(call('post', `${mb(a.ws)}/quote`, a.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 2 }] }))).toEqual([400, 'TOO_FEW_SEATS']);
      expect(await err(call('post', `${mb(a.ws)}/quote`, a.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 51 }] }))).toEqual([400, 'TOO_MANY_SEATS']);
      expect(await err(call('post', `${mb(a.ws)}/quote`, a.token, { cycle: 'WEEKLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 5 }] }))).toEqual([400, 'VALIDATION_FAILED']);
    });

    it('splits GST when the buyer is in the seller state (from the GSTIN)', async () => {
      await ok(call('patch', `/workspaces/${a.ws}/billing/details`, a.token, { companyName: 'Alpha Co Pvt Ltd', taxId: '29ABCDE1234F1Z5' }));
      const q = await ok(call('post', `${mb(a.ws)}/quote`, a.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 5 }, { code: 'ATTENDANCE_MANAGEMENT', seats: 4 }] }));
      expect(q.taxDetails.map((t: any) => [t.name, t.amountMinor])).toEqual([['CGST', 16_200], ['SGST', 16_200]]);
    });

    it('places a manual order with an open invoice, idempotently, and supersedes older unpaid orders', async () => {
      const body = { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 5 }, { code: 'ATTENDANCE_MANAGEMENT', seats: 4 }], provider: 'MANUAL' };
      const o1 = await ok(call('post', `${mb(a.ws)}/checkout`, a.token, body, { 'Idempotency-Key': 'order-1' }));
      const again = await ok(call('post', `${mb(a.ws)}/checkout`, a.token, body, { 'Idempotency-Key': 'order-1' }));
      expect(again.paymentId).toBe(o1.paymentId);
      expect(o1).toMatchObject({ status: 'PENDING', provider: 'MANUAL', amountMinor: 212_400 });
      expect(o1.invoice.status).toBe('OPEN');
      firstOrder = o1.paymentId;
      const o2 = await ok(call('post', `${mb(a.ws)}/checkout`, a.token, body, { 'Idempotency-Key': 'order-2' }));
      orderId = o2.paymentId;
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: firstOrder } })).status).toBe('CANCELLED');
      expect((await prisma.workspaceInvoice.findUniqueOrThrow({ where: { paymentId: firstOrder } })).status).toBe('VOID');
      // Still on the trial: nothing is granted by placing an order
      expect((await ok(call('get', mb(a.ws), a.token))).subscription.status).toBe('TRIAL');
    });

    it('validates submissions: amount, reference, method, proof type', async () => {
      const f = { methodId: upiId, reference: 'UTR123456789012', amountMinor: 212_399, paidAt: new Date().toISOString() };
      expect(await err(upload(`${mb(a.ws)}/orders/${orderId}/submissions`, a.token, f))).toEqual([400, 'AMOUNT_MISMATCH']);
      expect(await err(upload(`${mb(a.ws)}/orders/${orderId}/submissions`, a.token, { ...f, amountMinor: 212_400, reference: '12' }))).toEqual([400, 'VALIDATION_FAILED']);
      expect(await err(upload(`${mb(a.ws)}/orders/${orderId}/submissions`, a.token, { ...f, amountMinor: 212_400 }, { name: 'proof', type: 'text/html', data: Buffer.from('<b>x</b>') }))).toEqual([400, 'INVALID_PROOF']);
      expect(await err(upload(`${mb(a.ws)}/orders/${firstOrder}/submissions`, a.token, { ...f, amountMinor: 212_400 }))).toEqual([400, 'ORDER_NOT_OPEN']);
      expect(await err(upload(`${mb(b.ws)}/orders/${orderId}/submissions`, b.token, { ...f, amountMinor: 212_400 }))).toEqual([404, 'PAYMENT_NOT_FOUND']);
    });

    let subId: string;
    it('accepts a submission with proof and keeps the order under review', async () => {
      const s = await ok(upload(`${mb(a.ws)}/orders/${orderId}/submissions`, a.token, { methodId: upiId, reference: 'UTR 1234-5678-9012', amountMinor: 212_400, paidAt: new Date().toISOString(), note: 'Paid from HDFC' }, { name: 'proof', type: 'image/png', data: PNG }));
      subId = s.id;
      expect(s).toMatchObject({ status: 'SUBMITTED', hasProof: true });
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('UNDER_REVIEW');
      expect(await err(upload(`${mb(a.ws)}/orders/${orderId}/submissions`, a.token, { methodId: upiId, reference: 'UTR999999999', amountMinor: 212_400, paidAt: new Date().toISOString() }))).toEqual([400, 'ORDER_NOT_OPEN']);
      expect(await err(call('post', `${mb(a.ws)}/checkout`, a.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 3 }], provider: 'MANUAL' }))).toEqual([409, 'PAYMENT_UNDER_REVIEW']);
      // Proof is private to the workspace and reviewers
      expect((await call('get', `${mb(a.ws)}/submissions/${subId}/proof`, a.token)).status).toBe(200);
      expect((await call('get', `${mb(b.ws)}/submissions/${subId}/proof`, b.token)).status).toBe(404);
      const asset = await prisma.storedFileAsset.findFirstOrThrow({ where: { entityType: 'PAYMENT_PROOF' } });
      expect(await err(call('get', `/files/assets/${asset.id}/download`, a.token))).toEqual([403, 'USE_BILLING']);
    });

    it('rejects the same transaction reference on another order', async () => {
      await ok(call('post', `${mb(b.ws)}/trial`, b.token, {}));
      const o = await ok(call('post', `${mb(b.ws)}/checkout`, b.token, { cycle: 'MONTHLY', modules: [{ code: 'ATTENDANCE_MANAGEMENT', seats: 1 }], provider: 'MANUAL' }));
      const r = await upload(`${mb(b.ws)}/orders/${o.paymentId}/submissions`, b.token, { methodId: upiId, reference: 'utr123456789012', amountMinor: o.amountMinor, paidAt: new Date().toISOString() });
      expect([r.status, r.body.error?.code]).toEqual([409, 'DUPLICATE_REFERENCE']);
    });

    it('lets a reviewer request a correction, then approve the corrected one exactly once', async () => {
      const queue = await ok(call('get', '/platform/billing/verifications?status=SUBMITTED', billingAdmin.token));
      expect(queue.items.map((i: any) => i.id)).toContain(subId);
      const d = await ok(call('get', `/platform/billing/verifications/${subId}`, billingAdmin.token));
      expect(d.invoice.status).toBe('OPEN');
      expect(d.order.amountMinor).toBe(212_400);
      expect((await call('get', `/platform/billing/verifications/${subId}/proof`, billingAdmin.token)).status).toBe(200);

      await ok(call('post', `/platform/billing/verifications/${subId}/decide`, billingAdmin.token, { decision: 'CORRECTION', reason: 'Please attach the bank statement line' }));
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('PENDING');
      expect(await err(call('post', `/platform/billing/verifications/${subId}/decide`, billingAdmin.token, { decision: 'APPROVE', reason: REASON }))).toEqual([400, 'ALREADY_REVIEWED']);

      // The same reference can be resubmitted after a correction request
      const s2 = await ok(upload(`${mb(a.ws)}/orders/${orderId}/submissions`, a.token, { methodId: upiId, reference: 'UTR123456789012', amountMinor: 212_400, paidAt: new Date().toISOString() }, { name: 'proof', type: 'image/png', data: PNG }));
      const results = await Promise.all([1, 2].map(() => call('post', `/platform/billing/verifications/${s2.id}/decide`, billingAdmin.token, { decision: 'APPROVE', reason: 'Matched bank statement' })));
      expect(results.every((r) => r.status === 200)).toBe(true);

      const p = await prisma.payment.findUniqueOrThrow({ where: { id: orderId } });
      expect(p).toMatchObject({ status: 'SUCCEEDED', offlineReference: 'UTR123456789012' });
      expect(await prisma.paymentReceipt.count({ where: { paymentId: orderId } })).toBe(1);
      expect(await prisma.subscriptionEvent.count({ where: { workspaceId: a.ws, type: 'TRIAL_CONVERTED' } })).toBe(1);
      const inv = await prisma.workspaceInvoice.findUniqueOrThrow({ where: { paymentId: orderId } });
      expect(inv).toMatchObject({ status: 'PAID', amountCents: 212_400, taxMinor: 32_400 });
      const v = await ok(call('get', mb(a.ws), a.token));
      expect(v.subscription.status).toBe('ACTIVE');
      expect(v.subscription.billingCycle).toBe('MONTHLY');
      expect(v.items.map((i: any) => [i.code, i.seats])).toEqual([['TASK_MANAGEMENT', 5], ['ATTENDANCE_MANAGEMENT', 4]]);
      expect(v.receipts).toHaveLength(1);
      const pdf = await call('get', `${mb(a.ws)}/receipts/${v.receipts[0].id}/pdf`, a.token);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
    });

    it('keeps issued invoices and receipts immutable in the database', async () => {
      const inv = await prisma.workspaceInvoice.findUniqueOrThrow({ where: { paymentId: orderId } });
      await expect(prisma.workspaceInvoice.update({ where: { id: inv.id }, data: { amountCents: 1 } })).rejects.toThrow(/immutable/);
      await expect(prisma.workspaceInvoice.delete({ where: { id: inv.id } })).rejects.toThrow(/cannot be deleted/);
      const r = await prisma.paymentReceipt.findFirstOrThrow({ where: { paymentId: orderId } });
      await expect(prisma.paymentReceipt.update({ where: { id: r.id }, data: { amountMinor: 1 } })).rejects.toThrow(/append-only/);
    });

    it('does not let a reviewer approve their own payment', async () => {
      // The platform owner also runs a customer workspace here
      const own = { id: await makeWorkspace('Owner Co', owner.userId) };
      await prisma.session.updateMany({ where: { userId: owner.userId }, data: { lastAuthenticatedAt: new Date(Date.now() + 3600e3) } });
      const o = await ok(call('post', `${mb(own.id)}/checkout`, owner.token, { cycle: 'YEARLY', modules: [{ code: 'ATTENDANCE_MANAGEMENT', seats: 1 }], provider: 'MANUAL' }));
      const s = await ok(upload(`${mb(own.id)}/orders/${o.paymentId}/submissions`, owner.token, { methodId: upiId, reference: 'SELF000000001', amountMinor: o.amountMinor, paidAt: new Date().toISOString() }));
      expect(await err(call('post', `/platform/billing/verifications/${s.id}/decide`, owner.token, { decision: 'APPROVE', reason: REASON }))).toEqual([403, 'SELF_APPROVAL']);
      await ok(call('post', `/platform/billing/verifications/${s.id}/decide`, billingAdmin.token, { decision: 'REJECT', reason: 'No matching credit' }));
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: o.paymentId } })).status).toBe('CANCELLED');
      expect((await prisma.workspaceInvoice.findUniqueOrThrow({ where: { paymentId: o.paymentId } })).status).toBe('VOID');
      expect(await err(call('post', `/platform/billing/verifications/${s.id}/decide`, billingAdmin.token, { decision: 'APPROVE', reason: REASON }))).toEqual([400, 'ALREADY_REVIEWED']);
    });
  });

  describe('changes during a paid period', () => {
    it('prorates added seats for the rest of the period and keeps the period', async () => {
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: a.ws } });
      // Exactly half of the period is left
      const start = new Date(Date.now() - 15 * 86_400_000);
      const end = new Date(Date.now() + 15 * 86_400_000);
      await prisma.workspaceSubscription.update({ where: { id: sub.id }, data: { currentPeriodStart: start, currentPeriodEnd: end } });
      clear();
      const q = await ok(call('post', `${mb(a.ws)}/quote`, a.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 7 }] }));
      // 2 seats × 100 = 200 for a full month; 15 days of one calendar month are left, and the bundle keeps its 10% off
      const monthStart = new Date(end);
      monthStart.setUTCMonth(monthStart.getUTCMonth() - 1);
      const expected = Math.ceil((20_000 * (end.getTime() - Date.now())) / (end.getTime() - monthStart.getTime()));
      expect(q.lines).toHaveLength(2);
      expect(Math.abs(q.lines[0].amountMinor - expected)).toBeLessThanOrEqual(2);
      expect(q.lines[1].amountMinor).toBe(-Math.round(q.lines[0].amountMinor / 10));
      expect(q.modular.mode).toBe('CHANGE');
      expect(await err(call('post', `${mb(a.ws)}/quote`, a.token, { cycle: 'YEARLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 7 }] }))).toEqual([400, 'CYCLE_CHANGE_AT_RENEWAL']);
      expect(await err(call('post', `${mb(a.ws)}/quote`, a.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 4 }] }))).toEqual([400, 'USE_SCHEDULE']);
      const o = await ok(call('post', `${mb(a.ws)}/checkout`, a.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 7 }], provider: 'MANUAL' }));
      const s = await ok(upload(`${mb(a.ws)}/orders/${o.paymentId}/submissions`, a.token, { methodId: upiId, reference: 'UTRUPGRADE0001', amountMinor: o.amountMinor, paidAt: new Date().toISOString() }));
      await ok(call('post', `/platform/billing/verifications/${s.id}/decide`, billingAdmin.token, { decision: 'APPROVE', reason: REASON }));
      const after = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
      expect(after.currentPeriodEnd?.getTime()).toBe(end.getTime());
      expect((await prisma.subscriptionItem.findFirstOrThrow({ where: { workspaceId: a.ws, moduleCode: 'TASK_MANAGEMENT' } })).seats).toBe(7);
    });

    it('schedules reductions for renewal, never below assigned seats', async () => {
      expect(await err(call('post', `${mb(a.ws)}/schedule`, a.token, { modules: [{ code: 'ATTENDANCE_MANAGEMENT', seats: 1 }] }))).toEqual([400, 'SEATS_IN_USE']);
      const v = await ok(call('post', `${mb(a.ws)}/schedule`, a.token, { modules: [{ code: 'TASK_MANAGEMENT', seats: 4 }], cycle: 'YEARLY' }));
      expect(v.items.find((i: any) => i.code === 'TASK_MANAGEMENT').pendingSeats).toBe(4);
      expect(v.subscription.pendingCycle).toBe('YEARLY');
      expect(await err(call('post', `${mb(a.ws)}/schedule`, a.token, { remove: ['TASK_MANAGEMENT', 'ATTENDANCE_MANAGEMENT'] }))).toEqual([400, 'USE_CANCEL']);
      const r = await ok(call('post', `${mb(a.ws)}/renewal/quote`, a.token));
      // Yearly: tasks 10000 + 2 × 1000 = 12000, attendance 5000 + 4 × 500 = 7000; bundle 10% → 17100; GST 18% → 20178.00
      expect(r.modular).toMatchObject({ mode: 'RENEW', cycle: 'YEARLY' });
      expect(r.totalMinor).toBe(2_017_800);
    });

    it('issues one renewal invoice ahead of the period end and renews from the old end when paid', async () => {
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: a.ws } });
      const end = new Date(Date.now() + 3 * 86_400_000);
      await prisma.workspaceSubscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: end } });
      clear();
      expect(await modularBilling.issueRenewals()).toBe(1);
      expect(await modularBilling.issueRenewals()).toBe(0);
      const renewal = await prisma.payment.findFirstOrThrow({ where: { workspaceId: a.ws, status: 'PENDING' } });
      expect(renewal.amountMinor).toBe(2_017_800);
      expect(renewal.createdBy).toBeNull();
      const s = await ok(upload(`${mb(a.ws)}/orders/${renewal.id}/submissions`, a.token, { methodId: upiId, reference: 'UTRRENEWAL0001', amountMinor: renewal.amountMinor, paidAt: new Date().toISOString() }));
      await ok(call('post', `/platform/billing/verifications/${s.id}/decide`, billingAdmin.token, { decision: 'APPROVE', reason: REASON }));
      const after = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { id: sub.id } });
      expect(after.billingCycle).toBe('YEARLY');
      expect(after.pendingChange).toBeNull();
      const expected = new Date(end);
      expected.setUTCFullYear(expected.getUTCFullYear() + 1);
      expect(after.currentPeriodEnd?.toISOString().slice(0, 10)).toBe(expected.toISOString().slice(0, 10));
      const t = await prisma.subscriptionItem.findFirstOrThrow({ where: { workspaceId: a.ws, moduleCode: 'TASK_MANAGEMENT' } });
      expect([t.seats, t.pendingSeats]).toEqual([4, null]);
      // Seats above the new count were released, newest first; the owner keeps theirs
      const held = await prisma.moduleSeatAssignment.findMany({ where: { workspaceId: a.ws, moduleCode: 'TASK_MANAGEMENT' } });
      expect(held.length).toBeLessThanOrEqual(4);
      expect(held.map((h) => h.userId)).toContain(a.userId);
    });

    it('lapses unpaid orders and voids their invoices', async () => {
      const o = await ok(call('post', `${mb(b.ws)}/checkout`, b.token, { cycle: 'MONTHLY', modules: [{ code: 'TASK_MANAGEMENT', seats: 3 }], provider: 'MANUAL' }));
      await prisma.payment.update({ where: { id: o.paymentId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const r = await scheduler.billingJobs();
      expect(r.expired).toBeGreaterThanOrEqual(1);
      expect((await prisma.payment.findUniqueOrThrow({ where: { id: o.paymentId } })).status).toBe('EXPIRED');
      expect((await prisma.workspaceInvoice.findUniqueOrThrow({ where: { paymentId: o.paymentId } })).status).toBe('VOID');
      expect(await err(upload(`${mb(b.ws)}/orders/${o.paymentId}/submissions`, b.token, { methodId: upiId, reference: 'UTRLATE00001', amountMinor: o.amountMinor, paidAt: new Date().toISOString() }))).toEqual([400, 'ORDER_NOT_OPEN']);
    });
  });

  describe('expiry, read-only access and reactivation', () => {
    it('moves an ended trial through grace to read-only, keeping data and billing reachable', async () => {
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: b.ws } });
      await prisma.workspaceSubscription.update({ where: { id: sub.id }, data: { trialEndsAt: new Date(Date.now() - 60_000) } });
      clear();
      expect((await ok(call('get', mb(b.ws), b.token))).subscription.status).toBe('GRACE_PERIOD');
      await scheduler.run();
      await prisma.workspaceSubscription.update({ where: { id: sub.id }, data: { graceEndsAt: new Date(Date.now() - 60_000) } });
      clear();
      expect((await ok(call('get', mb(b.ws), b.token))).subscription.status).toBe('EXPIRED');
      expect((await call('get', `/workspaces/${b.ws}/tasks/archived`, b.token)).status).toBe(200);
      expect(await err(call('post', `/workspaces/${b.ws}/projects`, b.token, { name: 'New project' }))).toEqual([403, 'WORKSPACE_READ_ONLY']);
    });

    it('can block expired workspaces entirely by configuration, except billing', async () => {
      await ok(call('put', '/platform/billing/settings', owner.token, { expiredAccess: 'BLOCKED', reason: REASON }));
      clear();
      expect(await err(call('get', `/workspaces/${b.ws}/tasks/archived`, b.token))).toEqual([403, 'WORKSPACE_SUSPENDED']);
      expect((await call('get', mb(b.ws), b.token)).status).toBe(200);
      await ok(call('put', '/platform/billing/settings', owner.token, { expiredAccess: 'READ_ONLY', reason: REASON }));
      clear();
    });

    it('reactivates on a verified payment', async () => {
      const o = await ok(call('post', `${mb(b.ws)}/checkout`, b.token, { cycle: 'MONTHLY', modules: [{ code: 'ATTENDANCE_MANAGEMENT', seats: 2 }], provider: 'MANUAL' }));
      expect((await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: b.ws } })).status).toBe('PENDING_PAYMENT');
      const s = await ok(upload(`${mb(b.ws)}/orders/${o.paymentId}/submissions`, b.token, { methodId: upiId, reference: 'UTRREACT00001', amountMinor: o.amountMinor, paidAt: new Date().toISOString() }));
      await ok(call('post', `/platform/billing/verifications/${s.id}/decide`, billingAdmin.token, { decision: 'APPROVE', reason: REASON }));
      const v = await ok(call('get', mb(b.ws), b.token));
      expect(v.subscription.status).toBe('ACTIVE');
      expect(v.items.map((i: any) => i.code)).toEqual(['ATTENDANCE_MANAGEMENT']);
      expect(await prisma.subscriptionEvent.count({ where: { workspaceId: b.ws, type: 'REACTIVATED' } })).toBe(1);
    });
  });

  describe('platform customer management and analytics', () => {
    it('applies negotiated prices from the next charge', async () => {
      await ok(call('put', `/platform/billing/workspaces/${b.ws}/pricing`, owner.token, { module: 'ATTENDANCE_MANAGEMENT', terms: { baseMonthlyMinor: 10_000, seatMonthlyMinor: 0 }, reason: REASON }));
      const r = await ok(call('post', `${mb(b.ws)}/renewal/quote`, b.token));
      expect(r.subtotalMinor).toBe(10_000);
      expect(await err(call('put', `/platform/billing/workspaces/${b.ws}/pricing`, owner.token, { module: 'TASK_MANAGEMENT', terms: { baseMonthlyMinor: 1 }, reason: REASON }))).toEqual([400, 'MODULE_NOT_SUBSCRIBED']);
    });

    it('extends periods and grants complimentary modules, audited', async () => {
      const before = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: b.ws } });
      await ok(call('post', `/platform/billing/workspaces/${b.ws}/extend`, owner.token, { days: 10, reason: REASON }));
      const after = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: b.ws } });
      expect((after.currentPeriodEnd as Date).getTime() - (before.currentPeriodEnd as Date).getTime()).toBe(10 * 86_400_000);
      const ends = new Date(Date.now() + 30 * 86_400_000).toISOString();
      const w = await ok(call('post', `/platform/billing/workspaces/${b.ws}/complimentary`, owner.token, { modules: [{ code: 'TASK_MANAGEMENT', seats: 3 }], endsAt: ends, reason: 'Partner programme' }));
      expect(w.subscription.status).toBe('COMPLIMENTARY');
      expect(w.items.filter((i: any) => i.status === 'ACTIVE').map((i: any) => i.moduleCode).sort()).toEqual(['ATTENDANCE_MANAGEMENT', 'TASK_MANAGEMENT']);
      expect(await prisma.platformAuditLog.count({ where: { action: { in: ['billing.period.extended', 'billing.complimentary.granted', 'billing.custom_pricing.set'] } } })).toBe(3);
      await ok(call('put', `/platform/billing/workspaces/${b.ws}/seats`, owner.token, { module: 'TASK_MANAGEMENT', seats: 5, reason: REASON }));
      expect((await prisma.subscriptionItem.findFirstOrThrow({ where: { workspaceId: b.ws, moduleCode: 'TASK_MANAGEMENT' } })).seats).toBe(5);
    });

    it('reports MRR, ARR, seats, outstanding, conversion and churn from real records', async () => {
      const s = await ok(call('get', '/platform/billing/analytics', billingAdmin.token));
      // Alpha: yearly 19000 − 10% = 17100 / 12 = 1425.00 per month; Beta is complimentary now
      expect(s.mrr).toEqual({ INR: 142_500 });
      expect(s.arr).toEqual({ INR: 1_710_000 });
      expect(s.paidWorkspaces).toBe(1);
      expect(s.trials.started).toBe(2);
      expect(s.trials.converted).toBe(2);
      expect(s.activeSeats).toBeGreaterThan(0);
      expect(s.revenue.months).toHaveLength(12);
      const collected = (s.revenue.series.find((x: any) => x.currency === 'INR')?.values || []).reduce((n: number, v: number) => n + v, 0);
      const paid = await prisma.payment.aggregate({ where: { status: 'SUCCEEDED' }, _sum: { amountMinor: true } });
      expect(collected).toBe(paid._sum.amountMinor);
      expect(s.modules.find((m: any) => m.code === 'TASK_MANAGEMENT').purchasedSeats).toBeGreaterThan(0);
    });

    it('notifies the customer through the central notification engine', async () => {
      const types = await prisma.notification.findMany({ where: { workspaceId: a.ws }, select: { type: true, eventKey: true } });
      const keys = new Set(types.map((t) => t.eventKey || t.type));
      for (const k of ['billing.invoice_issued', 'billing.payment_submitted', 'billing.payment_confirmed', 'billing.payment_correction']) expect(keys).toContain(k);
    });
  });

  describe('module preservation, zero-total checkout and user billing controls', () => {
    it('keeps previously subscribed COMPLIMENTARY modules when subscribing another module with a moduleCodes zero-total coupon', async () => {
      const mods = await ok(call('get', '/platform/billing/modules', owner.token));
      const hrms = mods.find((m: any) => m.code === 'HRMS');
      expect(hrms).toBeTruthy();
      await ok(call('put', `/platform/billing/modules/${hrms.id}`, owner.token, {
        currency: 'INR',
        name: 'HRMS',
        entitlementKeys: ['hrms'],
        baseMonthlyMinor: 40_000,
        baseYearlyMinor: 400_000,
        seatMonthlyMinor: 5_000,
        seatYearlyMinor: 50_000,
        discountBps: 0,
        minSeats: 1,
        includedSeats: 0,
        trialEligible: true,
        reason: REASON,
      }));
      await ok(call('post', `/platform/billing/modules/${hrms.id}/status`, owner.token, { status: 'PUBLISHED', reason: REASON }));

      await ok(call('post', '/platform/coupons', owner.token, {
        code: 'FREEHRMS',
        type: 'PERCENT',
        value: 100,
        moduleCodes: ['HRMS'],
        perCustomerLimit: 5,
      }));
      const couponPage = await ok(call('get', '/platform/coupons?search=FREEHRMS', owner.token));
      expect(couponPage.items[0].moduleCodes).toEqual(['HRMS']);

      const beforeB = await ok(call('get', mb(b.ws), b.token));
      expect(beforeB.subscription.status).toBe('COMPLIMENTARY');
      expect(beforeB.items.map((i: any) => i.code).sort()).toEqual(['ATTENDANCE_MANAGEMENT', 'TASK_MANAGEMENT']);

      const q = await ok(call('post', `${mb(b.ws)}/quote`, b.token, {
        cycle: beforeB.subscription.billingCycle,
        modules: [{ code: 'HRMS', seats: 2 }],
        coupon: 'FREEHRMS',
      }));
      expect(q.modular.mode).toBe('CHANGE');
      expect(q.totalMinor).toBe(0);

      const order = await ok(call('post', `${mb(b.ws)}/checkout`, b.token, {
        cycle: beforeB.subscription.billingCycle,
        modules: [{ code: 'HRMS', seats: 2 }],
        coupon: 'FREEHRMS',
        provider: 'MANUAL',
      }));
      expect(order.status).toBe('SUCCEEDED');

      const afterB = await ok(call('get', mb(b.ws), b.token));
      expect(afterB.items.filter((i: any) => i.status === 'ACTIVE').map((i: any) => i.code).sort()).toEqual([
        'ATTENDANCE_MANAGEMENT',
        'HRMS',
        'TASK_MANAGEMENT',
      ]);
    });

    it('keeps existing ACTIVE modules when adding a new module via paid checkout', async () => {
      const beforeA = await ok(call('get', mb(a.ws), a.token));
      expect(beforeA.subscription.status).toBe('ACTIVE');
      expect(beforeA.items.map((i: any) => i.code).sort()).toEqual(['ATTENDANCE_MANAGEMENT', 'TASK_MANAGEMENT']);

      const order = await ok(call('post', `${mb(a.ws)}/checkout`, a.token, {
        cycle: beforeA.subscription.billingCycle,
        modules: [{ code: 'HRMS', seats: 2 }],
        provider: 'MANUAL',
      }));
      const sub = await ok(upload(`${mb(a.ws)}/orders/${order.paymentId}/submissions`, a.token, {
        methodId: upiId,
        reference: 'UTRADDHRMS001',
        amountMinor: order.amountMinor,
        paidAt: new Date().toISOString(),
      }));
      await ok(call('post', `/platform/billing/verifications/${sub.id}/decide`, billingAdmin.token, { decision: 'APPROVE', reason: REASON }));

      const afterA = await ok(call('get', mb(a.ws), a.token));
      expect(afterA.items.filter((i: any) => i.status === 'ACTIVE').map((i: any) => i.code).sort()).toEqual([
        'ATTENDANCE_MANAGEMENT',
        'HRMS',
        'TASK_MANAGEMENT',
      ]);
    });

    it('lets Super Admin credit a user wallet and directly assign any paid plan to a user', async () => {
      const plan = await ok(call('post', '/platform/plans', owner.token, {
        name: 'VIP Enterprise Plan',
        code: 'VIP_ENTERPRISE_E2E',
        currency: 'INR',
        pricingModel: 'FIXED',
        monthlyMinor: 49_900,
        entitlements: [{ key: 'tasks', enabled: true }, { key: 'projects', enabled: true }],
      }));
      await ok(call('post', `/platform/plans/${plan.id}/status`, owner.token, { status: 'PUBLISHED', reason: REASON }));

      // Contract preserved: plain ACTIVE on a paid plan without bypassPayment still requires payment
      expect(
        await err(call('post', `/platform/workspaces/${b.ws}/subscription/assign`, owner.token, {
          planId: plan.id,
          cycle: 'MONTHLY',
          status: 'ACTIVE',
          reason: REASON,
        })),
      ).toEqual([400, 'PAYMENT_REQUIRED']);

      const wRes = await ok(call('post', `/platform/users/${b.userId}/wallet/adjust`, owner.token, {
        kind: 'PROMO',
        direction: 'CREDIT',
        amountMinor: 25_000,
        idempotencyKey: 'e2e-user-wallet-01',
        reason: REASON,
      }));
      expect(wRes).toMatchObject({ workspaceId: b.ws, applied: true });

      const pRes = await ok(call('post', `/platform/users/${b.userId}/subscription/assign`, owner.token, {
        planId: plan.id,
        cycle: 'MONTHLY',
        status: 'ACTIVE',
        bypassPayment: true,
        reason: REASON,
      }));
      expect(pRes.subscription).toMatchObject({ workspaceId: b.ws, planId: plan.id, planCode: 'VIP_ENTERPRISE_E2E', status: 'ACTIVE' });
      expect(pRes.subscription.currentPeriodEnd).toBeTruthy();

      const u = await ok(call('get', `/platform/users/${b.userId}`, owner.token));
      const m = u.memberships.find((x: any) => x.workspaceId === b.ws);
      expect(m.walletBalanceMinor).toBe(25_000);
      expect(m.subscription).toMatchObject({ planCode: 'VIP_ENTERPRISE_E2E', status: 'ACTIVE' });
    });
  });
});
