import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { TimeTrackingService } from '../../src/modules/time-tracking/services/time-tracking.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';

describe('TimeTrackingService Unit Tests', () => {
  let service: TimeTrackingService;
  let prisma: PrismaService;
  let authz: AuthorizationService;
  let audit: AuditService;

  beforeEach(() => {
    prisma = {
      task: {
        findUnique: jest.fn(),
      },
      timeEntry: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
      },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
      $queryRaw: jest.fn(async () => [{ id: 'entry_1' }]),
    } as unknown as PrismaService;

    authz = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
      getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      can: jest.fn().mockResolvedValue(true),
      lockActorAuthority: jest.fn().mockResolvedValue(undefined),
      invalidatePermissionCache: jest.fn(),
    } as unknown as AuthorizationService;

    audit = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    service = new TimeTrackingService(prisma, authz, audit);
  });

  describe('startTimer()', () => {
    it('should start timer when user has no active timer running', async () => {
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_1',
        workspaceId: 'ws_1',
      });

      // No active timer
      (prisma.timeEntry.findFirst as jest.Mock).mockResolvedValue(null);

      (prisma.timeEntry.create as jest.Mock).mockResolvedValue({
        id: 'entry_1',
        taskId: 'task_1',
        userId: 'user_1',
        entryType: 'TIMER',
        endedAt: null,
      });

      const timer = await service.startTimer('user_1', { taskId: 'task_1' });
      expect(timer.id).toBe('entry_1');
      expect(timer.endedAt).toBeNull();
    });

    it('should throw BadRequestException if user already has an active timer running', async () => {
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_2',
        workspaceId: 'ws_1',
      });

      // Active timer already running
      (prisma.timeEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'entry_active',
        taskId: 'task_1',
        userId: 'user_1',
        entryType: 'TIMER',
        endedAt: null,
        task: { id: 'task_1', taskKey: 'PROJ-1', title: 'Task 1' },
      });

      await expect(
        service.startTimer('user_1', { taskId: 'task_2' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('stopTimer()', () => {
    it('should calculate duration in seconds server-authoritatively upon stopping', async () => {
      const startedAt = new Date(Date.now() - 3600 * 1000); // 1 hour ago

      (prisma.timeEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'entry_active',
        taskId: 'task_1',
        userId: 'user_1',
        workspaceId: 'ws_1',
        startedAt,
        endedAt: null,
      });

      (prisma.timeEntry.update as jest.Mock).mockImplementation(({ data }) => ({
        id: 'entry_active',
        ...data,
      }));

      const stopped = await service.stopTimer('user_1');
      expect(stopped.endedAt).toBeDefined();
      expect(stopped.durationSeconds).toBeGreaterThanOrEqual(3599);
      expect(stopped.durationSeconds).toBeLessThanOrEqual(3605);
    });

    it('should throw NotFoundException when stopping if no timer is running', async () => {
      (prisma.timeEntry.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(service.stopTimer('user_1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('PHX-009 — visibility, approved immutability & decision provenance', () => {
    it('TIME-03 / TIME-01: direct getTimeEntry blocks reading another user entry under OWN scope on shared readable task', async () => {
      (authz.getEffectiveScope as jest.Mock).mockImplementation(async (_uid: string, perm: string) =>
        perm === PermissionKey.TIME_TRACKING_READ ? PermissionScope.OWN : PermissionScope.ALL,
      );
      (prisma.timeEntry.findUnique as jest.Mock).mockResolvedValue({
        id: 'entry_b',
        taskId: 'task_shared',
        userId: 'user_b',
        workspaceId: 'ws_1',
        durationSeconds: 180 * 60,
        approvalStatus: 'APPROVED',
        approvedAt: new Date(),
        deletedAt: null,
        task: {
          id: 'task_shared',
          workspaceId: 'ws_1',
          projectId: null,
          parentTaskId: null,
          createdBy: 'owner_1',
          ownerId: 'owner_1',
          departmentId: null,
          isArchived: false,
          deletedAt: null,
        },
      });
      (prisma as any).task.findUnique = jest.fn().mockResolvedValue({
        id: 'task_shared',
        workspaceId: 'ws_1',
        projectId: null,
        parentTaskId: null,
        createdBy: 'owner_1',
        ownerId: 'owner_1',
        departmentId: null,
        assignments: [{ userId: 'user_1' }],
        watchers: [],
        departments: [],
      });
      (prisma as any).workspaceMembership = { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) };
      (prisma as any).employee = {
        findFirst: jest.fn().mockResolvedValue({ id: 'emp_1', userId: 'user_1' }),
        findMany: jest.fn().mockResolvedValue([]),
      };

      await expect(service.getTimeEntry('user_1', 'entry_b')).rejects.toThrow(ForbiddenException);
    });

    it('TIME-04 / TIME-05: updateTimeEntry and deleteTimeEntry reject reviewer-approved entries & invalid time ranges', async () => {
      (prisma as any).workspaceMembership = { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) };
      (prisma.timeEntry.findUnique as jest.Mock).mockResolvedValue({
        id: 'entry_locked',
        taskId: 'task_1',
        userId: 'user_1',
        workspaceId: 'ws_1',
        startedAt: new Date('2026-12-01T09:00:00Z'),
        endedAt: new Date('2026-12-01T11:00:00Z'),
        durationSeconds: 7200,
        approvalStatus: 'APPROVED',
        approvedAt: new Date('2026-12-01T12:00:00Z'),
        deletedAt: null,
        task: {
          id: 'task_1',
          workspaceId: 'ws_1',
          projectId: null,
          parentTaskId: null,
          createdBy: 'user_1',
          ownerId: 'user_1',
          departmentId: null,
          isArchived: false,
          deletedAt: null,
        },
      });

      await expect(
        service.updateTimeEntry('user_1', 'entry_locked', { durationSeconds: 10800 }),
      ).rejects.toThrow(ConflictException);

      await expect(service.deleteTimeEntry('user_1', 'entry_locked')).rejects.toThrow(ConflictException);

      (prisma.timeEntry.findUnique as jest.Mock).mockResolvedValue({
        id: 'entry_draft',
        taskId: 'task_1',
        userId: 'user_1',
        workspaceId: 'ws_1',
        startedAt: new Date('2026-12-01T09:00:00Z'),
        endedAt: new Date('2026-12-01T11:00:00Z'),
        durationSeconds: 7200,
        approvalStatus: 'PENDING_APPROVAL',
        approvedAt: null,
        deletedAt: null,
        task: {
          id: 'task_1',
          workspaceId: 'ws_1',
          projectId: null,
          parentTaskId: null,
          createdBy: 'user_1',
          ownerId: 'user_1',
          departmentId: null,
          isArchived: false,
          deletedAt: null,
        },
      });
      await expect(
        service.updateTimeEntry('user_1', 'entry_draft', {
          startedAt: '2026-12-01T11:00:00Z',
          endedAt: '2026-12-01T10:00:00Z',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('decideTimeEntryApproval acquires row lock, re-checks authority, and records decision metadata in revisionHistory', async () => {
      (prisma as any).workspaceMembership = { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }) };
      (prisma as any).employee = { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) };
      (prisma as any).workspace = { findUnique: jest.fn().mockResolvedValue({ ownerId: 'mgr_1' }) };
      (authz as any).getEffectiveScope = jest.fn().mockResolvedValue(PermissionScope.ALL);

      const stored = {
        id: 'entry_pending',
        taskId: 'task_1',
        userId: 'user_1',
        workspaceId: 'ws_1',
        durationSeconds: 7200,
        approvalStatus: 'PENDING_APPROVAL',
        approvedAt: null,
        deletedAt: null,
        revisionHistory: JSON.stringify([{ action: 'EDIT', previousDurationSeconds: 3600, newDurationSeconds: 7200 }]),
        task: {
          id: 'task_1',
          workspaceId: 'ws_1',
          projectId: null,
          parentTaskId: null,
          createdBy: 'mgr_1',
          ownerId: 'mgr_1',
          departmentId: null,
          deletedAt: null,
        },
      };
      (prisma.timeEntry.findUnique as jest.Mock).mockResolvedValue(stored);
      (prisma.timeEntry.updateMany as jest.Mock).mockImplementation(async ({ data }: any) => {
        Object.assign(stored, data);
        return { count: 1 };
      });
      (prisma.timeEntry.findUniqueOrThrow as jest.Mock).mockImplementation(async () => stored);

      const approved = await service.decideTimeEntryApproval('mgr_1', 'entry_pending', { decision: 'APPROVE' });
      expect((prisma as any).$queryRaw).toHaveBeenCalled();
      expect((authz as any).lockActorAuthority).toHaveBeenCalled();
      expect(approved.approvalStatus).toBe('APPROVED');
      const rev = JSON.parse(approved.revisionHistory as string);
      expect(rev).toHaveLength(2);
      expect(rev[1]).toMatchObject({ action: 'APPROVED', decidedById: 'mgr_1', approvedDurationSeconds: 7200 });
    });
  });
});
