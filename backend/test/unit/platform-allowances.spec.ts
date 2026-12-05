import { AllowancesService } from '../../src/modules/saas/core/allowances.service';
import { SETTING_DEFAULTS } from '../../src/modules/saas/core/platform-settings.service';
import { ModularBillingService } from '../../src/modules/saas/modular/modular-billing.service';

type Grant = { kind: string; userId?: string | null; workspaceId?: string | null; quantity: number; source?: string; startsAt?: Date; expiresAt?: Date | null };

const NOW = new Date();
const FIXED = new Date('2027-01-15T00:00:00.000Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

/** A tiny in-memory stand-in for the grant ledger, evaluating the same where-clauses the service builds. */
function ledger(grants: Grant[]) {
  const rows = grants.map((g) => ({ source: 'PURCHASE', startsAt: day(-400), expiresAt: null, userId: null, workspaceId: null, ...g }));
  const match = (g: (typeof rows)[number], w: any): boolean => {
    if (w.kind && g.kind !== w.kind) return false;
    if (w.userId !== undefined && g.userId !== w.userId) return false;
    if (w.workspaceId !== undefined && g.workspaceId !== w.workspaceId) return false;
    if (w.source && g.source !== w.source) return false;
    if (w.startsAt?.lte && g.startsAt > w.startsAt.lte) return false;
    if (w.expiresAt) {
      if (w.expiresAt.not === null && g.expiresAt === null) return false;
      if (w.expiresAt.lte && !(g.expiresAt && g.expiresAt <= w.expiresAt.lte)) return false;
      if (w.expiresAt.gt && !(g.expiresAt && g.expiresAt > w.expiresAt.gt)) return false;
    }
    if (w.OR && !w.OR.some((o: any) => (o.expiresAt === null ? g.expiresAt === null : g.expiresAt && g.expiresAt > o.expiresAt.gt))) return false;
    return true;
  };
  return {
    rows,
    aggregate: jest.fn(async ({ where }: any) => ({ _sum: { quantity: rows.filter((g) => match(g, where)).reduce((n, g) => n + g.quantity, 0) || null } })),
    findFirst: jest.fn(async ({ where }: any) => rows.filter((g) => match(g, where)).sort((a, b) => (b.expiresAt?.getTime() || 0) - (a.expiresAt?.getTime() || 0))[0] || null),
    findMany: jest.fn(async ({ where }: any) => rows.filter((g) => match(g, where))),
    count: jest.fn(async ({ where }: any) => rows.filter((g) => match(g, where)).length),
    create: jest.fn(async ({ data }: any) => data),
  };
}

function make(overrides: Record<string, unknown> = {}, grants: Grant[] = [], opts: { owned?: number; members?: number; workspaces?: Array<{ id: string }>; ws?: { ownerId: string; type: string } } = {}) {
  const settings = { all: jest.fn(async () => ({ ...SETTING_DEFAULTS, ...overrides })) };
  const g = ledger(grants);
  const prisma = {
    platformAllowanceGrant: g,
    workspace: {
      count: jest.fn(async () => opts.owned ?? 0),
      findUnique: jest.fn(async () => opts.ws ?? { ownerId: 'u1', type: 'TEAM' }),
      findMany: jest.fn(async ({ take }: { take: number }) => (opts.workspaces ?? []).slice(0, take)),
    },
    workspaceMembership: { count: jest.fn(async () => opts.members ?? 0) },
  };
  return { svc: new AllowancesService(prisma as never, settings as never), prisma, settings };
}

describe('AllowancesService', () => {
  it('defaults to 5 free workspaces per owner and 3 free members per workspace', async () => {
    const { svc } = make();
    expect(await svc.workspaces('u1')).toMatchObject({ free: 5, extra: 0, limit: 5, owned: 0, paid: 0, periodEnd: null });
    expect(await svc.members('w1')).toMatchObject({ free: 3, extra: 0, limit: 3 });
  });

  it('counts only purchased slots whose monthly period covers now, plus admin grants', async () => {
    const { svc } = make({}, [
      { kind: 'WORKSPACE', userId: 'u1', quantity: 2, startsAt: day(-10), expiresAt: day(20), workspaceId: 'pay' },
      { kind: 'WORKSPACE', userId: 'u1', quantity: 5, startsAt: day(-40), expiresAt: day(-10) },
      { kind: 'WORKSPACE', userId: 'u1', quantity: 1, source: 'ADMIN' },
      { kind: 'MEMBER', workspaceId: 'w1', quantity: 4, startsAt: day(-1), expiresAt: day(29) },
    ]);
    const w = await svc.workspaces('u1');
    expect(w).toMatchObject({ extra: 3, limit: 8, paid: 2, payerWorkspaceId: 'pay' });
    expect(w.periodEnd).toEqual(day(20));
    expect(await svc.members('w1')).toMatchObject({ extra: 4, limit: 7, paid: 4 });
  });

  it('reports nothing paid once the period has ended', async () => {
    const { svc } = make({}, [{ kind: 'MEMBER', workspaceId: 'w1', quantity: 4, startsAt: day(-40), expiresAt: day(-10) }]);
    expect(await svc.members('w1')).toMatchObject({ extra: 0, limit: 3, paid: 0 });
  });

  it('treats an empty free count as no limit and uses admin monthly prices', async () => {
    const { svc } = make({ 'billing.allowance.freeWorkspaces': null, 'billing.allowance.memberPriceMinor': 9900, 'billing.currencies': ['USD'] });
    expect((await svc.workspaces('u1')).limit).toBeNull();
    expect(await svc.members('w1')).toMatchObject({ priceMinor: 9900, currency: 'USD' });
  });

  it('holds a workspace read-only only after paid member slots lapse beyond the grace period', async () => {
    const lapsed = [{ kind: 'MEMBER', workspaceId: 'w1', quantity: 2, startsAt: day(-60), expiresAt: day(-30) }];
    expect(await make({ 'saas.graceDays': 7 }, lapsed, { members: 5 }).svc.overdue('w1')).toBe('MEMBERS');
    // within grace
    expect(await make({ 'saas.graceDays': 7 }, [{ ...lapsed[0], expiresAt: day(-3) }], { members: 5 }).svc.overdue('w1')).toBeNull();
    // back within the free allowance
    expect(await make({ 'saas.graceDays': 7 }, lapsed, { members: 3 }).svc.overdue('w1')).toBeNull();
    // over the free allowance but never bought anything: grandfathered, never held
    expect(await make({ 'saas.graceDays': 7 }, [], { members: 9 }).svc.overdue('w1')).toBeNull();
  });

  it('holds only the owner\'s newest workspaces beyond the allowance after workspace slots lapse', async () => {
    const lapsed = [{ kind: 'WORKSPACE', userId: 'u1', quantity: 1, startsAt: day(-60), expiresAt: day(-30) }];
    const workspaces = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }));
    expect(await make({ 'saas.graceDays': 7 }, lapsed, { workspaces }).svc.overdue('e')).toBeNull();
    expect(await make({ 'saas.graceDays': 7 }, lapsed, { workspaces }).svc.overdue('f')).toBe('WORKSPACES');
  });

  it('lists periods ending soon that are not renewed yet', async () => {
    const { svc } = make({}, [
      { kind: 'MEMBER', workspaceId: 'w1', quantity: 2, startsAt: day(-25), expiresAt: day(5) },
      { kind: 'MEMBER', workspaceId: 'w2', quantity: 1, startsAt: day(-25), expiresAt: day(5) },
      { kind: 'MEMBER', workspaceId: 'w2', quantity: 1, startsAt: day(5), expiresAt: day(36) },
    ]);
    const due = await svc.dueForRenewal(NOW, 7);
    expect(due).toEqual([{ kind: 'MEMBER', id: 'w1', quantity: 2, periodEnd: day(5), payerWorkspaceId: 'w1' }]);
  });
});

describe('ModularBillingService.allowanceQuote (monthly)', () => {
  function billing(allowance: Record<string, unknown>) {
    const svc = Object.create(ModularBillingService.prototype) as ModularBillingService;
    Object.assign(svc, {
      subscriptions: { ensure: jest.fn(async () => ({ id: 's1', customerId: null })) },
      allowances: { members: jest.fn(async () => allowance), workspaces: jest.fn(async () => allowance) },
      taxRule: jest.fn(async () => ({ mode: 'NONE', rateBps: 0, sellerStateCode: '', buyerStateCode: '' })),
    });
    return svc;
  }
  const base = { free: 3, extra: 0, limit: 3, priceMinor: 10_000, currency: 'INR', paid: 0, periodEnd: null, payerWorkspaceId: null };

  it('charges a full month from today when no period is running', async () => {
    const q = await billing(base).allowanceQuote('w1', { kind: 'MEMBER', quantity: 2, mode: 'ADD', ownerId: 'u1' }, FIXED);
    expect(q.totalMinor).toBe(20_000);
    expect(q.allowance).toMatchObject({ mode: 'ADD', periodStart: FIXED.toISOString(), periodEnd: '2027-02-15T00:00:00.000Z' });
  });

  it('prorates added slots to the running period so they renew together', async () => {
    const end = new Date('2027-01-30T00:00:00.000Z'); // 15 of 31 days left
    const q = await billing({ ...base, paid: 2, periodEnd: end }).allowanceQuote('w1', { kind: 'MEMBER', quantity: 1, mode: 'ADD', ownerId: 'u1' }, FIXED);
    expect(q.totalMinor).toBe(Math.ceil((10_000 * 15) / 31));
    expect(q.allowance?.periodEnd).toBe(end.toISOString());
  });

  it('prices the next month from the current period end on renewal', async () => {
    const end = new Date('2027-01-30T00:00:00.000Z');
    const q = await billing({ ...base, paid: 2, periodEnd: end }).allowanceQuote('w1', { kind: 'MEMBER', quantity: 3, mode: 'RENEW', ownerId: 'u1' }, FIXED);
    expect(q.totalMinor).toBe(30_000);
    expect(q.allowance).toMatchObject({ mode: 'RENEW', periodStart: end.toISOString(), periodEnd: '2027-02-28T00:00:00.000Z' });
  });

  it('refuses when slots are not on sale', async () => {
    await expect(billing({ ...base, priceMinor: 0 }).allowanceQuote('w1', { kind: 'MEMBER', quantity: 1, mode: 'ADD', ownerId: 'u1' }, FIXED)).rejects.toMatchObject({ response: { code: 'NOT_FOR_SALE' } });
  });
});
