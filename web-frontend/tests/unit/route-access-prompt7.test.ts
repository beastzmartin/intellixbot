import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canOpenRoute,
  evaluateRouteAccess,
  getRoutePermission,
} from '../../src/lib/workspace/route-access.ts';

describe('Prompt 7 web route access & nested guard matrix (HIER-024)', () => {
  it('enforces permissions for approvals, ideas, clients, checklists, tasks, attendance, leave, hrms, location and settings', () => {
    const protectedRoutes: Array<[string, string]> = [
      ['/approvals', 'approval.read'],
      ['/approvals?request=req-1', 'approval.read'],
      ['/ideas', 'idea.read'],
      ['/ideas?idea=idea-1', 'idea.read'],
      ['/clients', 'clients.read'],
      ['/checklists', 'task.read'],
      ['/tasks', 'task.read'],
      ['/tasks/task-99', 'task.read'],
      ['/attendance', 'attendance.view'],
      ['/attendance/corrections', 'attendance.view'],
      ['/attendance/devices', 'attendance.manage'],
      ['/attendance/leave', 'leave.view'],
      ['/leave', 'leave.view'],
      // DEC-337: HRMS sub-pages also need hrms.view (covered in member-hrms-hidden.test.ts)
      ['/hrms', 'hrms.view'],
      ['/location-intelligence/settings', 'location_intel.settings_manage'],
      ['/settings', 'settings.update'],
      ['/settings/notifications', 'workspace.read'],
    ];

    for (const [path, needed] of protectedRoutes) {
      assert.equal(canOpenRoute(path, () => false), false, `${path} should deny without grant`);
      assert.equal(
        canOpenRoute(path, (k) => k === needed),
        true,
        `${path} should allow with ${needed}`,
      );
    }

    // Explicit prefix rules replace generic fallback while unmatched prefixes remain null
    assert.equal(getRoutePermission('/dashboard')?.permission, 'dashboard.view');
    assert.equal(getRoutePermission('/projects/1')?.permission, 'project.read');
    assert.equal(getRoutePermission('/my-tasks')?.permission, 'task.read');
    assert.equal(getRoutePermission('/reportsx'), null, '/reportsx');
  });

  it('denies personal, guest, disabled-module, and cross-portal direct routes uniformly', () => {
    const allPerms = () => true;

    const personalApprovals = evaluateRouteAccess({
      href: '/approvals',
      workspaceType: 'PERSONAL',
      hasPermission: allPerms,
    });
    assert.equal(personalApprovals.allowed, false);
    assert.equal(personalApprovals.reason, 'personal_excluded');

    const guestIdeas = evaluateRouteAccess({
      href: '/ideas',
      workspaceType: 'ORGANIZATION',
      memberType: 'GUEST',
      hasPermission: allPerms,
    });
    assert.equal(guestIdeas.allowed, false);
    assert.equal(guestIdeas.reason, 'guest_excluded');

    const disabledChecklistModule = evaluateRouteAccess({
      href: '/checklists',
      workspaceType: 'ORGANIZATION',
      hasPermission: allPerms,
      isModuleVisible: (mod) => mod !== 'checklists',
    });
    assert.equal(disabledChecklistModule.allowed, false);
    assert.equal(disabledChecklistModule.reason, 'module_disabled');

    const externalOnTasks = evaluateRouteAccess({
      href: '/tasks/t-1',
      isExternalClientOnly: true,
      hasPermission: allPerms,
    });
    assert.equal(externalOnTasks.allowed, false);
    assert.equal(externalOnTasks.reason, 'external_client_blocked');
    assert.equal(externalOnTasks.redirectTo, '/client-portal');

    const externalOnPortal = evaluateRouteAccess({
      href: '/client-portal',
      isExternalClientOnly: true,
      hasPermission: () => false,
    });
    assert.equal(externalOnPortal.allowed, true);
  });
});
