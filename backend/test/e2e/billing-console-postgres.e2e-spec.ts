/**
 * Super Admin Billing Console (Master Prompt 02 §18–21) on a REAL PostgreSQL database whose name ends in _test.
 * Metrics must come from authoritative records with their stated definitions; administrative grants go through the
 * composition engine and never create payments, invoices or revenue.
 */
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import type { BillingConsoleService } from '../../src/modules/saas/platform/billing-console.service';
import type { BillingService } from '../../src/modules/saas/billing/billing.service';
import type { ModularPortalService } from '../../src/modules/saas/modular/modular-portal.service';
import type { BillingAnalyticsService } from '../../src/modules/saas/modular/billing-analytics.service';
import type { WalletKind, WalletsService } from '../../src/modules/saas/core/wallets.service';
import type { SubscriptionsService } from '../../src/modules/saas/core/subscriptions.service';
import type { PlatformSettingsService } from '../../src/modules/saas/core/platform-settings.service';

function testUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const m = fs
    .readFileSync(path.join(__dirname, '../../.env'), 'utf8')
    .match(/^DATABASE_URL="?([^"\n]+)/m);
  return (m?.[1] || '').replace('task_management_dev', 'task_management_commerce_test');
}
const URL_ = testUrl();
if (!/_test(\?|$)/.test(URL_)) throw new Error('Refusing to run against a non-test database.');

const prisma = new PrismaClient({ datasources: { db: { url: URL_ } } });
const server = http.createServer((_req, res) =>
  res
    .writeHead(200, { 'content-type': 'application/json' })
    .end('{"id":"m","messages":[{"id":"m"}]}'),
);
const REASON = 'Automated test reason';

jest.setTimeout(180_000);

describe('Billing Console (PostgreSQL)', () => {
  let app: INestApplication;
  let console_: BillingConsoleService;
  let billing: BillingService;
  let portal: ModularPortalService;
  let analytics: BillingAnalyticsService;
  let wallets: WalletsService;
  let subs: SubscriptionsService;
  let settings: PlatformSettingsService;
  let adminUser = '';
  let n = 0;
  const uniq = () => `${Date.now().toString(36)}${(n++).toString(36)}`;
  const actor = () => ({ userId: adminUser, label: 'Console test' });

  const customer = async () => {
    const id = uniq();
    const u = await prisma.user.create({
      data: { email: `bc-${id}@example.com`, displayName: `BC ${id}` },
    });
    const ws = await prisma.workspace.create({
      data: {
        name: `BC ${id}`,
        slug: `bc-${id}`,
        ownerId: u.id,
        createdBy: u.id,
        type: 'BUSINESS',
      },
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { key: 'OWNER', scope: 'WORKSPACE', workspaceId: null },
    });
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: ws.id,
        userId: u.id,
        roleId: role.id,
        status: 'ACTIVE',
        memberType: 'OWNER',
      },
    });
    await subs.ensure(ws.id);
    return { ws: ws.id, user: u.id };
  };
  const credit = (ws: string, amountMinor: number, kind: WalletKind = 'CASH') =>
    wallets.credit(ws, {
      kind,
      amountMinor,
      category: kind === 'PROMO' ? 'PROMOTION' : 'RECHARGE',
      reason: 'test',
      reference: uniq(),
    });
  const buy = { cycle: 'MONTHLY' as const, modules: [{ code: 'INVENTORY_MASTER', seats: 1 }] };

  beforeAll(async () => {
    const tables = await prisma.$queryRaw<
      Array<{ t: string }>
    >`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((x) => `"${x.t}"`).join(',')} CASCADE`);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: URL_,
      REDIS_HOST: '127.0.0.1',
      REDIS_PORT: '1',
      INTELLIX_API_URL: url,
      INTELLIX_ACCESS_TOKEN: 'x',
      EMAIL_API_URL: url,
      EMAIL_API_KEY: 'x',
      DEFAULT_TEST_OTP: '',
      ADMIN_PHONE_NUMBER: '',
      RAZORPAY_KEY_ID: '',
      RAZORPAY_KEY_SECRET: '',
      STRIPE_SECRET_KEY: '',
      PLATFORM_ADMIN_ALLOWED_IPS: '',
    });
    const { AppModule } = await import('../../src/app.module');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    await app.init();
    console_ = app.get(
      (await import('../../src/modules/saas/platform/billing-console.service'))
        .BillingConsoleService,
    );
    billing = app.get(
      (await import('../../src/modules/saas/billing/billing.service')).BillingService,
    );
    portal = app.get(
      (await import('../../src/modules/saas/modular/modular-portal.service')).ModularPortalService,
    );
    analytics = app.get(
      (await import('../../src/modules/saas/modular/billing-analytics.service'))
        .BillingAnalyticsService,
    );
    wallets = app.get((await import('../../src/modules/saas/core/wallets.service')).WalletsService);
    subs = app.get(
      (await import('../../src/modules/saas/core/subscriptions.service')).SubscriptionsService,
    );
    settings = app.get(
      (await import('../../src/modules/saas/core/platform-settings.service'))
        .PlatformSettingsService,
    );
    const setting = (key: string, value: string) =>
      prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    await setting('saas.migratedAt', '2000-01-01T00:00:00.000Z');
    const keys = JSON.parse(
      (await prisma.billingModule.findUniqueOrThrow({ where: { code: 'TASK_MANAGEMENT' } }))
        .entitlementKeys,
    ) as string[];
    await prisma.subscriptionPlan.create({
      data: {
        code: 'BASIC',
        name: 'Basic',
        status: 'PUBLISHED',
        monthlyMinor: 0,
        includedSeats: 5,
        entitlements: { create: keys.map((key) => ({ key, enabled: true })) },
      },
    });
    await prisma.subscriptionPlan.create({
      data: {
        code: 'PRO_DRAFT',
        name: 'Pro (draft)',
        status: 'DRAFT',
        monthlyMinor: 50_000,
        includedSeats: 10,
        entitlements: { create: keys.map((key) => ({ key, enabled: true })) },
      },
    });
    await setting('saas.defaultPlanCode', '"BASIC"');
    await prisma.billingModule.update({
      where: { code: 'INVENTORY_MASTER' },
      data: {
        status: 'PUBLISHED',
        baseMonthlyMinor: 30_000,
        seatMonthlyMinor: 0,
        priceConfigured: true,
      },
    });
    adminUser = (
      await prisma.user.create({
        data: { email: `admin-${uniq()}@example.com`, displayName: 'Platform admin' },
      })
    ).id;
    settings.invalidate();
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((r) => server.close(() => r()));
    await prisma.$disconnect();
  });

  it('counts wallet-paid purchases as collected and never counts wallet top-ups or complimentary grants', async () => {
    const a = await customer();
    // A verified wallet top-up of 50,000 (a liability, not revenue)
    const topUp = await billing.quoteWallet(a.ws, 50_000);
    await billing.recordOffline(actor(), a.ws, topUp, `UTR-${uniq()}`, REASON);
    // A module bought from that wallet: 30,000 of collected money for a product
    await portal.checkout(a.user, a.ws, { ...buy, provider: 'WALLET' });
    // A complimentary plan granted by an admin: no money
    const b = await customer();
    await console_.setEngine(actor(), b.ws, 'UNIFIED', REASON);
    await console_.applyIntent(
      actor(),
      b.ws,
      {
        intent: 'CHANGE_BASE_PLAN',
        planCode: 'PRO_DRAFT',
        status: 'COMPLIMENTARY',
        reason: REASON,
      },
      uniq(),
    );

    const o = await console_.overview();
    expect(o.metrics.collectedLast30Days.value.total).toEqual({ INR: 30_000 });
    expect(o.metrics.collectedLast30Days.value.byProduct).toEqual({ MODULAR: { INR: 30_000 } });
    expect(o.metrics.walletLiabilities.value.balances.CASH).toEqual({ INR: 20_000 });
    expect(o.metrics.complimentary.value.subscriptions).toBeGreaterThanOrEqual(1);
    for (const m of Object.values(o.metrics)) expect(m.definition.length).toBeGreaterThan(20);
    // The revenue analytics (Revenue page) follow the same rule
    const rev = await analytics.overview();
    const inr = rev.revenue.series.find((x) => x.currency === 'INR');
    expect(inr?.values.reduce((x, y) => x + y, 0)).toBe(30_000);
  });

  it('a direct grant (draft plan, complimentary) creates no payment, invoice or revenue and is audited', async () => {
    const c = await customer();
    await console_.setEngine(actor(), c.ws, 'UNIFIED', REASON);
    const key = uniq();
    const r1 = await console_.applyIntent(
      actor(),
      c.ws,
      {
        intent: 'CHANGE_BASE_PLAN',
        planCode: 'PRO_DRAFT',
        status: 'COMPLIMENTARY',
        reason: REASON,
      },
      key,
    );
    const r2 = await console_.applyIntent(
      actor(),
      c.ws,
      {
        intent: 'CHANGE_BASE_PLAN',
        planCode: 'PRO_DRAFT',
        status: 'COMPLIMENTARY',
        reason: REASON,
      },
      key,
    );
    expect(r2.status).toBe('REPLAYED');
    expect(r2.mutationId).toBe(r1.mutationId);
    await console_.applyIntent(
      actor(),
      c.ws,
      {
        intent: 'GRANT_MODULE',
        moduleCode: 'INVENTORY_MASTER',
        seats: 2,
        endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        reason: REASON,
      },
      uniq(),
    );
    expect(await prisma.payment.count({ where: { workspaceId: c.ws } })).toBe(0);
    expect(await prisma.workspaceInvoice.count({ where: { workspaceId: c.ws } })).toBe(0);
    const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
      where: { workspaceId: c.ws },
    });
    expect(sub).toMatchObject({ planCode: 'PRO_DRAFT', status: 'COMPLIMENTARY' });
    const audit = await prisma.platformAuditLog.findMany({
      where: { workspaceId: c.ws, action: { startsWith: 'billing.intent.' } },
    });
    expect(audit.length).toBe(3); // a replayed intent is still recorded as an administrative action
    expect(audit.every((x) => x.reason === REASON)).toBe(true);
    await expect(
      console_.applyIntent(
        actor(),
        c.ws,
        { intent: 'GRANT_MODULE', moduleCode: 'HRMS', reason: REASON },
        '',
      ),
    ).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_KEY_REQUIRED' } });
  });

  it('shows one workspace: base plan, module sources, wallet buckets and holds, pending orders and history', async () => {
    const c = await customer();
    await console_.setEngine(actor(), c.ws, 'UNIFIED', REASON);
    await credit(c.ws, 12_000);
    await credit(c.ws, 5_000, 'PROMO');
    await prisma.paymentMethodConfig.create({ data: { type: 'UPI', label: 'UPI', details: '{}' } });
    await portal.checkout(c.user, c.ws, { ...buy, provider: 'MANUAL', useWallet: true });
    await console_.applyIntent(
      actor(),
      c.ws,
      { intent: 'GRANT_MODULE', moduleCode: 'HRMS', seats: 1, endsAt: null, reason: REASON },
      uniq(),
    );
    const v = await console_.workspaceCommerce(c.ws);
    expect(v.subscription).toMatchObject({ engine: 'UNIFIED', planCode: 'BASIC' });
    expect(v.modules.map((m) => `${m.code}:${m.source}:${m.anchor}`)).toEqual([
      'HRMS:COMPLIMENTARY_GRANT:OWN',
    ]);
    expect(v.wallet.holds).toHaveLength(1);
    expect(v.wallet).toMatchObject({
      availableForPurchasesMinor: 0,
      availableForUsageMinor: 5_000,
    });
    expect(v.pendingOrders[0]).toMatchObject({
      walletMinor: 12_000,
      amountMinor: 18_000,
      status: 'PENDING',
    });
    expect(v.history.map((h) => h.action)).toEqual(
      expect.arrayContaining(['ENGINE_SWITCHED', 'ADDED']),
    );
  });

  it('switches a workspace only after parity, and rolls it back', async () => {
    const c = await customer();
    const s = await console_.setEngine(actor(), c.ws, 'UNIFIED', REASON);
    expect(s.changed).toBe(1);
    const r = await console_.setEngine(actor(), c.ws, 'LEGACY', REASON);
    expect(r.changed).toBe(1);
    expect(
      (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: c.ws } }))
        .entitlementEngine,
    ).toBe('LEGACY');
    // Inconsistent legacy state (modular mode, plan terms, no modules): the engines disagree, so no switch
    const d = await customer();
    await prisma.workspaceSubscription.update({
      where: { workspaceId: d.ws },
      data: { billingMode: 'MODULAR' },
    });
    await expect(console_.setEngine(actor(), d.ws, 'UNIFIED', REASON)).rejects.toMatchObject({
      response: { code: 'SWITCH_BLOCKED' },
    });
  });

  it('runs reconciliation and lists runs with their exceptions', async () => {
    const v = await console_.validate(actor(), REASON);
    const runs = await console_.migrationRuns();
    expect(runs[0].id).toBe(v.runId);
    const detail = await console_.runExceptions(v.runId);
    expect(detail.run.job).toBe('VALIDATE');
    expect(Array.isArray(await console_.walletReconciliation())).toBe(true);
  });
});
