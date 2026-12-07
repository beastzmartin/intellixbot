import {costSummary, type Estimate} from '../../src/features/automations/studio/mobileCost';
import {emptyForm, moveStep} from '../../src/features/automations/studio/mobileEditor';

const base: Estimate = {estimatedAt: '2026-12-07T00:00:00Z', billingVisible: true, range: null, spend: null, steps: []};

describe('mobile editor cost summary (server figures only)', () => {
  it('says there are no paid steps when the server lists none', () => {
    expect(costSummary(base).headline).toMatch(/No paid steps/);
  });
  it('formats an exact and a ranged per-run cost from the server range', () => {
    expect(costSummary({...base, range: {minMinor: 150, maxMinor: 150, currency: 'INR', exact: true}}).headline).toMatch(/1\.50 per run/);
    expect(costSummary({...base, range: {minMinor: 0, maxMinor: 300, currency: 'INR', exact: false}}).headline).toMatch(/–/);
  });
  it('flags wallet-blocked paid steps, paused spending and over-budget runs', () => {
    const notes = costSummary({
      ...base,
      range: {minMinor: 0, maxMinor: 500, currency: 'INR', exact: false},
      spend: {paused: true, monthlyBudgetMinor: 100},
      steps: [{nodeId: 'a', title: 'Paid', classification: 'PER_USE', estimate: {kind: 'UNAVAILABLE', reason: 'BILLING_CONTRACT_MISSING'}}],
    }).notes.join(' ');
    expect(notes).toMatch(/Central Wallet/);
    expect(notes).toMatch(/paused/);
    expect(notes).toMatch(/budget/);
  });
  it('hides amounts from people without billing access', () => {
    const r = costSummary({...base, billingVisible: false, steps: [{nodeId: 'a', title: 'Paid', classification: 'PER_USE', estimate: {kind: 'HIDDEN', reason: 'x'}}]});
    expect(r.headline).toMatch(/billing access/);
  });
});

describe('mobile step reorder', () => {
  it('swaps neighbours and ignores out-of-range moves', () => {
    const f = {...emptyForm(), steps: [{kind: 'comment' as const, content: 'a'}, {kind: 'comment' as const, content: 'b'}]};
    expect(moveStep(f, 0, 1).steps.map(s => (s.kind === 'comment' ? s.content : ''))).toEqual(['b', 'a']);
    expect(moveStep(f, 0, -1)).toBe(f);
    expect(moveStep(f, 1, 1)).toBe(f);
  });
});
