import { assertBillingAction, billingRights } from '../../src/modules/saas/core/billing-rights';

const authzWith = (keys: string[]) => ({ can: jest.fn(async (_u: string, k: string) => keys.includes(k)) });

describe('billing rights', () => {
  it('billing.manage allows every action', async () => {
    const r = await billingRights(authzWith(['billing.view', 'billing.manage']), 'u', 'w');
    expect(r).toEqual({ view: true, manage: true, subscription: true, seats: true, payments: true, invoices: true, details: true, ai: true });
  });

  it('billing.view alone allows no financial action', async () => {
    const r = await billingRights(authzWith(['billing.view']), 'u', 'w');
    expect(r).toEqual({ view: true, manage: false, subscription: false, seats: false, payments: false, invoices: false, details: false, ai: false });
    await expect(assertBillingAction(authzWith(['billing.view']), 'u', 'w', 'payments')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'BILLING_ACTION_FORBIDDEN', action: 'payments' }),
    });
  });

  it('a granular permission allows exactly its action', async () => {
    const authz = authzWith(['billing.view', 'billing.seats.manage', 'billing.invoices.download']);
    const r = await billingRights(authz, 'u', 'w');
    expect(r.seats).toBe(true);
    expect(r.invoices).toBe(true);
    expect(r.subscription).toBe(false);
    expect(r.payments).toBe(false);
    await expect(assertBillingAction(authz, 'u', 'w', 'seats')).resolves.toBeUndefined();
    await expect(assertBillingAction(authz, 'u', 'w', 'subscription')).rejects.toThrow('change the subscription');
  });

  it('fails closed when the permission check errors', async () => {
    const authz = { can: jest.fn(async () => { throw new Error('db down'); }) };
    await expect(assertBillingAction(authz, 'u', 'w', 'details')).rejects.toMatchObject({ status: 403 });
  });
});
