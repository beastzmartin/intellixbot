import test from 'node:test';
import assert from 'node:assert/strict';
import { inr, lastDays, limitPayload, usd } from '../../src/lib/admin/ai-control.ts';

test('usd shows sub-cent AI costs with enough digits', () => {
  assert.equal(usd(0), '$0.00');
  assert.equal(usd(0.00002), '$0.000020');
  assert.equal(usd(0.25), '$0.2500');
  assert.equal(usd(1234.5), '$1,234.50');
  assert.equal(usd(-0.000023), '−$0.000023');
  assert.equal(usd(null), '—');
});

test('inr never invents a rate', () => {
  assert.equal(inr(null), '—');
  assert.equal(inr(0.1303), '₹0.1303');
  assert.equal(inr(1500), '₹1,500.00');
});

test('lastDays includes today', () => {
  const now = Date.parse('2026-12-03T10:00:00Z');
  assert.deepEqual(lastDays(7, now), { from: '2026-11-27', to: '2026-12-03' });
  assert.deepEqual(lastDays(1, now), { from: '2026-12-03', to: '2026-12-03' });
});

test('limitPayload shapes the form for the API', () => {
  assert.deepEqual(
    limitPayload({ name: '  Daily cap ', featureRule: '', scopeType: 'ROLE', scopeId: 'MEMBER', metric: 'REQUESTS', period: 'DAY', limitValue: '20', alertAtPct: '' }),
    { name: 'Daily cap', featureRule: null, scopeType: 'ROLE', scopeId: 'MEMBER', metric: 'REQUESTS', period: 'DAY', perMember: true, resetAnchorDay: null, limitValue: 20, enforcement: 'HARD', alertAtPct: null, isActive: true },
  );
  const g = limitPayload({ name: 'All', scopeType: 'GLOBAL', scopeId: 'ignored', metric: 'COST_USD', period: 'MONTH', limitValue: 2.5, enforcement: 'SOFT', alertAtPct: '80', isActive: false });
  assert.equal(g.scopeId, null);
  assert.equal(g.perMember, false);
  assert.equal(g.enforcement, 'SOFT');
  assert.equal(g.alertAtPct, 80);
  assert.equal(g.isActive, false);
});
