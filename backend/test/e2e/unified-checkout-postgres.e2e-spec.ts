/**
 * Unified checkout (Master Prompt 02): wallet-only and split payments, reservations, late gateway success, manual
 * verification, coupons, zero-value rules and races — on a REAL PostgreSQL database whose name ends in _test.
 * Payment providers are synthetic: the Razorpay adapter's configuration check and checkout creation are stubbed,
 * so no network call is made and no real money moves.
 */
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import type { BillingService } from '../../src/modules/saas/billing/billing.service';
import type { ModularPortalService } from '../../src/modules/saas/modular/modular-portal.service';
import type { ModularBillingService } from '../../src/modules/saas/modular/modular-billing.service';
import type { ManualPaymentsService } from '../../src/modules/saas/modular/manual-payments.service';
import type { CommerceMigrationService } from '../../src/modules/saas/commerce/commerce-migration.service';
import type { SubscriptionCompositionService } from '../../src/modules/saas/commerce/subscription-composition.service';
import type { CentralWalletService } from '../../src/modules/saas/core/central-wallet.service';
import type { WalletLedgerEngine } from '../../src/modules/saas/core/wallet-ledger.engine';
import type { WalletKind, WalletsService } from '../../src/modules/saas/core/wallets.service';
import type { SubscriptionsService } from '../../src/modules/saas/core/subscriptions.service';
import type { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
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
const ADMIN = { userId: null, label: 'Test reviewer' };
const REASON = 'Automated test reason';

jest.setTimeout(180_000);

describe('Unified checkout (PostgreSQL)', () => {
  let app: INestApplication;
  let billing: BillingService;
  let portal: ModularPortalService;
  let modularBilling: ModularBillingService;
  let manual: ManualPaymentsService;
  let migration: CommerceMigrationService;
  let composition: SubscriptionCompositionService;
  let central: CentralWalletService;
  let ledger: WalletLedgerEngine;
  let wallets: WalletsService;
  let subs: SubscriptionsService;
  let ents: EntitlementsService;
  let settings: PlatformSettingsService;
  let methodId = '';
  let n = 0;
  const gatewayOrders: string[] = [];

  const uniq = () => `${Date.now().toString(36)}${(n++).toString(36)}`;
  const owner = async () => {
    const id = uniq();
    return prisma.user.create({ data: { email: `co-${id}@example.com`, displayName: `CO ${id}` } });
  };
  const workspace = async (ownerId: string) => {
    const id = uniq();
    const ws = await prisma.workspace.create({
      data: { name: `CO ${id}`, slug: `co-${id}`, ownerId, createdBy: ownerId, type: 'BUSINESS' },
    });
    const role = await prisma.role.findFirstOrThrow({
      where: { key: 'OWNER', scope: 'WORKSPACE', workspaceId: null },
    });
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: ws.id,
        userId: ownerId,
        roleId: role.id,
        status: 'ACTIVE',
        memberType: 'OWNER',
      },
    });
    await subs.ensure(ws.id);
    return ws.id;
  };
  /** A business workspace on the unified engine, with its owner. */
  const customer = async () => {
    const u = await owner();
    const ws = await workspace(u.id);
    await migration.backfill();
    await migration.switch({ workspaceIds: [ws] });
    return { ws, user: u.id };
  };
  const credit = (ws: string, amountMinor: number, kind: WalletKind = 'CASH') =>
    wallets.credit(ws, {
      kind,
      amountMinor,
      category: kind === 'PROMO' ? 'PROMOTION' : 'RECHARGE',
      reason: 'test',
      reference: uniq(),
    });
  const cash = async (ws: string) =>
    (
      await prisma.wallet.findUnique({
        where: { workspaceId_kind: { workspaceId: ws, kind: 'CASH' } },
      })
    )?.balanceMinor ?? 0;
  const items = (ws: string) =>
    prisma.subscriptionItem.findMany({
      where: { workspaceId: ws, status: 'ACTIVE' },
      orderBy: { moduleCode: 'asc' },
    });
  const buy = (code = 'INVENTORY_MASTER') => ({
    cycle: 'MONTHLY' as const,
    modules: [{ code, seats: 1 }],
  });
  const paidEvent = (orderId: string, amountMinor: number, currency = 'INR') => ({
    eventId: `evt_${uniq()}`,
    type: 'payment.captured',
    kind: 'PAID' as const,
    providerOrderId: orderId,
    providerPaymentId: `pay_${uniq()}`,
    amountMinor,
    currency,
  });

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
    billing = app.get(
      (await import('../../src/modules/saas/billing/billing.service')).BillingService,
    );
    portal = app.get(
      (await import('../../src/modules/saas/modular/modular-portal.service')).ModularPortalService,
    );
    modularBilling = app.get(
      (await import('../../src/modules/saas/modular/modular-billing.service'))
        .ModularBillingService,
    );
    manual = app.get(
      (await import('../../src/modules/saas/modular/manual-payments.service'))
        .ManualPaymentsService,
    );
    migration = app.get(
      (await import('../../src/modules/saas/commerce/commerce-migration.service'))
        .CommerceMigrationService,
    );
    composition = app.get(
      (await import('../../src/modules/saas/commerce/subscription-composition.service'))
        .SubscriptionCompositionService,
    );
    central = app.get(
      (await import('../../src/modules/saas/core/central-wallet.service')).CentralWalletService,
    );
    ledger = app.get(
      (await import('../../src/modules/saas/core/wallet-ledger.engine')).WalletLedgerEngine,
    );
    wallets = app.get((await import('../../src/modules/saas/core/wallets.service')).WalletsService);
    subs = app.get(
      (await import('../../src/modules/saas/core/subscriptions.service')).SubscriptionsService,
    );
    ents = app.get(
      (await import('../../src/modules/saas/core/entitlements.service')).EntitlementsService,
    );
    settings = app.get(
      (await import('../../src/modules/saas/core/platform-settings.service'))
        .PlatformSettingsService,
    );

    // Synthetic gateway: configured, creates an order id without any network call
    const { RazorpayGateway } = await import('../../src/modules/saas/billing/gateways');
    const rzp = app.get(RazorpayGateway);
    jest.spyOn(rzp, 'isConfigured').mockReturnValue(true);
    jest.spyOn(rzp, 'createCheckout').mockImplementation(async () => {
      const providerOrderId = `order_${uniq()}`;
      gatewayOrders.push(providerOrderId);
      return { providerOrderId, checkoutUrl: 'https://payments.example.invalid/checkout' };
    });

    const setting = (key: string, value: string) =>
      prisma.systemSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    await setting('saas.migratedAt', '2000-01-01T00:00:00.000Z');
    await setting('billing.provider', '"RAZORPAY"');
    settings.invalidate();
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
        code: 'PRO',
        name: 'Pro',
        status: 'PUBLISHED',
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
    await prisma.billingModule.update({
      where: { code: 'HRMS' },
      data: {
        status: 'PUBLISHED',
        baseMonthlyMinor: 20_000,
        seatMonthlyMinor: 0,
        priceConfigured: true,
      },
    });
    methodId = (
      await prisma.paymentMethodConfig.create({
        data: {
          type: 'UPI',
          label: 'UPI',
          details: JSON.stringify({ upiId: 'test@upi', payeeName: 'Test' }),
        },
      })
    ).id;
    settings.invalidate();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app?.close();
    await new Promise<void>((r) => server.close(() => r()));
    await prisma.$disconnect();
  });

  // ------------------------------------------------------------------ Wallet only

  describe('wallet-only payment', () => {
    it('buys a module entirely from cash in one transaction: debit, grant, invoice and receipt together', async () => {
      const { ws, user } = await customer();
      await credit(ws, 50_000);
      const q = await portal.quote(user, ws, { ...buy(), useWallet: true });
      expect(q.checkout.wallet).toMatchObject({
        contributionMinor: 30_000,
        payableMinor: 0,
        category: 'MODULE',
      });
      const r = await portal.checkout(user, ws, {
        ...buy(),
        provider: 'WALLET',
        expectedTotalMinor: q.totalMinor,
        expectedSubscriptionVersion: q.checkout.subscriptionVersion,
      });
      expect(r).toMatchObject({
        provider: 'WALLET',
        status: 'SUCCEEDED',
        amountMinor: 0,
        walletMinor: 30_000,
        fulfillmentStatus: 'FULFILLED',
      });
      expect(await cash(ws)).toBe(20_000);
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['INVENTORY_MASTER']);
      const inv = await prisma.workspaceInvoice.findFirstOrThrow({
        where: { paymentId: r.paymentId },
      });
      expect(inv).toMatchObject({ status: 'PAID', amountCents: 30_000 });
      expect(
        await prisma.paymentReceipt.findUniqueOrThrow({ where: { paymentId: r.paymentId } }),
      ).toMatchObject({ amountMinor: 30_000, method: 'WALLET' });
      const debit = await prisma.walletTransaction.findFirstOrThrow({
        where: { workspaceId: ws, direction: 'DEBIT' },
      });
      expect(debit).toMatchObject({
        spendCategory: 'MODULE',
        relatedType: 'payment',
        relatedId: r.paymentId,
        operationType: 'ORDER_PAYMENT',
      });
      expect(await ledger.reconcile(ws)).toEqual([]);
    });

    it('an interruption during fulfilment takes no money and grants nothing', async () => {
      const { ws, user } = await customer();
      await credit(ws, 50_000);
      const spy = jest
        .spyOn(
          app.get(
            (await import('../../src/modules/saas/core/subscriptions.service'))
              .SubscriptionsService,
          ),
          'change',
        )
        .mockRejectedValueOnce(new Error('simulated crash during fulfilment'));
      await expect(portal.checkout(user, ws, { ...buy(), provider: 'WALLET' })).rejects.toThrow(
        'simulated crash',
      );
      spy.mockRestore();
      expect(await cash(ws)).toBe(50_000);
      expect(await prisma.payment.count({ where: { workspaceId: ws } })).toBe(0);
      expect(await items(ws)).toEqual([]);
    });

    it('restricted promotional credit never pays for a module', async () => {
      const { ws, user } = await customer();
      await credit(ws, 100_000, 'PROMO');
      const q = await portal.quote(user, ws, { ...buy(), useWallet: true });
      expect(q.checkout.wallet).toMatchObject({
        eligibleMinor: 0,
        contributionMinor: 0,
        payableMinor: 30_000,
      });
      await expect(
        portal.checkout(user, ws, { ...buy(), provider: 'WALLET' }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_INSUFFICIENT' } });
    });

    it('two wallet purchases racing for the same cash: one succeeds, nothing is spent twice', async () => {
      const { ws, user } = await customer();
      await credit(ws, 40_000);
      const r = await Promise.allSettled([
        portal.checkout(user, ws, { ...buy('INVENTORY_MASTER'), provider: 'WALLET' }),
        portal.checkout(user, ws, { ...buy('HRMS'), provider: 'WALLET' }),
      ]);
      // Each was priced against the full balance; only one can be paid
      expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      const failed = r.find((x) => x.status === 'rejected') as PromiseRejectedResult;
      expect(['WALLET_BALANCE_CHANGED', 'WALLET_INSUFFICIENT']).toContain(
        failed.reason.response.code,
      );
      expect(await items(ws)).toHaveLength(1);
      expect(await cash(ws)).toBeGreaterThanOrEqual(0);
      expect(await ledger.reconcile(ws)).toEqual([]);
    });

    it('a retried wallet checkout with one idempotency key pays once', async () => {
      const { ws, user } = await customer();
      await credit(ws, 100_000);
      const key = uniq();
      const r = await Promise.allSettled(
        Array.from({ length: 3 }, () =>
          portal.checkout(user, ws, { ...buy(), provider: 'WALLET' }, key),
        ),
      );
      const ok = r.filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<{
        paymentId: string;
      }>[];
      expect(new Set(ok.map((x) => x.value.paymentId)).size).toBe(1);
      expect(await prisma.payment.count({ where: { workspaceId: ws } })).toBe(1);
      expect(await cash(ws)).toBe(70_000);
    });

    it('a wallet recharge can never be paid from the wallet', async () => {
      const { ws } = await customer();
      await credit(ws, 10_000);
      const intent = await billing.quoteWallet(ws, 5_000);
      await expect(
        billing.payFromWallet(
          null as unknown as string,
          ws,
          { ...intent, walletPayMinor: 5_000 },
          null,
        ),
      ).rejects.toMatchObject({ response: { code: 'WALLET_CANNOT_PAY_TOPUP' } });
    });
  });

  // ------------------------------------------------------------------ Split payments

  describe('split payment (wallet + gateway / manual)', () => {
    it('reserves the wallet part, charges the gateway only the rest, and settles both on the verified webhook', async () => {
      const { ws, user } = await customer();
      await credit(ws, 12_000);
      const r = await portal.checkout(user, ws, { ...buy(), provider: 'ONLINE', useWallet: true });
      expect(r).toMatchObject({
        status: 'PENDING',
        amountMinor: 18_000,
        walletMinor: 12_000,
        totalMinor: 30_000,
      });
      const hold = await prisma.walletHold.findUniqueOrThrow({
        where: { reference: `order:${r.paymentId}` },
      });
      expect(hold).toMatchObject({ status: 'HELD', amountMinor: 12_000, scope: 'ORDER' });
      expect(await ledger.available(ws, 'MODULE')).toBe(0);
      // A front-end "success" changes nothing; only the verified provider event does
      expect(await items(ws)).toEqual([]);
      const p = await prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } });
      // A substituted amount is refused
      expect(
        (await billing.ingest('RAZORPAY', paidEvent(p.providerOrderId as string, 30_000))).status,
      ).toBe('IGNORED');
      const ev = paidEvent(p.providerOrderId as string, 18_000);
      const results = await Promise.allSettled([
        billing.ingest('RAZORPAY', ev),
        billing.ingest('RAZORPAY', ev),
        billing.ingest('RAZORPAY', ev),
      ]);
      expect(results.some((x) => x.status === 'fulfilled')).toBe(true);
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } })).toMatchObject({
        status: 'SUCCEEDED',
        fulfillmentStatus: 'FULFILLED',
      });
      expect(
        await prisma.walletHold.findUniqueOrThrow({ where: { reference: `order:${r.paymentId}` } }),
      ).toMatchObject({ status: 'COMMITTED', committedMinor: 12_000 });
      expect(await cash(ws)).toBe(0);
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['INVENTORY_MASTER']);
      expect(
        await prisma.workspaceInvoice.count({ where: { paymentId: r.paymentId, status: 'PAID' } }),
      ).toBe(1);
      expect(
        await prisma.paymentReceipt.findUniqueOrThrow({ where: { paymentId: r.paymentId } }),
      ).toMatchObject({ amountMinor: 30_000, method: 'RAZORPAY+WALLET' });
      expect(await ledger.reconcile(ws)).toEqual([]);
    });

    it('a failed gateway payment releases the reservation', async () => {
      const { ws, user } = await customer();
      await credit(ws, 12_000);
      const r = await portal.checkout(user, ws, { ...buy(), provider: 'ONLINE', useWallet: true });
      const p = await prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } });
      await billing.ingest('RAZORPAY', {
        eventId: `evt_${uniq()}`,
        type: 'payment.failed',
        kind: 'FAILED',
        providerOrderId: p.providerOrderId as string,
      });
      expect(
        (await prisma.walletHold.findUniqueOrThrow({ where: { reference: `order:${p.id}` } }))
          .status,
      ).toBe('RELEASED');
      expect(await ledger.available(ws, 'MODULE')).toBe(12_000);
    });

    it('late gateway success after the reservation lapsed: pays from the wallet if the money is still there', async () => {
      const { ws, user } = await customer();
      await credit(ws, 12_000);
      const r = await portal.checkout(user, ws, { ...buy(), provider: 'ONLINE', useWallet: true });
      await prisma.walletHold.update({
        where: { reference: `order:${r.paymentId}` },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await central.expireHolds();
      const p = await prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } });
      await billing.ingest('RAZORPAY', paidEvent(p.providerOrderId as string, 18_000));
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({
        fulfillmentStatus: 'FULFILLED',
      });
      expect(await cash(ws)).toBe(0);
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['INVENTORY_MASTER']);
    });

    it('late gateway success after the reservation lapsed and the money was spent: nothing is granted, the order needs reconciliation', async () => {
      const { ws, user } = await customer();
      await credit(ws, 12_000);
      const r = await portal.checkout(user, ws, { ...buy(), provider: 'ONLINE', useWallet: true });
      await prisma.walletHold.update({
        where: { reference: `order:${r.paymentId}` },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await central.expireHolds();
      await ledger.spend({
        walletWorkspaceId: ws,
        amountMinor: 10_000,
        category: 'MODULE',
        idempotencyKey: uniq(),
        reason: 'spent elsewhere',
      });
      const p = await prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } });
      await billing.ingest('RAZORPAY', paidEvent(p.providerOrderId as string, 18_000));
      const after = await prisma.payment.findUniqueOrThrow({ where: { id: p.id } });
      expect(after).toMatchObject({
        status: 'SUCCEEDED',
        fulfillmentStatus: 'RECONCILIATION_REQUIRED',
        failureCode: 'WALLET_SHORTFALL',
        fulfilledAt: null,
      });
      expect(await items(ws)).toEqual([]);
      expect(await cash(ws)).toBe(2_000); // never below zero, nothing taken
      const v = await migration.validate({ workspaceIds: [ws] });
      expect(v.exceptions.map((e) => e.kind)).toContain('UNFULFILLED_PAYMENT');
      // It is on the reconciliation queue; a retry while the wallet is still short changes nothing
      expect((await billing.reconciliationQueue()).map((o) => o.id)).toContain(p.id);
      await expect(billing.retryFulfilment(ADMIN, p.id, REASON)).rejects.toMatchObject({
        response: { code: 'WALLET_STILL_SHORT' },
      });
      expect(await items(ws)).toEqual([]);
      // Recovery: the customer tops up, support retries, the order fulfils exactly once
      await credit(ws, 10_000);
      await Promise.allSettled([
        billing.retryFulfilment(ADMIN, p.id, REASON),
        billing.retryFulfilment(ADMIN, p.id, REASON),
      ]);
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({
        fulfillmentStatus: 'FULFILLED',
      });
      expect(await prisma.workspaceInvoice.count({ where: { paymentId: p.id } })).toBe(1);
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['INVENTORY_MASTER']);
      expect(await cash(ws)).toBe(0);
    });

    it('manual (UPI) split: only the rest is due, review approves it, an expired order gives the reservation back', async () => {
      const { ws, user } = await customer();
      await credit(ws, 12_000);
      const r = await portal.checkout(user, ws, { ...buy(), provider: 'MANUAL', useWallet: true });
      expect(r).toMatchObject({ amountMinor: 18_000, walletMinor: 12_000 });
      await expect(
        manual.submit(user, ws, r.paymentId, {
          methodId,
          reference: 'UTR0000001',
          amountMinor: 30_000,
          paidAt: new Date().toISOString(),
        }),
      ).rejects.toMatchObject({ response: { code: 'AMOUNT_MISMATCH' } });
      const sub = await manual.submit(user, ws, r.paymentId, {
        methodId,
        reference: `UTR${uniq()}`,
        amountMinor: 18_000,
        paidAt: new Date().toISOString(),
      });
      // Two reviewers at once: one approval fulfils
      await Promise.allSettled([
        manual.approve(ADMIN, sub.id, REASON),
        manual.approve(ADMIN, sub.id, REASON),
      ]);
      expect(await prisma.payment.findUniqueOrThrow({ where: { id: r.paymentId } })).toMatchObject({
        status: 'SUCCEEDED',
        fulfillmentStatus: 'FULFILLED',
      });
      expect(await cash(ws)).toBe(0);
      expect(await prisma.workspaceInvoice.count({ where: { paymentId: r.paymentId } })).toBe(1);

      const second = await customer();
      await credit(second.ws, 12_000);
      const o = await portal.checkout(second.user, second.ws, {
        ...buy(),
        provider: 'MANUAL',
        useWallet: true,
      });
      await prisma.payment.update({
        where: { id: o.paymentId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect(await modularBilling.expireOrders()).toBeGreaterThanOrEqual(1);
      expect(
        (
          await prisma.walletHold.findUniqueOrThrow({
            where: { reference: `order:${o.paymentId}` },
          })
        ).status,
      ).toBe('RELEASED');
      expect(await ledger.available(second.ws, 'MODULE')).toBe(12_000);
    });

    it('a cancelled order gives its reservation back', async () => {
      const { ws, user } = await customer();
      await credit(ws, 5_000);
      const o = await portal.checkout(user, ws, { ...buy(), provider: 'MANUAL', useWallet: true });
      await portal.cancelOrder(user, ws, o.paymentId);
      expect(
        (
          await prisma.walletHold.findUniqueOrThrow({
            where: { reference: `order:${o.paymentId}` },
          })
        ).status,
      ).toBe('RELEASED');
    });

    it('a usage hold racing an order reservation for the same cash never over-reserves', async () => {
      const { ws, user } = await customer();
      await credit(ws, 20_000);
      const quote = {
        kind: 'CHARGEABLE' as const,
        meterKey: 'whatsapp_messages',
        quantity: 1,
        unitPriceMinor: 15_000,
        unitSize: 1,
        amountMinor: 15_000,
        currency: 'INR',
        priceVersion: 't',
      };
      const [order, usage] = await Promise.allSettled([
        portal.checkout(user, ws, { ...buy(), provider: 'MANUAL', useWallet: true }),
        central.reserve(ws, {
          reference: uniq(),
          quote,
          scope: 'NOTIFICATION',
          expiresAt: new Date(Date.now() + 3600_000),
        }),
      ]);
      const held = await prisma.walletHold.aggregate({
        where: { workspaceId: ws, status: 'HELD' },
        _sum: { amountMinor: true },
      });
      expect(held._sum.amountMinor || 0).toBeLessThanOrEqual(20_000);
      expect(order.status === 'fulfilled' || usage.status === 'fulfilled').toBe(true);
    });
  });

  // ------------------------------------------------------------------ Quotes, zero value, coupons

  describe('quotes, zero value and coupons', () => {
    it('refuses a stale quote instead of charging a different price', async () => {
      const { ws, user } = await customer();
      const q = await portal.quote(user, ws, buy());
      await expect(
        portal.checkout(user, ws, {
          ...buy(),
          provider: 'MANUAL',
          expectedTotalMinor: q.totalMinor - 1,
        }),
      ).rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
      await composition.apply(
        {
          workspaceId: ws,
          idempotencyKey: uniq(),
          by: { source: 'PLATFORM_ADMIN', reason: REASON },
        },
        { intent: 'GRANT_MODULE', moduleCode: 'HRMS', seats: 1, endsAt: null },
      );
      await expect(
        portal.checkout(user, ws, {
          ...buy(),
          provider: 'MANUAL',
          expectedSubscriptionVersion: q.checkout.subscriptionVersion,
        }),
      ).rejects.toMatchObject({ response: { code: 'QUOTE_CHANGED' } });
    });

    it('a 100% module coupon fulfils at zero; an unpriced module can never be had for zero', async () => {
      const { ws, user } = await customer();
      await prisma.coupon.create({
        data: {
          code: 'FREEINV',
          type: 'PERCENT',
          value: 100,
          moduleCodes: JSON.stringify(['INVENTORY_MASTER']),
          perCustomerLimit: 1,
        },
      });
      const r = await portal.checkout(user, ws, {
        ...buy(),
        coupon: 'FREEINV',
        provider: 'MANUAL',
      });
      expect(r).toMatchObject({ amountMinor: 0, status: 'SUCCEEDED' });
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['INVENTORY_MASTER']);
      // RECORDS_CORE is seeded at 0 but nobody priced it: not purchasable at all
      await expect(
        portal.checkout(user, ws, { ...buy('RECORDS_CORE'), provider: 'MANUAL' }),
      ).rejects.toBeTruthy();
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['INVENTORY_MASTER']);
    });

    it('a single-use coupon used by three concurrent checkouts is granted once', async () => {
      await prisma.coupon.create({
        data: {
          code: 'ONCE50',
          type: 'PERCENT',
          value: 50,
          maxRedemptions: 1,
          perCustomerLimit: 5,
        },
      });
      const buyers = await Promise.all([customer(), customer(), customer()]);
      const r = await Promise.allSettled(
        buyers.map((b) =>
          portal.checkout(b.user, b.ws, { ...buy(), coupon: 'ONCE50', provider: 'MANUAL' }),
        ),
      );
      expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      for (const x of r.filter((y) => y.status === 'rejected') as PromiseRejectedResult[])
        expect(x.reason.response.code).toBe('COUPON_EXHAUSTED');
      // Cancelling the open order frees the coupon again
      const winner = r.findIndex((x) => x.status === 'fulfilled');
      const order = (r[winner] as PromiseFulfilledResult<{ paymentId: string }>).value;
      await portal.cancelOrder(buyers[winner].user, buyers[winner].ws, order.paymentId);
      const other = buyers[(winner + 1) % 3];
      await expect(
        portal.checkout(other.user, other.ws, { ...buy(), coupon: 'ONCE50', provider: 'MANUAL' }),
      ).resolves.toBeTruthy();
    });
  });

  // ------------------------------------------------------------------ Plans and renewals

  describe('plans, complimentary and renewals', () => {
    it('buys a new base plan from the wallet and a module on top keeps it', async () => {
      const { ws, user } = await customer();
      await credit(ws, 100_000);
      const plan = await prisma.subscriptionPlan.findUniqueOrThrow({ where: { code: 'PRO' } });
      const pp = app.get(
        (await import('../../src/modules/saas/customer/portal.service')).PortalService,
      );
      const r = await pp.checkout(user, ws, {
        planId: plan.id,
        cycle: 'MONTHLY',
        provider: 'WALLET',
      });
      expect(r).toMatchObject({ provider: 'WALLET', status: 'SUCCEEDED' });
      expect(
        (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: ws } }))
          .planCode,
      ).toBe('PRO');
      await portal.checkout(user, ws, { ...buy(), provider: 'WALLET' });
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      expect(sub).toMatchObject({ planCode: 'PRO' });
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['INVENTORY_MASTER']);
      const modulePaid = (
        await prisma.payment.findFirstOrThrow({ where: { workspaceId: ws, purpose: 'MODULAR' } })
      ).walletMinor;
      expect(r.totalMinor).toBe(50_000);
      expect(await cash(ws)).toBe(100_000 - 50_000 - modulePaid);
    });

    it('buys a module on a complimentary, open-ended subscription and keeps the grant', async () => {
      const { ws, user } = await customer();
      await composition.apply(
        {
          workspaceId: ws,
          idempotencyKey: uniq(),
          by: { source: 'PLATFORM_ADMIN', reason: REASON },
        },
        {
          intent: 'CHANGE_BASE_PLAN',
          planCode: 'PRO',
          cycle: 'MONTHLY',
          status: 'COMPLIMENTARY',
          periodEnd: null,
          complimentaryReason: REASON,
        },
      );
      await composition.apply(
        {
          workspaceId: ws,
          idempotencyKey: uniq(),
          by: { source: 'PLATFORM_ADMIN', reason: REASON },
        },
        { intent: 'GRANT_MODULE', moduleCode: 'HRMS', seats: 2, endsAt: null },
      );
      await credit(ws, 50_000);
      await portal.checkout(user, ws, { ...buy(), provider: 'WALLET' });
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      expect(sub).toMatchObject({
        planCode: 'PRO',
        status: 'COMPLIMENTARY',
        currentPeriodEnd: null,
      });
      expect((await items(ws)).map((i) => `${i.moduleCode}:${i.source}`)).toEqual([
        'HRMS:COMPLIMENTARY_GRANT',
        'INVENTORY_MASTER:PAID_ADDON',
      ]);
    });

    it('two renewal workers at once issue one renewal order', async () => {
      const { ws, user } = await customer();
      await credit(ws, 50_000);
      await portal.checkout(user, ws, { ...buy(), provider: 'WALLET' });
      await prisma.workspaceSubscription.update({
        where: { workspaceId: ws },
        data: { currentPeriodEnd: new Date(Date.now() + 86_400_000) },
      });
      await Promise.allSettled([modularBilling.issueRenewals(), modularBilling.issueRenewals()]);
      const renewals = (
        await prisma.payment.findMany({ where: { workspaceId: ws, status: 'PENDING' } })
      ).filter((p) => JSON.parse(p.intent).modular?.mode === 'RENEW');
      expect(renewals).toHaveLength(1);
      // The renewal is not charged to the wallet without the customer asking for it
      expect(renewals[0]).toMatchObject({ walletMinor: 0 });
    });
  });

  it('entitlements refresh after a paid order (no stale cache)', async () => {
    const { ws, user } = await customer();
    await credit(ws, 50_000);
    const before = await ents.forWorkspace(ws);
    await portal.checkout(user, ws, { ...buy(), provider: 'WALLET' });
    const after = await ents.forWorkspace(ws);
    expect(after!.modules.size).toBeGreaterThan(before!.modules.size);
  });
});
