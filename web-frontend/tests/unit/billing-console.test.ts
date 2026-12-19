import { describe, it } from 'node:test';
import assert from 'node:assert';
import { ADMIN_NAV, findNav } from '../../src/lib/admin/navigation.ts';
import { BILLING_CONSOLE, BILLING_CONSOLE_PATHS } from '../../src/lib/admin/billing-console.ts';

describe('Billing Console navigation (Master Prompt 02 §18)', () => {
  const all = ADMIN_NAV.flatMap((g) => g.items.map((i) => ({ group: g.name, ...i })));

  it('shows every page once: no path appears in two navigation groups', () => {
    const paths = all.map((i) => i.path);
    assert.deepStrictEqual(paths.filter((p, i) => paths.indexOf(p) !== i), []);
  });

  it('keeps every legacy billing URL working', () => {
    for (const p of ['billing/verifications', 'billing/revenue', 'billing/modules', 'billing/methods', 'billing/settings', 'plans', 'subscriptions', 'payments', 'invoices', 'coupons', 'wallets', 'usage', 'affiliates', 'ai/billing']) {
      assert.ok(findNav(p), `missing ${p}`);
    }
  });

  it('puts all money pages, AI credits included, in the one Billing Console group', () => {
    const group = ADMIN_NAV.find((g) => g.name === 'Billing Console');
    assert.ok(group);
    assert.deepStrictEqual(new Set(group.items.map((i) => i.path)), BILLING_CONSOLE_PATHS);
    assert.ok(!ADMIN_NAV.some((g) => g.name === 'Monetization' || g.name === 'Billing'));
    assert.strictEqual(all.find((i) => i.path === 'ai/billing')?.group, 'Billing Console');
  });

  it('uses the same permission for a page in the menu and in the section bar', () => {
    for (const g of BILLING_CONSOLE) for (const [path, , permission] of g.paths) assert.strictEqual(findNav(path)?.permission, permission, path);
  });
});
