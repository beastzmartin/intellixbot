import { ForbiddenException } from '@nestjs/common';
import {
  computeAttendanceSummary,
  computeProjectHealth,
  computeStandardizedTaskMetrics,
  deduplicateById,
  resolveWorkspaceTimeBoundaries,
  scoreFocusTask,
} from '../../src/modules/dashboards/helpers/dashboard-metrics.helper';
import {
  DASHBOARD_REGISTRY,
  DASHBOARD_WIDGET_CATALOG,
} from '../../src/modules/dashboards/constants/dashboard-registry.constant';
import { DashboardStatisticsService } from '../../src/modules/dashboards/services/dashboard-statistics.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { DevFallbackStore } from '../../src/core/database/dev-fallback.store';

describe('Part 2 Centralized Dashboard Statistics Engine, Metric Accuracy & Security Boundaries', () => {
  describe('Metric Calculation Accuracy & Edge Cases (Sections 6 & 29)', () => {
    it('returns null percentages on empty datasets rather than falsely reporting 100%', () => {
      const boundaries = resolveWorkspaceTimeBoundaries('UTC', new Date('2026-11-29T10:00:00Z'));
      const metrics = computeStandardizedTaskMetrics([], boundaries, new Date('2026-11-29T10:00:00Z'));
      expect(metrics.totalTasks).toBe(0);
      expect(metrics.completedTasks).toBe(0);
      expect(metrics.completionRate).toBeNull();
      expect(metrics.onTimeCompletionRate).toBeNull();
      expect(metrics.checklistCompletionRate).toBeNull();
    });

    it('deduplicates multi-assignee tasks and excludes deleted, archived, and cancelled tasks from completion denominators', () => {
      const refNow = new Date('2026-11-29T12:00:00Z');
      const boundaries = resolveWorkspaceTimeBoundaries('UTC', refNow);
      const rawTasks = [
        // Task 1 duplicated twice due to join
        {
          id: 't1',
          status: { category: 'DONE' },
          priority: 'HIGH',
          dueDate: '2026-11-29T18:00:00Z',
          completedAt: '2026-11-29T11:00:00Z', // On-time
          createdAt: '2026-11-28T09:00:00Z',
          assignments: [{ userId: 'u1' }, { userId: 'u2' }],
        },
        {
          id: 't1',
          status: { category: 'DONE' },
          priority: 'HIGH',
          dueDate: '2026-11-29T18:00:00Z',
          completedAt: '2026-11-29T11:00:00Z',
          createdAt: '2026-11-28T09:00:00Z',
          assignments: [{ userId: 'u1' }, { userId: 'u2' }],
        },
        // Task 2 completed late
        {
          id: 't2',
          status: { category: 'DONE' },
          priority: 'MEDIUM',
          dueDate: '2026-11-28T10:00:00Z',
          completedAt: '2026-11-29T10:00:00Z',
          createdAt: '2026-11-27T09:00:00Z',
          assignments: [{ userId: 'u1' }],
        },
        // Task 3 overdue unfinished
        {
          id: 't3',
          status: { category: 'ACTIVE' },
          priority: 'URGENT',
          dueDate: '2026-11-28T23:00:00Z',
          assignments: [],
        },
        // Task 4 due today unfinished
        {
          id: 't4',
          status: { category: 'NOT_STARTED' },
          priority: 'LOW',
          dueDate: '2026-11-29T20:00:00Z',
          assignments: [{ userId: 'u2' }],
        },
        // Cancelled / archived / deleted must be excluded from active total & rate
        { id: 't_cancel', status: { category: 'CANCELLED' }, priority: 'NONE' },
        { id: 't_arch', status: { category: 'DONE' }, isArchived: true },
        { id: 't_del', status: { category: 'ACTIVE' }, deletedAt: new Date() },
      ];

      expect(deduplicateById(rawTasks).length).toBe(7);
      const metrics = computeStandardizedTaskMetrics(rawTasks, boundaries, refNow);

      expect(metrics.totalTasks).toBe(4);
      expect(metrics.cancelledTasks).toBe(1);
      expect(metrics.completedTasks).toBe(2);
      expect(metrics.inProgressTasks).toBe(1);
      expect(metrics.notStartedTasks).toBe(1);
      expect(metrics.pendingTasks).toBe(2);
      expect(metrics.overdueTasks).toBe(1);
      expect(metrics.dueTodayTasks).toBe(1);
      expect(metrics.unassignedTasks).toBe(1);
      expect(metrics.completionRate).toBe(50);
      expect(metrics.onTimeCompletionRate).toBe(50);
    });

    it('computes workspace timezone boundaries accurately across IST vs EST', () => {
      // 2026-11-29T20:00:00Z is Nov 30 01:30 AM in Asia/Kolkata (+05:30), Nov 29 15:00 PM in America/New_York (-05:00)
      const utcTime = new Date('2026-11-29T20:00:00Z');
      const ist = resolveWorkspaceTimeBoundaries('Asia/Kolkata', utcTime);
      const est = resolveWorkspaceTimeBoundaries('America/New_York', utcTime);
      expect(ist.todayKey).toBe('2026-11-30');
      expect(est.todayKey).toBe('2026-11-29');
    });

    it('deterministically classifies project health and focus priority without fake AI claims', () => {
      const now = new Date('2026-11-29T10:00:00Z');
      const boundaries = resolveWorkspaceTimeBoundaries('UTC', now);
      expect(
        computeProjectHealth({ status: 'ACTIVE', progress: 60, dueDate: '2026-12-15T00:00:00Z' }, { overdueTasks: 0, totalTasks: 10 }, now),
      ).toBe('ON_TRACK');
      expect(
        computeProjectHealth({ status: 'ACTIVE', progress: 60, dueDate: '2026-12-15T00:00:00Z' }, { overdueTasks: 2, totalTasks: 10 }, now),
      ).toBe('AT_RISK');
      expect(
        computeProjectHealth({ status: 'ACTIVE', progress: 80, dueDate: '2026-11-25T00:00:00Z' }, { overdueTasks: 0, totalTasks: 10 }, now),
      ).toBe('DELAYED');
      expect(
        computeProjectHealth({ status: 'COMPLETED', progress: 100 }, { overdueTasks: 0, totalTasks: 5 }, now),
      ).toBe('COMPLETED');

      const returnedTask = scoreFocusTask(
        { id: '1', approvalStatus: 'CHANGES_REQUESTED', priority: 'LOW', status: { category: 'ACTIVE' } },
        boundaries,
        now,
      );
      const dueLaterTask = scoreFocusTask(
        { id: '2', approvalStatus: 'NONE', priority: 'MEDIUM', dueDate: '2026-12-05T10:00:00Z', status: { category: 'NOT_STARTED' } },
        boundaries,
        now,
      );
      expect(returnedTask.score).toBeGreaterThan(dueLaterTask.score);
      expect(returnedTask.reason).toBe('Returned for corrections');
    });

    it('does not mark employees absent before shift workEndTime expires', () => {
      const midMorning = resolveWorkspaceTimeBoundaries('UTC', new Date('2026-11-29T09:30:00Z'));
      const afterShift = resolveWorkspaceTimeBoundaries('UTC', new Date('2026-11-29T19:00:00Z'));

      const emps = [
        { id: 'e1', userId: 'u1', fullName: 'Alice', status: 'ACTIVE' },
        { id: 'e2', userId: 'u2', fullName: 'Bob', status: 'ACTIVE' },
      ];
      const todayRecs = [{ userId: 'u1', status: 'PRESENT', checkInAt: '2026-11-29T09:00:00Z', workMinutes: 0 }];

      const morningSummary = computeAttendanceSummary({
        employees: emps,
        todayRecords: todayRecs,
        approvedLeavesToday: [],
        workEndTime: '18:00',
        boundaries: midMorning,
      });
      expect(morningSummary.presentToday).toBe(1);
      expect(morningSummary.notCheckedIn).toBe(1);
      expect(morningSummary.absentToday).toBe(0);

      const eveningSummary = computeAttendanceSummary({
        employees: emps,
        todayRecords: todayRecs,
        approvedLeavesToday: [],
        workEndTime: '18:00',
        boundaries: afterShift,
      });
      expect(eveningSummary.absentToday).toBe(1);
      expect(eveningSummary.notCheckedIn).toBe(0);
    });
  });

  describe('Security Boundaries, Admin Billing Masking, Cache Isolation & Guest Expiry (Sections 27 & 28)', () => {
    function makeService(secCtxOverrides: Record<string, any> = {}) {
      const devStore = new DevFallbackStore();
      const baseCtx = {
        userId: 'user_actor',
        workspaceId: 'ws_1',
        workspaceName: 'Test Workspace',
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
        departmentIds: [],
        managedDepartmentIds: [],
        managedTeamScope: [],
        projectAccess: [],
        clientAccess: [],
        guestAccess: { isGuest: false, scopedProjectIds: [], scopedTaskIds: [], expiresAt: null },
        enabledModules: ['tasks', 'projects', 'departments', 'clients', 'approvals', 'reports', 'attendance', 'automation'],
        memberModuleAccess: {},
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
        permissionScopes: { 'task.read': 'ASSIGNED' },
        permissionRevision: 1,
        ...secCtxOverrides,
      };

      const dbErr = () => Promise.reject(new Error("Can't reach database server"));
      const delegateMock = () => ({
        findUnique: jest.fn(dbErr),
        findFirst: jest.fn(dbErr),
        findMany: jest.fn(dbErr),
        count: jest.fn(dbErr),
      });
      const prismaMock: any = {
        userWorkspaceState: { findUnique: jest.fn().mockResolvedValue(null) },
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
      };
      const authzMock: any = {
        resolveUserSecurityContext: jest.fn().mockResolvedValue(baseCtx),
      };

      const svc = new DashboardStatisticsService(prismaMock, authzMock, devStore);
      return { svc, authzMock };
    }

    it('blocks unauthorized perspective requests with ForbiddenException', async () => {
      const { svc } = makeService();
      await expect(
        svc.getPerspectiveOverview('user_actor', 'ws_1', { perspective: 'OWNER_OVERVIEW' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('masks owner-only billing, transfer, and deletion flags in ADMIN_OVERVIEW', async () => {
      const { svc } = makeService({
        isOwner: false,
        role: { id: 'r_admin', key: 'ADMIN', name: 'Admin', isSystemRole: true },
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.WORKSPACE_UPDATE, PermissionKey.TASK_READ],
      });
      const overview = await svc.getPerspectiveOverview('user_actor', 'ws_1', {
        perspective: 'ADMIN_OVERVIEW',
      });
      expect(overview.perspective).toBe('ADMIN_OVERVIEW');
      expect(overview.sections.billingSummary).toBeNull();
      expect(overview.sections.restrictions).toEqual({
        canTransferOwnership: false,
        canDeleteWorkspace: false,
        canManageBilling: false,
      });
    });

    it('rejects expired temporary GUEST workspace collaboration access', async () => {
      const { svc } = makeService({
        memberType: 'GUEST',
        role: { id: 'r_guest', key: 'GUEST', name: 'Guest', isSystemRole: true },
        guestAccess: {
          isGuest: true,
          scopedProjectIds: ['p1'],
          scopedTaskIds: [],
          expiresAt: '2020-01-01T00:00:00Z',
        },
      });
      await expect(
        svc.getPerspectiveOverview('user_actor', 'ws_1', { perspective: 'GUEST_WORKSPACE' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('isolates cached dashboards per permissionRevision so demotion never serves stale owner metrics', async () => {
      const { svc, authzMock } = makeService({
        userId: 'admin_dev_id_001',
        workspaceId: 'ws_dev_admin_1',
        isOwner: true,
        role: { id: 'r_owner', key: 'OWNER', name: 'Owner', isSystemRole: true },
        effectivePermissions: Object.values(PermissionKey),
        permissionRevision: 1,
      });

      const first = await svc.getPerspectiveOverview('admin_dev_id_001', 'ws_dev_admin_1', {
        perspective: 'OWNER_OVERVIEW',
      });
      expect(first.meta.cacheHit).toBe(false);

      const second = await svc.getPerspectiveOverview('admin_dev_id_001', 'ws_dev_admin_1', {
        perspective: 'OWNER_OVERVIEW',
      });
      expect(second.meta.cacheHit).toBe(true);

      // Now user is downgraded & revision increments to 2
      authzMock.resolveUserSecurityContext.mockResolvedValueOnce({
        userId: 'admin_dev_id_001',
        workspaceId: 'ws_dev_admin_1',
        workspaceName: 'Default',
        workspaceType: 'ORGANIZATION',
        workspaceStatus: 'ACTIVE',
        workspaceLogoUrl: null,
        timezone: 'UTC',
        membershipId: 'm1',
        membershipStatus: 'ACTIVE',
        isOwner: false,
        memberType: 'EMPLOYEE',
        role: { id: 'r_mem', key: 'MEMBER', name: 'Member', isSystemRole: true },
        workspaceRoles: [],
        employeeId: null,
        designation: null,
        departmentIds: [],
        managedDepartmentIds: [],
        managedTeamScope: [],
        projectAccess: [],
        clientAccess: [],
        guestAccess: { isGuest: false, scopedProjectIds: [], scopedTaskIds: [], expiresAt: null },
        enabledModules: ['tasks'],
        memberModuleAccess: {},
        effectivePermissions: [PermissionKey.WORKSPACE_READ, PermissionKey.TASK_READ],
        permissionScopes: { 'task.read': 'OWN' },
        permissionRevision: 2,
      });

      await expect(
        svc.getPerspectiveOverview('admin_dev_id_001', 'ws_dev_admin_1', { perspective: 'OWNER_OVERVIEW' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('declares Part 3 compatible layout and widget catalog across all 10 dashboard perspectives', () => {
      expect(Object.keys(DASHBOARD_REGISTRY).length).toBe(10);
      expect(Object.keys(DASHBOARD_WIDGET_CATALOG).length).toBeGreaterThanOrEqual(15);
      for (const def of Object.values(DASHBOARD_REGISTRY)) {
        expect(def.defaultLayout.length).toBeGreaterThan(0);
        expect(def.availableWidgets.length).toBeGreaterThan(0);
        expect(def.resourceScope).toBeTruthy();
      }
    });
  });
});
