import { ForbiddenException } from '@nestjs/common';
import { ProjectsService } from '../../src/modules/projects/services/projects.service';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { TaskStatusesService } from '../../src/modules/task-statuses/services/task-statuses.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

describe('Cross-Tenant Project & Task Security Isolation', () => {
  let projectsService: ProjectsService;
  let tasksService: TasksService;
  let prisma: PrismaService;
  let authz: AuthorizationService;
  let audit: AuditService;
  let taskStatusesService: TaskStatusesService;

  beforeEach(() => {
    prisma = {
      project: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      task: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      taskList: {
        findUnique: jest.fn(),
      },
      taskStatus: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
      },
    } as unknown as PrismaService;

    authz = {
      assertPermission: jest.fn(),
    } as unknown as AuthorizationService;

    audit = {
      logEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    taskStatusesService = {
      ensureDefaultStatuses: jest.fn().mockResolvedValue(undefined),
    } as unknown as TaskStatusesService;

    projectsService = new ProjectsService(prisma, authz, audit);
    tasksService = new TasksService(prisma, authz, audit, taskStatusesService);
  });

  it('should block user from accessing project in another tenant workspace', async () => {
    (authz.assertPermission as jest.Mock).mockRejectedValue(
      new ForbiddenException('Access denied to workspace ws_tenant_B'),
    );

    await expect(
      projectsService.listProjects('user_tenant_A', 'ws_tenant_B'),
    ).rejects.toThrow(ForbiddenException);

    expect(authz.assertPermission).toHaveBeenCalledWith(
      'user_tenant_A',
      PermissionKey.PROJECT_READ,
      { workspaceId: 'ws_tenant_B' },
    );
  });

  it('should block user from reading or modifying task in another tenant workspace', async () => {
    (prisma.task.findUnique as jest.Mock).mockResolvedValue({
      id: 'task_tenant_B',
      workspaceId: 'ws_tenant_B',
      deletedAt: null,
    });

    (authz.assertPermission as jest.Mock).mockRejectedValue(
      new ForbiddenException('Access denied to workspace ws_tenant_B'),
    );

    await expect(
      tasksService.getTask('user_tenant_A', 'task_tenant_B'),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      tasksService.updateTask('user_tenant_A', 'task_tenant_B', { title: 'Hacked task' }),
    ).rejects.toThrow(ForbiddenException);
  });
});
