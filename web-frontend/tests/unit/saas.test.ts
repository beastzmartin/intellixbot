import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { bytes, fromMinor, label, limitText, queryString, toMinor, toneOf } from '../../src/lib/admin/format.ts';
import { ADMIN_NAV, findNav, visibleNav } from '../../src/lib/admin/navigation.ts';

describe('SaaS administration helpers', () => {
  it('converts amounts without rounding errors and rejects bad input', () => {
    assert.equal(toMinor('19.99'), 1999);
    assert.equal(toMinor('1.10'), 110);
    assert.equal(toMinor(''), null);
    for (const bad of ['1,5', '-3', '1.999', 'abc']) assert.ok(Number.isNaN(toMinor(bad)), bad);
    assert.equal(fromMinor(110), '1.10');
    assert.equal(fromMinor(100000), '1000');
    assert.equal(fromMinor(null), '');
  });
  it('formats limits, states, and sizes', () => {
    assert.equal(limitText(null), 'Unlimited');
    assert.equal(limitText(1_000_000), 'Unlimited');
    assert.equal(label('GRACE_PERIOD'), 'Grace period');
    assert.equal(toneOf('EXPIRED'), 'destructive');
    assert.equal(bytes(1536), '1.5 KB');
  });
  it('drops empty filters from requests', () => {
    assert.equal(queryString({ a: '', b: undefined, c: 'x y', page: 1 }), '?c=x+y&page=1');
  });
  it('shows only what a role can read', () => {
    assert.deepEqual(visibleNav([]), []);
    const support = visibleNav(['support.read', 'users.read']).flatMap((g) => g.items.map((i) => i.path));
    assert.deepEqual(support, ['users', 'invitations', 'suspended', 'tickets']);
    assert.equal(findNav('plans')?.permission, 'plans.read');
  });
  it('has a page for every menu entry', () => {
    const file = 'src/app/super-admin/[[...section]]/page.tsx';
    assert.ok(existsSync(file));
    const src = readFileSync(file, 'utf8');
    for (const i of ADMIN_NAV.flatMap((g) => g.items)) {
      assert.ok(src.includes(`'${i.path}':`) || src.includes(`  ${i.path}:`), i.path);
    }
  });
});
