import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateRouteAccess, canOpenRoute } from '../../src/lib/workspace/route-access.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';
import { filterAuthorizedCommandDescriptors } from '../../src/lib/navigation/command-palette.ts';
import { isWorkspaceModuleVisible } from '../../src/lib/workspace/module-visibility.ts';
import {
  canCreatePersonalDashboard,
  canCreateSharedDashboard,
  canPromoteDashboardToWorkspace,
} from '../../src/lib/workspace/custom-dashboard-permissions.ts';
import { resolveProjectActionPermissions } from '../../src/lib/workspace/project-permissions.ts';

describe('Track A: Personal Workspace, Analytics, Dashboards, and Public Project Permissions', () => {
  it('makes Personal Billing reachable only for the personal workspace owner without organizational billing privileges', () => {
    const personalPerms = new Set(['workspace.read', 'personal.billing.manage', 'task.read']);

    const ownerDecision = evaluateRouteAccess({
      href: '/billing',
      workspaceType: 'PERSONAL',
      memberType: 'OWNER',
      isOwner: true,
      hasPermission: (k) => personalPerms.has(k),
      isModuleVisible: (m) => isWorkspaceModuleVisible({ moduleKey: m as any, workspaceType: 'PERSONAL', isOwner: true }),
    });
    assert.equal(ownerDecision.allowed, true);
    assert.equal(ownerDecision.section, 'Plan & Usage');

    const nonOwnerPersonal = evaluateRouteAccess({
      href: '/billing',
      workspaceType: 'PERSONAL',
      memberType: 'EMPLOYEE',
      isOwner: false,
      hasPermission: (k) => k === 'workspace.read',
      isModuleVisible: (m) => isWorkspaceModuleVisible({ moduleKey: m as any, workspaceType: 'PERSONAL', isOwner: false }),
    });
    assert.equal(nonOwnerPersonal.allowed, false);

    // Organizational billing stays closed in org workspaces if only personal.billing.manage is held
    const crossOrgLeak = evaluateRouteAccess({
      href: '/billing',
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      isOwner: false,
      hasPermission: (k) => k === 'personal.billing.manage' || k === 'workspace.read',
      isModuleVisible: () => true,
    });
    assert.equal(crossOrgLeak.allowed, false);
    assert.equal(crossOrgLeak.reason, 'permission_denied');

    const personalNav = filterFallbackNavigationGroups(
      {
        workspaceType: 'PERSONAL',
        isOwner: true,
        isExternalClientOnly: false,
        hasPermission: (k) => personalPerms.has(k),
      },
      isWorkspaceModuleVisible,
    );
    const personalHrefs = personalNav.flatMap((g) => g.items.map((i) => i.href));
    assert.ok(personalHrefs.includes('/billing'), 'Personal workspace owner should see Plan & Usage navigation');
    assert.ok(personalHrefs.includes('/analytics'), 'Personal workspace owner should see My Analytics navigation');
    assert.ok(!personalHrefs.includes('/alerts-wallet'));
    assert.ok(!personalHrefs.includes('/integrations'));
  });

  it('allows personal analytics across web and command palette without org-wide analytics.read', () => {
    const basicMemberPerms = new Set(['workspace.read', 'task.read', 'project.read']);

    const analyticsAccess = evaluateRouteAccess({
      href: '/analytics',
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      isOwner: false,
      hasPermission: (k) => basicMemberPerms.has(k),
      isModuleVisible: (m) => m !== 'reports', // even if org reports module is restricted
    });
    assert.equal(analyticsAccess.allowed, true);

    const orgReportsAccess = evaluateRouteAccess({
      href: '/reports',
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      isOwner: false,
      hasPermission: (k) => basicMemberPerms.has(k),
      isModuleVisible: () => true,
    });
    assert.equal(orgReportsAccess.allowed, false);

    const guestAnalytics = evaluateRouteAccess({
      href: '/analytics',
      workspaceType: 'ORGANIZATION',
      memberType: 'GUEST',
      isOwner: false,
      hasPermission: (k) => basicMemberPerms.has(k),
      isModuleVisible: () => true,
    });
    assert.equal(guestAnalytics.allowed, false);

    const cmds = filterAuthorizedCommandDescriptors({
      hasResolvedContext: true,
      hasActiveWorkspace: true,
      workspaceType: 'ORGANIZATION',
      memberType: 'EMPLOYEE',
      isOwner: false,
      hasPermission: (k) => basicMemberPerms.has(k),
      isModuleEnabled: (m) => m !== 'reports',
    });
    assert.ok(cmds.some((c) => c.id === 'nav-analytics'));
    assert.ok(!cmds.some((c) => c.id === 'nav-billing'));
  });

  it('separates personal dashboards from shared dashboards and never leaks shared permissions in personal space', () => {
    assert.equal(
      canCreatePersonalDashboard({
        hasResolvedContext: true,
        hasPermission: (k) => k === 'dashboard.view',
      }),
      true,
    );
    assert.equal(
      canCreateSharedDashboard({
        hasResolvedContext: true,
        workspaceType: 'PERSONAL',
        hasPermission: () => true,
      }),
      false,
    );
    assert.equal(
      canPromoteDashboardToWorkspace({
        dashboard: { id: 'd1', ownerId: 'u1', visibility: 'PRIVATE' },
        currentUserId: 'u1',
        hasResolvedContext: true,
        workspaceType: 'ORGANIZATION',
        hasPermission: (k) => k === 'dashboard.view',
      }),
      false,
    );
    assert.equal(
      canPromoteDashboardToWorkspace({
        dashboard: { id: 'd1', ownerId: 'u1', visibility: 'PRIVATE' },
        currentUserId: 'u1',
        hasResolvedContext: true,
        workspaceType: 'ORGANIZATION',
        hasPermission: (k) => k === 'dashboard.manage',
      }),
      true,
    );
  });

  it('preserves read-only public project permissions and fails closed on partial permission maps', () => {
    const viewerPerms = resolveProjectActionPermissions({
      currentUserRole: 'VIEWER',
      currentUserPermissions: {
        view: true,
        view_reports: true,
        edit_project: false,
        create_edit_tasks: false,
        assign_tasks: false,
        manage_members: false,
        manage_settings: false,
      },
    });
    assert.equal(viewerPerms.canComment, true);
    assert.equal(viewerPerms.canEdit, false);
    assert.equal(viewerPerms.canCreateEditTasks, false);
    assert.equal(viewerPerms.canManageMembers, false);
    assert.equal(viewerPerms.canArchive, false);

    assert.equal(canOpenRoute('/people', (k) => k === 'workspace.members.read'), false);
    assert.equal(canOpenRoute('/people', (k) => k === 'employees.view' || k === 'workspace.members.read'), true);
    assert.equal(canOpenRoute('/departments', (k) => k === 'employees.view'), false);
  });
});
