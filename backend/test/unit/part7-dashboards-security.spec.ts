import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  DASHBOARD_REGISTRY,
  resolveDashboardsForContext,
} from '../../src/modules/dashboards/constants/dashboard-registry.constant';
import {
  PART3_WIDGET_REGISTRY,
  isWidgetAuthorizedForContext,
  validateDashboardRegistryPermissions,
} from '../../src/modules/dashboards/constants/dashboard-widget-registry.constant';
import { DashboardStatisticsService } from '../../src/modules/dashboards/services/dashboard-statistics.service';
import { DashboardsService } from '../../src/modules/dashboards/services/dashboards.service';
import { DashboardLayoutService } from '../../src/modules/dashboards/services/dashboard-layout.service';
import { SmartActionCenterService } from '../../src/modules/dashboards/services/smart-action-center.service';
import {
  PermissionKey,
  PermissionScope,
} from '../../src/modules/rbac/constants/permissions.constant';
import { DevFallbackStore } from '../../src/core/database/dev-fallback.store';
import { DashboardTelemetryService } from '../../src/modules/dashboards/services/dashboard-telemetry.service';

function makeSecCtx(over: Record<string, any> = {}): any {
  return {
    userId: 'u_actor',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Corp',
    workspaceType: 'ORGANIZATION',
    workspaceStatus: 'ACTIVE',
    workspaceLogoUrl: null,
    timezone: 'UTC',
    membershipId: 'mem_1',
    membershipStatus: 'ACTIVE',
    isOwner: false,
    memberType: 'EMPLOYEE',
    role: { id: 'r_emp', key: 'EMPLOYEE', name: 'Employee', isSystemRole: true },
    workspaceRoles: [],
    employeeId: 'emp_1',
    designation: 'Engineer',
    departmentIds: ['dept_sales'],
    managedDepartmentIds: [],
    managedTeamScope: [],
    projectAccess: [{ projectId: 'proj_pub', role: 'MEMBER' }],
    clientAccess: [],
    guestAccess: { isGuest: false, scopedProjectIds: [], scopedTaskIds: [], expiresAt: null },
    enabledModules: [
      'tasks',
      'projects',
      'departments',
      'clients',
      'approvals',
      'reports',
      'attendance',
      'leave',
      'hrms',
      'automation',
      'notifications',
      'workload',
      'activity',
      'billing',
    ],
    memberModuleAccess: {},
    effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
    permissionScopes: { 'task.read': 'OWN', 'project.read': 'ASSIGNED' },
    permissionRevision: 1,
    ...over,
  };
}

function makeOnlinePrismaMock(over: Record<string, any> = {}) {
  const emptyList = () => jest.fn().mockResolvedValue([]);
  const nullOne = () => jest.fn().mockResolvedValue(null);
  const zeroCount = () => jest.fn().mockResolvedValue(0);
  const delegate = () => ({
    findUnique: nullOne(),
    findFirst: nullOne(),
    findMany: emptyList(),
    count: zeroCount(),
    create: jest.fn(async ({ data }: any) => ({ id: 'created-1', ...data })),
    update: jest.fn(async ({ where, data }: any) => ({ id: where?.id || 'upd-1', ...data })),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    delete: jest.fn().mockResolvedValue({ id: 'del-1' }),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    upsert: jest.fn(async ({ create }: any) => ({ id: 'ups-1', ...create })),
  });

  const prisma: any = {
    workspace: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'ws_1',
        name: 'Acme Corp',
        type: 'ORGANIZATION',
        timezone: 'UTC',
        logoUrl: null,
        subscription: { planTier: 'PRO', seatLimit: 25, status: 'ACTIVE' },
        settings: {
          workStartTime: '09:00',
          workEndTime: '18:00',
          enabledModules: JSON.stringify([
            'tasks',
            'projects',
            'departments',
            'clients',
            'approvals',
            'reports',
            'attendance',
            'leave',
            'hrms',
            'workload',
            'activity',
            'billing',
          ]),
        },
        _count: { memberships: 4, projects: 2, tasks: 12 },
      }),
      findMany: emptyList(),
    },
    workspaceSettings: { findUnique: nullOne() },
    workspaceSubscription: { findUnique: nullOne() },
    userWorkspaceState: { findUnique: nullOne(), upsert: jest.fn().mockResolvedValue({}) },
    userDashboardLayout: delegate(),
    userActionCenterState: delegate(),
    dashboard: delegate(),
    dashboardWidget: delegate(),
    task: delegate(),
    project: {
      ...delegate(),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'proj_pub',
          name: 'Public Roadmap',
          visibility: 'PUBLIC',
          status: 'ACTIVE',
          progress: 50,
          dueDate: null,
          color: '#3b82f6',
          departments: [],
          members: [{ userId: 'u_actor', projectRole: 'MEMBER' }],
          _count: { tasks: 2, milestones: 0 },
        },
      ]),
    },
    projectMember: delegate(),
    department: delegate(),
    workspaceMembership: {
      ...delegate(),
      count: jest.fn().mockResolvedValue(4),
    },
    employee: delegate(),
    client: delegate(),
    clientApproval: delegate(),
    clientProject: delegate(),
    projectClient: delegate(),
    invitation: delegate(),
    approvalRequest: delegate(),
    automationRule: delegate(),
    automationExecution: delegate(),
    taskActivity: delegate(),
    attendanceRecord: delegate(),
    attendanceDeviceAdapter: delegate(),
    leaveRequest: delegate(),
    checklistItem: delegate(),
    checklistItemSubmission: delegate(),
    timeEntry: delegate(),
    milestone: delegate(),
    notification: delegate(),
    workspaceIdea: delegate(),
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
    ...over,
  };
  return prisma;
}

describe('Part 7 Multi-Perspective Dashboards, Custom Builder & Action Center Security', () => {
  describe('1. Registry Permission Keys, Roles & Delegated Billing', () => {
    it('contains zero unregistered permission strings across dashboard and widget registries', () => {
      const invalid = validateDashboardRegistryPermissions();
      expect(invalid).toEqual([]);
      expect(DASHBOARD_REGISTRY.ADMIN_OVERVIEW.availableWidgets).toContain('subscription_usage_card');
      expect(DASHBOARD_REGISTRY.ADMIN_OVERVIEW.quickActions).toContain('manage_billing');
    });

    it('routes HR_ADMIN / HR_EXECUTIVE / PAYROLL_MANAGER to HR_ATTENDANCE_OVERVIEW while excluding regular REPORTING_MANAGER', () => {
      const hrAdmin = resolveDashboardsForContext({
        workspaceId: 'ws_1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'HR_ADMIN',
        roleKey: 'HR_ADMIN',
        enabledModules: ['tasks', 'attendance', 'leave', 'hrms'],
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.ATTENDANCE_MANAGE, PermissionKey.HRMS_VIEW],
        permissionScopes: { [PermissionKey.ATTENDANCE_MANAGE]: 'ALL' },
      });
      expect(hrAdmin.eligibleDashboards.map((d) => d.key)).toContain('HR_ATTENDANCE_OVERVIEW');

      // REPORTING_MANAGER has hrms.view + leave.approve ONLY, NOT HR admin/attendance.manage
      const reportingMgr = resolveDashboardsForContext({
        workspaceId: 'ws_1',
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        membershipStatus: 'ACTIVE',
        memberType: 'REPORTING_MANAGER',
        roleKey: 'REPORTING_MANAGER',
        enabledModules: ['tasks', 'attendance', 'leave', 'hrms'],
        effectivePermissions: [
          PermissionKey.WORKSPACE_READ,
          PermissionKey.TASK_READ,
          PermissionKey.HRMS_VIEW,
          PermissionKey.LEAVE_APPROVE,
        ],
        permissionScopes: { [PermissionKey.TASK_READ]: 'TEAM', [PermissionKey.LEAVE_APPROVE]: 'TEAM' },
      });
      expect(reportingMgr.eligibleDashboards.map((d) => d.key)).toContain('MANAGER_OVERVIEW');
      expect(reportingMgr.eligibleDashboards.map((d) => d.key)).not.toContain('HR_ATTENDANCE_OVERVIEW');
    });

    it('grants subscription_usage_card to delegated billing admins in ADMIN_OVERVIEW even when not workspace owner', () => {
      const billingDelegate = makeSecCtx({
        role: { id: 'r_bill', key: 'CUSTOM_BILLING', name: 'Billing Admin', isSystemRole: false },
        effectivePermissions: [
          PermissionKey.WORKSPACE_READ,
          PermissionKey.WORKSPACE_UPDATE,
          PermissionKey.BILLING_MANAGE,
        ],
      });
      expect(
        isWidgetAuthorizedForContext(
          PART3_WIDGET_REGISTRY.subscription_usage_card,
          billingDelegate,
          'ADMIN_OVERVIEW',
        ),
      ).toBe(true);

      const nonBillingAdmin = makeSecCtx({
        role: { id: 'r_adm', key: 'ADMIN', name: 'Admin', isSystemRole: true },
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.WORKSPACE_UPDATE],
      });
      expect(
        isWidgetAuthorizedForContext(
          PART3_WIDGET_REGISTRY.subscription_usage_card,
          nonBillingAdmin,
          'ADMIN_OVERVIEW',
        ),
      ).toBe(false);
    });
  });

  describe('2. DashboardStatisticsService Perspective & Scope Isolation', () => {
    it('passes secCtx into HR dataset queries and isolates TEAM-scoped attendance/leaves', async () => {
      const prisma = makeOnlinePrismaMock();
      const ctx = makeSecCtx({
        userId: 'u_hr_team',
        memberType: 'HR_ADMIN',
        role: { id: 'r_hr', key: 'HR_ADMIN', name: 'HR Admin', isSystemRole: true },
        managedTeamScope: ['u_report_1'],
        effectivePermissions: [
          PermissionKey.WORKSPACE_READ,
          PermissionKey.ATTENDANCE_MANAGE,
          PermissionKey.ATTENDANCE_VIEW,
          PermissionKey.LEAVE_VIEW,
          PermissionKey.EMPLOYEES_VIEW,
        ],
        permissionScopes: {
          [PermissionKey.ATTENDANCE_VIEW]: PermissionScope.TEAM,
          [PermissionKey.ATTENDANCE_MANAGE]: PermissionScope.TEAM,
          [PermissionKey.LEAVE_VIEW]: PermissionScope.TEAM,
          [PermissionKey.EMPLOYEES_VIEW]: PermissionScope.TEAM,
        },
      });
      const authz: any = { resolveUserSecurityContext: jest.fn().mockResolvedValue(ctx) };
      const svc = new DashboardStatisticsService(prisma, authz);

      await svc.getPerspectiveOverview('u_hr_team', 'ws_1', { perspective: 'HR_ATTENDANCE_OVERVIEW' });

      const empCallWhere = prisma.employee.findMany.mock.calls[0][0]?.where;
      expect(JSON.stringify(empCallWhere)).toContain('u_hr_team');
      expect(JSON.stringify(empCallWhere)).toContain('u_report_1');
    });

    it('strictly isolates MANAGER_OVERVIEW to TEAM userIds without leaking entire department', async () => {
      const prisma = makeOnlinePrismaMock();
      const ctx = makeSecCtx({
        userId: 'u_mgr',
        memberType: 'MANAGER',
        role: { id: 'r_mgr', key: 'MANAGER', name: 'Manager', isSystemRole: true },
        departmentIds: ['dept_sales'],
        managedTeamScope: ['u_leaf_a'],
        effectivePermissions: [
          PermissionKey.WORKSPACE_READ,
          PermissionKey.TASK_READ,
          PermissionKey.PROJECT_READ,
        ],
        permissionScopes: { [PermissionKey.TASK_READ]: PermissionScope.TEAM },
      });
      const authz: any = { resolveUserSecurityContext: jest.fn().mockResolvedValue(ctx) };
      const svc = new DashboardStatisticsService(prisma, authz);

      await svc.getPerspectiveOverview('u_mgr', 'ws_1', { perspective: 'MANAGER_OVERVIEW' });

      const taskWhere = prisma.task.findMany.mock.calls[0][0]?.where;
      const serialized = JSON.stringify(taskWhere);
      expect(serialized).toContain('u_leaf_a');
      expect(serialized).not.toContain('dept_sales');

      // Filtering explicitly for another department is rejected for non-DEPARTMENT scope
      await expect(
        svc.getPerspectiveOverview('u_mgr', 'ws_1', {
          perspective: 'MANAGER_OVERVIEW',
          departmentId: 'dept_sales',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects private or unauthorized project filters and fails closed for empty-scope GUEST / PROJECT_COLLABORATOR', async () => {
      const prisma = makeOnlinePrismaMock();
      const empCtx = makeSecCtx({
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
        permissionScopes: { [PermissionKey.TASK_READ]: PermissionScope.OWN },
      });
      const authz: any = { resolveUserSecurityContext: jest.fn().mockResolvedValue(empCtx) };
      const svc = new DashboardStatisticsService(prisma, authz);

      await expect(
        svc.getPerspectiveOverview('u_actor', 'ws_1', {
          perspective: 'MY_WORK',
          projectId: 'proj_secret_other',
        }),
      ).rejects.toThrow(ForbiddenException);

      // PROJECT_COLLABORATOR without task.read must not leak tasks
      const collabCtx = makeSecCtx({
        memberType: 'PROJECT_COLLABORATOR',
        role: { id: 'r_pc', key: 'PROJECT_COLLABORATOR', name: 'Collaborator', isSystemRole: true },
        guestAccess: { isGuest: false, scopedProjectIds: [], scopedTaskIds: [], expiresAt: null },
        effectivePermissions: [PermissionKey.WORKSPACE_READ],
      });
      authz.resolveUserSecurityContext.mockResolvedValue(collabCtx);
      const guestOverview = await svc.getPerspectiveOverview('u_actor', 'ws_1', {
        perspective: 'GUEST_WORKSPACE',
      });
      expect(guestOverview.summary.totalTasks ?? guestOverview.summary.total ?? 0).toBe(0);
    });

    it('isolates CLIENT / CLIENT_EXTERNAL / EXTERNAL_CLIENT strictly to CLIENT_PORTAL and active workspace', async () => {
      for (const mType of ['CLIENT', 'CLIENT_EXTERNAL', 'EXTERNAL_CLIENT']) {
        const resolved = resolveDashboardsForContext({
          workspaceId: 'ws_1',
          workspaceType: 'ORGANIZATION',
          isOwner: false,
          isExternalClientOnly: true,
          membershipStatus: 'ACTIVE',
          memberType: mType,
          roleKey: mType,
          enabledModules: ['tasks', 'projects', 'clients'],
          effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
        });
        expect(resolved.eligibleDashboards.map((d) => d.key)).toEqual(['CLIENT_PORTAL']);
        expect(resolved.activeDashboard).toBe('CLIENT_PORTAL');
      }

      const prisma = makeOnlinePrismaMock();
      prisma.clientProject = { findMany: jest.fn().mockResolvedValue([]) };
      prisma.clientContact = { findMany: jest.fn().mockResolvedValue([]) };
      const clientCtx = makeSecCtx({
        memberType: 'CLIENT_EXTERNAL',
        membershipId: null,
        clientAccess: [{ clientId: 'c1', projectId: 'proj_pub' }],
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
      });
      const authz: any = { resolveUserSecurityContext: jest.fn().mockResolvedValue(clientCtx) };
      const svc = new DashboardStatisticsService(prisma, authz);

      await expect(
        svc.getPerspectiveOverview('u_actor', 'ws_1', { perspective: 'MY_WORK' }),
      ).rejects.toThrow(ForbiddenException);

      const portal = await svc.getPerspectiveOverview('u_actor', 'ws_1', { perspective: 'CLIENT_PORTAL' });
      expect(portal.perspective).toBe('CLIENT_PORTAL');
    });
  });

  describe('3. Custom Dashboard Scope Validation, Query Security & Widgets', () => {
    it('queries real LINE_CHART, WORKLOAD_SUMMARY, RECENT_ACTIVITY with SELECTED_PROJECTS and fails closed without task.read', async () => {
      const now = new Date();
      const prisma = makeOnlinePrismaMock({
        dashboard: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'dash_1',
            workspaceId: 'ws_1',
            ownerId: 'u_pm',
            visibility: 'WORKSPACE',
            scopeType: 'WORKSPACE',
            scopeId: null,
            widgets: [
              { id: 'w_line', widgetType: 'LINE_CHART', queryConfig: JSON.stringify({ days: 7 }) },
              { id: 'w_work', widgetType: 'WORKLOAD_SUMMARY', queryConfig: null },
              { id: 'w_act', widgetType: 'RECENT_ACTIVITY', queryConfig: null },
            ],
          }),
          findFirst: jest.fn().mockResolvedValue({
            id: 'dash_1',
            workspaceId: 'ws_1',
            ownerId: 'u_pm',
            visibility: 'WORKSPACE',
            scopeType: 'WORKSPACE',
            scopeId: null,
            widgets: [],
          }),
          findMany: jest.fn().mockResolvedValue([]),
        },
        task: {
          count: jest.fn().mockResolvedValue(1),
          findMany: jest.fn().mockResolvedValue([
            {
              id: 't1',
              createdAt: now,
              completedAt: now,
              primaryAssigneeId: 'u_pm',
              dueDate: null,
              estimatedMinutes: 90,
              assignments: [{ userId: 'u_pm' }],
              status: { category: 'DONE' },
              priority: 'HIGH',
            },
          ]),
        },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'u_pm', user: { id: 'u_pm', displayName: 'Pat PM', avatarUrl: null } },
          ]),
        },
        taskActivity: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'act_1',
              activityType: 'TASK_COMPLETED',
              createdAt: now,
              actor: { id: 'u_pm', displayName: 'Pat PM', avatarUrl: null },
              task: { id: 't1', taskKey: 'OPS-1', title: 'Close release' },
            },
          ]),
        },
      });
      const secCtx = makeSecCtx({
        userId: 'u_pm',
        projectAccess: [{ projectId: 'proj_pub', role: 'MANAGER' }],
        effectivePermissions: [
          PermissionKey.WORKSPACE_READ,
          PermissionKey.DASHBOARD_VIEW,
          PermissionKey.TASK_READ,
          PermissionKey.WORKLOAD_READ,
          PermissionKey.ACTIVITY_VIEW,
        ],
        permissionScopes: {
          [PermissionKey.TASK_READ]: PermissionScope.SELECTED_PROJECTS,
          [PermissionKey.WORKLOAD_READ]: PermissionScope.OWN,
        },
      });
      const authz: any = {
        can: jest.fn(async (_uid: string, key: string) => secCtx.effectivePermissions.includes(key)),
        resolveUserSecurityContext: jest.fn().mockResolvedValue(secCtx),
        assertPermission: jest.fn().mockResolvedValue(undefined),
      };
      const svc = new DashboardsService(prisma, authz);

      const res = await svc.queryDashboardData('u_pm', 'dash_1');
      expect(res.widgetData.w_line.totalCreated).toBe(1);
      expect(res.widgetData.w_line.totalCompleted).toBe(1);
      expect(res.widgetData.w_work.available).toBe(true);
      expect(res.widgetData.w_work.members[0].estimatedHours).toBe(1.5);
      expect(res.widgetData.w_act.available).toBe(true);
      expect(res.widgetData.w_act.items).toHaveLength(1);

      // Without task.read + workload.read, widgets fail closed cleanly
      secCtx.effectivePermissions = [PermissionKey.WORKSPACE_READ, PermissionKey.DASHBOARD_VIEW];
      const lockedRes = await svc.queryDashboardData('u_pm', 'dash_1');
      expect(lockedRes.widgetData.w_line.totalCreated).toBe(0);
      expect(lockedRes.widgetData.w_work.available).toBe(false);
      expect(lockedRes.widgetData.w_act.available).toBe(false);
    });

    it('rejects invalid scopeId, enforces single isDefault transactionally, and prevents non-owner PRIVATE conversion lockout', async () => {
      const prisma = makeOnlinePrismaMock({
        project: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
        },
        dashboard: {
          create: jest.fn(async ({ data }: any) => ({ id: 'd_new', ...data })),
          update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'd_shared',
            workspaceId: 'ws_1',
            ownerId: 'u_owner_original',
            visibility: 'WORKSPACE',
            scopeType: 'WORKSPACE',
            scopeId: null,
          }),
        },
      });
      const adminCtx = makeSecCtx({
        userId: 'u_admin',
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.DASHBOARD_VIEW, PermissionKey.DASHBOARD_MANAGE],
      });
      const authz: any = {
        can: jest.fn(async (_uid: string, key: string) => adminCtx.effectivePermissions.includes(key)),
        resolveUserSecurityContext: jest.fn().mockResolvedValue(adminCtx),
        assertPermission: jest.fn().mockResolvedValue(undefined),
      };
      const svc = new DashboardsService(prisma, authz);

      await expect(
        svc.createDashboard('u_admin', 'ws_1', {
          name: 'Bad Scope',
          visibility: 'WORKSPACE',
          scopeType: 'PROJECT',
          scopeId: 'nonexistent-proj',
        } as any),
      ).rejects.toThrow(NotFoundException);

      await expect(
        svc.updateDashboard('u_admin', 'd_shared', { visibility: 'PRIVATE' } as any),
      ).rejects.toThrow(ForbiddenException);

      await svc.createDashboard('u_admin', 'ws_1', {
        name: 'Default Executive Board',
        visibility: 'WORKSPACE',
        scopeType: 'WORKSPACE',
        isDefault: true,
      } as any);
      expect(prisma.dashboard.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { workspaceId: 'ws_1', isDefault: true }, data: { isDefault: false } }),
      );
    });
  });

  describe('4. Layout Optimistic Concurrency & Smart Action Center Hardening', () => {
    it('enforces atomic first-time expectedRevision, P2002 collision conflict, and resets isCustomized when reconciled empty', async () => {
      const p2002Err: any = new Error('Unique constraint failed');
      p2002Err.code = 'P2002';

      const prisma = makeOnlinePrismaMock({
        userDashboardLayout: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'lay_1',
            userId: 'u_1',
            workspaceId: 'ws_1',
            perspective: 'MY_WORK',
            revision: 2,
            presetVersion: 1,
            layoutJson: JSON.stringify([{ instanceId: 'x', widgetId: 'subscription_usage_card', colSpan: 12 }]),
            savedFiltersJson: null,
            updatedAt: new Date(),
          }),
          create: jest.fn().mockRejectedValue(p2002Err),
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      });
      const devStore = new DevFallbackStore();
      jest.spyOn(devStore, 'isDevModeActive').mockReturnValue(false);
      const secCtx = makeSecCtx({
        userId: 'u_1',
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
      });
      const authz: any = { resolveUserSecurityContext: jest.fn().mockResolvedValue(secCtx) };
      const layoutSvc = new DashboardLayoutService(prisma, authz, devStore, new DashboardTelemetryService());

      // Saved layout only contained revoked widget -> reconciles to defaultWidgets => isCustomized: false
      const layout = await layoutSvc.getLayout('u_1', 'ws_1', 'MY_WORK');
      expect(layout.removedWidgetIds).toContain('subscription_usage_card');
      expect(layout.isCustomized).toBe(false);

      // Concurrent first-time save when expectedRevision !== 1 -> ConflictException
      prisma.userDashboardLayout.findUnique.mockResolvedValueOnce(null);
      await expect(
        layoutSvc.saveLayout('u_1', 'ws_1', {
          perspective: 'MY_WORK',
          widgets: [{ instanceId: 'i1', widgetId: 'personal_focus_kpis', colSpan: 12 }],
          expectedRevision: 3,
        }),
      ).rejects.toThrow(ConflictException);

      // Concurrent first-time save colliding on P2002 -> ConflictException
      prisma.userDashboardLayout.findUnique.mockResolvedValueOnce(null);
      await expect(
        layoutSvc.saveLayout('u_1', 'ws_1', {
          perspective: 'MY_WORK',
          widgets: [{ instanceId: 'i1', widgetId: 'personal_focus_kpis', colSpan: 12 }],
          expectedRevision: 1,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects dismissing CRITICAL action items server-side regardless of forged categoryHint', async () => {
      const prisma = makeOnlinePrismaMock();
      const ctx = makeSecCtx({
        userId: 'u_1',
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
      });
      const authz: any = {
        resolveUserSecurityContext: jest.fn().mockResolvedValue(ctx),
        assertPermission: jest.fn().mockResolvedValue(ctx),
      };
      const actionSvc = new SmartActionCenterService(prisma, authz);

      await expect(
        actionSvc.dismissActionItem('u_1', 'ws_1', 'critical:t_overdue', 'INFORMATIONAL'),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
