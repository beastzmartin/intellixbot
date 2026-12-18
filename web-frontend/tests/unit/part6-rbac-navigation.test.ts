import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canOpenRoute, evaluateRouteAccess } from '../../src/lib/workspace/route-access.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';
import {
  isWorkspaceModuleVisible,
  type WorkspaceModuleKey,
} from '../../src/lib/workspace/module-visibility.ts';
import {
  canDelegatePermissionAtScope,
  diffRoleDraftConfigs,
  explainPermissionSource,
  filterPermissionGroups,
} from '../../src/lib/people/role-matrix-helpers.ts';

describe('Part 6 Web RBAC, Navigation, Route Boundaries & Role Matrix Helpers', () => {
  it('gates /analytics, /workload and /notifications appropriately across roles & modules', () => {
    // /analytics requires tasks module & task.read|analytics.read and blocks collaborators/guests
    assert.equal(canOpenRoute('/analytics', () => false), false);
    assert.equal(canOpenRoute('/analytics', (k) => k === 'task.read'), true);
    assert.equal(
      evaluateRouteAccess({
        href: '/analytics',
        workspaceType: 'ORGANIZATION',
        memberType: 'EMPLOYEE',
        hasPermission: (k) => k === 'task.read',
        isModuleVisible: (m) => m !== 'tasks',
      }).allowed,
      false,
    );
    assert.equal(
      evaluateRouteAccess({
        href: '/analytics',
        workspaceType: 'ORGANIZATION',
        memberType: 'PROJECT_COLLABORATOR',
        hasPermission: () => true,
        isModuleVisible: () => true,
      }).allowed,
      false,
    );

    // /workload requires tasks module + workload.read
    assert.equal(
      evaluateRouteAccess({
        href: '/workload',
        workspaceType: 'ORGANIZATION',
        memberType: 'EMPLOYEE',
        hasPermission: (k) => k === 'workload.read',
        isModuleVisible: (m) => m !== 'tasks',
      }).allowed,
      false,
    );

    // Fallback sidebar nav reflects notifications permission and collaborator isolation
    const resolveHrefs = (memberType: string, perms: string[], mods = ['tasks', 'projects', 'calendar']) =>
      filterFallbackNavigationGroups(
        {
          workspaceType: 'ORGANIZATION',
          isOwner: false,
          isExternalClientOnly: false,
          memberType,
          enabledModules: mods,
          hasPermission: (k) => perms.includes(k),
        },
        (m) =>
          isWorkspaceModuleVisible({
            moduleKey: m.moduleKey as WorkspaceModuleKey,
            workspaceType: m.workspaceType,
            enabledModules: m.enabledModules,
            isOwner: m.isOwner,
          }),
      ).flatMap((g) => g.items.map((i) => i.href));

    assert.equal(resolveHrefs('GUEST', ['workspace.read', 'project.read', 'task.read']).includes('/notifications'), false);
    assert.equal(resolveHrefs('PROJECT_COLLABORATOR', ['workspace.read', 'project.read', 'task.read', 'notifications.view']).includes('/notifications'), true);
    assert.equal(resolveHrefs('PROJECT_COLLABORATOR', ['workspace.read', 'project.read', 'task.read', 'notifications.view']).includes('/analytics'), false);
    assert.equal(resolveHrefs('PROJECT_COLLABORATOR', ['workspace.read', 'project.read', 'task.read', 'notifications.view']).includes('/today'), false);
  });

  it('preserves /account and /super-admin boundaries while gating /client-portal accurately', () => {
    for (const path of ['/account', '/account/security', '/super-admin']) {
      assert.equal(
        evaluateRouteAccess({
          href: path,
          isExternalClientOnly: false,
          memberType: 'GUEST',
          hasPermission: () => false,
        }).allowed,
        true,
      );
      assert.equal(
        evaluateRouteAccess({
          href: path,
          isExternalClientOnly: true,
          hasPermission: () => false,
        }).allowed,
        true,
      );
    }

    // Internal employee without client portal access is denied /client-portal; hybrid user with access is allowed
    assert.equal(
      evaluateRouteAccess({
        href: '/client-portal',
        isExternalClientOnly: false,
        hasClientPortalAccess: false,
        hasPermission: () => true,
      }).allowed,
      false,
    );
    assert.equal(
      evaluateRouteAccess({
        href: '/client-portal',
        isExternalClientOnly: false,
        hasClientPortalAccess: true,
        hasPermission: () => true,
      }).allowed,
      true,
    );
  });

  it('enforces delegation ceilings, diff highlighting, permission search and source explanation in Role Matrix helpers', () => {
    const actorPerms = {
      'task.read': { granted: true, scope: 'TEAM' },
      'workspace.delete': { granted: true, scope: 'ALL' },
    };

    assert.equal(
      canDelegatePermissionAtScope({
        permissionKey: 'task.read',
        requestedScope: 'TEAM',
        isOwner: false,
        actorPermissions: actorPerms,
      }).allowed,
      true,
    );
    assert.equal(
      canDelegatePermissionAtScope({
        permissionKey: 'task.read',
        requestedScope: 'ALL',
        isOwner: false,
        actorPermissions: actorPerms,
      }).allowed,
      false,
    );
    assert.equal(
      canDelegatePermissionAtScope({
        permissionKey: 'workspace.delete',
        requestedScope: 'ALL',
        isOwner: false,
        actorPermissions: actorPerms,
      }).allowed,
      false,
    );
    assert.equal(
      canDelegatePermissionAtScope({
        permissionKey: 'workspace.delete',
        requestedScope: 'ALL',
        isOwner: true,
        actorPermissions: {},
      }).allowed,
      true,
    );

    const diffs = diffRoleDraftConfigs(
      { 'task.read': { granted: true, scope: 'OWN' }, 'task.create': { granted: true, scope: 'ALL' } },
      { 'task.read': { granted: true, scope: 'TEAM' }, 'project.read': { granted: true, scope: 'ALL' } },
    );
    assert.equal(diffs['task.read']?.kind, 'scope_changed');
    assert.equal(diffs['task.create']?.kind, 'removed');
    assert.equal(diffs['project.read']?.kind, 'added');

    const filtered = filterPermissionGroups({
      groups: [
        [
          'Tasks',
          [
            { key: 'task.read', name: 'Read tasks' },
            { key: 'task.delete', name: 'Delete tasks' },
          ],
        ],
      ],
      searchQuery: 'delete',
      filterMode: 'all',
      draftConfigs: {},
      diffMap: diffs,
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0][1].map((p) => p.key).join(','), 'task.delete');
    assert.equal(explainPermissionSource('ORG_INHERITED').label, 'Inherited from organization');
  });
});
