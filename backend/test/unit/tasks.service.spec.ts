import { ConflictException, BadRequestException } from '@nestjs/common';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { TaskStatusesService } from '../../src/modules/task-statuses/services/task-statuses.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

describe('TasksService Unit Tests', () => {
  let service: TasksService;
  let prisma: PrismaService;
  let authz: AuthorizationService;
  let audit: AuditService;
  let taskStatusesService: TaskStatusesService;

  beforeEach(() => {
    prisma = {
      task: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
      },
      taskList: {
        findUnique: jest.fn(),
      },
      project: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      taskStatus: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        createMany: jest.fn(),
        count: jest.fn(),
      },
      workspaceMembership: {
        count: jest.fn(),
      },
      taskAssignment: {
        createMany: jest.fn(),
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
      taskActivity: {
        create: jest.fn(),
        findMany: jest.fn(),
      },
      $transaction: jest.fn(async (cb) => {
        if (typeof cb === 'function') {
          return cb(prisma);
        }
        return cb;
      }),
    } as unknown as PrismaService;

    authz = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuthorizationService;

    audit = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    taskStatusesService = {
      ensureDefaultStatuses: jest.fn().mockResolvedValue(undefined),
    } as unknown as TaskStatusesService;

    service = new TasksService(prisma, authz, audit, taskStatusesService);
  });

  describe('createTask()', () => {
    it('should generate human-readable taskKey atomically and set version to 1', async () => {
      (prisma.taskList.findUnique as jest.Mock).mockResolvedValue({
        id: 'list_1',
        workspaceId: 'ws_1',
        projectId: 'proj_1',
        defaultStatusId: 'status_1',
      });

      (prisma.taskStatus.findUnique as jest.Mock).mockResolvedValue({
        id: 'status_1',
        workspaceId: 'ws_1',
      });

      (prisma.project.update as jest.Mock).mockResolvedValue({
        identifierPrefix: 'PROJ',
        taskCounter: 101,
      });

      (prisma.task.create as jest.Mock).mockResolvedValue({
        id: 'task_1',
        taskNumber: 101,
        taskKey: 'PROJ-101',
        title: 'Build auth module',
        version: 1,
      });

      const result = await service.createTask('user_1', 'list_1', {
        title: 'Build auth module',
      });

      expect(authz.assertPermission).toHaveBeenCalledWith('user_1', PermissionKey.TASK_CREATE, {
        workspaceId: 'ws_1',
      });
      expect(prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'proj_1' },
        data: { taskCounter: { increment: 1 } },
        select: { identifierPrefix: true, taskCounter: true },
      });
      expect(result.taskKey).toBe('PROJ-101');
      expect(result.version).toBe(1);
    });
  });

  describe('Optimistic Concurrency Control', () => {
    it('should allow update when expectedVersion matches current version', async () => {
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_1',
        workspaceId: 'ws_1',
        version: 3,
        statusId: 'status_todo',
      });

      (prisma.task.update as jest.Mock).mockResolvedValue({
        id: 'task_1',
        title: 'Updated title',
        version: 4,
      });

      const updated = await service.updateTask('user_1', 'task_1', {
        title: 'Updated title',
        expectedVersion: 3,
      });

      expect(updated.version).toBe(4);
    });

    it('should throw 409 ConflictException when expectedVersion conflicts with current version', async () => {
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_1',
        workspaceId: 'ws_1',
        version: 4,
      });

      await expect(
        service.updateTask('user_1', 'task_1', {
          title: 'Stale update',
          expectedVersion: 2, // Conflict!
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('Hierarchy and Cycle Prevention', () => {
    it('should prevent self-parenting with BadRequestException', async () => {
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_1',
        workspaceId: 'ws_1',
      });

      await expect(
        service.reparentTask('user_1', 'task_1', { parentTaskId: 'task_1' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should prevent circular loops (A -> B -> A)', async () => {
      (prisma.task.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: 'task_A', workspaceId: 'ws_1' }) // task being moved
        .mockResolvedValueOnce({ id: 'task_B', workspaceId: 'ws_1' }) // target parent
        .mockResolvedValueOnce({ parentTaskId: 'task_A' }); // task_B has parent task_A

      await expect(
        service.reparentTask('user_1', 'task_A', { parentTaskId: 'task_B' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject nesting depth greater than 5 levels', async () => {
      (prisma.task.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: 'task_new', workspaceId: 'ws_1' }) // parent
        .mockResolvedValueOnce({ parentTaskId: 'p1' })
        .mockResolvedValueOnce({ parentTaskId: 'p2' })
        .mockResolvedValueOnce({ parentTaskId: 'p3' })
        .mockResolvedValueOnce({ parentTaskId: 'p4' })
        .mockResolvedValueOnce({ parentTaskId: 'p5' }); // exceeds depth 5

      await expect(
        service.createSubtask('user_1', 'task_new', { title: 'Deeper subtask' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Task Completion and Reopening', () => {
    it('should set completedAt on completeTask() and clear it on reopenTask()', async () => {
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_1',
        workspaceId: 'ws_1',
        parentTaskId: null,
      });

      (prisma.taskStatus.findFirst as jest.Mock).mockResolvedValue({
        id: 'status_done',
        name: 'Done',
        category: 'DONE',
      });

      (prisma.task.update as jest.Mock).mockResolvedValue({
        id: 'task_1',
        statusId: 'status_done',
        completedAt: new Date(),
        version: 2,
      });

      const completed = await service.completeTask('user_1', 'task_1');
      expect(completed.completedAt).toBeDefined();

      (prisma.taskStatus.findFirst as jest.Mock).mockResolvedValue({
        id: 'status_todo',
        name: 'To Do',
        category: 'ACTIVE',
      });

      // Reopening needs a completed task and writes conditionally (one reopen wins, the cycle advances)
      (prisma.task.findUnique as jest.Mock).mockResolvedValue({
        id: 'task_1',
        workspaceId: 'ws_1',
        parentTaskId: null,
        completionCycle: 1,
        status: { category: 'DONE' },
      });
      (prisma.task.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      (prisma.task as any).findUniqueOrThrow = jest.fn().mockResolvedValue({
        id: 'task_1',
        statusId: 'status_todo',
        completedAt: null,
        completionCycle: 2,
        version: 3,
      });

      const reopened = await service.reopenTask('user_1', 'task_1');
      expect(reopened.completedAt).toBeNull();
      expect((prisma.task.updateMany as jest.Mock).mock.calls.at(-1)[0]).toMatchObject({
        where: { id: 'task_1', completionCycle: 1, status: { category: 'DONE' } },
        data: { completionCycle: { increment: 1 }, completedAt: null },
      });
    });
  });
});
