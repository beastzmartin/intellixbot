import test from 'node:test';
import assert from 'node:assert/strict';
import { billingCan } from '../../src/lib/billing/permissions.ts';

test('billingCan: uses the server permissions when present', () => {
  const b = { canManage: true, permissions: { view: true, manage: false, subscription: false, seats: true, payments: false, invoices: true, details: false, ai: false } };
  assert.equal(billingCan(b, 'seats'), true);
  assert.equal(billingCan(b, 'subscription'), false);
  assert.equal(billingCan(b, 'invoices'), true);
});

test('billingCan: falls back to canManage for an older server, and is false with no data', () => {
  assert.equal(billingCan({ canManage: true }, 'payments'), true);
  assert.equal(billingCan({ canManage: false }, 'payments'), false);
  assert.equal(billingCan(null, 'details'), false);
});
