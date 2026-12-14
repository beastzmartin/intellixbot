import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';
import {
  getRequiredModuleForRoute,
  isWorkspaceModuleVisible,
} from '../../src/lib/workspace/module-visibility.ts';
import { evaluateRouteAccess } from '../../src/lib/workspace/route-access.ts';

describe('Tasks, Attendance & HRMS Module Switcher & 4-Layer Gate Logic', () => {
  it('identifies attendance routes accurately', () => {
    const isAttendanceRoute = (path: string) => path.startsWith('/attendance') || path.startsWith('/leave');

    assert.strictEqual(isAttendanceRoute('/attendance'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/leave'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/corrections'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/employees'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/reports'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/devices'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/settings'), true);
    assert.strictEqual(isAttendanceRoute('/leave'), true);

    assert.strictEqual(isAttendanceRoute('/dashboard'), false);
    assert.strictEqual(isAttendanceRoute('/my-tasks'), false);
    assert.strictEqual(isAttendanceRoute('/projects'), false);
    assert.strictEqual(isAttendanceRoute('/projects/p-123'), false);
  });

  it('determines target destination when switching between modules', () => {
    const resolveNavigation = (currentPath: string, targetModule: 'tasks' | 'attendance') => {
      const isAttendancePath = currentPath.startsWith('/attendance') || currentPath.startsWith('/leave');
      if (targetModule === 'attendance' && !isAttendancePath) {
        return '/attendance';
      }
      if (targetModule === 'tasks' && isAttendancePath) {
        return '/dashboard';
      }
      return currentPath;
    };

    assert.strictEqual(resolveNavigation('/dashboard', 'attendance'), '/attendance');
    assert.strictEqual(resolveNavigation('/projects/abc', 'attendance'), '/attendance');
    assert.strictEqual(resolveNavigation('/my-tasks', 'attendance'), '/attendance');

    assert.strictEqual(resolveNavigation('/attendance', 'tasks'), '/dashboard');
    assert.strictEqual(resolveNavigation('/attendance/devices', 'tasks'), '/dashboard');
    assert.strictEqual(resolveNavigation('/leave', 'tasks'), '/dashboard');

    assert.strictEqual(resolveNavigation('/attendance/reports', 'attendance'), '/attendance/reports');
    assert.strictEqual(resolveNavigation('/projects/p-123', 'tasks'), '/projects/p-123');
  });

  it('fails closed when enabledModules is empty [] and obeys memberModuleAccess for non-owners', () => {
    assert.strictEqual(
      isWorkspaceModuleVisible({
        moduleKey: 'tasks',
        workspaceType: 'ORGANIZATION',
        enabledModules: [],
        memberModuleAccess: {},
        isOwner: false,
      }),
      false,
    );

    assert.strictEqual(
      isWorkspaceModuleVisible({
        moduleKey: 'hrms',
        workspaceType: 'ORGANIZATION',
        enabledModules: ['tasks', 'hrms'],
        memberModuleAccess: { hrms: false },
        isOwner: false,
      }),
      false,
    );

    // Workspace owner is never locked out by per-member overrides, except Personal excludes org modules
    assert.strictEqual(
      isWorkspaceModuleVisible({
        moduleKey: 'hrms',
        workspaceType: 'ORGANIZATION',
        enabledModules: ['tasks', 'hrms'],
        memberModuleAccess: { hrms: false },
        isOwner: true,
      }),
      true,
    );

    assert.strictEqual(
      isWorkspaceModuleVisible({
        moduleKey: 'hrms',
        workspaceType: 'PERSONAL',
        enabledModules: ['tasks', 'hrms'],
        isOwner: true,
      }),
      false,
    );
  });

  it('filters fallback navigation cleanly so disabled/revoked Attendance & HRMS never expose phantom switch targets', () => {
    const groupsNoHr = filterFallbackNavigationGroups(
      {
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        isExternalClientOnly: false,
        memberType: 'EMPLOYEE',
        enabledModules: ['tasks', 'projects', 'attendance', 'hrms'],
        memberModuleAccess: { hrms: false, attendance: true },
        hasPermission: (key) => ['task.read', 'hrms.view', 'attendance.view'].includes(key),
      },
      (p) =>
        isWorkspaceModuleVisible({
          moduleKey: p.moduleKey as never,
          workspaceType: p.workspaceType,
          enabledModules: p.enabledModules,
          memberModuleAccess: p.memberModuleAccess,
          isOwner: p.isOwner,
        }),
    );

    const items = groupsNoHr.flatMap((g) => g.items);
    assert.strictEqual(items.some((i) => i.moduleGroup === 'hrms'), false);
    assert.strictEqual(items.some((i) => i.moduleGroup === 'attendance'), true);

    // Zero attendance/leave permissions should also produce zero attendance items
    const groupsNoPerms = filterFallbackNavigationGroups(
      {
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        isExternalClientOnly: false,
        memberType: 'EMPLOYEE',
        enabledModules: ['tasks', 'attendance', 'leave', 'hrms'],
        hasPermission: (key) => key === 'task.read',
      },
      (p) =>
        isWorkspaceModuleVisible({
          moduleKey: p.moduleKey as never,
          workspaceType: p.workspaceType,
          enabledModules: p.enabledModules,
          isOwner: p.isOwner,
        }),
    );
    const itemsNoPerms = groupsNoPerms.flatMap((g) => g.items);
    assert.strictEqual(itemsNoPerms.some((i) => i.moduleGroup === 'attendance'), false);
    assert.strictEqual(itemsNoPerms.some((i) => i.moduleGroup === 'hrms'), false);
  });

  it('enforces dual permissions on /people & /members and blocks /billing for Personal & Guest actors', () => {
    assert.strictEqual(getRequiredModuleForRoute('/people'), 'employees');
    assert.strictEqual(getRequiredModuleForRoute('/members'), 'employees');
    assert.strictEqual(getRequiredModuleForRoute('/integrations/settings'), 'integrations');

    // Only having employees.view without workspace.members.read must deny /people
    const partialPeople = evaluateRouteAccess({
      href: '/people',
      workspaceType: 'ORGANIZATION',
      hasPermission: (k) => k === 'employees.view',
    });
    assert.strictEqual(partialPeople.allowed, false);
    assert.strictEqual(partialPeople.reason, 'permission_denied');

    const fullPeople = evaluateRouteAccess({
      href: '/people',
      workspaceType: 'ORGANIZATION',
      hasPermission: (k) => k === 'employees.view' || k === 'workspace.members.read',
    });
    assert.strictEqual(fullPeople.allowed, true);

    const guestBilling = evaluateRouteAccess({
      href: '/billing',
      workspaceType: 'ORGANIZATION',
      memberType: 'GUEST',
      hasPermission: () => true,
    });
    assert.strictEqual(guestBilling.allowed, false);
    assert.strictEqual(guestBilling.reason, 'guest_excluded');

    const nonOwnerPersonalBilling = evaluateRouteAccess({
      href: '/billing',
      workspaceType: 'PERSONAL',
      isOwner: false,
      hasPermission: () => false,
    });
    assert.strictEqual(nonOwnerPersonalBilling.allowed, false);
    assert.strictEqual(nonOwnerPersonalBilling.reason, 'permission_denied');

    const ownerPersonalBilling = evaluateRouteAccess({
      href: '/billing',
      workspaceType: 'PERSONAL',
      isOwner: true,
      hasPermission: (k) => k === 'personal.billing.manage',
    });
    assert.strictEqual(ownerPersonalBilling.allowed, true);
    assert.strictEqual(ownerPersonalBilling.section, 'Plan & Usage');
  });
});
