import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canOpenRoute, evaluateRouteAccess } from '../../src/lib/workspace/route-access.ts';
import {
  getRequiredModuleForRoute,
  isWorkspaceModuleVisible,
  type WorkspaceModuleKey,
} from '../../src/lib/workspace/module-visibility.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';
import { filterAuthorizedCommandDescriptors } from '../../src/lib/navigation/command-palette.ts';
import { resolveProjectActionPermissions } from '../../src/lib/workspace/project-permissions.ts';
import {
  canCreatePersonalDashboard,
  canCreateSharedDashboard,
  canMutateCustomDashboard,
  partitionCustomDashboards,
} from '../../src/lib/workspace/custom-dashboard-permissions.ts';

const MEMBER_PERMS = new Set([
  'workspace.read',
  'dashboard.view',
  'task.read',
  'task.create',
  'task.update',
  'project.read',
  'calendar.view',
  'attendance.view',
  'attendance.create',
  'leave.view',
  'notifications.view',
  'task_settings.view',
  'reports.view_own',
  'ai.use',
]);

const HR_PERMS = new Set([
  ...MEMBER_PERMS,
  'employees.view',
  'workspace.members.read',
  'attendance.approve',
  'attendance.edit',
  'attendance.manage',
  'attendance.export',
  'reports.view',
]);

const ADMIN_PERMS = new Set([
  ...HR_PERMS,
  'dashboard.manage',
  'integrations.read',
  'integrations.manage',
  'notifications.manage',
  'billing.view',
  'settings.update',
  'workspace.update',
  'workspaces.view',
  'departments.view',
  'departments.create',
  'clients.read',
]);

describe('Enterprise Web Authorization, Navigation, Command Palette & Dashboard Controls', () => {
  it('enforces explicit route permissions, modules, and workspace scopes across all 18 audited routes', () => {
    const memberDenied = [
      '/alerts-wallet',
      '/integrations',
      '/integrations/connected',
      '/integrations/activity',
      '/integrations/settings',
      '/settings/tasks',
      '/attendance/operations',
      '/attendance/field',
      '/attendance/reports',
    ];
    for (const path of memberDenied) {
      const res = evaluateRouteAccess({
        href: path,
        workspaceType: 'ORGANIZATION',
        memberType: 'EMPLOYEE',
        hasPermission: (k) => MEMBER_PERMS.has(k),
        isModuleVisible: () => true,
      });
      assert.equal(res.allowed, false, `Plain member must be denied ${path}`);
    }

    const memberAllowed = [
      '/dashboard',
      '/dashboards',
      '/my-tasks',
      '/today',
      '/upcoming',
      '/overdue',
      '/inbox',
      '/projects',
      '/projects/proj-1',
      '/calendar',
      '/notifications',
      '/support',
      '/affiliate',
    ];
    for (const path of memberAllowed) {
      const res = evaluateRouteAccess({
        href: path,
        workspaceType: 'ORGANIZATION',
        memberType: 'EMPLOYEE',
        hasPermission: (k) => MEMBER_PERMS.has(k),
        isModuleVisible: () => true,
      });
      assert.equal(res.allowed, true, `Member should retain legitimate access to ${path}`);
    }

    // Account-level routes work even for External Client (/notifications, /support) without opening workspace routes
    for (const accountPath of ['/notifications', '/support', '/client-portal', '/account']) {
      const extAllowed = evaluateRouteAccess({
        href: accountPath,
        isExternalClientOnly: true,
        hasPermission: () => false,
      });
      assert.equal(extAllowed.allowed, true, `External client should access ${accountPath}`);
    }
    assert.equal(
      evaluateRouteAccess({
        href: '/affiliate',
        isExternalClientOnly: true,
        hasPermission: () => false,
      }).allowed,
      false,
    );
    assert.equal(
      evaluateRouteAccess({
        href: '/dashboards',
        isExternalClientOnly: true,
        hasPermission: () => true,
      }).allowed,
      false,
    );

    // HR manager opens /attendance/operations, /attendance/field, and /attendance/reports
    for (const hrPath of ['/attendance/operations', '/attendance/field', '/attendance/reports']) {
      assert.equal(
        evaluateRouteAccess({
          href: hrPath,
          workspaceType: 'ORGANIZATION',
          memberType: 'EMPLOYEE',
          hasPermission: (k) => HR_PERMS.has(k),
          isModuleVisible: () => true,
        }).allowed,
        true,
        `HR role should open ${hrPath}`,
      );
    }

    // Integrations sub-routes map to integrations module and fail closed when disabled or in personal space
    for (const intPath of ['/integrations', '/integrations/connected', '/integrations/activity', '/integrations/settings']) {
      assert.equal(getRequiredModuleForRoute(intPath), 'integrations');
      assert.equal(
        evaluateRouteAccess({
          href: intPath,
          workspaceType: 'PERSONAL',
          hasPermission: () => true,
          isModuleVisible: (m) => isWorkspaceModuleVisible({ moduleKey: m as WorkspaceModuleKey, workspaceType: 'PERSONAL', enabledModules: ['tasks', 'integrations'], isOwner: true }),
        }).allowed,
        false,
        `${intPath} must be blocked in personal workspace`,
      );
      assert.equal(
        evaluateRouteAccess({
          href: intPath,
          workspaceType: 'ORGANIZATION',
          hasPermission: () => true,
          isModuleVisible: (m) => m !== 'integrations',
        }).allowed,
        false,
        `${intPath} must be blocked when integrations module is disabled`,
      );
    }
  });

  it('hides unauthorized integrations, attendance ops/field, and admin settings in sidebar fallback nav', () => {
    const resolveFor = (perms: Set<string>, enabledModules: string[], wsType = 'ORGANIZATION', memberType = 'EMPLOYEE') =>
      filterFallbackNavigationGroups(
        {
          workspaceType: wsType,
          isOwner: false,
          isExternalClientOnly: false,
          memberType,
          enabledModules,
          hasPermission: (k) => perms.has(k),
        },
        (m) =>
          isWorkspaceModuleVisible({
            moduleKey: m.moduleKey as WorkspaceModuleKey,
            workspaceType: m.workspaceType,
            enabledModules: m.enabledModules,
            isOwner: m.isOwner,
          }),
      ).flatMap((g) => g.items.map((i) => i.href));

    const employeeHrefs = resolveFor(MEMBER_PERMS, ['tasks', 'projects', 'calendar', 'attendance', 'leave', 'integrations']);
    assert.ok(!employeeHrefs.includes('/integrations'));
    assert.ok(!employeeHrefs.includes('/integrations/connected'));
    assert.ok(!employeeHrefs.includes('/integrations/activity'));
    assert.ok(!employeeHrefs.includes('/integrations/settings'));
    assert.ok(!employeeHrefs.includes('/attendance/operations'));
    assert.ok(!employeeHrefs.includes('/attendance/field'));
    assert.ok(!employeeHrefs.includes('/attendance/reports'));
    assert.ok(!employeeHrefs.includes('/settings/tasks'));
    assert.ok(employeeHrefs.includes('/attendance'));
    assert.ok(employeeHrefs.includes('/dashboards'));

    // Admin with integrations module disabled still must NOT see integrations
    const adminNoIntegrationsHrefs = resolveFor(ADMIN_PERMS, ['tasks', 'projects']);
    assert.ok(!adminNoIntegrationsHrefs.includes('/integrations'));
    assert.ok(!adminNoIntegrationsHrefs.includes('/integrations/settings'));

    // Admin with integrations module enabled sees Integrations Hub
    const adminWithIntegrationsHrefs = resolveFor(ADMIN_PERMS, ['tasks', 'projects', 'integrations']);
    assert.ok(adminWithIntegrationsHrefs.includes('/integrations'));
    assert.ok(adminWithIntegrationsHrefs.includes('/integrations/settings'));
    assert.ok(adminWithIntegrationsHrefs.includes('/settings/tasks'));
  });

  it('enforces exact authorization rules on Command Palette items across roles and unresolved contexts', () => {
    // Unresolved context shows zero workspace-scoped commands
    const unresolvedIds = filterAuthorizedCommandDescriptors({
      hasResolvedContext: false,
      hasActiveWorkspace: false,
      hasPermission: () => true,
      isModuleEnabled: () => true,
    }).map((d) => d.id);
    assert.ok(!unresolvedIds.includes('new-task'));
    assert.ok(!unresolvedIds.includes('nav-settings'));
    assert.ok(!unresolvedIds.includes('nav-client-portal'));

    // Plain employee does NOT see client portal, admin settings, integrations, attendance ops, or AI without ai.use
    const employeeCmds = filterAuthorizedCommandDescriptors({
      hasResolvedContext: true,
      hasActiveWorkspace: true,
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      canOpenAiTask: false,
      hasPermission: (k) => MEMBER_PERMS.has(k),
      isModuleEnabled: () => true,
    }).map((d) => d.id);
    assert.ok(employeeCmds.includes('new-task'));
    assert.ok(!employeeCmds.includes('new-task-ai'));
    assert.ok(!employeeCmds.includes('nav-client-portal'));
    assert.ok(!employeeCmds.includes('nav-integrations'));
    assert.ok(!employeeCmds.includes('nav-settings-tasks'));
    assert.ok(!employeeCmds.includes('nav-attendance-ops'));

    // Guest cannot create tasks or AI tasks or open integrations/settings
    const guestCmds = filterAuthorizedCommandDescriptors({
      hasResolvedContext: true,
      hasActiveWorkspace: true,
      workspaceType: 'ORGANIZATION',
      memberType: 'GUEST',
      canOpenAiTask: true,
      hasPermission: (k) => k === 'workspace.read' || k === 'project.read',
      isModuleEnabled: () => true,
    }).map((d) => d.id);
    assert.ok(!guestCmds.includes('new-task'));
    assert.ok(!guestCmds.includes('new-task-ai'));
    assert.ok(!guestCmds.includes('nav-today'));
    assert.ok(!guestCmds.includes('nav-settings'));
    assert.ok(guestCmds.includes('nav-projects'));

    // External client sees client-portal + account notifications/support, never internal workspaces
    const extCmds = filterAuthorizedCommandDescriptors({
      hasResolvedContext: true,
      hasActiveWorkspace: false,
      isExternalClientOnly: true,
      hasPermission: () => false,
      isModuleEnabled: () => false,
    }).map((d) => d.id);
    assert.ok(extCmds.includes('nav-client-portal'));
    assert.ok(extCmds.includes('nav-notifications'));
    assert.ok(extCmds.includes('nav-support'));
    assert.ok(!extCmds.includes('new-task'));
    assert.ok(!extCmds.includes('nav-dashboard'));
  });

  it('fails closed on missing or partial project permissions', () => {
    const empty = resolveProjectActionPermissions({ currentUserPermissions: null, currentUserRole: 'OWNER' });
    assert.equal(empty.canEdit, false);
    assert.equal(empty.canManageMembers, false);
    assert.equal(empty.canManageSettings, false);
    assert.equal(empty.canExport, false);
    assert.equal(empty.canArchive, false);
    assert.equal(empty.canDelete, false);
    assert.equal(empty.canComment, false);

    const readOnly = resolveProjectActionPermissions({
      currentUserPermissions: { view_project: true, edit_project: false },
      currentUserRole: 'VIEWER',
    });
    assert.equal(readOnly.canComment, true);
    assert.equal(readOnly.canEdit, false);
    assert.equal(readOnly.canManageSettings, false);
    assert.equal(readOnly.canDelete, false);

    assert.equal(canOpenRoute('/settings/tasks', (k) => k === 'task.create'), false);
  });

  it('separates personal from shared dashboards and enforces dashboard.manage', () => {
    const partitioned = partitionCustomDashboards(
      [
        { id: 'd1', ownerId: 'u1', visibility: 'PRIVATE' },
        { id: 'd2', ownerId: 'u2', visibility: 'PRIVATE' },
        { id: 'd3', ownerId: 'u2', visibility: 'WORKSPACE' },
      ],
      'u1',
    );
    assert.deepEqual(partitioned.personalDashboards.map((d) => d.id), ['d1']);
    assert.deepEqual(partitioned.sharedDashboards.map((d) => d.id), ['d3']);

    // Member with dashboard.view (no dashboard.manage) cannot create/mutate shared workspace dashboards
    assert.equal(
      canCreateSharedDashboard({
        hasResolvedContext: true,
        workspaceType: 'ORGANIZATION',
        hasPermission: (k) => MEMBER_PERMS.has(k),
      }),
      false,
    );
    assert.equal(
      canCreatePersonalDashboard({
        hasResolvedContext: true,
        hasPermission: (k) => MEMBER_PERMS.has(k),
      }),
      true,
    );
    assert.equal(
      canMutateCustomDashboard({
        dashboard: { id: 'd3', ownerId: 'u1', visibility: 'WORKSPACE' },
        currentUserId: 'u1',
        hasResolvedContext: true,
        hasPermission: (k) => MEMBER_PERMS.has(k),
      }),
      false,
    );
    assert.equal(
      canMutateCustomDashboard({
        dashboard: { id: 'd1', ownerId: 'u1', visibility: 'PRIVATE' },
        currentUserId: 'u1',
        hasResolvedContext: true,
        hasPermission: (k) => MEMBER_PERMS.has(k),
      }),
      true,
    );

    // Admin with dashboard.manage can create and mutate shared workspace dashboards
    assert.equal(
      canCreateSharedDashboard({
        hasResolvedContext: true,
        workspaceType: 'ORGANIZATION',
        hasPermission: (k) => ADMIN_PERMS.has(k),
      }),
      true,
    );
    assert.equal(
      canMutateCustomDashboard({
        dashboard: { id: 'd3', ownerId: 'u2', visibility: 'WORKSPACE' },
        currentUserId: 'u1',
        hasResolvedContext: true,
        hasPermission: (k) => ADMIN_PERMS.has(k),
      }),
      true,
    );
  });
});
