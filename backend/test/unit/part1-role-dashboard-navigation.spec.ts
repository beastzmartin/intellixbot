import { ForbiddenException } from '@nestjs/common';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { UserContextService } from '../../src/modules/user-context/services/user-context.service';
import {
  resolveDashboardsForContext,
} from '../../src/modules/dashboards/constants/dashboard-registry.constant';
import {
  resolveAuthorizedNavigation,
} from '../../src/modules/user-context/constants/navigation-registry.constant';
import {
  PermissionKey,
  resolveDefaultWorkspaceModules,
  ALL_WORKSPACE_MODULES,
} from '../../src/modules/rbac/constants/permissions.constant';
import { DevFallbackStore } from '../../src/core/database/dev-fallback.store';

describe('Part 1 Enterprise Architecture: Context, RBAC, Dashboard Resolution & Navigation', () => {
  describe('Role-Based Dashboard Resolution Matrix & Navigation Isolation', () => {
    it('resolves OWNER_OVERVIEW & full navigation for Workspace Owner in Business Workspace', () => {
      const dc = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'ORGANIZATION',
        isOwner: true,
        membershipStatus: 'ACTIVE',
        memberType: 'OWNER',
        roleKey: 'OWNER',
        enabledModules: [...ALL_WORKSPACE_MODULES],
        effectivePermissions: Object.values(PermissionKey),
      });

      expect(dc.defaultDashboard).toBe('OWNER_OVERVIEW');
      expect(dc.eligibleDashboards.map((d) => d.key)).toContain('OWNER_OVERVIEW');
      expect(dc.eligibleDashboards.map((d) => d.key)).toContain('MY_WORK');

      const nav = resolveAuthorizedNavigation({
        workspaceType: 'ORGANIZATION',
        isOwner: true,
        enabledModules: [...ALL_WORKSPACE_MODULES],
        effectivePermissions: Object.values(PermissionKey),
      });
      expect(nav.attendanceAvailable).toBe(true);
      expect(nav.items.some((i) => i.href === '/settings')).toBe(true);
      expect(nav.items.some((i) => i.href === '/people')).toBe(true);
    });

    it('resolves ADMIN_OVERVIEW (excluding owner-only) for Workspace Administrator', () => {
      const perms = [
        PermissionKey.WORKSPACE_READ,
        PermissionKey.WORKSPACE_UPDATE,
        PermissionKey.WORKSPACE_MEMBERS_READ,
        PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES,
        PermissionKey.WORKSPACE_ROLES_UPDATE,
        PermissionKey.PERMISSIONS_MANAGE,
        PermissionKey.TASK_READ,
      ];
      const dc = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'ADMIN',
        roleKey: 'ADMIN',
        enabledModules: [...ALL_WORKSPACE_MODULES],
        effectivePermissions: perms,
      });

      expect(dc.defaultDashboard).toBe('ADMIN_OVERVIEW');
      expect(dc.eligibleDashboards.map((d) => d.key)).not.toContain('OWNER_OVERVIEW');
      expect(dc.eligibleDashboards.map((d) => d.key)).toContain('ADMIN_OVERVIEW');
      expect(dc.eligibleDashboards.map((d) => d.key)).toContain('MY_WORK');
    });

    it('resolves DEPARTMENT_HEAD_OVERVIEW & MANAGER_OVERVIEW from responsibilities rather than role name alone', () => {
      const dc = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'EMPLOYEE',
        roleKey: 'MEMBER', // Plain role, but assigned department head + reporting team responsibilities
        enabledModules: [...ALL_WORKSPACE_MODULES],
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
        managedDepartmentIds: ['dept_eng'],
        managedTeamScope: ['user_emp_2'],
      });

      const keys = dc.eligibleDashboards.map((d) => d.key);
      expect(keys).toContain('DEPARTMENT_HEAD_OVERVIEW');
      expect(keys).toContain('MANAGER_OVERVIEW');
      expect(keys).toContain('MY_WORK');
      expect(dc.defaultDashboard).toBe('DEPARTMENT_HEAD_OVERVIEW');
    });

    it('resolves PROJECT_MANAGER_OVERVIEW for managers of specific projects without workspace admin nav', () => {
      const dc = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'EMPLOYEE',
        roleKey: 'MEMBER',
        enabledModules: ['tasks', 'projects'],
        effectivePermissions: [
          PermissionKey.WORKSPACE_READ,
          PermissionKey.TASK_READ,
          PermissionKey.PROJECT_READ,
        ],
        projectAccess: [{ projectId: 'proj_1', role: 'MANAGER' }],
      });

      const keys = dc.eligibleDashboards.map((d) => d.key);
      expect(keys).toContain('PROJECT_MANAGER_OVERVIEW');
      expect(keys).toContain('MY_WORK');
      expect(keys).not.toContain('ADMIN_OVERVIEW');

      const nav = resolveAuthorizedNavigation({
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        enabledModules: ['tasks', 'projects'],
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ, PermissionKey.PROJECT_READ],
      });
      expect(nav.items.some((i) => i.href === '/settings')).toBe(false);
      expect(nav.items.some((i) => i.href === '/projects')).toBe(true);
    });

    it('restricts Employee to MY_WORK and non-admin navigation', () => {
      const perms = [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ, PermissionKey.TASK_CREATE];
      const dc = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'EMPLOYEE',
        roleKey: 'MEMBER',
        enabledModules: [...ALL_WORKSPACE_MODULES],
        effectivePermissions: perms,
      });

      expect(dc.defaultDashboard).toBe('MY_WORK');
      expect(dc.eligibleDashboards.map((d) => d.key)).toEqual(['MY_WORK']);

      const nav = resolveAuthorizedNavigation({
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        enabledModules: [...ALL_WORKSPACE_MODULES],
        effectivePermissions: perms,
      });
      expect(nav.items.some((i) => i.href === '/people')).toBe(false);
      expect(nav.items.some((i) => i.href === '/settings')).toBe(false);
      expect(nav.attendanceAvailable).toBe(false);
    });

    it('resolves HR_ATTENDANCE_OVERVIEW only when Attendance module is enabled and authorized', () => {
      const hrPerms = [
        PermissionKey.WORKSPACE_READ,
        PermissionKey.ATTENDANCE_VIEW,
        PermissionKey.ATTENDANCE_MANAGE,
        PermissionKey.LEAVE_VIEW,
        PermissionKey.LEAVE_APPROVE,
      ];
      const dcEnabled = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'EMPLOYEE',
        roleKey: 'HR_MANAGER',
        enabledModules: ['tasks', 'attendance', 'leave', 'employees'],
        effectivePermissions: hrPerms,
      });
      expect(dcEnabled.defaultDashboard).toBe('HR_ATTENDANCE_OVERVIEW');
      expect(dcEnabled.eligibleDashboards.map((d) => d.key)).toContain('HR_ATTENDANCE_OVERVIEW');

      // Now disable attendance module -> dashboard and attendance nav vanish immediately
      const dcDisabled = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'EMPLOYEE',
        roleKey: 'HR_MANAGER',
        enabledModules: ['tasks', 'employees'],
        effectivePermissions: [PermissionKey.WORKSPACE_READ],
      });
      expect(dcDisabled.eligibleDashboards.map((d) => d.key)).not.toContain('HR_ATTENDANCE_OVERVIEW');

      const navDisabled = resolveAuthorizedNavigation({
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        enabledModules: ['tasks'],
        effectivePermissions: [PermissionKey.WORKSPACE_READ],
      });
      expect(navDisabled.attendanceAvailable).toBe(false);
    });

    it('isolates External Client exclusively to CLIENT_PORTAL without org navigation', () => {
      const dc = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'EXTERNAL_CLIENT',
        isOwner: false,
        isExternalClientOnly: true,
        membershipStatus: 'ACTIVE',
        enabledModules: [],
        effectivePermissions: [],
      });
      expect(dc.defaultDashboard).toBe('CLIENT_PORTAL');
      expect(dc.eligibleDashboards.map((d) => d.key)).toEqual(['CLIENT_PORTAL']);

      const nav = resolveAuthorizedNavigation({
        workspaceType: 'EXTERNAL_CLIENT',
        isOwner: false,
        isExternalClientOnly: true,
        enabledModules: [],
        effectivePermissions: [],
      });
      expect(nav.items.map((i) => i.href)).toEqual(['/client-portal']);
      expect(nav.attendanceAvailable).toBe(false);
    });

    it('restricts Guest to GUEST_WORKSPACE and excludes org/admin navigation', () => {
      const dc = resolveDashboardsForContext({
        workspaceId: 'ws_biz_1',
        workspaceType: 'TEAM',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'GUEST',
        roleKey: 'GUEST',
        enabledModules: ['tasks', 'projects'],
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ, PermissionKey.PROJECT_READ],
      });
      expect(dc.defaultDashboard).toBe('GUEST_WORKSPACE');
      expect(dc.eligibleDashboards.map((d) => d.key)).toEqual(['GUEST_WORKSPACE']);

      const nav = resolveAuthorizedNavigation({
        workspaceType: 'TEAM',
        isOwner: false,
        memberType: 'GUEST',
        roleKey: 'GUEST',
        enabledModules: ['tasks', 'projects'],
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ, PermissionKey.PROJECT_READ],
      });
      expect(nav.items.some((i) => i.href === '/settings')).toBe(false);
      expect(nav.items.some((i) => i.href === '/people')).toBe(false);
      expect(nav.items.some((i) => i.href === '/projects')).toBe(true);
    });

    it('resolves PERSONAL_OVERVIEW & excludes org/HR modules for Personal Workspace', () => {
      const dc = resolveDashboardsForContext({
        workspaceId: 'personal_ws_1',
        workspaceType: 'PERSONAL',
        isOwner: true,
        membershipStatus: 'ACTIVE',
        memberType: 'OWNER',
        roleKey: 'OWNER',
        enabledModules: resolveDefaultWorkspaceModules('PERSONAL'),
        effectivePermissions: Object.values(PermissionKey),
      });
      expect(dc.defaultDashboard).toBe('PERSONAL_OVERVIEW');
      expect(dc.eligibleDashboards.map((d) => d.key)).toEqual(['PERSONAL_OVERVIEW']);

      const nav = resolveAuthorizedNavigation({
        workspaceType: 'PERSONAL',
        isOwner: true,
        enabledModules: resolveDefaultWorkspaceModules('PERSONAL'),
        effectivePermissions: Object.values(PermissionKey),
      });
      expect(nav.attendanceAvailable).toBe(false);
      expect(nav.items.some((i) => i.href === '/departments')).toBe(false);
      expect(nav.items.some((i) => i.href === '/clients')).toBe(false);
      expect(nav.items.some((i) => i.href === '/people')).toBe(false);
      expect(nav.items.some((i) => i.href === '/ideas')).toBe(true);
      expect(nav.items.some((i) => i.href === '/today')).toBe(true);
    });

    it('falls back to authorized default dashboard when saved preferredDashboard becomes unauthorized (role downgrade)', () => {
      // Previously saved MANAGER_OVERVIEW, now demoted to regular Employee
      const dc = resolveDashboardsForContext(
        {
          workspaceId: 'ws_biz_1',
          workspaceType: 'ORGANIZATION',
          isOwner: false,
          membershipStatus: 'ACTIVE',
          memberType: 'EMPLOYEE',
          roleKey: 'MEMBER',
          enabledModules: ['tasks'],
          effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
        },
        'MANAGER_OVERVIEW',
      );
      expect(dc.preferredDashboard).toBeNull();
      expect(dc.activeDashboard).toBe('MY_WORK');
      expect(dc.redirectPath).toBe('/dashboard?view=MY_WORK');
    });
  });

  describe('Real-Time Permission Invalidation & Dashboard Preference Guard', () => {
    it('bumps permissionRevision and emits permissions.changed event via OutboxService when invalidated', async () => {
      const devStore = new DevFallbackStore();
      const outboxMock = { recordEvent: jest.fn().mockResolvedValue(undefined) };
      const prismaMock: any = {
        workspace: { findUnique: jest.fn().mockRejectedValue(new Error("Can't reach database server")) },
        workspaceMembership: { updateMany: jest.fn().mockRejectedValue(new Error("Can't reach database server")) },
      };

      const authz = new AuthorizationService(prismaMock, devStore, outboxMock as any);
      const revBefore = (await authz.resolveUserSecurityContext('admin_dev_id_001', 'ws_dev_admin_1')).permissionRevision;

      authz.invalidatePermissionCache('ws_dev_admin_1', 'admin_dev_id_001');
      await new Promise((r) => setTimeout(r, 15));

      const revAfter = (await authz.resolveUserSecurityContext('admin_dev_id_001', 'ws_dev_admin_1')).permissionRevision;
      expect(revAfter).toBeGreaterThan(revBefore);
      expect(outboxMock.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'permissions.changed',
          workspaceId: 'ws_dev_admin_1',
          resourceType: 'permissions',
        }),
      );
    });

    it('rejects saving an unauthorized preferredDashboard perspective with ForbiddenException', async () => {
      const prismaMock: any = {
        userWorkspaceState: { upsert: jest.fn() },
      };
      const authzMock: any = {
        can: jest.fn().mockResolvedValue(true),
        resolveUserSecurityContext: jest.fn().mockResolvedValue({
          userId: 'emp_1',
          workspaceId: 'ws_biz_1',
          workspaceName: 'ACME',
          workspaceType: 'ORGANIZATION',
          workspaceStatus: 'ACTIVE',
          isOwner: false,
          membershipStatus: 'ACTIVE',
          memberType: 'EMPLOYEE',
          role: { id: 'r1', key: 'MEMBER', name: 'Member', isSystemRole: true },
          enabledModules: ['tasks'],
          memberModuleAccess: {},
          effectivePermissions: ['workspace.read', 'task.read'],
          permissionScopes: { 'task.read': 'OWN' },
          departmentIds: [],
          managedDepartmentIds: [],
          managedTeamScope: [],
          projectAccess: [],
          clientAccess: [],
          guestAccess: { isGuest: false, scopedProjectIds: [], scopedTaskIds: [], expiresAt: null },
          permissionRevision: 1,
        }),
      };

      const ucs = new UserContextService(
        prismaMock,
        {} as any,
        {} as any,
        authzMock,
      );

      await expect(
        ucs.updateWorkspaceUserState('emp_1', 'ws_biz_1', {
          preferredDashboard: 'OWNER_OVERVIEW',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
