/**
 * Unified commerce, pure parts (Master Prompt 01): entitlement resolution and aggregation policy, lifecycle
 * validity, exact money settlement, wallet bucket eligibility, catalog publication.
 */
import { PlanTerms, LIMIT_KEYS } from '../../src/modules/saas/core/catalog';
import {
  isPurchasable,
  moduleOffer,
  planOffer,
  purchasability,
  isGrantable,
} from '../../src/modules/saas/commerce/catalog-contract';
import {
  BUCKET_POLICY,
  PAID_OWN_GRACE_MS,
} from '../../src/modules/saas/commerce/commerce.constants';
import {
  ModuleSourceInput,
  isModuleSourceValid,
  mirrorTerms,
  resolveEntitlements,
} from '../../src/modules/saas/commerce/entitlement-resolver';
import {
  ceilDiv,
  multiplyNanosByRate,
  parseDecimal,
  rateScaledNanosToMinorCeil,
  sumMinor,
  usdNanosToCentsCeil,
} from '../../src/modules/saas/commerce/money';
import { eligibleBuckets, planSpend } from '../../src/modules/saas/commerce/wallet-policy';

const NOW = new Date('2026-12-19T00:00:00.000Z');
const day = 86_400_000;

const plan = (
  code: string,
  modules: string[],
  seats: number | null = 10,
  extra: Partial<Record<string, number | null>> = {},
): PlanTerms => ({
  planCode: code,
  planName: code === 'PRO' ? 'Pro' : code,
  currency: 'INR',
  pricingModel: 'FIXED',
  prices: { MONTHLY: 1000, QUARTERLY: null, YEARLY: null },
  seatPrices: { MONTHLY: null, QUARTERLY: null, YEARLY: null },
  includedSeats: seats ?? 0,
  maxSeats: null,
  supportLevel: 'STANDARD',
  modules,
  limits: {
    ...Object.fromEntries(LIMIT_KEYS.map((k) => [k, null])),
    seats,
    storage_mb: 5120,
    ...extra,
  },
});

const mod = (
  code: string,
  keys: string[],
  o: Partial<ModuleSourceInput> = {},
): ModuleSourceInput => ({
  code,
  name: code,
  status: 'ACTIVE',
  source: 'PAID_ADDON',
  anchor: 'SUBSCRIPTION',
  startsAt: null,
  endsAt: null,
  seats: 3,
  entitlementKeys: keys,
  ...o,
});

const base = (terms: PlanTerms, extraSeats = 0) => ({ terms, extraSeats });
const input = (o: Partial<Parameters<typeof resolveEntitlements>[0]>) => ({
  base: null,
  modules: [],
  subscriptionStatus: 'ACTIVE',
  coreKeys: ['employees', 'departments'],
  trialExcludedKeys: [],
  trialMemberLimit: 5,
  now: NOW,
  ...o,
});

describe('entitlement resolver (DEC-491)', () => {
  it('composes a base plan with purchased modules: PRO + Tasks + Attendance + HRMS, then + Inventory', () => {
    const pro = plan('PRO', ['tasks', 'projects', 'attendance']);
    const before = resolveEntitlements(
      input({ base: base(pro), modules: [mod('HRMS', ['hrms', 'hrms_directory'])] }),
    );
    const after = resolveEntitlements(
      input({
        base: base(pro),
        modules: [mod('HRMS', ['hrms', 'hrms_directory']), mod('INVENTORY_MASTER', ['inventory'])],
      }),
    );
    for (const k of ['tasks', 'projects', 'attendance', 'hrms', 'hrms_directory']) {
      expect(before.modules.has(k)).toBe(true);
      expect(after.modules.has(k)).toBe(true);
    }
    expect(after.modules.has('inventory')).toBe(true);
    expect(before.modules.has('inventory')).toBe(false);
    expect(after.planCode).toBe('PRO');
    expect(after.planName).toBe('Pro + HRMS + INVENTORY_MASTER');
    // Plan limits stay the plan's; modules never sum into them
    expect(after.limits.seats).toBe(10);
    expect(after.limits.storage_mb).toBe(5120);
  });

  it('does not gate plan-included keys behind module seats, but gates module-only keys', () => {
    const pro = plan('PRO', ['tasks', 'attendance']);
    const r = resolveEntitlements(
      input({
        base: base(pro),
        modules: [mod('TASK_MANAGEMENT', ['tasks', 'custom_fields']), mod('HRMS', ['hrms'])],
      }),
    );
    expect(r.seatModules.has('tasks')).toBe(false);
    expect(r.seatModules.get('custom_fields')).toEqual(['TASK_MANAGEMENT']);
    expect(r.seatModules.get('hrms')).toEqual(['HRMS']);
    // Both sources are recorded for the overlapping key
    expect(
      r.sources
        .get('tasks')!
        .map((s) => s.source)
        .sort(),
    ).toEqual(['BASE_PLAN', 'PAID_ADDON']);
  });

  it('module-only workspaces keep the legacy shape: core keys, unlimited limits, every module key seat-gated', () => {
    const r = resolveEntitlements(input({ modules: [mod('TASK_MANAGEMENT', ['tasks'])] }));
    expect(r.planCode).toBe('MODULAR');
    expect([...r.modules].sort()).toEqual(['departments', 'employees', 'tasks']);
    expect(Object.values(r.limits).every((v) => v === null)).toBe(true);
    expect(r.seatModules.get('tasks')).toEqual(['TASK_MANAGEMENT']);
    expect(r.seatModules.has('employees')).toBe(false);
  });

  it('a module-only trial caps members and drops excluded keys; a base plan trial keeps its own terms', () => {
    const t = resolveEntitlements(
      input({
        subscriptionStatus: 'TRIAL',
        trialExcludedKeys: ['departments'],
        modules: [mod('T', ['tasks'], { source: 'TRIAL' })],
      }),
    );
    expect(t.limits.seats).toBe(5);
    expect(t.modules.has('departments')).toBe(false);
    const p = resolveEntitlements(
      input({
        subscriptionStatus: 'TRIAL',
        trialExcludedKeys: ['tasks'],
        base: base(plan('PRO', ['tasks'])),
      }),
    );
    expect(p.modules.has('tasks')).toBe(true);
    expect(p.limits.seats).toBe(10);
  });

  it('a module trial that ended unpaid keeps its member cap and exclusions until something is paid', () => {
    const ended = resolveEntitlements(input({ subscriptionStatus: 'GRACE_PERIOD', trialExcludedKeys: ['departments'], modules: [mod('T', ['tasks'], { source: 'TRIAL' })] }));
    expect(ended.limits.seats).toBe(5);
    expect(ended.modules.has('departments')).toBe(false);
    const paid = resolveEntitlements(input({ subscriptionStatus: 'ACTIVE', trialExcludedKeys: ['departments'], modules: [mod('T', ['tasks'], { source: 'PAID_ADDON' })] }));
    expect(paid.limits.seats).toBeNull();
    expect(paid.modules.has('departments')).toBe(true);
  });

  it('adds extra plan seats to the plan seat limit only (never to unlimited)', () => {
    expect(
      resolveEntitlements(input({ base: base(plan('PRO', ['tasks'], 10), 4) })).limits.seats,
    ).toBe(14);
    expect(
      resolveEntitlements(input({ base: base(plan('ENT', ['tasks'], null), 4) })).limits.seats,
    ).toBeNull();
  });

  it('when one source lapses another source keeps the same key', () => {
    const pro = plan('PRO', ['tasks']);
    const grantEnded = mod('TASK_MANAGEMENT', ['tasks', 'custom_fields'], {
      source: 'COMPLIMENTARY_GRANT',
      anchor: 'OWN',
      endsAt: new Date(NOW.getTime() - day),
    });
    const r = resolveEntitlements(input({ base: base(pro), modules: [grantEnded] }));
    expect(r.modules.has('tasks')).toBe(true); // still from the plan
    expect(r.modules.has('custom_fields')).toBe(false); // only the grant gave it
    expect(r.lapsedModules).toEqual(['TASK_MANAGEMENT']);
  });

  it('removed items grant nothing; scheduled removals keep access until they take effect', () => {
    const r = resolveEntitlements(
      input({
        modules: [
          mod('A', ['tasks'], { status: 'REMOVED' }),
          mod('B', ['hrms'], { status: 'SCHEDULED_REMOVAL' }),
        ],
      }),
    );
    expect(r.modules.has('tasks')).toBe(false);
    expect(r.modules.has('hrms')).toBe(true);
  });

  it('mirrors terms for older readers without double counting extra seats', () => {
    const b = base(plan('PRO', ['tasks'], 10), 3);
    const r = resolveEntitlements(input({ base: b, modules: [mod('HRMS', ['hrms'])] }));
    const t = mirrorTerms(r, b, 'INR');
    expect(t.limits.seats).toBe(10);
    expect(t.modules).toEqual(expect.arrayContaining(['tasks', 'hrms']));
    expect(t.planCode).toBe('PRO');
  });
});

describe('source validity and lifecycle', () => {
  it('open-ended sources never lapse by date', () => {
    expect(
      isModuleSourceValid(
        mod('A', [], { anchor: 'OWN', endsAt: null, source: 'COMPLIMENTARY_GRANT' }),
        new Date('2099-01-01'),
      ),
    ).toBe(true);
  });
  it('subscription-anchored sources follow the subscription (no date check)', () => {
    expect(
      isModuleSourceValid(
        mod('A', [], { anchor: 'SUBSCRIPTION', endsAt: new Date('2000-01-01') }),
        NOW,
      ),
    ).toBe(true);
  });
  it('complimentary and trial sources end exactly on time; paid OWN sources get the renewal grace', () => {
    const ended = new Date(NOW.getTime() - 1000);
    expect(
      isModuleSourceValid(
        mod('A', [], { anchor: 'OWN', endsAt: ended, source: 'COMPLIMENTARY_GRANT' }),
        NOW,
      ),
    ).toBe(false);
    expect(
      isModuleSourceValid(mod('A', [], { anchor: 'OWN', endsAt: ended, source: 'TRIAL' }), NOW),
    ).toBe(false);
    expect(
      isModuleSourceValid(
        mod('A', [], { anchor: 'OWN', endsAt: ended, source: 'PAID_ADDON' }),
        NOW,
      ),
    ).toBe(true);
    expect(
      isModuleSourceValid(
        mod('A', [], {
          anchor: 'OWN',
          endsAt: new Date(NOW.getTime() - PAID_OWN_GRACE_MS - 1),
          source: 'PAID_ADDON',
        }),
        NOW,
      ),
    ).toBe(false);
  });
  it('a source that has not started grants nothing yet', () => {
    expect(
      isModuleSourceValid(
        mod('A', [], { anchor: 'OWN', startsAt: new Date(NOW.getTime() + day) }),
        NOW,
      ),
    ).toBe(false);
  });
});

describe('exact money (DEC-495)', () => {
  it('never rounds float noise up into an extra paisa', () => {
    // 0.1 + 0.2 USD at rate 100 = 30.00 INR exactly; float math gives 30.000000000000004 and ceil -> 3001 paise
    const nanos = 100_000_000n + 200_000_000n;
    const scaled = multiplyNanosByRate(nanos, '100');
    expect(rateScaledNanosToMinorCeil(scaled)).toBe(3000n);
    expect(Math.ceil((0.1 + 0.2) * 100 * 100)).toBe(3001); // the float path this replaces
  });
  it('settles a sum of many tiny charges exactly, rounding up once at the end', () => {
    // 1,000,000 requests of 7 nanos at 83.123456 INR/USD
    const total = 7n * 1_000_000n;
    expect(rateScaledNanosToMinorCeil(multiplyNanosByRate(total, '83.123456'))).toBe(59n); // 0.5818... INR -> 59 paise
    expect(usdNanosToCentsCeil(10_000_001n)).toBe(2n);
    expect(usdNanosToCentsCeil(10_000_000n)).toBe(1n);
  });
  it('parses decimals and divides exactly', () => {
    expect(parseDecimal('83.123456')).toEqual({ units: 83123456n, scale: 6 });
    expect(parseDecimal('-0.5')).toEqual({ units: -5n, scale: 1 });
    expect(() => parseDecimal('1e3')).toThrow();
    expect(ceilDiv(7n, 2n)).toBe(4n);
    expect(ceilDiv(-7n, 2n)).toBe(-3n);
    expect(multiplyNanosByRate(5n, '0.001')).toBe('0.005');
  });
  it('accepts PostgreSQL NUMERIC text with any scale', () => {
    expect(rateScaledNanosToMinorCeil('30000000000.000000')).toBe(3000n);
    expect(rateScaledNanosToMinorCeil('0')).toBe(0n);
  });
  it('guards wallet integer ranges', () => {
    expect(sumMinor([1, 2, 3])).toBe(6);
    expect(() => sumMinor([2_147_483_647, 1])).toThrow();
    expect(() => sumMinor([1.5])).toThrow();
  });
});

describe('wallet bucket eligibility (DEC-493)', () => {
  it('spends PROMO -> PREPAID -> CASH for usage', () => {
    const p = planSpend({ PROMO: 50, PREPAID: 30, CASH: 100 }, 120, 'NOTIFICATION_USAGE');
    expect(p.ok).toBe(true);
    expect(p.allocations).toEqual([
      { bucket: 'PROMO', amountMinor: 50 },
      { bucket: 'PREPAID', amountMinor: 30 },
      { bucket: 'CASH', amountMinor: 40 },
    ]);
  });
  it('restricted promotional credit never pays for a subscription or module', () => {
    expect(eligibleBuckets('MODULE')).toEqual(['CASH']);
    const p = planSpend({ PROMO: 1000, PREPAID: 1000, CASH: 10 }, 100, 'MODULE');
    expect(p.ok).toBe(false);
    expect(p.availableMinor).toBe(10);
    expect(BUCKET_POLICY.PROMO.refundableToCustomer).toBe(false);
  });
  it('never spends money that active holds reserve', () => {
    // 80 reserved by holds is taken from PROMO first, so only CASH 20 + PROMO 0 remain for usage
    expect(planSpend({ PROMO: 50, CASH: 50 }, 30, 'NOTIFICATION_USAGE', 80).ok).toBe(false);
    expect(planSpend({ PROMO: 50, CASH: 50 }, 20, 'NOTIFICATION_USAGE', 80).allocations).toEqual([
      { bucket: 'CASH', amountMinor: 20 },
    ]);
  });
  it('rejects fractional or negative amounts', () => {
    expect(() => planSpend({ CASH: 10 }, 1.5, 'MODULE')).toThrow();
    expect(() => planSpend({ CASH: -1 }, 1, 'MODULE')).toThrow();
  });
});

describe('catalog contract (DEC-494)', () => {
  it('distinguishes free on purpose from not priced', () => {
    const draft = moduleOffer({
      code: 'X',
      status: 'PUBLISHED',
      baseMonthlyMinor: 0,
      seatMonthlyMinor: 0,
      priceConfigured: false,
    });
    const free = moduleOffer({
      code: 'X',
      status: 'PUBLISHED',
      baseMonthlyMinor: 0,
      seatMonthlyMinor: 0,
      priceConfigured: true,
    });
    expect(purchasability(draft)).toBe('PRICE_MISSING');
    expect(isPurchasable(free)).toBe(true);
  });
  it('drafts and hidden plans are never sold, but drafts can be granted', () => {
    expect(
      purchasability(
        planOffer({
          code: 'P',
          status: 'DRAFT',
          visibility: 'PUBLIC',
          monthlyMinor: 100,
          quarterlyMinor: null,
          annualMinor: null,
        }),
      ),
    ).toBe('NOT_PUBLISHED');
    expect(
      purchasability(
        planOffer({
          code: 'P',
          status: 'PUBLISHED',
          visibility: 'HIDDEN',
          monthlyMinor: 100,
          quarterlyMinor: null,
          annualMinor: null,
        }),
      ),
    ).toBe('HIDDEN');
    expect(
      purchasability(
        planOffer({
          code: 'P',
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
          monthlyMinor: null,
          quarterlyMinor: null,
          annualMinor: null,
        }),
      ),
    ).toBe('PRICE_MISSING');
    expect(isGrantable({ status: 'DRAFT' })).toBe(true);
    expect(isGrantable({ status: 'ARCHIVED' })).toBe(false);
  });
});
