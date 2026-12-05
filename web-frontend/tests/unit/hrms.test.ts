import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getRequiredModuleForRoute,
  isWorkspaceModuleVisible,
} from '../../src/lib/workspace/module-visibility.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';

describe('HRMS web navigation & module entitlement gating', () => {
  it('maps /hrms routes to the hrms module', () => {
    assert.equal(getRequiredModuleForRoute('/hrms'), 'hrms');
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
        '/hrms/settings',
      ],
    );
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
