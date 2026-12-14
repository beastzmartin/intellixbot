import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateRouteAccess } from '../../src/lib/workspace/route-access.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';
import { filterAuthorizedCommandDescriptors } from '../../src/lib/navigation/command-palette.ts';
import {
  MY_WORKPLACE_FEATURE_KEYS,
  resolveFallbackWebMyWorkplaceFeatures,
} from '../../src/lib/workspace/my-workplace-access.ts';

describe('My Workplace Web Self-Service & Decoupling', () => {
  it('supports all 16 self-service features without requiring hrms.view or memberModuleAccess.hrms', () => {
    assert.equal(MY_WORKPLACE_FEATURE_KEYS.length, 16);

    const grants = new Set([
      'task.read',
      'workplace.profile.view',
      'workplace.profile.edit',
      'hrms.payslips.self',
      'hrms.documents.view',
      'hrms.helpdesk.submit',
    ]);

    const resolved = resolveFallbackWebMyWorkplaceFeatures({
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      enabledModules: ['tasks', 'hrms'],
      memberModuleAccess: { tasks: true, hrms: false },
      hasPermission: (k) => grants.has(k),
      isModuleVisible: (m) => m === 'tasks', // hrms admin hidden in sidebar
    });

    assert.equal(resolved.workplaceAvailable, true);
    assert.equal(resolved.features.profile, true);
    assert.equal(resolved.features.payslips, true);
    assert.equal(resolved.features.documents, true);
    assert.equal(resolved.features.helpdesk, true);
    assert.equal(resolved.features.expenses, false);
    assert.equal(resolved.features.grievances, false);

    // Route access allows /my-workplace while keeping /hrms blocked
    const wpRoute = evaluateRouteAccess({
      href: '/my-workplace',
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      enabledModules: ['tasks', 'hrms'],
      memberModuleAccess: { tasks: true, hrms: false },
      workplaceAvailable: resolved.workplaceAvailable,
      hasPermission: (k) => grants.has(k),
      hasWorkplacePermission: (k) => grants.has(k),
      isModuleVisible: (m) => m === 'tasks',
    });
    assert.equal(wpRoute.allowed, true);

    const hrRoute = evaluateRouteAccess({
      href: '/hrms/employees',
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      enabledModules: ['tasks', 'hrms'],
      memberModuleAccess: { tasks: true, hrms: false },
      hasPermission: (k) => grants.has(k),
      isModuleVisible: (m) => m === 'tasks',
    });
    assert.equal(hrRoute.allowed, false);
  });

  it('shows My Workplace in Sidebar fallback and Command Palette ONLY when authorized & enabled', () => {
    const grants = new Set(['task.read', 'hrms.payslips.self']);
    const groups = filterFallbackNavigationGroups(
      {
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        isExternalClientOnly: false,
        memberType: 'EMPLOYEE',
        enabledModules: ['tasks', 'hrms'],
        memberModuleAccess: { tasks: true, hrms: false },
        workplaceAvailable: true,
        hasPermission: (k) => grants.has(k),
        hasWorkplacePermission: (k) => grants.has(k),
      },
      ({ moduleKey }) => moduleKey === 'tasks',
    );
    assert.equal(
      groups.some((g) => g.items.some((i) => i.id === 'my-workplace' && i.href === '/my-workplace')),
      true,
    );
    assert.equal(
      groups.some((g) => g.items.some((i) => i.href.startsWith('/hrms'))),
      false,
    );

    const cmds = filterAuthorizedCommandDescriptors({
      hasResolvedContext: true,
      hasActiveWorkspace: true,
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      isExternalClientOnly: false,
      enabledModules: ['tasks', 'hrms'],
      memberModuleAccess: { tasks: true, hrms: false },
      workplaceAvailable: true,
      hasPermission: (k) => grants.has(k),
      hasWorkplacePermission: (k) => grants.has(k),
      isModuleEnabled: (m) => m === 'tasks',
    });
    assert.equal(cmds.some((c) => c.id === 'nav-my-workplace'), true);

    // Denies in Personal, Guest, External Client, or when workspace config disables My Workplace
    for (const ctx of [
      { workspaceType: 'PERSONAL', memberType: 'EMPLOYEE', isExternalClientOnly: false },
      { workspaceType: 'ORGANIZATION', memberType: 'GUEST', isExternalClientOnly: false },
      { workspaceType: 'ORGANIZATION', memberType: 'EXTERNAL_CLIENT', isExternalClientOnly: true },
    ]) {
      const deniedRoute = evaluateRouteAccess({
        href: '/my-workplace',
        workspaceType: ctx.workspaceType,
        memberType: ctx.memberType,
        isExternalClientOnly: ctx.isExternalClientOnly,
        workplaceAvailable: false,
        hasPermission: (k) => grants.has(k),
        isModuleVisible: () => true,
      });
      assert.equal(deniedRoute.allowed, false);
    }
  });

  it('respects workspace admin feature toggles in fallback resolution', () => {
    const grants = new Set(['workplace.profile.view', 'hrms.payslips.self']);
    const toggled = resolveFallbackWebMyWorkplaceFeatures({
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      enabledModules: ['tasks', 'hrms'],
      hasPermission: (k) => grants.has(k),
      isModuleVisible: (m) => m === 'tasks',
      config: {
        enabled: true,
        features: { payslips: false },
      },
    });
    assert.equal(toggled.features.profile, true);
    assert.equal(toggled.features.payslips, false);
  });
});
