import {
  ModuleTerms,
  addCycle,
  assertSeats,
  bestBundle,
  billableSeats,
  computeTax,
  cycleShare,
  monthlyValue,
  moduleCycleLines,
  prorate,
  referenceKey,
  remainingShare,
  sum,
  totals,
} from '../../src/modules/saas/modular/pricing';

const tasks: ModuleTerms = {
  code: 'TASK_MANAGEMENT',
  name: 'Task Management',
  currency: 'INR',
  baseMonthlyMinor: 99_900,
  baseYearlyMinor: 999_000,
  seatMonthlyMinor: 14_900,
  seatYearlyMinor: 149_000,
  discountBps: 0,
  minSeats: 3,
  includedSeats: 2,
  maxSeats: 500,
  entitlementKeys: ['tasks', 'projects'],
};
const attendance: ModuleTerms = { ...tasks, code: 'ATTENDANCE', name: 'Attendance', baseMonthlyMinor: 49_900, baseYearlyMinor: 499_000, seatMonthlyMinor: 9_900, seatYearlyMinor: 99_000, minSeats: 1, includedSeats: 0, entitlementKeys: ['attendance'] };
const noTax = { mode: 'NONE' as const, rateBps: 0, sellerStateCode: '', buyerStateCode: '' };

describe('Modular pricing engine', () => {
  it('charges the base fee plus seats above the included ones', () => {
    const l = moduleCycleLines(tasks, 'MONTHLY', 10);
    expect(l.map((x) => [x.kind, x.quantity, x.amountMinor])).toEqual([
      ['BASE', 1, 99_900],
      ['SEATS', 8, 8 * 14_900],
    ]);
    expect(sum(l)).toBe(99_900 + 119_200);
  });

  it('bills the minimum seats even when fewer are requested, and never negative seats', () => {
    expect(billableSeats(tasks, 1)).toBe(1); // max(1, 3) - 2
    expect(billableSeats(tasks, 2)).toBe(1);
    expect(billableSeats({ ...tasks, includedSeats: 10 }, 5)).toBe(0);
  });

  it('enforces minimum, maximum and whole seats', () => {
    expect(() => assertSeats(tasks, 2)).toThrow(/at least 3/);
    expect(() => assertSeats(tasks, 501)).toThrow(/up to 500/);
    expect(() => assertSeats(tasks, 2.5)).toThrow(/whole number/);
    expect(() => assertSeats(tasks, 3)).not.toThrow();
  });

  it('uses yearly prices and applies the standing module discount', () => {
    const l = moduleCycleLines({ ...tasks, discountBps: 1000 }, 'YEARLY', 3);
    const gross = 999_000 + 149_000;
    expect(l.find((x) => x.kind === 'MODULE_DISCOUNT')?.amountMinor).toBe(-Math.round(gross * 0.1));
    expect(sum(l)).toBe(gross - Math.round(gross * 0.1));
  });

  it('spreads yearly prices over twelve months for recurring value', () => {
    expect(monthlyValue(tasks, 'YEARLY', 3)).toBe(Math.round((999_000 + 149_000) / 12));
    expect(monthlyValue(tasks, 'MONTHLY', 3)).toBe(99_900 + 14_900);
  });

  it('picks the single best complete bundle and never stacks bundles', () => {
    const bundles = [
      { code: 'B10', name: 'Pair', moduleCodes: ['TASK_MANAGEMENT', 'ATTENDANCE'], discountBps: 1000 },
      { code: 'B15', name: 'Better pair', moduleCodes: ['TASK_MANAGEMENT', 'ATTENDANCE'], discountBps: 1500 },
      { code: 'X', name: 'Incomplete', moduleCodes: ['TASK_MANAGEMENT', 'HR'], discountBps: 5000 },
    ];
    const b = bestBundle(bundles, { TASK_MANAGEMENT: 100_000, ATTENDANCE: 50_000 });
    expect(b?.bundle.code).toBe('B15');
    expect(b?.line.amountMinor).toBe(-22_500);
    expect(bestBundle(bundles, { TASK_MANAGEMENT: 100_000 })).toBeNull();
  });

  it('prorates to the unused part of the period, rounding charges up', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    const end = new Date('2026-01-31T00:00:00Z');
    const now = new Date('2026-01-16T00:00:00Z');
    expect(remainingShare(start, end, now)).toBeCloseTo(0.5, 5);
    expect(remainingShare(start, end, end)).toBe(0);
    expect(remainingShare(start, end, new Date('2025-12-01'))).toBe(1);
    const p = prorate([{ kind: 'BASE', description: 'x', quantity: 1, unitMinor: 1001, amountMinor: 1001 }], 0.5, 'half');
    expect(p[0].amountMinor).toBe(501);
  });

  it('measures proration against one cycle, so early-renewed periods are charged in full', () => {
    const end = new Date('2027-03-01T00:00:00Z');
    expect(cycleShare(end, 'MONTHLY', new Date('2027-02-15T00:00:00Z'))).toBeCloseTo(14 / 28, 5);
    // Renewed early: more than one cycle is left
    expect(cycleShare(new Date('2027-04-01T00:00:00Z'), 'MONTHLY', new Date('2027-02-15T00:00:00Z'))).toBeGreaterThan(1);
    const p = prorate([{ kind: 'SEATS', description: 'x', quantity: 1, unitMinor: 1000, amountMinor: 1000 }], 1.5, 'more');
    expect(p[0].amountMinor).toBe(1500);
    expect(cycleShare(end, 'YEARLY', end)).toBe(0);
  });

  it('applies coupons after line discounts and taxes after every discount', () => {
    const lines = [...moduleCycleLines(tasks, 'MONTHLY', 3), { kind: 'BUNDLE_DISCOUNT' as const, description: 'b', quantity: 1, unitMinor: -10_000, amountMinor: -10_000 }];
    const t = totals(lines, 5_000, { mode: 'GST', rateBps: 1800, sellerStateCode: '29', buyerStateCode: '27' });
    const net = 99_900 + 14_900 - 10_000 - 5_000;
    expect(t.subtotalMinor).toBe(114_800);
    expect(t.discountMinor).toBe(15_000);
    expect(t.taxDetails).toEqual([{ name: 'IGST', rateBps: 1800, amountMinor: Math.round(net * 0.18) }]);
    expect(t.totalMinor).toBe(net + Math.round(net * 0.18));
  });

  it('caps a coupon at the remaining amount', () => {
    const t = totals(moduleCycleLines(attendance, 'MONTHLY', 1), 1_000_000, noTax);
    expect(t.totalMinor).toBe(0);
    expect(t.discountMinor).toBe(t.subtotalMinor);
  });

  it('splits GST within a state, charges IGST across states, and none on exports', () => {
    expect(computeTax(10_001, { mode: 'GST', rateBps: 1800, sellerStateCode: '29', buyerStateCode: '29' })).toEqual([
      { name: 'CGST', rateBps: 900, amountMinor: 900 },
      { name: 'SGST', rateBps: 900, amountMinor: 900 },
    ]);
    expect(computeTax(10_000, { mode: 'GST', rateBps: 1800, sellerStateCode: '29', buyerStateCode: '07' })[0].name).toBe('IGST');
    expect(computeTax(10_000, { mode: 'GST', rateBps: 1800, sellerStateCode: '29', buyerStateCode: '', sellerCountry: 'IN', buyerCountry: 'US' })).toEqual([]);
    expect(computeTax(10_000, { mode: 'FLAT', rateBps: 500, sellerStateCode: '', buyerStateCode: '' })).toEqual([{ name: 'Tax', rateBps: 500, amountMinor: 500 }]);
    expect(computeTax(10_000, noTax)).toEqual([]);
  });

  it('adds billing cycles without overflowing short months', () => {
    expect(addCycle(new Date('2026-01-31T10:00:00Z'), 'MONTHLY').toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addCycle(new Date('2028-02-29T00:00:00Z'), 'YEARLY').toISOString()).toBe('2029-02-28T00:00:00.000Z');
  });

  it('normalises payment references for duplicate detection', () => {
    expect(referenceKey(' utr-1234 5678/ab ')).toBe('UTR12345678AB');
    expect(referenceKey('UTR12345678AB')).toBe(referenceKey('utr 1234-5678 ab'));
  });
});
