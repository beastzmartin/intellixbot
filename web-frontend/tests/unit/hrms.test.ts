import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getRequiredModuleForRoute,
  isWorkspaceModuleVisible,
} from '../../src/lib/workspace/module-visibility.ts';
import { evaluateRouteAccess } from '../../src/lib/workspace/route-access.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';

describe('HRMS web navigation & module entitlement gating', () => {
  it('maps /hrms routes to the hrms module', () => {
    assert.equal(getRequiredModuleForRoute('/hrms'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/me'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/team'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/directory'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/leave'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/shifts'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/holidays'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/policies'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/approvals'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/org-chart'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/payroll'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/payroll/runs'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/payroll/expenses'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/payroll/payslips'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/documents'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/recruitment'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/onboarding'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/performance'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/learning'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/assets'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/helpdesk'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/offboarding'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/analytics'), 'hrms');
    assert.equal(getRequiredModuleForRoute('/hrms/settings'), 'hrms');
  });

  it('hides HRMS completely in personal workspaces', () => {
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'hrms',
        workspaceType: 'PERSONAL',
        enabledModules: ['tasks', 'projects'],
      }),
      false,
    );

    const groups = filterFallbackNavigationGroups(
      {
        workspaceType: 'PERSONAL',
        isOwner: true,
        isExternalClientOnly: false,
        enabledModules: ['tasks', 'projects', 'hrms'],
        hasPermission: () => true,
      },
      (m) => isWorkspaceModuleVisible({ ...m, moduleKey: m.moduleKey as any }),
    );
    assert.equal(groups.some((g) => g.key === 'hrms'), false);
  });

  it('shows all HRMS navigation entries for entitled organizational workspaces', () => {
    const groups = filterFallbackNavigationGroups(
      {
        workspaceType: 'BUSINESS',
        isOwner: false,
        isExternalClientOnly: false,
        enabledModules: ['tasks', 'hrms'],
        hasPermission: (k) => k.startsWith('hrms.'),
      },
      (m) => isWorkspaceModuleVisible({ ...m, moduleKey: m.moduleKey as any }),
    );
    const hrmsGroup = groups.find((g) => g.key === 'hrms');
    assert.ok(hrmsGroup);
    assert.deepEqual(
      hrmsGroup.items.map((i) => i.href),
      [
        '/hrms/me',
        '/hrms/team',
        '/hrms',
        '/hrms/directory',
        '/hrms/leave',
        '/hrms/shifts',
        '/hrms/holidays',
        '/hrms/policies',
        '/hrms/approvals',
        '/hrms/org-chart',
        '/hrms/payroll',
        '/hrms/payroll/expenses',
        '/hrms/payroll/payslips',
        '/hrms/documents',
        '/hrms/recruitment',
        '/hrms/onboarding',
        '/hrms/performance',
        '/hrms/learning',
        '/hrms/assets',
        '/hrms/helpdesk',
        '/hrms/offboarding',
        '/hrms/analytics',
        '/hrms/settings',
      ],
    );
  });

  it('enforces personal workspace exclusion and granular permissions on lifecycle routes', () => {
    const lifecycleRoutes: Array<{ href: string; permission: string }> = [
      { href: '/hrms/recruitment', permission: 'hrms.recruitment.view' },
      { href: '/hrms/onboarding', permission: 'hrms.onboarding.view' },
      { href: '/hrms/performance', permission: 'hrms.performance.view' },
      { href: '/hrms/learning', permission: 'hrms.learning.view' },
      { href: '/hrms/assets', permission: 'hrms.assets.view' },
      { href: '/hrms/helpdesk', permission: 'hrms.helpdesk.submit' },
      { href: '/hrms/offboarding', permission: 'hrms.offboarding.view' },
      { href: '/hrms/team', permission: 'hrms.leave.approve' },
      { href: '/hrms/analytics', permission: 'hrms.analytics.view' },
    ];

    for (const r of lifecycleRoutes) {
      const personal = evaluateRouteAccess({
        href: r.href,
        workspaceType: 'PERSONAL',
        hasPermission: () => true,
        isModuleVisible: () => true,
      });
      assert.equal(personal.allowed, false);
      assert.equal(personal.reason, 'personal_excluded');

      const denied = evaluateRouteAccess({
        href: r.href,
        workspaceType: 'BUSINESS',
        hasPermission: (k) => k === 'hrms.view',
        isModuleVisible: () => true,
      });
      assert.equal(denied.allowed, false);
      assert.equal(denied.reason, 'permission_denied');

      // DEC-337: the page key alone is not enough; HRMS also needs hrms.view.
      const pageKeyOnly = evaluateRouteAccess({
        href: r.href,
        workspaceType: 'BUSINESS',
        hasPermission: (k) => k === r.permission,
        isModuleVisible: () => true,
      });
      assert.equal(pageKeyOnly.allowed, false);

      const allowed = evaluateRouteAccess({
        href: r.href,
        workspaceType: 'BUSINESS',
        hasPermission: (k) => k === r.permission || k === 'hrms.view',
        isModuleVisible: () => true,
      });
      assert.equal(allowed.allowed, true);
    }
  });

  it('allows the self-service portal with hrms.view but excludes personal workspaces', () => {
    const personal = evaluateRouteAccess({
      href: '/hrms/me',
      workspaceType: 'PERSONAL',
      hasPermission: () => true,
      isModuleVisible: () => true,
    });
    assert.equal(personal.allowed, false);
    assert.equal(personal.reason, 'personal_excluded');

    const allowed = evaluateRouteAccess({
      href: '/hrms/me',
      workspaceType: 'BUSINESS',
      hasPermission: (k) => k === 'hrms.view',
      isModuleVisible: () => true,
    });
    assert.equal(allowed.allowed, true);

    const denied = evaluateRouteAccess({
      href: '/hrms/me',
      workspaceType: 'BUSINESS',
      hasPermission: () => false,
      isModuleVisible: () => true,
    });
    assert.equal(denied.allowed, false);
  });

  it('hides HRMS entries when hrms module is not enabled on subscription', () => {
    const groups = filterFallbackNavigationGroups(
      {
        workspaceType: 'BUSINESS',
        isOwner: true,
        isExternalClientOnly: false,
        enabledModules: ['tasks', 'projects'],
        hasPermission: () => true,
      },
      (m) => isWorkspaceModuleVisible({ ...m, moduleKey: m.moduleKey as any }),
    );
    assert.equal(groups.some((g) => g.key === 'hrms'), false);
  });
});
