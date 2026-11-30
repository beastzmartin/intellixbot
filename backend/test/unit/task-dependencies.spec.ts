import { BadRequestException } from '@nestjs/common';
import { TaskRelationsService } from '../../src/modules/task-relations/services/task-relations.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';

describe('TaskRelationsService (Dependencies & Cycles)', () => {
  let service: TaskRelationsService;
  let prisma: PrismaService;
  let authz: AuthorizationService;
  let audit: AuditService;

  beforeEach(() => {
    prisma = {
      task: {
        findUnique: jest.fn(),
      },
      taskDependency: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
      },
      taskRelationship: {
        findUnique: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
      },
      taskWatcher: {
        upsert: jest.fn(),
        deleteMany: jest.fn(),
      },
    } as unknown as PrismaService;

    authz = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuthorizationService;

    audit = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    service = new TaskRelationsService(prisma, authz, audit);
  });

  it('should reject self-dependencies with BadRequestException', async () => {
    (prisma.task.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'task_1', workspaceId: 'ws_1' })
      .mockResolvedValueOnce({ id: 'task_1', workspaceId: 'ws_1' });

    await expect(
      service.addDependency('user_1', 'task_1', {
        successorTaskId: 'task_1',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should detect and reject circular dependency loops (A -> B -> C -> A)', async () => {
    // Adding A -> B when B -> C and C -> A already exists
    (prisma.task.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'task_A', workspaceId: 'ws_1' }) // predecessor
      .mockResolvedValueOnce({ id: 'task_B', workspaceId: 'ws_1' }); // successor

    // When traversing from successor (task_B):
    // step 1: task_B has successor task_C
    // step 2: task_C has successor task_A (Cycle!)
    (prisma.taskDependency.findMany as jest.Mock)
      .mockResolvedValueOnce([{ successorTaskId: 'task_C' }])
      .mockResolvedValueOnce([{ successorTaskId: 'task_A' }]);

    await expect(
      service.addDependency('user_1', 'task_A', {
        successorTaskId: 'task_B',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should successfully add dependency when no cycle exists', async () => {
    (prisma.task.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'task_A', workspaceId: 'ws_1' })
      .mockResolvedValueOnce({ id: 'task_B', workspaceId: 'ws_1' });

    (prisma.taskDependency.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.taskDependency.findUnique as jest.Mock).mockResolvedValue(null);

    (prisma.taskDependency.create as jest.Mock).mockResolvedValue({
      id: 'dep_1',
      predecessorTaskId: 'task_A',
      successorTaskId: 'task_B',
      dependencyType: 'FINISH_TO_START',
    });

    const dep = await service.addDependency('user_1', 'task_A', {
      successorTaskId: 'task_B',
    });

    expect(dep.id).toBe('dep_1');
    expect(dep.predecessorTaskId).toBe('task_A');
    expect(dep.successorTaskId).toBe('task_B');
  });
});
