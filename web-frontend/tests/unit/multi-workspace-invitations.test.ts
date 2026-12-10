import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isWorkspaceModuleVisible,
  getRequiredModuleForRoute,
  resolveWorkspaceTypeLabel,
  PERSONAL_DEFAULT_MODULES,
} from '../../src/lib/workspace/module-visibility.ts';

describe('Multi-Workspace Module Visibility & Type Helpers', () => {
  it('hides organizational-only modules in Personal Workspace by default', () => {
    for (const orgMod of ['employees', 'departments', 'clients', 'attendance', 'leave', 'billing', 'integrations'] as const) {
      assert.equal(
        isWorkspaceModuleVisible({
          moduleKey: orgMod,
          workspaceType: 'PERSONAL',
          enabledModules: PERSONAL_DEFAULT_MODULES,
          isOwner: true,
        }),
        false,
        `Expected ${orgMod} to stay hidden in Personal Workspace`,
      );
    }

    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'ideas',
        workspaceType: 'PERSONAL',
        enabledModules: PERSONAL_DEFAULT_MODULES,
        isOwner: true,
      }),
      true,
    );
  });

  it('enforces workspace enabledModules and non-owner per-member moduleAccess overrides', () => {
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'attendance',
        workspaceType: 'BUSINESS',
        enabledModules: ['tasks', 'projects'],
        isOwner: true,
      }),
      false,
    );

    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'projects',
        workspaceType: 'BUSINESS',
        enabledModules: ['tasks', 'projects', 'reports'],
        memberModuleAccess: { projects: false },
        isOwner: false,
      }),
      false,
    );

    // Owner always retains access to enabled workspace modules
    assert.equal(
      isWorkspaceModuleVisible({
        moduleKey: 'projects',
        workspaceType: 'BUSINESS',
        enabledModules: ['tasks', 'projects', 'reports'],
        memberModuleAccess: { projects: false },
        isOwner: true,
      }),
      true,
    );
  });

  it('maps routes accurately to required workspace modules including Ideas and Calendar', () => {
    assert.equal(getRequiredModuleForRoute('/ideas'), 'ideas');
    assert.equal(getRequiredModuleForRoute('/calendar'), 'calendar');
    assert.equal(getRequiredModuleForRoute('/attendance/leave'), 'leave');
    assert.equal(getRequiredModuleForRoute('/attendance/employees'), 'employees');
    assert.equal(getRequiredModuleForRoute('/people'), 'employees');
    assert.equal(getRequiredModuleForRoute('/clients/client_1'), 'clients');
    assert.equal(getRequiredModuleForRoute('/dashboard'), null);
  });

  it('normalizes legacy ORGANIZATION and BUSINESS workspace types to Business label', () => {
    assert.equal(resolveWorkspaceTypeLabel('PERSONAL'), 'Personal');
    assert.equal(resolveWorkspaceTypeLabel('TEAM'), 'Team');
    assert.equal(resolveWorkspaceTypeLabel('BUSINESS'), 'Business');
    assert.equal(resolveWorkspaceTypeLabel('ORGANIZATION'), 'Business');
  });
});
