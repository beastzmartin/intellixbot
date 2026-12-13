import { describe, it } from 'node:test';
import assert from 'node:assert';
import { changesOf, costText, problemsOf, statusReason, toForm } from '../../src/lib/integrations/assistant-settings.ts';

const saved = {
  enabled: false, platformNumber: false, workspaceNumber: false, tasks: true, ideas: false, voice: false,
  textPerUserPerDay: 100, voicePerUserPerDay: 20, requestsPerDay: 500, repliesPerMonth: 1000, retentionDays: 90, messageCostsAccepted: false,
};
const form = (over = {}) => ({ ...toForm(saved), ...over });

describe('WhatsApp assistant settings form', () => {
  it('sends only what changed', () => {
    assert.strictEqual(changesOf(form(), saved), null);
    assert.deepStrictEqual(changesOf(form({ enabled: true, retentionDays: '30', acceptMessageCosts: true }), saved), { enabled: true, retentionDays: 30, acceptMessageCosts: true });
    assert.strictEqual(changesOf(toForm({ ...saved, messageCostsAccepted: true }), { ...saved, messageCostsAccepted: true }), null);
  });

  it('needs a number, something to create and accepted costs before it is switched on', () => {
    assert.deepStrictEqual(Object.keys(problemsOf(form({ enabled: true, tasks: false }), false)), ['platformNumber', 'tasks', 'acceptMessageCosts']);
    assert.deepStrictEqual(Object.keys(problemsOf(form({ enabled: true, workspaceNumber: true, acceptMessageCosts: true }), false)), ['workspaceNumber']);
    assert.deepStrictEqual(problemsOf(form({ enabled: true, platformNumber: true, acceptMessageCosts: true }), false), {});
    assert.deepStrictEqual(problemsOf(form(), false), {}, 'an assistant that stays off can be saved as it is');
  });

  it('never turns an empty or out-of-range limit into a number', () => {
    for (const bad of ['', '0', '1001', '1.5', 'x']) assert.ok(problemsOf(form({ textPerUserPerDay: bad }), false).textPerUserPerDay, bad);
    assert.ok(problemsOf(form({ retentionDays: '91' }), false).retentionDays);
    assert.strictEqual(problemsOf(form({ voicePerUserPerDay: '0' }), false).voicePerUserPerDay, undefined);
  });

  it('explains what blocks it, and shows an unknown price as unknown', () => {
    assert.strictEqual(statusReason('ENABLED'), null);
    assert.match(statusReason('NOT_IN_ROLLOUT') || '', /not available for this workspace/i);
    assert.strictEqual(costText([]), 'No replies yet');
    assert.strictEqual(costText([{ priceStatus: 'UNKNOWN', currency: null, messages: 3, amountMinor: null }]), '3 replies without a known price');
    assert.strictEqual(costText([{ priceStatus: 'CONFIGURED', currency: 'INR', messages: 2, amountMinor: 150 }, { priceStatus: 'UNKNOWN', currency: null, messages: 1, amountMinor: null }], 'en-IN').replace(/\s/g, ' '), '₹1.50, plus 1 reply without a known price');
  });
});
