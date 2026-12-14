import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canOpenRoute, getRoutePermission } from '../../src/lib/workspace/route-access.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';

const HIDDEN = ['/people', '/departments', '/workload', '/reports', '/automations', '/archive', '/trash', '/workspaces', '/activity'];

describe('Team access in the web app', () => {
  it('blocks every restricted page and its children without permission', () => {
    for (const path of HIDDEN) {
      assert.equal(canOpenRoute(path, () => false), false, path);
      assert.equal(canOpenRoute(`${path}/x`, () => false), false, path);
      assert.equal(canOpenRoute(`${path}?tab=roles`, () => false), false, path);
      assert.equal(canOpenRoute(path, () => true), true, path);
    }
    assert.ok(getRoutePermission('/dashboard'));
    assert.equal(getRoutePermission('/projects/1')?.permission, 'project.read');
    assert.equal(getRoutePermission('/my-tasks')?.permission, 'task.read');
    assert.equal(getRoutePermission('/reportsx'), null, '/reportsx');
  });

  it('leaves restricted pages out of a member menu and keeps projects', () => {
    const member = new Set(['task.read', 'task.create', 'project.read', 'workspace.members.read', 'workspace.read']);
    const groups = filterFallbackNavigationGroups(
      { workspaceType: 'TEAM', isOwner: false, isExternalClientOnly: false, hasPermission: (k) => member.has(k) },
      () => true,
    );
    const hrefs = groups.flatMap((g) => g.items.map((i) => i.href));
    for (const path of HIDDEN) assert.ok(!hrefs.includes(path), path);
    assert.ok(hrefs.includes('/projects') && hrefs.includes('/my-tasks'));
  });
});
