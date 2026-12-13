import { describe, it } from 'node:test';
import assert from 'node:assert';
import { changesOf, costText, paymentText, priceText, problemsOf, statusReason, switchOnChange, toForm } from '../../src/lib/integrations/assistant-settings.ts';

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

  it('shows the price of a reply, and a missing price as not set', () => {
    const b = (price: any, nextReply: any, walletCovers = true) => ({ price, nextReply, walletCovers });
    assert.strictEqual(priceText(undefined), 'Not set');
    assert.strictEqual(priceText(b(null, 'NO_PRICE')), 'Not set');
    assert.strictEqual(priceText(b({ amountMinor: 50, unitSize: 1, currency: 'INR' }, 'WALLET'), 'en-IN').replace(/\s/g, ' '), '₹0.50 per reply');
    assert.strictEqual(priceText(b({ amountMinor: 5000, unitSize: 1000, currency: 'INR' }, 'WALLET'), 'en-IN').replace(/\s/g, ' '), '₹50.00 per 1,000 replies');
    assert.strictEqual(paymentText(b(null, 'WALLET', false)), 'Wallet balance too low');
    assert.strictEqual(paymentText(b(null, 'INCLUDED')), 'Included in your plan');
  });

  it('switches on from Billing without changing what is already chosen', () => {
    assert.deepStrictEqual(switchOnChange(saved), { enabled: true, platformNumber: true, acceptMessageCosts: true });
    assert.deepStrictEqual(switchOnChange({ ...saved, workspaceNumber: true, messageCostsAccepted: true }), { enabled: true });
    assert.deepStrictEqual(switchOnChange({ ...saved, platformNumber: true, tasks: false, messageCostsAccepted: true }), { enabled: true, tasks: true });
  });
});
