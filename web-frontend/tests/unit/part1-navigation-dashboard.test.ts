import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';
import {
  isWorkspaceModuleVisible,
  type WorkspaceModuleKey,
} from '../../src/lib/workspace/module-visibility.ts';

const resolveNav = (params: Parameters<typeof filterFallbackNavigationGroups>[0]) =>
  filterFallbackNavigationGroups(params, (m) =>
    isWorkspaceModuleVisible({
      ...m,
      moduleKey: m.moduleKey as WorkspaceModuleKey,
    }),
  );

describe('Part 1 Frontend Navigation Registry & Permission Filtering', () => {
  it('excludes org, HR, approvals, and clients from Personal Workspace navigation', () => {
    const groups = resolveNav({
      workspaceType: 'PERSONAL',
      isOwner: true,
      isExternalClientOnly: false,
      enabledModules: ['tasks', 'projects', 'ideas', 'calendar', 'checklists', 'reports', 'activity'],
      hasPermission: () => true,
    });
    const hrefs = groups.flatMap((g) => g.items.map((i) => i.href));
    assert.ok(hrefs.includes('/dashboard'));
    assert.ok(hrefs.includes('/ideas'));
    assert.ok(hrefs.includes('/today'));
    assert.ok(!hrefs.includes('/people'));
    assert.ok(!hrefs.includes('/departments'));
    assert.ok(!hrefs.includes('/clients'));
    assert.ok(!hrefs.includes('/attendance'));
    assert.ok(!hrefs.includes('/approvals'));
  });

  it('restricts External Client navigation solely to /client-portal', () => {
    const groups = resolveNav({
      workspaceType: 'EXTERNAL_CLIENT',
      isOwner: false,
      isExternalClientOnly: true,
      enabledModules: [],
      hasPermission: () => false,
    });
    const hrefs = groups.flatMap((g) => g.items.map((i) => i.href));
    assert.deepEqual(hrefs, ['/client-portal']);
  });

  it('dynamically adds Attendance group when Attendance module and permission are present', () => {
    const withAtt = resolveNav({
      workspaceType: 'ORGANIZATION',
      isOwner: false,
      isExternalClientOnly: false,
      enabledModules: ['tasks', 'attendance', 'leave'],
      hasPermission: (p) => ['workspace.read', 'task.read', 'attendance.view', 'leave.view'].includes(p),
    });
    assert.ok(withAtt.some((g) => g.key === 'attendance'));

    const withoutAtt = resolveNav({
      workspaceType: 'ORGANIZATION',
      isOwner: false,
      isExternalClientOnly: false,
      enabledModules: ['tasks'],
      hasPermission: (p) => ['workspace.read', 'task.read', 'attendance.view'].includes(p),
    });
    assert.ok(!withoutAtt.some((g) => g.key === 'attendance'));
  });
});
