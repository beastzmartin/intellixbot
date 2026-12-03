import test from 'node:test';
import assert from 'node:assert/strict';
import { limitPayload, limitUnit, modeLabel, periodWord, ratesToText, recentMonths, textToRates } from '../../src/lib/admin/ai-control.ts';

test('feature rates round-trip between text and basis points', () => {
  const { rates, errors } = textToRates('ideas.ai_voice = 1.5\n\nreports = 2\n* = 0.8');
  assert.deepEqual(errors, []);
  assert.deepEqual(rates, { 'ideas.ai_voice': 15_000, reports: 20_000, '*': 8_000 });
  assert.equal(ratesToText(rates), 'ideas.ai_voice = 1.5\nreports = 2\n* = 0.8');
  assert.equal(ratesToText(null), '');
});

test('feature rates report the line that cannot be read', () => {
  const { rates, errors } = textToRates('tasks = 1\nIdeas Voice = x');
  assert.deepEqual(rates, { tasks: 10_000 });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^Line 2/);
});

test('limit values read in their own unit', () => {
  assert.equal(limitUnit('CHARGE_USD', 12.5), '$12.50');
  assert.equal(limitUnit('AUDIO_MINUTES', 90), '90 min');
  assert.equal(limitUnit('INPUT_TOKENS', 250000), '250,000');
  assert.equal(limitUnit('REQUESTS', null), '—');
  assert.equal(periodWord('WEEK'), 'week');
});

test('a monthly limit carries its reset day; other periods never do', () => {
  const base = { name: 'Team', scopeType: 'WORKSPACE', metric: 'REQUESTS', limitValue: '100' };
  assert.equal(limitPayload({ ...base, period: 'MONTH', resetAnchorDay: '15' }).resetAnchorDay, 15);
  assert.equal(limitPayload({ ...base, period: 'MONTH', resetAnchorDay: '' }).resetAnchorDay, null);
  assert.equal(limitPayload({ ...base, period: 'WEEK', resetAnchorDay: '15' }).resetAnchorDay, null);
});

test('billing modes and recent months', () => {
  assert.equal(modeLabel('USAGE'), 'Usage-based, billed monthly');
  assert.equal(modeLabel(null), '—');
  assert.deepEqual(recentMonths(3, new Date('2027-01-15T00:00:00Z')), ['2027-01', '2026-12', '2026-11']);
});
