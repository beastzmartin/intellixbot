/**
 * Unified commerce foundation (Master Prompt 01) on a REAL PostgreSQL database whose name ends in _test
 * (TEST_DATABASE_URL, e.g. task_management_commerce_test, created with `prisma migrate deploy`). Never the
 * development database. Boots the whole application so payments go through the real fulfilment path.
 */
import * as fs from 'fs';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as path from 'path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import type {
  SubscriptionCompositionService,
  CompositionOp,
} from '../../src/modules/saas/commerce/subscription-composition.service';
import type { CommerceMigrationService } from '../../src/modules/saas/commerce/commerce-migration.service';
import type { WalletLedgerEngine } from '../../src/modules/saas/core/wallet-ledger.engine';
import type { CentralWalletService } from '../../src/modules/saas/core/central-wallet.service';
import type { WalletsService, WalletKind } from '../../src/modules/saas/core/wallets.service';
import type { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import type {
  ChangeSource,
  SubscriptionsService,
} from '../../src/modules/saas/core/subscriptions.service';
import type { ModularBillingService } from '../../src/modules/saas/modular/modular-billing.service';
import type { BillingService } from '../../src/modules/saas/billing/billing.service';
import type { AiCreditsService } from '../../src/modules/ai/management/ai-credits.service';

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
const ACTOR = { userId: null, label: 'Test console' };
const REASON = 'Automated test reason';

jest.setTimeout(180_000);

describe('Unified commerce (PostgreSQL)', () => {
  let app: INestApplication;
  let composition: SubscriptionCompositionService;
  let migration: CommerceMigrationService;
  let ledger: WalletLedgerEngine;
  let central: CentralWalletService;
  let wallets: WalletsService;
  let ents: EntitlementsService;
  let subs: SubscriptionsService;
  let modularBilling: ModularBillingService;
  let billing: BillingService;
  let aiCredits: AiCreditsService;
  const keys: Record<string, string[]> = {};
  let n = 0;

  const uniq = () => `${Date.now().toString(36)}${(n++).toString(36)}`;
  const user = async () => {
    const id = uniq();
    return prisma.user.create({ data: { email: `uc-${id}@example.com`, displayName: `UC ${id}` } });
  };
  const workspace = async (
    ownerId: string,
    type: 'BUSINESS' | 'PERSONAL' = 'BUSINESS',
    createdAt?: Date,
  ) => {
    const id = uniq();
    const ws = await prisma.workspace.create({
      data: {
        name: `UC ${id}`,
        slug: `uc-${id}`,
        ownerId,
        createdBy: ownerId,
        type,
        ...(createdAt ? { createdAt } : {}),
      },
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
    if (type === 'BUSINESS') await subs.ensure(ws.id);
    return ws.id;
  };
  const unifiedWorkspace = async (ownerId?: string) => {
    const owner = ownerId || (await user()).id;
    const ws = await workspace(owner);
    await migration.backfill({ startedBy: 'test' });
    const r = await migration.switch({ workspaceIds: [ws], startedBy: 'test' });
    expect(r.errors).toBe(0);
    expect(
      (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: ws } }))
        .entitlementEngine,
    ).toBe('UNIFIED');
    return { ws, owner };
  };
  const by = (source: ChangeSource['source'] = 'PLATFORM_ADMIN'): ChangeSource => ({
    source,
    actorId: null,
    reason: REASON,
  });
  const op = (ws: string, o: CompositionOp, key = uniq()) =>
    composition.apply({ workspaceId: ws, idempotencyKey: key, by: by() }, o);
  const modulesOf = async (ws: string) => {
    ents.invalidate(ws);
    return (await ents.forWorkspace(ws))!.modules as Set<string>;
  };
  const items = (ws: string) =>
    prisma.subscriptionItem.findMany({
      where: { workspaceId: ws },
      orderBy: { moduleCode: 'asc' },
    });
  const credit = (ws: string, amountMinor: number, kind: WalletKind = 'CASH', reference = uniq()) =>
    wallets.credit(ws, {
      kind,
      amountMinor,
      category: kind === 'PROMO' ? 'PROMOTION' : 'RECHARGE',
      reason: 'test',
      reference,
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
    const { SubscriptionCompositionService } =
      await import('../../src/modules/saas/commerce/subscription-composition.service');
    const { CommerceMigrationService } =
      await import('../../src/modules/saas/commerce/commerce-migration.service');
    const { WalletLedgerEngine } = await import('../../src/modules/saas/core/wallet-ledger.engine');
    const { CentralWalletService } =
      await import('../../src/modules/saas/core/central-wallet.service');
    const { WalletsService } = await import('../../src/modules/saas/core/wallets.service');
    const { EntitlementsService } =
      await import('../../src/modules/saas/core/entitlements.service');
    const { SubscriptionsService } =
      await import('../../src/modules/saas/core/subscriptions.service');
    const { ModularBillingService } =
      await import('../../src/modules/saas/modular/modular-billing.service');
    const { BillingService } = await import('../../src/modules/saas/billing/billing.service');
    const { AiCreditsService } = await import('../../src/modules/ai/management/ai-credits.service');
    composition = app.get(SubscriptionCompositionService);
    migration = app.get(CommerceMigrationService);
    ledger = app.get(WalletLedgerEngine);
    central = app.get(CentralWalletService);
    wallets = app.get(WalletsService);
    ents = app.get(EntitlementsService);
    subs = app.get(SubscriptionsService);
    modularBilling = app.get(ModularBillingService);
    billing = app.get(BillingService);
    aiCredits = app.get(AiCreditsService);

    // Plans exist since 2000: new workspaces start on the default plan; only older ones are grandfathered
    await prisma.systemSetting.upsert({
      where: { key: 'saas.migratedAt' },
      create: { key: 'saas.migratedAt', value: '2000-01-01T00:00:00.000Z' },
      update: { value: '2000-01-01T00:00:00.000Z' },
    });
    app
      .get(
        (await import('../../src/modules/saas/core/platform-settings.service'))
          .PlatformSettingsService,
      )
      .invalidate();
    for (const m of await prisma.billingModule.findMany())
      keys[m.code] = JSON.parse(m.entitlementKeys);
    // Inventory is on sale; the others exist as seeded
    await prisma.billingModule.update({
      where: { code: 'INVENTORY_MASTER' },
      data: {
        status: 'PUBLISHED',
        baseMonthlyMinor: 30000,
        seatMonthlyMinor: 0,
        priceConfigured: true,
      },
    });
    const proKeys = [...new Set([...keys.TASK_MANAGEMENT, ...keys.ATTENDANCE_MANAGEMENT])];
    await prisma.subscriptionPlan.create({
      data: {
        code: 'PRO',
        name: 'Pro',
        status: 'PUBLISHED',
        monthlyMinor: 50000,
        includedSeats: 10,
        entitlements: {
          create: [
            ...proKeys.map((key) => ({ key, enabled: true })),
            { key: 'storage_mb', enabled: true, limitValue: 10240 },
          ],
        },
      },
    });
    // A tasks-only free default plan, so a new workspace has none of the add-ons on its own
    await prisma.subscriptionPlan.create({
      data: {
        code: 'BASIC',
        name: 'Basic',
        status: 'PUBLISHED',
        monthlyMinor: 0,
        includedSeats: 5,
        entitlements: { create: keys.TASK_MANAGEMENT.map((key) => ({ key, enabled: true })) },
      },
    });
    await prisma.systemSetting.upsert({
      where: { key: 'saas.defaultPlanCode' },
      create: { key: 'saas.defaultPlanCode', value: '"BASIC"' },
      update: { value: '"BASIC"' },
    });
    app
      .get(
        (await import('../../src/modules/saas/core/platform-settings.service'))
          .PlatformSettingsService,
      )
      .invalidate();
    await prisma.subscriptionPlan.create({
      data: {
        code: 'PRO_PLUS',
        name: 'Pro Plus',
        status: 'DRAFT',
        monthlyMinor: 90000,
        includedSeats: 25,
        entitlements: { create: proKeys.map((key) => ({ key, enabled: true })) },
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    server.close();
    await prisma.$disconnect();
  });

  // ------------------------------------------------------------------ Required demonstration

  describe('required demonstration', () => {
    let ws1 = '';
    let ws2 = '';
    let owner = '';

    it('PRO + Tasks + Attendance + HRMS buys Inventory through a verified payment and keeps everything', async () => {
      ({ ws: ws1, owner } = await unifiedWorkspace());
      await op(ws1, {
        intent: 'CHANGE_BASE_PLAN',
        planCode: 'PRO',
        cycle: 'MONTHLY',
        status: 'ACTIVE',
      });
      await op(ws1, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 3 });
      const before = await modulesOf(ws1);
      for (const k of [...keys.TASK_MANAGEMENT, ...keys.ATTENDANCE_MANAGEMENT, ...keys.HRMS])
        expect(before.has(k)).toBe(true);
      expect(keys.INVENTORY_MASTER.some((k) => !before.has(k))).toBe(true);

      // The real purchase path: quote -> verified offline payment -> BillingService.fulfil -> composition
      const intent = await modularBilling.quote(ws1, {
        cycle: 'MONTHLY',
        modules: [{ code: 'INVENTORY_MASTER', seats: 1 }],
      });
      expect(intent.totalMinor).toBeGreaterThan(0);
      await billing.recordOffline(ACTOR, ws1, intent, `UTR-${uniq()}`, REASON);

      const after = await modulesOf(ws1);
      for (const k of [...before]) expect(after.has(k)).toBe(true);
      for (const k of keys.INVENTORY_MASTER) expect(after.has(k)).toBe(true);
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws1 },
      });
      expect(sub.planCode).toBe('PRO');
      expect(sub.planId).not.toBeNull();
      expect(JSON.parse(sub.basePlanTerms as string).planCode).toBe('PRO');
      const rows = await items(ws1);
      expect(rows.map((i) => [i.moduleCode, i.status])).toEqual([
        ['HRMS', 'ACTIVE'],
        ['INVENTORY_MASTER', 'ACTIVE'],
      ]);
      const inv = rows.find((i) => i.moduleCode === 'INVENTORY_MASTER')!;
      expect(inv.anchor).toBe('OWN');
      expect(inv.endsAt?.getTime()).toBe(new Date(intent.modular!.periodEnd).getTime());
      // Plan-included keys need no module seat; the owner got a seat in what was bought
      const e = (await ents.forWorkspace(ws1))!;
      expect(e.seatModules!.has(keys.TASK_MANAGEMENT[0])).toBe(false);
      expect(
        await prisma.moduleSeatAssignment.count({ where: { workspaceId: ws1, userId: owner } }),
      ).toBe(2);
    });

    it("a second workspace of the same owner gets none of it and cannot spend the first one's wallet", async () => {
      ws2 = await workspace(owner);
      const m2 = await modulesOf(ws2);
      expect((await ents.forWorkspace(ws2))!.planCode).toBe('BASIC');
      for (const k of [...keys.HRMS, ...keys.INVENTORY_MASTER].filter(
        (k) => !keys.TASK_MANAGEMENT.includes(k),
      ))
        expect(m2.has(k)).toBe(false);
      expect(await prisma.subscriptionItem.count({ where: { workspaceId: ws2 } })).toBe(0);
      await credit(ws1, 10_000);
      await expect(
        ledger.spend({
          walletWorkspaceId: ws1,
          spenderWorkspaceId: ws2,
          amountMinor: 100,
          category: 'NOTIFICATION_USAGE',
          idempotencyKey: uniq(),
          reason: 'cross',
        }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_SPEND_NOT_AUTHORIZED' } });
      expect(
        (
          await prisma.wallet.findUniqueOrThrow({
            where: { workspaceId_kind: { workspaceId: ws1, kind: 'CASH' } },
          })
        ).balanceMinor,
      ).toBe(10_000);
    });

    it('before evidence: the same purchase on a LEGACY workspace drops the base plan (why the switch exists)', async () => {
      const ws = await workspace((await user()).id);
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      await subs.applyPlan(
        sub,
        await subs.plan({ code: 'PRO' }),
        { cycle: 'MONTHLY', seats: 0, status: 'ACTIVE', type: 'ASSIGNED' },
        { source: 'PLATFORM_ADMIN', reason: REASON },
      );
      const intent = await modularBilling.quote(ws, {
        cycle: 'MONTHLY',
        modules: [{ code: 'INVENTORY_MASTER', seats: 1 }],
      });
      await billing.recordOffline(ACTOR, ws, intent, `UTR-${uniq()}`, REASON);
      const after = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      expect(after.planId).toBeNull();
      expect(after.planCode).toBe('MODULAR');
    });
  });

  // ------------------------------------------------------------------ Composition semantics

  describe('composition', () => {
    it('refuses legacy-engine and personal workspaces', async () => {
      const u = await user();
      const legacy = await workspace(u.id);
      await expect(
        op(legacy, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 1 }),
      ).rejects.toMatchObject({ response: { code: 'ENTITLEMENT_ENGINE_LEGACY' } });
      const personal = await workspace(u.id, 'PERSONAL');
      await expect(
        op(personal, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 1 }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('a plan change (also through the legacy applyPlan path) keeps paid and complimentary add-ons', async () => {
      const { ws } = await unifiedWorkspace();
      await op(ws, {
        intent: 'CHANGE_BASE_PLAN',
        planCode: 'PRO',
        cycle: 'MONTHLY',
        status: 'ACTIVE',
      });
      await op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 2 });
      await composition.apply(
        { workspaceId: ws, idempotencyKey: uniq(), by: by() },
        { intent: 'GRANT_MODULE', moduleCode: 'RECORDS_CORE', seats: 2, endsAt: null },
      );
      // Draft plans can be granted by the platform without being published
      await op(ws, {
        intent: 'CHANGE_BASE_PLAN',
        planCode: 'PRO_PLUS',
        cycle: 'MONTHLY',
        status: 'COMPLIMENTARY',
        periodEnd: null,
        complimentaryReason: REASON,
      });
      let sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      expect(sub.planCode).toBe('PRO_PLUS');
      expect((await items(ws)).map((i) => `${i.moduleCode}:${i.status}:${i.source}`)).toEqual([
        'HRMS:ACTIVE:PAID_ADDON',
        'RECORDS_CORE:ACTIVE:COMPLIMENTARY_GRANT',
      ]);
      await subs.applyPlan(
        sub,
        await subs.plan({ code: 'PRO' }),
        { cycle: 'MONTHLY', seats: 2, status: 'ACTIVE', type: 'UPGRADED' },
        { source: 'PLATFORM_ADMIN', reason: REASON },
      );
      sub = await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: ws } });
      expect(sub.planCode).toBe('PRO');
      expect(sub.seats).toBe(2);
      expect((await items(ws)).every((i) => i.status === 'ACTIVE')).toBe(true);
      const e = (await ents.forWorkspace(ws))!;
      expect(e.limits.seats).toBe(12); // 10 included + 2 extra plan seats, modules add none
      for (const k of [...keys.HRMS, ...keys.RECORDS_CORE]) expect(e.modules.has(k)).toBe(true);
    });

    it('open-ended complimentary grants stay valid and are never turned into paid or extended', async () => {
      const { ws } = await unifiedWorkspace();
      await op(ws, {
        intent: 'CHANGE_BASE_PLAN',
        planCode: 'PRO',
        cycle: 'MONTHLY',
        status: 'COMPLIMENTARY',
        periodEnd: null,
        complimentaryReason: REASON,
      });
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      expect(sub.currentPeriodEnd).toBeNull();
      expect(subs.effectiveStatus(sub, new Date('2099-01-01'))).toBe('COMPLIMENTARY');
      const ends = new Date(Date.now() + 86_400_000);
      await op(ws, { intent: 'GRANT_MODULE', moduleCode: 'HRMS', seats: 1, endsAt: ends });
      // A second grant with an earlier date never shortens it, a later one extends it
      await op(ws, {
        intent: 'GRANT_MODULE',
        moduleCode: 'HRMS',
        seats: 1,
        endsAt: new Date(Date.now() + 3600_000),
      });
      expect((await items(ws))[0].endsAt?.getTime()).toBe(ends.getTime());
      // A grant on top of a paid module changes nothing
      await op(ws, { intent: 'ADD_MODULE', moduleCode: 'INVENTORY_MASTER', seats: 1 });
      const r = await op(ws, {
        intent: 'GRANT_MODULE',
        moduleCode: 'INVENTORY_MASTER',
        seats: 5,
        endsAt: null,
      });
      expect(r.status).toBe('NO_CHANGE');
      expect((await items(ws)).find((i) => i.moduleCode === 'INVENTORY_MASTER')).toMatchObject({
        source: 'PAID_ADDON',
        seats: 1,
      });
      await expect(
        composition.apply(
          { workspaceId: ws, idempotencyKey: uniq(), by: { source: 'PLATFORM_ADMIN' } },
          { intent: 'GRANT_MODULE', moduleCode: 'RECORDS_CORE', seats: 1 },
        ),
      ).rejects.toMatchObject({ response: { code: 'REASON_REQUIRED' } });
    });

    it('schedules, cancels and applies a removal only when explicitly asked; renewal never drops unlisted modules', async () => {
      const { ws } = await unifiedWorkspace();
      await op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 1 });
      await op(ws, { intent: 'ADD_MODULE', moduleCode: 'RECORDS_CORE', seats: 1 });
      await op(ws, {
        intent: 'RENEW_ENTITLEMENT',
        cycle: 'MONTHLY',
        periodStart: new Date(),
        periodEnd: new Date(Date.now() + 30 * 86_400_000),
      });
      await op(ws, { intent: 'SCHEDULE_MODULE_REMOVAL', moduleCode: 'HRMS' });
      expect((await items(ws)).map((i) => i.status)).toEqual(['SCHEDULED_REMOVAL', 'ACTIVE']);
      for (const k of keys.HRMS) expect((await modulesOf(ws)).has(k)).toBe(true); // still usable until it takes effect
      await op(ws, { intent: 'CANCEL_SCHEDULED_REMOVAL', moduleCode: 'HRMS' });
      await expect(
        op(ws, { intent: 'CANCEL_SCHEDULED_REMOVAL', moduleCode: 'HRMS' }),
      ).rejects.toMatchObject({ response: { code: 'NOT_SCHEDULED_FOR_REMOVAL' } });
      await op(ws, {
        intent: 'SCHEDULE_MODULE_REMOVAL',
        moduleCode: 'HRMS',
        effectiveAt: new Date(Date.now() + 1000),
      });
      await new Promise((r) => setTimeout(r, 1100));
      // Renewal with no module list: removes only the scheduled one, keeps RECORDS_CORE
      await op(ws, {
        intent: 'RENEW_ENTITLEMENT',
        cycle: 'MONTHLY',
        periodStart: new Date(),
        periodEnd: new Date(Date.now() + 60 * 86_400_000),
      });
      expect((await items(ws)).map((i) => `${i.moduleCode}:${i.status}`)).toEqual([
        'HRMS:REMOVED',
        'RECORDS_CORE:ACTIVE',
      ]);
      expect(
        await prisma.moduleSeatAssignment.count({ where: { workspaceId: ws, moduleCode: 'HRMS' } }),
      ).toBe(0);
      const history = await prisma.entitlementGrantEvent.findMany({
        where: { workspaceId: ws, sourceRef: 'HRMS' },
        orderBy: { createdAt: 'asc' },
      });
      expect(history.map((h) => h.action)).toEqual([
        'ADDED',
        'REMOVAL_SCHEDULED',
        'REMOVAL_CANCELLED',
        'REMOVAL_SCHEDULED',
        'REMOVED',
      ]);
      await expect(
        prisma.$executeRawUnsafe(
          `DELETE FROM "entitlement_grant_events" WHERE "workspace_id" = '${ws}'`,
        ),
      ).rejects.toThrow(/append-only/);
      await expect(
        op(ws, { intent: 'INCREASE_SEATS', moduleCode: 'RECORDS_CORE', seats: 1 }),
      ).rejects.toMatchObject({ response: { code: 'SEATS_CANNOT_DECREASE' } });
    });

    it('replays an idempotency key and refuses its reuse for a different change', async () => {
      const { ws } = await unifiedWorkspace();
      const key = uniq();
      const a = await op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 2 }, key);
      const b = await op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 2 }, key);
      expect(b.status).toBe('REPLAYED');
      expect(b.mutationId).toBe(a.mutationId);
      await expect(
        op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 5 }, key),
      ).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_KEY_REUSED' } });
      expect((await items(ws))[0].seats).toBe(2);
    });
  });

  // ------------------------------------------------------------------ Concurrency

  describe('concurrency (real PostgreSQL)', () => {
    it('two simultaneous module purchases both land', async () => {
      const { ws } = await unifiedWorkspace();
      const r = await Promise.allSettled([
        op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 1 }),
        op(ws, { intent: 'ADD_MODULE', moduleCode: 'RECORDS_CORE', seats: 1 }),
      ]);
      expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['HRMS', 'RECORDS_CORE']);
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      for (const k of [...keys.HRMS, ...keys.RECORDS_CORE])
        expect(JSON.parse(sub.features as string)).toContain(k);
    });

    it('a plan change racing a module purchase keeps both', async () => {
      const { ws } = await unifiedWorkspace();
      await Promise.all([
        op(ws, { intent: 'CHANGE_BASE_PLAN', planCode: 'PRO', cycle: 'MONTHLY', status: 'ACTIVE' }),
        op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 1 }),
      ]);
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      expect(sub.planCode).toBe('PRO');
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['HRMS']);
      const m = await modulesOf(ws);
      for (const k of [...keys.TASK_MANAGEMENT, ...keys.HRMS]) expect(m.has(k)).toBe(true);
    });

    it('an admin grant racing a paid checkout of the same module leaves one paid item', async () => {
      for (let round = 0; round < 3; round++) {
        const { ws } = await unifiedWorkspace();
        await Promise.all([
          op(ws, { intent: 'GRANT_MODULE', moduleCode: 'HRMS', seats: 4, endsAt: null }),
          op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 2 }),
        ]);
        const rows = await items(ws);
        expect(rows).toHaveLength(1);
        expect(rows[0].source).toBe('PAID_ADDON');
      }
    });

    it('five identical requests with one idempotency key apply exactly once', async () => {
      const { ws } = await unifiedWorkspace();
      const key = uniq();
      const r = await Promise.all(
        Array.from({ length: 5 }, () =>
          op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 3 }, key),
        ),
      );
      expect(new Set(r.map((x) => x.mutationId)).size).toBe(1);
      expect(r.filter((x) => x.status === 'APPLIED')).toHaveLength(1);
      expect(await prisma.commerceMutation.count({ where: { idempotencyKey: key } })).toBe(1);
      expect(
        await prisma.entitlementGrantEvent.count({ where: { workspaceId: ws, action: 'ADDED' } }),
      ).toBe(1);
    });

    it('a renewal racing the cancellation of a scheduled removal ends in one consistent state', async () => {
      for (let round = 0; round < 3; round++) {
        const { ws } = await unifiedWorkspace();
        await op(ws, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 1 });
        await op(ws, {
          intent: 'RENEW_ENTITLEMENT',
          cycle: 'MONTHLY',
          periodStart: new Date(),
          periodEnd: new Date(Date.now() + 86_400_000),
        });
        await op(ws, { intent: 'SCHEDULE_MODULE_REMOVAL', moduleCode: 'HRMS' });
        const [renew, cancel] = await Promise.allSettled([
          op(ws, {
            intent: 'RENEW_ENTITLEMENT',
            cycle: 'MONTHLY',
            periodStart: new Date(Date.now() + 86_400_000),
            periodEnd: new Date(Date.now() + 31 * 86_400_000),
          }),
          op(ws, { intent: 'CANCEL_SCHEDULED_REMOVAL', moduleCode: 'HRMS' }),
        ]);
        expect(renew.status).toBe('fulfilled');
        const status = (await items(ws))[0].status;
        if (cancel.status === 'fulfilled') expect(status).toBe('ACTIVE');
        else {
          expect(status).toBe('REMOVED');
          expect((cancel as PromiseRejectedResult).reason.response.code).toBe(
            'NOT_SCHEDULED_FOR_REMOVAL',
          );
        }
      }
    });

    it('two spends of the same money: one succeeds, nothing goes negative', async () => {
      const { ws } = await unifiedWorkspace();
      await credit(ws, 100);
      const r = await Promise.all(
        [1, 2].map(() =>
          ledger.spend({
            walletWorkspaceId: ws,
            amountMinor: 70,
            category: 'MODULE',
            idempotencyKey: uniq(),
            reason: 'race',
          }),
        ),
      );
      expect(r.map((x) => x.status).sort()).toEqual(['INSUFFICIENT', 'SPENT']);
      expect(
        (
          await prisma.wallet.findUniqueOrThrow({
            where: { workspaceId_kind: { workspaceId: ws, kind: 'CASH' } },
          })
        ).balanceMinor,
      ).toBe(30);
      expect(await ledger.reconcile(ws)).toEqual([]);
    });

    it('a spend retried five times at once debits once', async () => {
      const { ws } = await unifiedWorkspace();
      await credit(ws, 500);
      const key = uniq();
      const r = await Promise.all(
        Array.from({ length: 5 }, () =>
          ledger.spend({
            walletWorkspaceId: ws,
            amountMinor: 120,
            category: 'MODULE',
            idempotencyKey: key,
            reason: 'retry',
          }),
        ),
      );
      expect(r.filter((x) => x.status === 'SPENT')).toHaveLength(1);
      expect(r.filter((x) => x.status === 'DUPLICATE')).toHaveLength(4);
      expect(
        (
          await prisma.wallet.findUniqueOrThrow({
            where: { workspaceId_kind: { workspaceId: ws, kind: 'CASH' } },
          })
        ).balanceMinor,
      ).toBe(380);
      const tx = await prisma.walletTransaction.findFirstOrThrow({
        where: { reference: `spend:${key}:CASH` },
      });
      expect(tx).toMatchObject({
        operationType: 'SPEND',
        spendCategory: 'MODULE',
        currency: 'INR',
      });
    });

    it('promotional credit never pays for a module and holds are respected', async () => {
      const { ws } = await unifiedWorkspace();
      await credit(ws, 1000, 'PROMO');
      await credit(ws, 50, 'CASH');
      expect(
        (
          await ledger.spend({
            walletWorkspaceId: ws,
            amountMinor: 100,
            category: 'MODULE',
            idempotencyKey: uniq(),
            reason: 'x',
          })
        ).status,
      ).toBe('INSUFFICIENT');
      const usage = await ledger.spend({
        walletWorkspaceId: ws,
        amountMinor: 100,
        category: 'NOTIFICATION_USAGE',
        idempotencyKey: uniq(),
        reason: 'x',
      });
      expect(usage.allocations).toEqual([{ bucket: 'PROMO', amountMinor: 100 }]);
      expect(await ledger.available(ws, 'MODULE')).toBe(50);
    });

    it('concurrent holds never reserve more than the wallet holds', async () => {
      const { ws } = await unifiedWorkspace();
      await credit(ws, 100);
      const quote = {
        kind: 'CHARGEABLE' as const,
        meterKey: 'whatsapp_messages',
        quantity: 1,
        unitPriceMinor: 30,
        unitSize: 1,
        amountMinor: 30,
        currency: 'INR',
        priceVersion: 't',
      };
      const r = await Promise.all(
        Array.from({ length: 5 }, () =>
          central.reserve(ws, {
            reference: uniq(),
            quote,
            scope: 'NOTIFICATION',
            expiresAt: new Date(Date.now() + 3600_000),
          }),
        ),
      );
      expect(r.filter((x) => x.status === 'HELD')).toHaveLength(3);
      expect(r.filter((x) => x.status === 'INSUFFICIENT_FUNDS')).toHaveLength(2);
      // With 90 held, a purchase can use only 10
      expect(
        (
          await ledger.spend({
            walletWorkspaceId: ws,
            amountMinor: 20,
            category: 'MODULE',
            idempotencyKey: uniq(),
            reason: 'x',
          })
        ).status,
      ).toBe('INSUFFICIENT');
    });

    it('a hold release racing its commit settles exactly once', async () => {
      for (let round = 0; round < 3; round++) {
        const { ws } = await unifiedWorkspace();
        await credit(ws, 100);
        const reference = uniq();
        const quote = {
          kind: 'CHARGEABLE' as const,
          meterKey: 'whatsapp_messages',
          quantity: 1,
          unitPriceMinor: 40,
          unitSize: 1,
          amountMinor: 40,
          currency: 'INR',
          priceVersion: 't',
        };
        await central.reserve(ws, {
          reference,
          quote,
          scope: 'NOTIFICATION',
          expiresAt: new Date(Date.now() + 3600_000),
        });
        const [c, rel] = await Promise.all([
          central.commit(reference, 1),
          central.release(reference),
        ]);
        const hold = await prisma.walletHold.findUniqueOrThrow({ where: { reference } });
        const cash = (
          await prisma.wallet.findUniqueOrThrow({
            where: { workspaceId_kind: { workspaceId: ws, kind: 'CASH' } },
          })
        ).balanceMinor;
        if (hold.status === 'COMMITTED') {
          expect(c.status).toBe('COMMITTED');
          expect(cash).toBe(60);
        } else {
          expect(hold.status).toBe('RELEASED');
          expect(rel.status).toBe('RELEASED');
          expect(cash).toBe(100);
        }
        expect(await ledger.reconcile(ws)).toEqual([]);
      }
    });

    it('an expired hold releases nothing twice and never creates money', async () => {
      const { ws } = await unifiedWorkspace();
      await credit(ws, 100);
      const reference = uniq();
      const quote = {
        kind: 'CHARGEABLE' as const,
        meterKey: 'whatsapp_messages',
        quantity: 1,
        unitPriceMinor: 40,
        unitSize: 1,
        amountMinor: 40,
        currency: 'INR',
        priceVersion: 't',
      };
      await central.reserve(ws, {
        reference,
        quote,
        scope: 'NOTIFICATION',
        expiresAt: new Date(Date.now() + 50),
      });
      await new Promise((r) => setTimeout(r, 80));
      await Promise.all([central.expireHolds(), central.expireHolds()]);
      expect((await prisma.walletHold.findUniqueOrThrow({ where: { reference } })).status).toBe(
        'EXPIRED',
      );
      expect((await central.commit(reference, 1)).status).toBe('NOT_HELD');
      expect(await ledger.available(ws, 'MODULE')).toBe(100);
    });

    it('an administrative credit sent five times with one reference is credited once', async () => {
      const { ws } = await unifiedWorkspace();
      const reference = uniq();
      const r = await Promise.allSettled(
        Array.from({ length: 5 }, () => credit(ws, 250, 'CASH', reference)),
      );
      expect(r.filter((x) => x.status === 'fulfilled' && x.value === true)).toHaveLength(1);
      expect(
        (
          await prisma.wallet.findUniqueOrThrow({
            where: { workspaceId_kind: { workspaceId: ws, kind: 'CASH' } },
          })
        ).balanceMinor,
      ).toBe(250);
    });

    it('a webhook delivered three times at once fulfils the order once', async () => {
      const { ws } = await unifiedWorkspace();
      await op(ws, {
        intent: 'CHANGE_BASE_PLAN',
        planCode: 'PRO',
        cycle: 'MONTHLY',
        status: 'ACTIVE',
      });
      const intent = await modularBilling.quote(ws, {
        cycle: 'MONTHLY',
        modules: [{ code: 'INVENTORY_MASTER', seats: 1 }],
      });
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      const orderId = `order_${uniq()}`;
      await prisma.payment.create({
        data: {
          workspaceId: ws,
          customerId: sub.customerId,
          purpose: 'MODULAR',
          provider: 'RAZORPAY',
          providerOrderId: orderId,
          status: 'CREATED',
          amountMinor: intent.totalMinor,
          currency: intent.currency,
          intent: JSON.stringify(intent),
        },
      });
      const event = {
        eventId: `evt_${uniq()}`,
        type: 'payment.captured',
        kind: 'PAID' as const,
        providerOrderId: orderId,
        providerPaymentId: `pay_${uniq()}`,
        amountMinor: intent.totalMinor,
        currency: intent.currency,
      };
      const r = await Promise.allSettled([1, 2, 3].map(() => billing.ingest('RAZORPAY', event)));
      expect(r.some((x) => x.status === 'fulfilled')).toBe(true);
      expect(await prisma.paymentEvent.count({ where: { eventId: event.eventId } })).toBe(1);
      expect(
        await prisma.commerceMutation.count({ where: { workspaceId: ws, intent: 'ADD_MODULE' } }),
      ).toBe(1);
      expect(
        await prisma.workspaceInvoice.count({ where: { workspaceId: ws, status: 'PAID' } }),
      ).toBe(1);
      expect((await items(ws)).map((i) => i.moduleCode)).toEqual(['INVENTORY_MASTER']);
      expect(
        (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: ws } }))
          .planCode,
      ).toBe('PRO');
    });

    it('concurrent AI settlement of one request charges once', async () => {
      const { ws } = await unifiedWorkspace();
      await prisma.aiCreditAccount.create({
        data: { workspaceId: ws, purchasedNanos: 50_000_000n, modeOverride: 'CREDITS' },
      });
      const req = await prisma.aiRequest.create({
        data: {
          workspaceId: ws,
          feature: 'test',
          operation: 'TEST',
          status: 'SUCCESS',
          keySource: 'PLATFORM',
          costNanos: 1_234_567n,
        },
      });
      const r = await Promise.all(Array.from({ length: 5 }, () => aiCredits.debitRequest(req.id)));
      expect(r.filter((x: string) => x === 'DEBITED')).toHaveLength(1);
      const usage = await prisma.aiCreditEntry.findMany({ where: { requestId: req.id } });
      expect(usage).toHaveLength(1);
      const acc = await prisma.aiCreditAccount.findUniqueOrThrow({ where: { workspaceId: ws } });
      expect(acc.includedNanos + acc.trialNanos + acc.purchasedNanos).toBe(
        usage[0].balanceAfterNanos,
      );
    });

    it('backfill runs started together, and again later, change each row once', async () => {
      const owner = (await user()).id;
      for (let i = 0; i < 4; i++) await workspace(owner);
      const pending = await prisma.workspaceSubscription.count({
        where: { commerceBackfillVersion: 0 },
      });
      expect(pending).toBeGreaterThanOrEqual(4);
      const [a, b] = await Promise.all([
        migration.backfill({ batchSize: 2 }),
        migration.backfill({ batchSize: 3 }),
      ]);
      expect(a.changed + b.changed).toBe(pending);
      expect(
        await prisma.workspaceSubscription.count({ where: { commerceBackfillVersion: 0 } }),
      ).toBe(0);
      expect((await migration.backfill()).changed).toBe(0);
    });
  });

  // ------------------------------------------------------------------ Ownership, delegation, isolation

  describe('wallet ownership and delegation', () => {
    it('allows explicit, limited, category-scoped spending between workspaces of one billing customer only', async () => {
      const owner = (await user()).id;
      const a = await workspace(owner);
      const b = await workspace(owner);
      const stranger = await workspace((await user()).id);
      await credit(a, 1000);
      const customer = (
        await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: a } })
      ).customerId as string;
      expect(
        (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: b } }))
          .customerId,
      ).toBe(customer);
      await prisma.walletSpendDelegation.create({
        data: {
          ownerWorkspaceId: a,
          spenderWorkspaceId: b,
          billingCustomerId: customer,
          categories: ['NOTIFICATION_USAGE'],
          monthlyLimitMinor: 50,
          reason: REASON,
          createdBy: owner,
        },
      });
      const ok = await ledger.spend({
        walletWorkspaceId: a,
        spenderWorkspaceId: b,
        amountMinor: 40,
        category: 'NOTIFICATION_USAGE',
        idempotencyKey: uniq(),
        reason: 'delegated',
      });
      expect(ok.status).toBe('SPENT');
      const row = await prisma.walletTransaction.findFirstOrThrow({
        where: { workspaceId: a, attributedWorkspaceId: b },
      });
      expect(row.billingOwnerId).toBe(customer);
      await expect(
        ledger.spend({
          walletWorkspaceId: a,
          spenderWorkspaceId: b,
          amountMinor: 20,
          category: 'NOTIFICATION_USAGE',
          idempotencyKey: uniq(),
          reason: 'x',
        }),
      ).rejects.toMatchObject({ response: { code: 'DELEGATION_LIMIT_EXCEEDED' } });
      await expect(
        ledger.spend({
          walletWorkspaceId: a,
          spenderWorkspaceId: b,
          amountMinor: 5,
          category: 'MODULE',
          idempotencyKey: uniq(),
          reason: 'x',
        }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_SPEND_NOT_AUTHORIZED' } });
      await expect(
        ledger.spend({
          walletWorkspaceId: a,
          spenderWorkspaceId: stranger,
          amountMinor: 5,
          category: 'NOTIFICATION_USAGE',
          idempotencyKey: uniq(),
          reason: 'x',
        }),
      ).rejects.toMatchObject({ response: { code: 'WALLET_SPEND_NOT_AUTHORIZED' } });
      // Only one active delegation per pair; revoked ones stay for history
      await expect(
        prisma.walletSpendDelegation.create({
          data: {
            ownerWorkspaceId: a,
            spenderWorkspaceId: b,
            billingCustomerId: customer,
            monthlyLimitMinor: 1,
            reason: REASON,
            createdBy: owner,
          },
        }),
      ).rejects.toThrow();
      expect(
        (
          await prisma.wallet.findUniqueOrThrow({
            where: { workspaceId_kind: { workspaceId: a, kind: 'CASH' } },
          })
        ).balanceMinor,
      ).toBe(960);
    });

    it('personal workspaces have no business wallet', async () => {
      const u = await user();
      const p = await workspace(u.id, 'PERSONAL');
      await expect(
        ledger.spend({
          walletWorkspaceId: p,
          amountMinor: 1,
          category: 'MODULE',
          idempotencyKey: uniq(),
          reason: 'x',
        }),
      ).rejects.toBeTruthy();
    });

    it('the ledger is append-only and rejects a negative balance', async () => {
      const { ws } = await unifiedWorkspace();
      await credit(ws, 10);
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE "wallet_transactions" SET "amount_minor" = 1 WHERE "workspace_id" = '${ws}'`,
        ),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE "wallets" SET "balance_minor" = -1 WHERE "workspace_id" = '${ws}'`,
        ),
      ).rejects.toThrow();
    });
  });

  // ------------------------------------------------------------------ Migration

  describe('migration (backfill -> validate -> switch -> rollback)', () => {
    it('proves parity for plan, modular, trial and grandfathered workspaces and switches them', async () => {
      const owner = (await user()).id;
      const plan = await workspace(owner);
      const modular = await workspace(owner);
      const intent = await modularBilling.quote(modular, {
        cycle: 'MONTHLY',
        modules: [{ code: 'INVENTORY_MASTER', seats: 1 }],
      });
      await billing.recordOffline(ACTOR, modular, intent, `UTR-${uniq()}`, REASON);
      const grand = await workspace(owner, 'BUSINESS', new Date('1999-06-01'));
      expect(
        (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: grand } }))
          .planCode,
      ).toBe('GRANDFATHERED');
      const trialOwner = (await user()).id;
      const trial = await workspace(trialOwner);
      await modularBilling.startTrial(trialOwner, trial, ['INVENTORY_MASTER']);
      expect(
        (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: trial } }))
          .status,
      ).toBe('TRIAL');
      await migration.backfill();
      const all = [plan, modular, grand, trial];
      const v = await migration.validate({ workspaceIds: all });
      expect(v.exceptions.filter((e) => e.kind === 'ENTITLEMENT_MISMATCH')).toEqual([]);
      expect(v.summary.entitlementParityOk).toBe(4);
      const before = await Promise.all(all.map(async (w) => [...(await modulesOf(w))].sort()));
      const limitsBefore = await Promise.all(
        all.map(async (w) => (await ents.forWorkspace(w))!.limits),
      );
      const s = await migration.switch({ workspaceIds: all });
      expect(s.changed).toBe(4);
      const after = await Promise.all(all.map(async (w) => [...(await modulesOf(w))].sort()));
      expect(await Promise.all(all.map(async (w) => (await ents.forWorkspace(w))!.limits))).toEqual(
        limitsBefore,
      );
      expect(after).toEqual(before);
      // Seat gating is the same as before for the module workspace
      const e = (await ents.forWorkspace(modular))!;
      expect(e.seatModules!.get(keys.INVENTORY_MASTER[0])).toEqual(['INVENTORY_MASTER']);
    });

    it('reports a mismatch instead of switching, and rolls back without losing anything', async () => {
      const owner = (await user()).id;
      const ws = await workspace(owner);
      const intent = await modularBilling.quote(ws, {
        cycle: 'MONTHLY',
        modules: [{ code: 'INVENTORY_MASTER', seats: 1 }],
      });
      await billing.recordOffline(ACTOR, ws, intent, `UTR-${uniq()}`, REASON);
      // A stale snapshot: core keys missing from the stored terms
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      const terms = JSON.parse(sub.terms as string);
      terms.modules = terms.modules.filter((k: string) => k !== 'employees');
      await prisma.workspaceSubscription.update({
        where: { workspaceId: ws },
        data: { terms: JSON.stringify(terms) },
      });
      await migration.backfill();
      const s = await migration.switch({ workspaceIds: [ws] });
      expect(s.changed).toBe(0);
      expect(s.exceptions[0]).toMatchObject({ kind: 'ENTITLEMENT_MISMATCH', severity: 'ERROR' });
      expect(
        (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: ws } }))
          .entitlementEngine,
      ).toBe('LEGACY');
      const runs = await prisma.commerceMigrationException.count({
        where: { workspaceId: ws, kind: 'ENTITLEMENT_MISMATCH' },
      });
      expect(runs).toBeGreaterThan(0);

      const { ws: u } = await unifiedWorkspace();
      await op(u, { intent: 'ADD_MODULE', moduleCode: 'HRMS', seats: 1 });
      const itemsBefore = await items(u);
      const rb = await migration.rollback({ workspaceIds: [u], reason: REASON });
      expect(rb.changed).toBe(1);
      expect(
        (await prisma.workspaceSubscription.findUniqueOrThrow({ where: { workspaceId: u } }))
          .entitlementEngine,
      ).toBe('LEGACY');
      expect(await items(u)).toEqual(itemsBefore);
      for (const k of keys.HRMS) expect((await modulesOf(u)).has(k)).toBe(true);
    });

    it('validates money: wallets, holds, AI buckets and unfulfilled payments', async () => {
      const { ws } = await unifiedWorkspace();
      await credit(ws, 300);
      await prisma.aiCreditAccount.create({ data: { workspaceId: ws, purchasedNanos: 5_000n } });
      await prisma.aiCreditEntry.create({
        data: {
          workspaceId: ws,
          entryType: 'ADJUSTMENT',
          amountNanos: 4_000n,
          bucket: 'PURCHASED',
          balanceAfterNanos: 4_000n,
          idempotencyKey: uniq(),
        },
      });
      const sub = await prisma.workspaceSubscription.findUniqueOrThrow({
        where: { workspaceId: ws },
      });
      await prisma.payment.create({
        data: {
          workspaceId: ws,
          customerId: sub.customerId,
          purpose: 'WALLET',
          provider: 'OFFLINE',
          status: 'SUCCEEDED',
          amountMinor: 100,
          currency: 'INR',
          intent: '{}',
        },
      });
      const v = await migration.validate({ workspaceIds: [ws] });
      const kinds = v.exceptions.map((e) => e.kind).sort();
      expect(kinds).toEqual(['AI_BALANCE_LEDGER_MISMATCH', 'UNFULFILLED_PAYMENT']);
      expect(v.summary.wallets).toEqual([
        { currency: 'INR', bucket: 'CASH', wallets: 1, balanceMinor: 300 },
      ]);
      expect((v.summary.aiCredits as { purchasedNanos: string }).purchasedNanos).toBe('5000');
    });
  });
});
