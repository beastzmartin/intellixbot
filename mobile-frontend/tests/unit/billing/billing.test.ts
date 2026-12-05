/** Billing (read-only mobile): money formatting, statuses, schemas and the no-purchase rule. */

import fs from 'fs';
import path from 'path';

import {dateOnly, formatMinor, limitLine, renewalLine, seatsLine, statusOf} from '../../../src/features/billing/logic';
import {ModularBillingSchema, PlanBillingSchema} from '../../../src/features/billing/schemas';

describe('billing display rules', () => {
  it('formats minor units with the currency’s own decimals and never guesses rates', () => {
    expect(formatMinor(123456, 'INR', 'en-IN')).toBe('₹1,234.56');
    expect(formatMinor(1500, 'JPY', 'en')).toBe('¥1,500');
    expect(formatMinor(null, 'INR')).toBe('—');
    expect(formatMinor(100, 'bad', 'en-IN')).toBe('₹1.00');
  });
  it('maps statuses to words and tones, including unknown ones', () => {
    expect(statusOf('UNDER_REVIEW')).toEqual({label: 'Waiting for review', tone: 'warning'});
    expect(statusOf('PAST_DUE').tone).toBe('danger');
    expect(statusOf('SOMETHING_NEW')).toEqual({label: 'Something new', tone: 'neutral'});
  });
  it('describes limits, seats and renewal', () => {
    expect(limitLine(3, null)).toBe('3 used · no limit');
    expect(limitLine(5, 5)).toBe('5 of 5 used');
    expect(seatsLine(7, 5)).toBe('7 of 5 seats assigned · 0 free');
    expect(renewalLine({status: 'TRIAL', trialDaysLeft: 1})).toBe('Trial ends in 1 day');
    expect(renewalLine({status: 'ACTIVE', currentPeriodEnd: '2026-12-31T00:00:00Z', cancelAtPeriodEnd: true})).toMatch(/^Ends on /);
    expect(renewalLine({status: 'EXPIRED'})).toBeNull();
    expect(dateOnly('nope')).toBe('—');
  });
});

describe('billing schemas', () => {
  it('reads the personal overview and drops unknown fields', () => {
    const p = PlanBillingSchema.parse({
      personal: true,
      subscription: null,
      usage: [{key: 'storage', name: 'Storage', used: 1, limit: 10, unit: 'GB'}],
      modules: [{key: 'tasks', name: 'Tasks', included: true, reason: null, group: 'x'}],
      wallets: [],
      invoices: [],
      plans: [{secret: 'internal'}],
    });
    expect(p.personal).toBe(true);
    expect(JSON.stringify(p)).not.toContain('internal');
  });
  it('reads the modular overview with granular permissions', () => {
    const m = ModularBillingSchema.parse({
      billingMode: 'MODULAR',
      permissions: {view: true, manage: false, subscription: false, seats: true, payments: false, invoices: true, details: false, ai: false},
      subscription: {status: 'ACTIVE', billingCycle: 'MONTHLY', currentPeriodEnd: null, members: 4},
      items: [{code: 'TASK_MANAGEMENT', name: 'Tasks', status: 'ACTIVE', seats: 5, assigned: 3, currency: 'INR', cycleAmountMinor: 49900}],
      orders: [],
      invoices: [],
      receipts: [],
      methods: [{upiId: 'not-read'}],
    });
    expect(m.permissions?.seats).toBe(true);
    expect(JSON.stringify(m)).not.toContain('not-read');
  });
});

describe('mobile billing stays read-only', () => {
  it('never calls a quote, checkout, payment or details endpoint', () => {
    const src = ['api.ts', 'BillingScreen.tsx']
      .map(f => fs.readFileSync(path.resolve(__dirname, '../../../src/features/billing', f), 'utf8'))
      .join('\n');
    expect(src).not.toMatch(/scopedWrite|'POST'|'PATCH'|\/checkout|\/quote|\/submissions|\/details/);
  });
});
