import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import {
  CreateTaskListDto,
  UpdateTaskListDto,
  MoveTaskListDto,
  ReorderTaskListDto,
} from '../dto/task-list.dto';
import { PermissionKey } from '../../rbac/constants/permissions.constant';

@Injectable()
export class TaskListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  /**
   * Creates a Task List within a Project.
   */
  async createTaskList(userId: string, projectId: string, dto: CreateTaskListDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });

    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_CREATE, {
      workspaceId: project.workspaceId,
    });

    if (dto.folderId) {
      const folder = await this.prisma.folder.findUnique({
        where: { id: dto.folderId },
        select: { id: true, projectId: true, deletedAt: true },
      });

      if (!folder || folder.deletedAt || folder.projectId !== projectId) {
        throw new BadRequestException({
          code: 'INVALID_FOLDER',
          message: 'Folder not found or does not belong to this project.',
        });
      }
    }

    const taskList = await this.prisma.taskList.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        folderId: dto.folderId || null,
        name: dto.name,
        description: dto.description,
        icon: dto.icon || '📋',
        color: dto.color || '#3b82f6',
        defaultStatusId: dto.defaultStatusId || null,
        defaultPriority: dto.defaultPriority || 'MEDIUM',
        createdBy: userId,
        status: 'ACTIVE',
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: project.workspaceId,
      action: 'task_list.created',
      resourceType: 'task_list',
      resourceId: taskList.id,
      metadata: { name: taskList.name, projectId, folderId: dto.folderId },
    });

    return taskList;
  }

  /**
   * Get or create personal Quick Capture Inbox for a user in a workspace.
   */
  async getOrCreateInbox(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_READ, {
      workspaceId,
    });

    try {
      let inbox = await this.prisma.taskList.findFirst({
        where: {
          workspaceId,
          createdBy: userId,
          isInbox: true,
          deletedAt: null,
        },
        include: {
          _count: { select: { tasks: true } },
        },
      });

      if (!inbox) {
        inbox = await this.prisma.taskList.create({
          data: {
            workspaceId,
            projectId: null,
            folderId: null,
            name: 'Inbox',
            description: 'Personal Quick Capture Inbox',
            icon: '📥',
            color: '#8b5cf6',
            isInbox: true,
            createdBy: userId,
            status: 'ACTIVE',
          },
          include: {
            _count: { select: { tasks: true } },
          },
        });
      }

      return inbox;
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('getOrCreateInbox');
        return this.devStore.ensureInbox(workspaceId, userId);
      }
      throw err;
    }
  }

  /**
   * Lists task lists in a project.
   */
  async listTaskLists(userId: string, projectId: string) {
    const devProj = this.devStore?.projects.get(projectId);
    if (devProj && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_READ, {
        workspaceId: devProj.workspaceId,
      });
      const existing = Array.from(this.devStore.taskLists.values()).filter(
        (tl) => tl.projectId === projectId && !tl.deletedAt,
      );
      if (existing.length > 0) return existing;
      const defaultList = {
        id: this.devStore.nextId('tasklist'),
        workspaceId: devProj.workspaceId,
        projectId,
        folderId: null,
        name: 'General Tasks',
        icon: '📋',
        color: devProj.color || '#4f46e5',
        createdBy: userId,
        status: 'ACTIVE',
        sortOrder: 0,
        deletedAt: null,
        _count: { tasks: 0 },
      };
      this.devStore.taskLists.set(defaultList.id, defaultList);
      return [defaultList];
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });

    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_READ, {
      workspaceId: project.workspaceId,
    });

    return this.prisma.taskList.findMany({
      where: {
        projectId,
        deletedAt: null,
      },
      include: {
        folder: { select: { id: true, name: true } },
        _count: { select: { tasks: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  /**
   * Retrieves single task list details.
   */
  async getTaskList(userId: string, taskListId: string) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      include: {
        project: { select: { id: true, name: true, identifierPrefix: true, workspaceId: true } },
        folder: { select: { id: true, name: true } },
        _count: { select: { tasks: true } },
      },
    });

    if (!list || list.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_READ, {
      workspaceId: list.workspaceId,
    });

    return list;
  }

  /**
   * Updates task list.
   */
  async updateTaskList(userId: string, taskListId: string, dto: UpdateTaskListDto) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: { id: true, workspaceId: true, isInbox: true, deletedAt: true },
    });

    if (!list || list.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_UPDATE, {
      workspaceId: list.workspaceId,
    });

    const updated = await this.prisma.taskList.update({
      where: { id: taskListId },
      data: {
        name: dto.name,
        description: dto.description,
        defaultStatusId: dto.defaultStatusId,
        defaultPriority: dto.defaultPriority,
        icon: dto.icon,
        color: dto.color,
        status: dto.status,
        archivedAt: dto.status === 'ARCHIVED' ? new Date() : dto.status === 'ACTIVE' ? null : undefined,
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: list.workspaceId,
      action: 'task_list.updated',
      resourceType: 'task_list',
      resourceId: taskListId,
      metadata: { ...dto },
    });

    return updated;
  }

  /**
   * Moves a task list to another project or folder.
   */
  async moveTaskList(userId: string, taskListId: string, dto: MoveTaskListDto) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: { id: true, workspaceId: true, projectId: true, isInbox: true, deletedAt: true },
    });

    if (!list || list.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    if (list.isInbox) {
      throw new BadRequestException({
        code: 'CANNOT_MOVE_INBOX',
        message: 'Personal Inbox cannot be moved out of personal workspace scope.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_UPDATE, {
      workspaceId: list.workspaceId,
    });

    const targetProjectId = dto.targetProjectId || list.projectId;

    if (dto.targetProjectId && dto.targetProjectId !== list.projectId) {
      const targetProj = await this.prisma.project.findUnique({
        where: { id: dto.targetProjectId },
      });
      if (!targetProj || targetProj.deletedAt || targetProj.workspaceId !== list.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_PROJECT',
          message: 'Target project not found or in different workspace.',
        });
      }
    }

    if (dto.targetFolderId) {
      const folder = await this.prisma.folder.findUnique({
        where: { id: dto.targetFolderId },
      });
      if (!folder || folder.deletedAt || folder.projectId !== targetProjectId) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_FOLDER',
          message: 'Target folder not found or does not belong to target project.',
        });
      }
    }

    const updated = await this.prisma.taskList.update({
      where: { id: taskListId },
      data: {
        projectId: targetProjectId,
        folderId: dto.targetFolderId !== undefined ? dto.targetFolderId : undefined,
      },
    });

    // Also update all tasks in this list to have the new projectId if project changed
    if (targetProjectId && targetProjectId !== list.projectId) {
      await this.prisma.task.updateMany({
        where: { taskListId },
        data: { projectId: targetProjectId },
      });
    }

    await this.audit.logEvent({
      userId,
      workspaceId: list.workspaceId,
      action: 'task_list.moved',
      resourceType: 'task_list',
      resourceId: taskListId,
      metadata: { targetProjectId, targetFolderId: dto.targetFolderId },
    });

    return updated;
  }

  /**
   * Reorder task list using float indexing.
   */
  async reorderTaskList(userId: string, taskListId: string, dto: ReorderTaskListDto) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });

    if (!list || list.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_UPDATE, {
      workspaceId: list.workspaceId,
    });

    return this.prisma.taskList.update({
      where: { id: taskListId },
      data: { sortOrder: dto.sortOrder },
    });
  }

  /**
   * Soft-deletes a task list and its tasks.
   */
  async deleteTaskList(userId: string, taskListId: string) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: { id: true, workspaceId: true, isInbox: true, deletedAt: true },
    });

    if (!list || list.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    if (list.isInbox) {
      throw new BadRequestException({
        code: 'CANNOT_DELETE_INBOX',
        message: 'Personal Inbox cannot be deleted.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_DELETE, {
      workspaceId: list.workspaceId,
    });

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.taskList.update({
        where: { id: taskListId },
        data: { deletedAt: now },
      }),
      this.prisma.task.updateMany({
        where: { taskListId },
        data: { deletedAt: now },
      }),
    ]);

    await this.audit.logEvent({
      userId,
      workspaceId: list.workspaceId,
      action: 'task_list.deleted',
      resourceType: 'task_list',
      resourceId: taskListId,
    });

    return { success: true, message: 'Task list and its tasks moved to trash.' };
  }
}
