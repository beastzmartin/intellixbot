import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { BillingService } from '../../src/modules/saas/billing/billing.service';
import { ModularBillingService } from '../../src/modules/saas/modular/modular-billing.service';
import { ModularSubscriptionService } from '../../src/modules/saas/modular/modular-subscription.service';
import { CommerceService } from '../../src/modules/saas/platform/commerce.service';
import { AdjustUserWalletDto, AssignPlanDto, AssignUserPlanDto, CouponDto } from '../../src/modules/saas/platform/platform.dto';

function makeTerms(code: string, name: string, keys: string[], monthly = 50_000, seatMonthly = 10_000) {
  return {
    code,
    name,
    currency: 'INR',
    baseMonthlyMinor: monthly,
    baseYearlyMinor: monthly * 10,
    seatMonthlyMinor: seatMonthly,
    seatYearlyMinor: seatMonthly * 10,
    discountBps: 0,
    minSeats: 1,
    includedSeats: 0,
    maxSeats: 100,
    entitlementKeys: keys,
  };
}

function makeModule(code: string, name: string, keys: string[], monthly = 50_000, seatMonthly = 10_000) {
  const t = makeTerms(code, name, keys, monthly, seatMonthly);
  return {
    id: `mod-${code}`,
    ...t,
    description: null,
    entitlementKeys: JSON.stringify(keys),
    status: 'PUBLISHED',
    sortOrder: 1,
  };
}

function makeSettingsMock() {
  return {
    all: jest.fn().mockResolvedValue({
      'billing.taxMode': 'NONE',
      'billing.taxRateBps': 0,
      'billing.sellerStateCode': '',
      'billing.sellerCountry': 'IN',
      'billing.modular.coreKeys': ['tasks'],
      'billing.trial.excludedFeatures': [],
      'billing.trial.memberLimit': 10,
      'billing.trial.days': 14,
      'branding.defaultCurrency': 'INR',
      'billing.manual.enabled': true,
      'billing.manual.orderValidityDays': 7,
    }),
  } as any;
}

describe('Modular billing module-preservation, zero-total checkout & Super Admin user controls', () => {
  it('treats COMPLIMENTARY modular subscriptions with future period end as running CHANGE mode and preserves owned modules', async () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const periodEnd = new Date('2026-12-31T00:00:00.000Z');
    const mods = [
      makeModule('TASK_MANAGEMENT', 'Task Management', ['tasks']),
      makeModule('ATTENDANCE_MANAGEMENT', 'Attendance Management', ['attendance']),
      makeModule('HRMS', 'HRMS', ['hrms']),
      makeModule('INVENTORY_MASTER', 'Inventory', ['inventory']),
    ];
    const items = ['TASK_MANAGEMENT', 'ATTENDANCE_MANAGEMENT', 'HRMS'].map((code) => ({
      id: `item-${code}`,
      subscriptionId: 'sub-1',
      workspaceId: 'ws-1',
      moduleId: `mod-${code}`,
      moduleCode: code,
      moduleName: code,
      status: 'ACTIVE',
      seats: 5,
      pendingSeats: null,
      terms: JSON.stringify(makeTerms(code, code, [code.toLowerCase()])),
      customTerms: null,
    }));

    const prisma = {
      billingModule: { findMany: jest.fn().mockResolvedValue(mods) },
      moduleBundle: { findMany: jest.fn().mockResolvedValue([]) },
      billingCustomer: { findUnique: jest.fn().mockResolvedValue(null) },
    } as any;
    const settings = makeSettingsMock();
    const subscriptions = {
      ensure: jest.fn().mockResolvedValue({
        id: 'sub-1',
        workspaceId: 'ws-1',
        customerId: null,
        billingMode: 'MODULAR',
        status: 'COMPLIMENTARY',
        billingCycle: 'MONTHLY',
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      }),
    } as any;
    const modularSub = new ModularSubscriptionService(prisma, subscriptions, settings);
    jest.spyOn(modularSub, 'liveItems').mockResolvedValue(items as any);

    const svc = new ModularBillingService(
      prisma,
      {} as any,
      {} as any,
      subscriptions,
      modularSub,
      {} as any,
      settings,
      {} as any,
      {} as any,
    );

    const quote = await svc.quote('ws-1', {
      cycle: 'MONTHLY',
      modules: [{ code: 'INVENTORY_MASTER', seats: 5 }],
    }, now);

    expect(quote.modular?.mode).toBe('CHANGE');
    expect(quote.modular?.items.map((i) => i.code)).toEqual(['INVENTORY_MASTER']);
    expect(quote.modular?.periodEnd).toBe(periodEnd.toISOString());
  });

  it('allows quoting a new module when another owned module has SCHEDULED_REMOVAL, while blocking quoting only the SCHEDULED_REMOVAL item', async () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const periodEnd = new Date('2026-12-31T00:00:00.000Z');
    const mods = [
      makeModule('TASK_MANAGEMENT', 'Task Management', ['tasks']),
      makeModule('ATTENDANCE_MANAGEMENT', 'Attendance Management', ['attendance']),
      makeModule('HRMS', 'HRMS', ['hrms']),
    ];
    const items = [
      { id: 'i1', subscriptionId: 'sub-1', workspaceId: 'ws-1', moduleId: 'm1', moduleCode: 'TASK_MANAGEMENT', moduleName: 'Task Management', status: 'ACTIVE', seats: 5, terms: JSON.stringify(makeTerms('TASK_MANAGEMENT', 'Task Management', ['tasks'])), customTerms: null },
      { id: 'i2', subscriptionId: 'sub-1', workspaceId: 'ws-1', moduleId: 'm2', moduleCode: 'ATTENDANCE_MANAGEMENT', moduleName: 'Attendance Management', status: 'SCHEDULED_REMOVAL', seats: 5, terms: JSON.stringify(makeTerms('ATTENDANCE_MANAGEMENT', 'Attendance Management', ['attendance'])), customTerms: null },
    ];
    const prisma = {
      billingModule: { findMany: jest.fn().mockResolvedValue(mods) },
      moduleBundle: { findMany: jest.fn().mockResolvedValue([]) },
      billingCustomer: { findUnique: jest.fn().mockResolvedValue(null) },
    } as any;
    const settings = makeSettingsMock();
    const subscriptions = {
      ensure: jest.fn().mockResolvedValue({
        id: 'sub-1',
        workspaceId: 'ws-1',
        customerId: null,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
      }),
    } as any;
    const modularSub = new ModularSubscriptionService(prisma, subscriptions, settings);
    jest.spyOn(modularSub, 'liveItems').mockResolvedValue(items as any);

    const svc = new ModularBillingService(prisma, {} as any, {} as any, subscriptions, modularSub, {} as any, settings, {} as any, {} as any);

    const combined = await svc.quote('ws-1', {
      cycle: 'MONTHLY',
      modules: [
        { code: 'TASK_MANAGEMENT', seats: 5 },
        { code: 'ATTENDANCE_MANAGEMENT', seats: 5 },
        { code: 'HRMS', seats: 5 },
      ],
    }, now);
    expect(combined.modular?.items.map((i) => i.code)).toEqual(['HRMS']);

    await expect(svc.quote('ws-1', {
      cycle: 'MONTHLY',
      modules: [{ code: 'ATTENDANCE_MANAGEMENT', seats: 5 }],
    }, now)).rejects.toThrow(/scheduled to end at renewal/i);
  });

  it('preserves existing ACTIVE/COMPLIMENTARY modules on apply() even when open-ended NEW mode runs, and upgrades paid COMPLIMENTARY CHANGE to ACTIVE', async () => {
    const settings = makeSettingsMock();
    const subscriptions = {
      change: jest.fn().mockImplementation((sub, _t, data) => ({ ...sub, ...data })),
    } as any;
    const svc = new ModularSubscriptionService({} as any, subscriptions, settings);

    const existingItems = ['TASK_MANAGEMENT', 'ATTENDANCE_MANAGEMENT'].map((code) => ({
      id: `item-${code}`,
      moduleCode: code,
      moduleName: code,
      status: 'ACTIVE',
      seats: 4,
      terms: JSON.stringify(makeTerms(code, code, [code.toLowerCase()])),
      customTerms: null,
    }));

    const updateMany = jest.fn();
    const tx = {
      billingModule: { findUnique: jest.fn().mockResolvedValue(makeModule('HRMS', 'HRMS', ['hrms'])) },
      subscriptionItem: {
        findMany: jest.fn().mockResolvedValue([...existingItems, { id: 'item-HRMS', moduleCode: 'HRMS', moduleName: 'HRMS', status: 'ACTIVE', seats: 4, terms: JSON.stringify(makeTerms('HRMS', 'HRMS', ['hrms'])), customTerms: null }]),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'item-HRMS' }),
        updateMany,
      },
      workspace: { findUnique: jest.fn().mockResolvedValue(null) },
      moduleSeatAssignment: { deleteMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    } as any;

    await svc.apply(
      tx,
      { id: 'pay-1', amountMinor: 5000 } as any,
      {
        mode: 'NEW',
        cycle: 'MONTHLY',
        items: [{ code: 'HRMS', seats: 4, terms: makeTerms('HRMS', 'HRMS', ['hrms']) as any }],
        periodStart: new Date().toISOString(),
        periodEnd: new Date(Date.now() + 86_400_000).toISOString(),
      },
      { id: 'sub-1', workspaceId: 'ws-1', billingMode: 'MODULAR', status: 'COMPLIMENTARY', currentPeriodEnd: null } as any,
      { source: 'PAYMENT', actorId: 'user-1' },
    );

    expect(updateMany).not.toHaveBeenCalled();
    expect(tx.moduleSeatAssignment.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1', moduleCode: { notIn: expect.arrayContaining(['TASK_MANAGEMENT', 'ATTENDANCE_MANAGEMENT', 'HRMS']) } },
    });

    await svc.apply(
      tx,
      { id: 'pay-2', amountMinor: 12000 } as any,
      {
        mode: 'CHANGE',
        cycle: 'MONTHLY',
        items: [{ code: 'HRMS', seats: 4, terms: makeTerms('HRMS', 'HRMS', ['hrms']) as any }],
        periodStart: new Date().toISOString(),
        periodEnd: new Date(Date.now() + 86_400_000).toISOString(),
      },
      { id: 'sub-1', workspaceId: 'ws-1', billingMode: 'MODULAR', status: 'COMPLIMENTARY' } as any,
      { source: 'PAYMENT', actorId: 'user-1' },
    );

    expect(subscriptions.change).toHaveBeenLastCalledWith(
      expect.anything(),
      'MODULES_CHANGED',
      expect.objectContaining({ status: 'ACTIVE', complimentaryReason: null }),
      expect.anything(),
      tx,
    );
  });

  it('permits zero-total checkout for MODULAR and ALLOWANCE intents while refusing zero-total WALLET recharges', async () => {
    const payment = { id: 'p-free', status: 'SUCCEEDED', provider: 'OFFLINE', amountMinor: 0, currency: 'INR', checkoutUrl: null, expiresAt: null };
    const prisma = {
      payment: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(payment),
        findUniqueOrThrow: jest.fn().mockResolvedValue(payment),
      },
    } as any;
    const subscriptions = {
      ensure: jest.fn().mockResolvedValue({ id: 'sub-1', workspaceId: 'ws-1', customerId: 'cust-1' }),
    } as any;
    const billing = new BillingService(
      prisma,
      makeSettingsMock(),
      subscriptions,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { isConfigured: () => false } as any,
      { isConfigured: () => false } as any,
      {} as any,
    );
    const fulfilSpy = jest.spyOn(billing, 'fulfil').mockResolvedValue(null);

    const out = await billing.checkout('u-1', 'ws-1', {
      purpose: 'MODULAR',
      lines: [],
      currency: 'INR',
      couponId: null,
      subtotalMinor: 0,
      discountMinor: 0,
      taxMinor: 0,
      taxDetails: [],
      totalMinor: 0,
    });
    expect(out.status).toBe('SUCCEEDED');
    expect(fulfilSpy).toHaveBeenCalledTimes(1);

    await expect(
      billing.checkout('u-1', 'ws-1', {
        purpose: 'WALLET',
        lines: [],
        currency: 'INR',
        couponId: null,
        subtotalMinor: 0,
        discountMinor: 0,
        taxMinor: 0,
        taxDetails: [],
        totalMinor: 0,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('supports bypassPayment ACTIVE plan assignment, user-targeted wallet/plan delegation, and Coupon moduleCodes', async () => {
    const plan = { id: 'plan-pro', status: 'PUBLISHED', isSystem: false, monthlyMinor: 10000, quarterlyMinor: null, annualMinor: null, seatMonthlyMinor: null, seatQuarterlyMinor: null, seatAnnualMinor: null };
    const prisma = {
      $transaction: jest.fn().mockImplementation((fn) => fn(tx)),
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }) },
      workspaceMembership: { findFirst: jest.fn().mockResolvedValue(null) },
      workspace: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([{ id: 'ws-owned' }]) },
      coupon: {
        findMany: jest.fn().mockResolvedValue([{ id: 'c1', code: 'MOD20', planIds: null, moduleCodes: '["HRMS"]', customerIds: null }]),
        count: jest.fn().mockResolvedValue(1),
      },
    } as any;
    const tx = {
      coupon: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockImplementation(({ data }) => ({ id: 'c2', ...data })) },
    } as any;
    const subscriptions = {
      ensure: jest.fn().mockResolvedValue({ id: 'sub-1', workspaceId: 'ws-owned', planCode: 'FREE', status: 'ACTIVE', seats: 0 }),
      plan: jest.fn().mockResolvedValue(plan),
      isPaid: jest.fn().mockReturnValue(true),
      applyPlan: jest.fn().mockResolvedValue({ id: 'sub-1', planId: 'plan-pro', status: 'ACTIVE' }),
    } as any;
    const wallets = { credit: jest.fn().mockResolvedValue(true) } as any;
    const commerce = new CommerceService(
      prisma,
      { log: jest.fn() } as any,
      subscriptions,
      { invalidate: jest.fn() } as any,
      wallets,
      {} as any,
    );

    const admin = { userId: 'admin-1' } as any;
    await expect(
      commerce.assignPlan(admin, 'ws-owned', { planId: plan.id, cycle: 'MONTHLY', status: 'ACTIVE', reason: 'Admin grant test' }),
    ).rejects.toThrow(/payment/i);

    await commerce.assignUserPlan(admin, 'user-1', {
      planId: plan.id,
      cycle: 'MONTHLY',
      status: 'ACTIVE',
      bypassPayment: true,
      reason: 'VIP account plan activation',
    });
    expect(subscriptions.applyPlan).toHaveBeenCalledWith(
      expect.anything(),
      plan,
      expect.objectContaining({ status: 'ACTIVE', periodEnd: undefined }),
      expect.anything(),
      tx,
    );

    const walletRes = await commerce.adjustUserWallet(admin, 'user-1', {
      kind: 'PROMO',
      direction: 'CREDIT',
      amountMinor: 50_000,
      idempotencyKey: 'user-credit-001',
      reason: 'Welcome credit',
    });
    expect(walletRes).toEqual({ workspaceId: 'ws-owned', applied: true });
    expect(wallets.credit).toHaveBeenCalledWith('ws-owned', expect.objectContaining({ kind: 'PROMO', amountMinor: 50_000 }), tx);

    await commerce.saveCoupon(admin, { code: 'hrms50', type: 'PERCENT', value: 50, moduleCodes: ['hrms'] });
    expect(tx.coupon.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ code: 'HRMS50', moduleCodes: '["HRMS"]' }),
    });
    const listed = await commerce.couponList({});
    expect(listed.items[0].moduleCodes).toEqual(['HRMS']);
  });

  it('validates new DTO fields cleanly under global forbidNonWhitelisted pipe', async () => {
    const pipe = new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true });
    const assign = await pipe.transform(
      {
        planId: '11111111-1111-4111-8111-111111111111',
        workspaceId: '22222222-2222-4222-8222-222222222222',
        cycle: 'MONTHLY',
        status: 'ACTIVE',
        bypassPayment: true,
        reason: 'Assign via admin',
      },
      { type: 'body', metatype: AssignUserPlanDto },
    );
    expect(assign.bypassPayment).toBe(true);

    const wallet = await pipe.transform(
      {
        workspaceId: '22222222-2222-4222-8222-222222222222',
        kind: 'PROMO',
        direction: 'CREDIT',
        amountMinor: 10000,
        idempotencyKey: 'key-12345678',
        reason: 'Bonus wallet credit',
      },
      { type: 'body', metatype: AdjustUserWalletDto },
    );
    expect(wallet.kind).toBe('PROMO');

    const coupon = await pipe.transform(
      { code: 'MODTEST', type: 'PERCENT', value: 20, moduleCodes: ['TASK_MANAGEMENT'] },
      { type: 'body', metatype: CouponDto },
    );
    expect(coupon.moduleCodes).toEqual(['TASK_MANAGEMENT']);

    const plainAssign = await pipe.transform(
      {
        planId: '11111111-1111-4111-8111-111111111111',
        cycle: 'YEARLY',
        status: 'COMPLIMENTARY',
        reason: 'Partner grant',
      },
      { type: 'body', metatype: AssignPlanDto },
    );
    expect(plainAssign.status).toBe('COMPLIMENTARY');
  });
});
