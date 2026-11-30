import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const SCOPE_RANK: Record<string, number> = {
  NO_ACCESS: 0,
  OWN: 1,
  ASSIGNED: 2,
  TEAM: 3,
  DEPARTMENT: 4,
  SELECTED_PROJECTS: 5,
  ALL: 6,
};

function resolvePermission(
  isOwner: boolean,
  roleGranted: boolean,
  roleScope: string,
  override?: { effect: 'ALLOW' | 'DENY'; scope: string }
) {
  if (isOwner) return { granted: true, scope: 'ALL' };
  if (override?.effect === 'DENY') return { granted: false, scope: 'NO_ACCESS' };
  if (override?.effect === 'ALLOW') {
    return { granted: override.scope !== 'NO_ACCESS', scope: override.scope };
  }
  return { granted: roleGranted && roleScope !== 'NO_ACCESS', scope: roleScope };
}

describe('Workspace Permission & Scope Resolution', () => {
  it('enforces explicit DENY over role grants', () => {
    const res = resolvePermission(false, true, 'ALL', { effect: 'DENY', scope: 'NO_ACCESS' });
    assert.equal(res.granted, false);
    assert.equal(res.scope, 'NO_ACCESS');
  });

  it('protects workspace owner unconditionally', () => {
    const res = resolvePermission(true, false, 'NO_ACCESS', { effect: 'DENY', scope: 'NO_ACCESS' });
    assert.equal(res.granted, true);
    assert.equal(res.scope, 'ALL');
  });

  it('orders data visibility scopes deterministically', () => {
    assert.ok(SCOPE_RANK.OWN < SCOPE_RANK.ASSIGNED);
    assert.ok(SCOPE_RANK.ASSIGNED < SCOPE_RANK.TEAM);
    assert.ok(SCOPE_RANK.TEAM < SCOPE_RANK.DEPARTMENT);
    assert.ok(SCOPE_RANK.DEPARTMENT < SCOPE_RANK.ALL);
  });
});
