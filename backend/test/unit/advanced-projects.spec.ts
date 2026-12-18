import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import { ProjectProgressService } from '../../src/modules/projects/services/project-progress.service';
import { ProjectCollaborationService } from '../../src/modules/projects/services/project-collaboration.service';
import { ProjectsService } from '../../src/modules/projects/services/projects.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';

describe('Advanced Project Management Module', () => {
  describe('ProjectAccessService - Visibility & Role Matrix', () => {
    let prisma: any;
    let authz: any;
    let accessService: ProjectAccessService;

    beforeEach(() => {
      prisma = {
        project: { findUnique: jest.fn(), findMany: jest.fn() },
        workspace: { findUnique: jest.fn() },
        projectDepartment: { findMany: jest.fn() },
        projectMember: { findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
        projectMemberHistory: { create: jest.fn() },
      };
      authz = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        can: jest.fn().mockResolvedValue(false),
      };
      accessService = new ProjectAccessService(
        prisma as unknown as PrismaService,
        authz as unknown as AuthorizationService,
      );
    });

    it('should block non-member from accessing a PRIVATE project', async () => {
      prisma.project.findUnique.mockResolvedValue({
        id: 'proj_1',
        workspaceId: 'ws_1',
        ownerId: 'owner_1',
        createdBy: 'owner_1',
        visibility: 'PRIVATE',
        deletedAt: null,
        members: [],
        accessRoles: [],
      });
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_1',
        ownerId: 'owner_1',
        members: [{ roleId: 'role_member', role: { key: 'MEMBER' } }],
      });

      await expect(
        accessService.assertProjectAction('stranger_1', 'proj_1', 'view'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should allow explicit member with VIEWER role to view PRIVATE project but block editing', async () => {
      prisma.project.findUnique.mockResolvedValue({
        id: 'proj_1',
        workspaceId: 'ws_1',
        ownerId: 'owner_1',
        createdBy: 'owner_1',
        visibility: 'PRIVATE',
        deletedAt: null,
        members: [{ userId: 'viewer_1', role: 'VIEWER' }],
        accessRoles: [],
      });
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_1',
        ownerId: 'owner_1',
        members: [{ roleId: 'role_member', role: { key: 'MEMBER' } }],
      });

      const access = await accessService.assertProjectAction('viewer_1', 'proj_1', 'view');
      expect(access.projectRole).toBe('VIEWER');
      expect(access.permissions.edit_project).toBe(false);

      await expect(
        accessService.assertProjectAction('viewer_1', 'proj_1', 'edit_project'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should grant RESTRICTED project access via authorized workspace role', async () => {
      prisma.project.findUnique.mockResolvedValue({
        id: 'proj_rest',
        workspaceId: 'ws_1',
        ownerId: 'owner_1',
        createdBy: 'owner_1',
        visibility: 'RESTRICTED',
        deletedAt: null,
        members: [],
        accessRoles: [{ roleId: 'role_lead' }],
      });
      prisma.workspace.findUnique.mockResolvedValue({
        id: 'ws_1',
        ownerId: 'owner_1',
        members: [{ roleId: 'role_lead', role: { key: 'LEAD' } }],
      });

      const access = await accessService.assertProjectAction('user_lead', 'proj_rest', 'view');
      expect(access.canView).toBe(true);
      expect(access.projectRole).toBe('MEMBER');
    });

    it('should deduplicate inherited department memberships and preserve direct membership on department exit', async () => {
      prisma.project.findUnique.mockResolvedValue({
        id: 'proj_1',
        workspaceId: 'ws_1',
        ownerId: 'owner_1',
      });
      // Employee u1 belongs to BOTH dept_a and dept_b, u2 belongs only to dept_a
      prisma.projectDepartment.findMany.mockResolvedValue([
        {
          departmentId: 'dept_a',
          defaultRole: 'MEMBER',
          department: {
            deletedAt: null,
            members: [
              { userId: 'u1', departmentRole: 'MEMBER' },
              { userId: 'u2', departmentRole: 'MEMBER' },
            ],
          },
        },
        {
          departmentId: 'dept_b',
          defaultRole: 'TEAM_LEAD',
          department: {
            deletedAt: null,
            members: [{ userId: 'u1', departmentRole: 'HEAD' }],
          },
        },
      ]);
      prisma.projectMember.findMany.mockResolvedValue([
        // u3 was inherited from dept_old, NOT direct -> should be removed
        {
          id: 'pm_3',
          userId: 'u3',
          role: 'MEMBER',
          isDirect: false,
          directRole: null,
          inheritedFromDepartmentIds: JSON.stringify(['dept_old']),
        },
        // u4 was inherited from dept_old, AND is direct -> should be kept as MEMBER
        {
          id: 'pm_4',
          userId: 'u4',
          role: 'MANAGER',
          isDirect: true,
          directRole: 'MANAGER',
          inheritedFromDepartmentIds: JSON.stringify(['dept_old']),
        },
      ]);

      await accessService.recalculateProjectDepartmentMembers('proj_1', 'owner_1');

      // u1 should be created ONCE with both dept_a and dept_b
      expect(prisma.projectMember.create).toHaveBeenCalledTimes(2); // u1 and u2
      expect(prisma.projectMember.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: 'u1',
            isDirect: false,
            role: 'TEAM_LEAD',
            inheritedFromDepartmentIds: JSON.stringify(['dept_a', 'dept_b']),
          }),
        }),
      );
      // u3 removed because not direct
      expect(prisma.projectMember.delete).toHaveBeenCalledWith({ where: { id: 'pm_3' } });
      // u4 preserved because isDirect === true
      expect(prisma.projectMember.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'pm_4' },
          data: expect.objectContaining({
            inheritedFromDepartmentIds: null,
            role: 'MANAGER',
          }),
        }),
      );
    });
  });

  describe('ProjectProgressService - Centralized Progress Calculation', () => {
    let prisma: any;
    let progressService: ProjectProgressService;

    beforeEach(() => {
      prisma = {
        project: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
        task: { findMany: jest.fn() },
        milestone: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}) },
      };
      progressService = new ProjectProgressService(prisma as unknown as PrismaService);
    });

    it('should return 0% when project has zero eligible tasks', async () => {
      prisma.project.findUnique.mockResolvedValue({
        id: 'proj_1',
        workspaceId: 'ws_1',
        status: 'IN_PROGRESS',
        progressMode: 'TASK_COUNT',
        autoCompleteOn100: false,
        deletedAt: null,
      });
      prisma.task.findMany.mockResolvedValue([
        { id: 't_cancel', parentTaskId: null, milestoneId: null, weight: 1, status: { category: 'CANCELLED' } },
      ]);

      const result = await progressService.recalculateProjectProgress('proj_1');
      expect(result.progress).toBe(0);
      expect(result.totalEligibleTasks).toBe(0);
    });

    it('should exclude cancelled tasks, avoid double-counting subtasks, and not silently complete project', async () => {
      prisma.project.findUnique.mockResolvedValue({
        id: 'proj_1',
        workspaceId: 'ws_1',
        status: 'IN_PROGRESS',
        progressMode: 'TASK_COUNT',
        autoCompleteOn100: false,
        deletedAt: null,
      });
      prisma.task.findMany.mockResolvedValue([
        { id: 't1', parentTaskId: null, milestoneId: null, weight: 1, status: { category: 'DONE' } },
        // Subtask of t1 should NOT be double-counted
        { id: 't1_sub', parentTaskId: 't1', milestoneId: null, weight: 1, status: { category: 'DONE' } },
        { id: 't2', parentTaskId: null, milestoneId: null, weight: 1, status: { category: 'DONE' } },
        // Cancelled task should be excluded
        { id: 't3', parentTaskId: null, milestoneId: null, weight: 1, status: { category: 'CANCELLED' } },
      ]);

      const result = await progressService.recalculateProjectProgress('proj_1');
      expect(result.totalEligibleTasks).toBe(2);
      expect(result.completedEligibleTasks).toBe(2);
      expect(result.progress).toBe(100);
      // Should update progress to 100 WITHOUT changing status to COMPLETED
      expect(prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'proj_1' },
        data: { progress: 100 },
      });
    });

    it('should support WEIGHTED progress mode', async () => {
      prisma.project.findUnique.mockResolvedValue({
        id: 'proj_1',
        workspaceId: 'ws_1',
        status: 'IN_PROGRESS',
        progressMode: 'WEIGHTED',
        autoCompleteOn100: false,
        deletedAt: null,
      });
      prisma.task.findMany.mockResolvedValue([
        { id: 't1', parentTaskId: null, milestoneId: null, weight: 3, status: { category: 'DONE' } },
        { id: 't2', parentTaskId: null, milestoneId: null, weight: 1, status: { category: 'ACTIVE' } },
      ]);

      const result = await progressService.recalculateProjectProgress('proj_1');
      expect(result.progress).toBe(75);
    });
  });

  describe('ProjectCollaborationService - Task Groups & Milestones Safeguards', () => {
    let prisma: any;
    let access: any;
    let progress: any;
    let audit: any;
    let collab: ProjectCollaborationService;

    beforeEach(() => {
      prisma = {
        projectTaskGroup: { findUnique: jest.fn(), update: jest.fn() },
        task: { updateMany: jest.fn(), count: jest.fn() },
        milestone: { findUnique: jest.fn(), update: jest.fn() },
        projectActivity: { create: jest.fn() },
        $queryRaw: jest.fn().mockResolvedValue([]),
        // Array form for batched writes; callback form for the locked milestone completion
        $transaction: jest.fn((ops: any) => (typeof ops === 'function' ? ops(prisma) : Promise.all(ops))),
      };
      access = {
        assertProjectAction: jest.fn().mockResolvedValue({
          project: { id: 'proj_1', workspaceId: 'ws_1', name: 'Test Project' },
        }),
      };
      progress = { recalculateProjectProgress: jest.fn().mockResolvedValue({ progress: 50 }) };
      audit = { logEvent: jest.fn() };
      collab = new ProjectCollaborationService(
        prisma as unknown as PrismaService,
        access,
        progress,
        audit as unknown as AuditService,
      );
    });

    it('should safely move tasks to ungrouped (null) instead of deleting tasks when deleting a task group', async () => {
      prisma.projectTaskGroup.findUnique.mockResolvedValue({
        id: 'grp_1',
        projectId: 'proj_1',
        name: 'Development',
        deletedAt: null,
      });

      const res = await collab.deleteTaskGroup('user_1', 'proj_1', 'grp_1');
      expect(res.success).toBe(true);
      expect(res.movedToGroupId).toBeNull();
      expect(prisma.task.updateMany).toHaveBeenCalledWith({
        where: { projectId: 'proj_1', taskGroupId: 'grp_1' },
        data: { taskGroupId: null },
      });
    });

    it('should block completing a milestone silently when incomplete tasks remain unless confirmed', async () => {
      prisma.milestone.findUnique.mockResolvedValue({
        id: 'ms_1',
        projectId: 'proj_1',
        title: 'Beta Launch',
        status: 'IN_PROGRESS',
        startDate: null,
        targetDate: new Date('2026-12-31'),
      });
      prisma.milestone.findUniqueOrThrow = prisma.milestone.findUnique;
      prisma.task.count.mockResolvedValue(3);

      await expect(
        collab.updateMilestone('user_1', 'proj_1', 'ms_1', { status: 'COMPLETED' }),
      ).rejects.toThrow(BadRequestException);

      // Succeeds when explicitly confirmed
      prisma.milestone.update.mockResolvedValue({ id: 'ms_1', status: 'COMPLETED', title: 'Beta Launch' });
      const completed = await collab.updateMilestone('user_1', 'proj_1', 'ms_1', {
        status: 'COMPLETED',
        forceCompleteWithPendingTasks: true,
      });
      expect(completed.status).toBe('COMPLETED');
    });
  });

  describe('ProjectsService - Date Validation', () => {
    it('should reject project creation when startDate is after dueDate', async () => {
      const prisma = {
        project: { findFirst: jest.fn() },
      } as unknown as PrismaService;
      const authz = { assertPermission: jest.fn().mockResolvedValue(undefined) } as unknown as AuthorizationService;
      const audit = { logEvent: jest.fn() } as unknown as AuditService;
      const svc = new ProjectsService(prisma, authz, audit);

      await expect(
        svc.createProject('user_1', 'ws_1', {
          name: 'Invalid Dates Project',
          startDate: '2026-12-20T00:00:00.000Z',
          dueDate: '2026-12-01T00:00:00.000Z',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('ProjectsService - List Portfolio Metrics & Batch Permissions', () => {
    it('computes real active/overdue/approval/milestone counts, latest activity, and permissions', async () => {
      const prisma: any = {
        project: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'proj_1',
              workspaceId: 'ws_1',
              name: 'Enterprise Core',
              visibility: 'PUBLIC',
              ownerId: 'user_1',
              progress: 0,
              progressCalculationMode: 'AUTO_FROM_TASKS',
              members: [{ userId: 'user_1', role: 'OWNER', user: { id: 'user_1', displayName: 'Owner', avatarUrl: null } }],
              departments: [],
              projectClients: [],
              accessRoles: [],
              bookmarks: [{ id: 'bm_1' }],
              recentViews: [{ viewedAt: new Date('2026-12-01T10:00:00.000Z') }],
              labels: [],
              _count: { tasks: 4, taskLists: 1, folders: 0, milestones: 2, members: 1, projectClients: 0 },
            },
          ]),
        },
        taskStatus: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce([{ id: 'st_done' }])
            .mockResolvedValueOnce([{ id: 'st_cancel' }]),
        },
        task: {
          groupBy: jest
            .fn()
            .mockResolvedValueOnce([
              { projectId: 'proj_1', statusId: 'st_done', _count: { _all: 1 } },
              { projectId: 'proj_1', statusId: 'st_open', _count: { _all: 2 } },
              { projectId: 'proj_1', statusId: 'st_cancel', _count: { _all: 1 } },
            ])
            .mockResolvedValueOnce([{ projectId: 'proj_1', _count: { _all: 1 } }]),
          findMany: jest.fn().mockResolvedValue([{ id: 'task_app_1', projectId: 'proj_1' }]),
        },
        clientApproval: {
          groupBy: jest.fn().mockResolvedValue([{ projectId: 'proj_1', _count: { _all: 2 } }]),
        },
        milestone: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'ms_1', projectId: 'proj_1', title: 'Kickoff', status: 'COMPLETED', targetDate: new Date('2026-11-10T00:00:00Z'), progress: 100 },
            { id: 'ms_2', projectId: 'proj_1', title: 'GA Launch', status: 'IN_PROGRESS', targetDate: new Date('2026-12-20T00:00:00Z'), progress: 40 },
          ]),
        },
        projectActivity: {
          findMany: jest.fn().mockResolvedValue([
            {
              projectId: 'proj_1',
              activityType: 'TASK_COMPLETED',
              fieldChanged: null,
              previousValue: null,
              newValue: null,
              createdAt: new Date('2026-12-01T11:00:00Z'),
              actor: { id: 'user_1', displayName: 'Owner' },
            },
          ]),
        },
      };
      const authz = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        can: jest.fn().mockResolvedValue(true),
      } as unknown as AuthorizationService;
      const audit = { logEvent: jest.fn() } as unknown as AuditService;
      const access = {
        getAccessibleProjectIds: jest.fn().mockResolvedValue(['proj_1']),
        normalizeVisibility: jest.fn((v) => v),
        evaluateBatchPermissions: jest.fn().mockResolvedValue(
          new Map([
            [
              'proj_1',
              {
                projectRole: 'OWNER',
                permissions: {
                  canView: true,
                  canEditProject: true,
                  canDeleteProject: true,
                  canArchiveProject: true,
                  canManageAccess: true,
                  canManageMembers: true,
                  canManageDepartments: true,
                  canManageMilestones: true,
                  canCreateTasks: true,
                  canManageAllTasks: true,
                  canViewReports: true,
                  canExportReports: true,
                },
              },
            ],
          ]),
        ),
      } as unknown as ProjectAccessService;

      const svc = new ProjectsService(prisma as unknown as PrismaService, authz, audit, access);
      const rows = await svc.listProjects('user_1', 'ws_1', { projectType: 'INTERNAL' });

      expect(rows).toHaveLength(1);
      expect(rows[0].taskCount).toBe(3); // excludes cancelled
      expect(rows[0].completedTaskCount).toBe(1);
      expect(rows[0].activeTaskCount).toBe(2);
      expect(rows[0].overdueTaskCount).toBe(1);
      expect(rows[0].pendingApprovalCount).toBe(3); // 1 task approval + 2 client approvals
      expect(rows[0].milestoneCount).toBe(2);
      expect(rows[0].completedMilestoneCount).toBe(1);
      expect(rows[0].nextMilestone?.id).toBe('ms_2');
      expect(rows[0].latestActivity?.activityType).toBe('TASK_COMPLETED');
      expect(rows[0].currentUserRole).toBe('OWNER');
      expect(rows[0].currentUserPermissions?.canEditProject).toBe(true);
      expect(rows[0].isBookmarked).toBe(true);
    });
  });
});
