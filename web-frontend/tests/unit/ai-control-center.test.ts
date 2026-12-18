import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODEL_CAPABILITY_OPTIONS,
  PROVIDER_SCOPES,
  SELECTION_STRATEGIES,
  featureRuleOptions,
  formatModelPricing,
  inr,
  lastDays,
  limitPayload,
  limitUnit,
  ownershipLabel,
  usd,
} from '../../src/lib/admin/ai-control.ts';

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

test('feature rule choices list a cross-group switch once, without repeating its members', () => {
  const opts = featureRuleOptions(
    [
      { key: 'tasks', label: 'AI Task Creator', features: [{ key: 'tasks.ai_voice', label: 'Voice notes for tasks' }] },
      { key: 'voice', label: 'Voice transcription', crossGroup: true, features: [{ key: 'tasks.ai_voice', label: 'Voice notes for tasks' }] },
    ],
    ['*', 'All AI features'],
  );
  assert.deepEqual(opts, [
    ['*', 'All AI features'],
    ['tasks', 'AI Task Creator (all)'],
    ['tasks.ai_voice', 'AI Task Creator · Voice notes for tasks'],
    ['voice', 'Voice transcription (every group)'],
  ]);
  assert.equal(new Set(opts.map((o) => o[0])).size, opts.length);
});

test('Part 04 control center helpers keep units, strategies, capabilities and ownership accurate', () => {
  assert.equal(limitUnit('SPEECH_CHARS', 1500), '1,500 chars');
  assert.equal(limitUnit('SPEECH_CHARS', 0), '0 chars');
  assert.equal(limitUnit('AUDIO_MINUTES', 12.5), '12.5 min');
  assert.equal(limitUnit('COST_USD', 0.25), '$0.2500');
  assert.equal(limitUnit('REQUESTS', null), '—');

  assert.deepEqual(SELECTION_STRATEGIES.map(([k]) => k), ['PRIMARY_WITH_FALLBACK', 'COST_FIRST', 'LATENCY_FIRST']);
  assert.deepEqual(PROVIDER_SCOPES.map(([k]) => k), ['AUTO', 'OPENROUTER', 'GROQ']);
  assert.ok(MODEL_CAPABILITY_OPTIONS.some(([k]) => k === 'structured_outputs'));
  assert.ok(MODEL_CAPABILITY_OPTIONS.some(([k]) => k === 'translation'));
  assert.ok(MODEL_CAPABILITY_OPTIONS.some(([k]) => k === 'speech'));

  assert.equal(ownershipLabel('PLATFORM'), 'Platform-managed');
  assert.equal(ownershipLabel('WORKSPACE'), 'Workspace-managed (BYOK)');
  assert.equal(ownershipLabel('DISABLED'), 'Disabled');
  assert.equal(ownershipLabel('UNAVAILABLE'), 'Unavailable');

  assert.equal(formatModelPricing({ kind: 'TEXT', pricing: { status: 'UNKNOWN' } }), 'Unverified (BYOK only)');
  assert.equal(
    formatModelPricing({ kind: 'TEXT', pricing: { status: 'PUBLISHED', promptPerMillionUsd: 0.05, completionPerMillionUsd: 0.08 } }),
    '$0.05 / $0.08 per 1M',
  );
  assert.equal(
    formatModelPricing({ kind: 'TRANSCRIPTION', pricing: { status: 'PUBLISHED', audioPerHourUsd: 0.04 } }),
    '$0.04 / hr',
  );
  assert.equal(
    formatModelPricing({ kind: 'TRANSCRIPTION', pricing: { status: 'PUBLISHED', audioPerSecondUsd: 0.0000308333333 } }),
    '$0.111 / hr',
  );
  assert.equal(
    formatModelPricing({ kind: 'SPEECH', pricing: { status: 'PUBLISHED', perMillionCharactersUsd: 50 } }),
    '$50 / 1M chars',
  );
});
