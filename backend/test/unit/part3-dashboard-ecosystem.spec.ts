import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { DevFallbackStore, DEV_ADMIN_USER_ID, DEV_PERSONAL_WORKSPACE_ID, DEV_WORKSPACE_ID } from '../../src/core/database/dev-fallback.store';
import {
  PART3_WIDGET_REGISTRY,
  buildDynamicDefaultLayoutForContext,
  isWidgetAuthorizedForContext,
  reconcileSavedLayout,
  resolveAuthorizedWidgetsForContext,
} from '../../src/modules/dashboards/constants/dashboard-widget-registry.constant';
import {
  applyGlobalFiltersToTasks,
  resolveWorkspaceTimeBoundaries,
} from '../../src/modules/dashboards/helpers/dashboard-metrics.helper';
import { DashboardLayoutService } from '../../src/modules/dashboards/services/dashboard-layout.service';
import { SmartActionCenterService } from '../../src/modules/dashboards/services/smart-action-center.service';
import { DashboardStatisticsService } from '../../src/modules/dashboards/services/dashboard-statistics.service';
import { DashboardTelemetryService } from '../../src/modules/dashboards/services/dashboard-telemetry.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { SubscriptionService } from '../../src/modules/realtime/services/subscription.service';
import { AnalyticsService } from '../../src/modules/analytics/services/analytics.service';

function makeSecCtx(overrides: Record<string, any> = {}): any {
  return {
    userId: 'user_1',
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
    role: { id: 'r1', key: 'MEMBER', name: 'Member', isSystemRole: true },
    workspaceRoles: [],
    employeeId: 'emp_1',
    designation: 'Engineer',
    departmentIds: ['dept_eng'],
    managedDepartmentIds: [],
    managedTeamScope: [],
    projectAccess: [{ projectId: 'proj_alpha', role: 'CONTRIBUTOR' }],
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
      'automation',
      'notifications',
      'workload',
      'billing',
    ],
    memberModuleAccess: {},
    effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
    permissionScopes: { 'task.read': 'ASSIGNED', 'project.read': 'ASSIGNED' },
    permissionRevision: 1,
    ...overrides,
  };
}

function makeOfflinePrismaMock(overrides: Record<string, any> = {}) {
  const dbErr = () => Promise.reject(new Error("Can't reach database server"));
  const delegateMock = () => ({
    findUnique: jest.fn(dbErr),
    findFirst: jest.fn(dbErr),
    findMany: jest.fn(dbErr),
    count: jest.fn(dbErr),
    upsert: jest.fn(dbErr),
    deleteMany: jest.fn(dbErr),
  });
  return {
    userWorkspaceState: { findUnique: jest.fn().mockResolvedValue(null) },
    userDashboardLayout: delegateMock(),
    userActionCenterState: delegateMock(),
    workspace: delegateMock(),
    workspaceSettings: delegateMock(),
    workspaceSubscription: delegateMock(),
    task: delegateMock(),
    project: delegateMock(),
    department: delegateMock(),
    workspaceMembership: delegateMock(),
    employee: delegateMock(),
    client: delegateMock(),
    invitation: delegateMock(),
    approvalRequest: delegateMock(),
    clientApproval: delegateMock(),
    automationRule: delegateMock(),
    automationExecution: delegateMock(),
    taskActivity: delegateMock(),
    attendanceRecord: delegateMock(),
    leaveRequest: delegateMock(),
    checklistItem: delegateMock(),
    checklistItemSubmission: delegateMock(),
    timeEntry: delegateMock(),
    milestone: delegateMock(),
    notification: delegateMock(),
    workspaceIdea: delegateMock(),
    ...overrides,
  };
}

describe('Part 3 Enterprise Dashboard Ecosystem (Widgets, Layouts, Filters, Action Center & Security)', () => {
  describe('1. Widget Registry & Authorization Engine', () => {
    it('defines >= 30 valid widgets with consistent colSpan bounds and config schemas', () => {
      const entries = Object.values(PART3_WIDGET_REGISTRY);
      expect(entries.length).toBeGreaterThanOrEqual(30);
      for (const w of entries) {
        expect(w.id).toBeTruthy();
        expect(w.supportedDashboards.length).toBeGreaterThan(0);
        expect(w.supportedWorkspaceTypes.length).toBeGreaterThan(0);
        expect(w.minColSpan).toBeLessThanOrEqual(w.defaultColSpan);
        expect(w.defaultColSpan).toBeLessThanOrEqual(w.maxColSpan);
        expect(Array.isArray(w.configSchema.fields)).toBe(true);
      }
    });

    it('dynamically generates capability-driven default widgets for custom roles without role-name branching', () => {
      const customCtx = makeSecCtx({
        role: { id: 'r_custom', key: 'CUSTOM_OPS_COORDINATOR', name: 'Ops Coordinator', isSystemRole: false },
        effectivePermissions: [
          PermissionKey.WORKSPACE_READ,
          PermissionKey.TASK_READ,
          PermissionKey.PROJECT_READ,
          PermissionKey.REPORTS_VIEW,
        ],
        permissionScopes: { 'task.read': 'PROJECT', 'project.read': 'ASSIGNED' },
      });

      const authorized = resolveAuthorizedWidgetsForContext(customCtx, 'PROJECT_MANAGER_OVERVIEW');
      const authIds = new Set(authorized.map((w) => w.id));
      expect(authIds.has('project_health_list')).toBe(true);
      expect(authIds.has('subscription_usage_card')).toBe(false);
      expect(authIds.has('hr_attendance_kpis')).toBe(false);

      const layout = buildDynamicDefaultLayoutForContext(customCtx, 'PROJECT_MANAGER_OVERVIEW');
      expect(layout.length).toBeGreaterThan(0);
      for (const slot of layout) {
        expect(authIds.has(slot.widgetId)).toBe(true);
      }
    });

    it('strictly blocks team/org/HR/client widgets inside PERSONAL workspaces', () => {
      const personalCtx = makeSecCtx({
        workspaceType: 'PERSONAL',
        isOwner: true,
        effectivePermissions: Object.values(PermissionKey),
      });
      expect(isWidgetAuthorizedForContext(PART3_WIDGET_REGISTRY.personal_focus_kpis, personalCtx, 'PERSONAL_OVERVIEW')).toBe(true);
      expect(isWidgetAuthorizedForContext(PART3_WIDGET_REGISTRY.team_workload_table, personalCtx, 'PERSONAL_OVERVIEW')).toBe(false);
      expect(isWidgetAuthorizedForContext(PART3_WIDGET_REGISTRY.hr_attendance_kpis, personalCtx, 'PERSONAL_OVERVIEW')).toBe(false);
      expect(isWidgetAuthorizedForContext(PART3_WIDGET_REGISTRY.client_portal_summary, personalCtx, 'PERSONAL_OVERVIEW')).toBe(false);
    });

    it('strictly blocks internal management widgets for EXTERNAL_CLIENT and GUEST contexts', () => {
      const clientCtx = makeSecCtx({
        memberType: 'EXTERNAL_CLIENT',
        membershipId: null,
        clientAccess: [{ clientId: 'c1', projectId: 'proj_1' }],
        effectivePermissions: [PermissionKey.TASK_READ],
      });
      expect(isWidgetAuthorizedForContext(PART3_WIDGET_REGISTRY.client_portal_summary, clientCtx, 'CLIENT_PORTAL')).toBe(true);
      expect(isWidgetAuthorizedForContext(PART3_WIDGET_REGISTRY.workspace_kpis, clientCtx, 'OWNER_OVERVIEW')).toBe(false);

      const guestCtx = makeSecCtx({
        memberType: 'GUEST',
        guestAccess: { isGuest: true, scopedProjectIds: ['proj_1'], scopedTaskIds: [], expiresAt: null },
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
      });
      expect(isWidgetAuthorizedForContext(PART3_WIDGET_REGISTRY.guest_shared_scope, guestCtx, 'GUEST_WORKSPACE')).toBe(true);
      expect(isWidgetAuthorizedForContext(PART3_WIDGET_REGISTRY.subscription_usage_card, guestCtx, 'GUEST_WORKSPACE')).toBe(false);
    });

    it('reconciles saved layouts by stripping revoked widgets, enforcing allowMultiple, clamping spans, and sanitizing config', () => {
      const memberCtx = makeSecCtx({
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
      });
      const authorized = resolveAuthorizedWidgetsForContext(memberCtx, 'MY_WORK');
      const result = reconcileSavedLayout(
        [
          { instanceId: 'i1', widgetId: 'personal_focus_kpis', colSpan: 4, config: {} },
          { instanceId: 'i2', widgetId: 'personal_focus_kpis', colSpan: 12, config: {} }, // duplicate not allowed
          { instanceId: 'i3', widgetId: 'subscription_usage_card', colSpan: 12, config: {} }, // revoked/forbidden
          {
            instanceId: 'i4',
            widgetId: 'todays_focus',
            colSpan: 9,
            title: '  My Priority Focus  ',
            config: { maxItems: 999, injected: '<script>' },
          },
        ],
        authorized,
      );

      expect(result.removedWidgetIds).toEqual(['subscription_usage_card']);
      expect(result.widgets.map((w) => w.widgetId)).toEqual(['personal_focus_kpis', 'todays_focus']);
      expect(result.widgets[0].colSpan).toBeGreaterThanOrEqual(PART3_WIDGET_REGISTRY.personal_focus_kpis.minColSpan);
      expect(result.widgets[1].title).toBe('My Priority Focus');
      expect((result.widgets[1].config as any).injected).toBeUndefined();
      expect(result.widgets[1].config.maxItems).toBeLessThanOrEqual(12);
    });
  });

  describe('2. Layout Persistence, Optimistic Concurrency & Workspace Isolation', () => {
    it('enforces widget authorization, persists per-workspace layouts, detects revision conflicts, and resets cleanly', async () => {
      const devStore = new DevFallbackStore();
      jest.spyOn(devStore, 'isDevModeActive').mockReturnValue(true);
      const prismaMock: any = makeOfflinePrismaMock();
      const ownerCtx = makeSecCtx({
        userId: 'user_owner',
        workspaceId: 'ws_A',
        isOwner: true,
        role: { id: 'r_o', key: 'OWNER', name: 'Owner', isSystemRole: true },
        effectivePermissions: Object.values(PermissionKey),
      });
      const authzMock: any = {
        resolveUserSecurityContext: jest.fn(async (_uid: string, wsId: string) => ({
          ...ownerCtx,
          workspaceId: wsId,
        })),
      };
      const telemetry = new DashboardTelemetryService();
      const layoutSvc = new DashboardLayoutService(prismaMock, authzMock, devStore, telemetry);

      // 1. Unknown widget rejected with 400
      await expect(
        layoutSvc.saveLayout('user_owner', 'ws_A', {
          perspective: 'OWNER_OVERVIEW',
          widgets: [{ instanceId: 'x1', widgetId: 'non_existent_widget', colSpan: 12 }],
        }),
      ).rejects.toThrow(BadRequestException);

      // 2. Unauthorized widget rejected with 403
      await expect(
        layoutSvc.saveLayout('user_owner', 'ws_A', {
          perspective: 'OWNER_OVERVIEW',
          widgets: [{ instanceId: 'x2', widgetId: 'client_portal_summary', colSpan: 12 }],
        }),
      ).rejects.toThrow(ForbiddenException);

      // 3. Valid save persists & advances revision
      const saved = await layoutSvc.saveLayout('user_owner', 'ws_A', {
        perspective: 'OWNER_OVERVIEW',
        widgets: [
          { instanceId: 'w1', widgetId: 'smart_action_center', colSpan: 12 },
          { instanceId: 'w2', widgetId: 'workspace_kpis', colSpan: 6, title: 'Custom KPI Strip' },
        ],
        savedFilters: { period: 'THIS_WEEK', priority: 'HIGH' },
        expectedRevision: 1,
      });
      expect(saved.isCustomized).toBe(true);
      expect(saved.revision).toBe(2);
      expect(saved.widgets[1].title).toBe('Custom KPI Strip');
      expect(saved.savedFilters).toEqual({ period: 'THIS_WEEK', priority: 'HIGH' });

      // 4. Stale revision throws 409 ConflictException
      await expect(
        layoutSvc.saveLayout('user_owner', 'ws_A', {
          perspective: 'OWNER_OVERVIEW',
          widgets: [{ instanceId: 'w1', widgetId: 'smart_action_center', colSpan: 12 }],
          expectedRevision: 1,
        }),
      ).rejects.toThrow(ConflictException);

      // 5. Workspace B stays uncustomized (multi-workspace isolation)
      const wsBLayout = await layoutSvc.getLayout('user_owner', 'ws_B', 'OWNER_OVERVIEW');
      expect(wsBLayout.isCustomized).toBe(false);
      expect(wsBLayout.revision).toBe(1);

      // 6. Reset restores default layout in ws_A
      const resetRes = await layoutSvc.resetLayout('user_owner', 'ws_A', 'OWNER_OVERVIEW');
      expect(resetRes.isCustomized).toBe(false);
      expect(resetRes.revision).toBe(1);
    });
  });

  describe('3. Timezone Calendar Boundaries & Global Filter Engine', () => {
    it('resolves all 12 date range presets cleanly across differing IANA timezones', () => {
      const ref = new Date('2026-11-29T02:30:00Z'); // Still 2026-11-28 21:30 in America/New_York, already 2026-11-29 07:30 in Asia/Karachi
      const nyToday = resolveWorkspaceTimeBoundaries('America/New_York', ref, 'TODAY');
      const khiToday = resolveWorkspaceTimeBoundaries('Asia/Karachi', ref, 'TODAY');
      expect(nyToday.todayKey).toBe('2026-11-28');
      expect(khiToday.todayKey).toBe('2026-11-29');

      const presets = [
        'TODAY',
        'YESTERDAY',
        'THIS_WEEK',
        'LAST_WEEK',
        'THIS_MONTH',
        'LAST_MONTH',
        'THIS_QUARTER',
        'LAST_QUARTER',
        'THIS_YEAR',
        'LAST_YEAR',
        'ALL',
      ] as const;

      for (const preset of presets) {
        const res = resolveWorkspaceTimeBoundaries('Asia/Karachi', ref, preset);
        expect(res.dateRangeApplied).toBe(preset);
        if (preset !== 'ALL') {
          expect(res.filterStartUtc).toBeInstanceOf(Date);
          expect(res.filterEndUtc).toBeInstanceOf(Date);
          expect(res.filterStartUtc!.getTime()).toBeLessThanOrEqual(res.filterEndUtc!.getTime());
        } else {
          expect(res.filterStartUtc).toBeNull();
          expect(res.filterEndUtc).toBeNull();
        }
      }

      const custom = resolveWorkspaceTimeBoundaries('UTC', ref, 'CUSTOM', '2026-11-01', '2026-11-15');
      expect(custom.filterStartUtc!.toISOString().startsWith('2026-11-01')).toBe(true);
      expect(custom.filterEndUtc!.toISOString().startsWith('2026-11-15')).toBe(true);
    });

    it('filters tasks consistently with deduplication across project/department/priority/tag/search/date', () => {
      const ref = new Date('2026-11-29T12:00:00Z');
      const bounds = resolveWorkspaceTimeBoundaries('UTC', ref, 'THIS_MONTH');
      const tasks = [
        {
          id: 't1',
          taskKey: 'TMS-101',
          title: 'Launch Analytics API',
          projectId: 'p1',
          departmentId: 'd1',
          primaryAssigneeId: 'u1',
          priority: 'HIGH',
          approvalStatus: 'PENDING',
          statusId: 's1',
          status: { category: 'ACTIVE', name: 'In Progress' },
          labels: [{ label: { name: 'backend' } }],
          dueDate: '2026-11-20T12:00:00Z',
        },
        {
          id: 't1', // duplicate ID must deduplicate
          taskKey: 'TMS-101',
          title: 'Launch Analytics API',
          projectId: 'p1',
          departmentId: 'd1',
          primaryAssigneeId: 'u1',
          priority: 'HIGH',
          approvalStatus: 'PENDING',
          statusId: 's1',
          status: { category: 'ACTIVE', name: 'In Progress' },
          labels: [{ label: { name: 'backend' } }],
          dueDate: '2026-11-20T12:00:00Z',
        },
        {
          id: 't2',
          taskKey: 'TMS-102',
          title: 'UI Polish',
          projectId: 'p2',
          departmentId: 'd2',
          primaryAssigneeId: 'u2',
          priority: 'LOW',
          approvalStatus: 'APPROVED',
          statusId: 's2',
          status: { category: 'DONE', name: 'Done' },
          labels: [{ label: { name: 'frontend' } }],
          dueDate: '2026-11-21T12:00:00Z',
        },
      ];

      const filtered = applyGlobalFiltersToTasks(
        tasks,
        {
          projectId: 'p1',
          departmentId: 'd1',
          employeeId: 'u1',
          priority: 'HIGH',
          tag: 'backend',
          search: 'TMS-101',
        },
        bounds,
      );
      expect(filtered.length).toBe(1);
      expect(filtered[0].id).toBe('t1');
    });

    it('rejects out-of-scope global filters with 403 and invalid/oversized custom ranges with 400', async () => {
      const devStore = new DevFallbackStore();
      const prismaMock: any = makeOfflinePrismaMock();
      const memberCtx = makeSecCtx({
        userId: 'user_scoped',
        workspaceId: 'ws_1',
        departmentIds: ['dept_allowed'],
        projectAccess: [{ projectId: 'proj_allowed', role: 'CONTRIBUTOR' }],
      });
      const authzMock: any = { resolveUserSecurityContext: jest.fn().mockResolvedValue(memberCtx) };
      const statsSvc = new DashboardStatisticsService(prismaMock, authzMock, devStore);

      await expect(
        statsSvc.getPerspectiveOverview('user_scoped', 'ws_1', {
          perspective: 'MY_WORK',
          departmentId: 'dept_forbidden',
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        statsSvc.getPerspectiveOverview('user_scoped', 'ws_1', {
          perspective: 'MY_WORK',
          projectId: 'proj_forbidden',
        }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        statsSvc.getPerspectiveOverview('user_scoped', 'ws_1', {
          perspective: 'MY_WORK',
          period: 'CUSTOM',
          startDate: '2026-12-10',
          endDate: '2026-11-01',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        statsSvc.getPerspectiveOverview('user_scoped', 'ws_1', {
          perspective: 'MY_WORK',
          period: 'CUSTOM',
          startDate: '2020-01-01',
          endDate: '2026-11-01',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('4. Smart Action Center Prioritization, Deduplication, Snooze & Critical Guard', () => {
    it('aggregates, deduplicates, ranks, snoozes, blocks critical dismiss, and restores cleanly', async () => {
      const devStore = new DevFallbackStore();
      jest.spyOn(devStore, 'isDevModeActive').mockReturnValue(true);

      const overdueTask = {
        id: 'task_crit_1',
        workspaceId: DEV_WORKSPACE_ID,
        taskKey: 'DEV-99',
        title: 'Resolve Security Advisory',
        priority: 'URGENT',
        dueDate: new Date(Date.now() - 3 * 86400_000).toISOString(),
        status: { category: 'ACTIVE', name: 'In Progress' },
        primaryAssigneeId: DEV_ADMIN_USER_ID,
        assignments: [{ userId: DEV_ADMIN_USER_ID }],
        deletedAt: null,
        isArchived: false,
      };
      const upcomingTask = {
        id: 'task_up_1',
        workspaceId: DEV_WORKSPACE_ID,
        taskKey: 'DEV-100',
        title: 'Write release checklist',
        priority: 'LOW',
        dueDate: new Date(Date.now() + 2 * 86400_000).toISOString(),
        status: { category: 'NOT_STARTED', name: 'Todo' },
        primaryAssigneeId: DEV_ADMIN_USER_ID,
        assignments: [{ userId: DEV_ADMIN_USER_ID }],
        deletedAt: null,
        isArchived: false,
      };
      devStore.tasks.set(overdueTask.id, overdueTask);
      devStore.tasks.set(upcomingTask.id, upcomingTask);

      const prismaMock: any = makeOfflinePrismaMock();
      const ownerCtx = makeSecCtx({
        userId: DEV_ADMIN_USER_ID,
        workspaceId: DEV_WORKSPACE_ID,
        isOwner: true,
        role: { id: 'r_o', key: 'OWNER', name: 'Owner', isSystemRole: true },
        effectivePermissions: Object.values(PermissionKey),
      });
      const authzMock: any = {
        resolveUserSecurityContext: jest.fn().mockResolvedValue(ownerCtx),
        assertPermission: jest.fn().mockResolvedValue(ownerCtx),
      };

      const actionSvc = new SmartActionCenterService(prismaMock, authzMock, devStore);
      const initial = await actionSvc.getActionCenter(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        perspective: 'OWNER_OVERVIEW',
      });

      expect(initial.totalCount).toBeGreaterThanOrEqual(2);
      // Highest priority CRITICAL item appears before UPCOMING/INFORMATIONAL
      const critIdx = initial.items.findIndex((i) => i.sourceResourceId === 'task_crit_1');
      const upIdx = initial.items.findIndex((i) => i.sourceResourceId === 'task_up_1');
      expect(critIdx).toBeGreaterThanOrEqual(0);
      expect(upIdx).toBeGreaterThan(critIdx);
      expect(initial.items[critIdx].canDismiss).toBe(false);

      // Cannot dismiss CRITICAL item
      await expect(
        actionSvc.dismissActionItem(
          DEV_ADMIN_USER_ID,
          DEV_WORKSPACE_ID,
          initial.items[critIdx].actionKey,
          initial.items[critIdx].category,
        ),
      ).rejects.toThrow(BadRequestException);

      // Can snooze and hide from default list
      const snoozeTarget = initial.items[upIdx];
      await actionSvc.snoozeActionItem(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, snoozeTarget.actionKey, {
        minutes: 120,
      });

      const afterSnooze = await actionSvc.getActionCenter(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        perspective: 'OWNER_OVERVIEW',
      });
      expect(afterSnooze.snoozedCount).toBeGreaterThanOrEqual(1);
      expect(afterSnooze.items.some((i) => i.actionKey === snoozeTarget.actionKey)).toBe(false);

      const withSnoozed = await actionSvc.getActionCenter(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        perspective: 'OWNER_OVERVIEW',
        includeSnoozed: '1',
      });
      expect(withSnoozed.items.some((i) => i.actionKey === snoozeTarget.actionKey)).toBe(true);

      // Restore brings it back active
      await actionSvc.restoreActionStates(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, snoozeTarget.actionKey);
      const restored = await actionSvc.getActionCenter(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        perspective: 'OWNER_OVERVIEW',
      });
      expect(restored.items.some((i) => i.actionKey === snoozeTarget.actionKey)).toBe(true);
    });
  });

  describe('5. Stage 1 Realtime Fail-Closed & Analytics Null-Rate Accuracy Fixes', () => {
    it('enforces fail-closed WebSocket subscription authorization when database is unreachable', async () => {
      const devStore = new DevFallbackStore();
      jest.spyOn(devStore, 'isDevModeActive').mockReturnValue(true);
      const prismaMock: any = makeOfflinePrismaMock();
      const subSvc = new SubscriptionService(prismaMock, undefined, devStore);

      // Cross-user channel denied
      await expect(subSvc.authorizeSubscription('user_intruder', `user:${DEV_ADMIN_USER_ID}`)).rejects.toThrow(ForbiddenException);
      // Personal workspace channel denied to non-owner
      await expect(subSvc.authorizeSubscription('user_intruder', `workspace:${DEV_PERSONAL_WORKSPACE_ID}`)).rejects.toThrow(ForbiddenException);
      // Dev business workspace denied to non-member
      await expect(subSvc.authorizeSubscription('user_intruder', `workspace:${DEV_WORKSPACE_ID}`)).rejects.toThrow(ForbiddenException);
      // Dev owner allowed on own workspace
      await expect(subSvc.authorizeSubscription(DEV_ADMIN_USER_ID, `workspace:${DEV_WORKSPACE_ID}`)).resolves.toBe(true);
    });

    it('returns null instead of fake 100% onTimeRate in AnalyticsService when zero tasks have due dates', async () => {
      const prismaMock: any = {
        task: { findMany: jest.fn().mockResolvedValue([]) },
        timeEntry: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const authzMock: any = {};
      const analyticsSvc = new AnalyticsService(prismaMock, authzMock);
      const res = await analyticsSvc.getPersonalAnalytics('user_1', { range: 'THIS_MONTH' } as any);
      expect(res.totalTasks).toBe(0);
      expect(res.completionRate).toBe(0);
      expect(res.onTimeRate).toBeNull();
    });
  });
});
