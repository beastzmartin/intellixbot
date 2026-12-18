import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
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
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  ProjectAccessService,
  ProjectAction,
} from '../../projects/services/project-access.service';
import {
  readableTaskWhere,
  resolveTaskReadContext,
} from '../../tasks/services/task-read-policy.helper';
import { isClientMemberType } from '../../people/member-types';

@Injectable()
export class TaskListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly projectAccess?: ProjectAccessService,
  ) {}

  private hasPrismaMethod(
    model: 'workspace' | 'department' | 'taskStatus' | 'task',
    method: string,
  ): boolean {
    const delegate = (
      this.prisma as unknown as Record<string, Record<string, unknown> | undefined>
    )[model];
    return typeof delegate?.[method] === 'function';
  }

  private async assertActiveWorkspace(workspaceId: string): Promise<void> {
    if (!this.hasPrismaMethod('workspace', 'findUnique')) {
      return;
    }
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, status: true, deletedAt: true },
    });
    if (!workspace || workspace.deletedAt) {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }
    if (workspace.status && workspace.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: workspace.status === 'SUSPENDED' ? 'WORKSPACE_SUSPENDED' : 'WORKSPACE_ARCHIVED',
        message: 'This workspace is not active.',
      });
    }
  }

  private async assertProjectPermission(
    userId: string,
    projectId: string,
    action: ProjectAction,
  ): Promise<void> {
    if (this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, projectId, action);
      return;
    }
    if (process.env.NODE_ENV !== 'test') {
      throw new ForbiddenException({
        code: 'PROJECT_ACCESS_DENIED',
        message: 'Project access evaluator unavailable.',
      });
    }
  }

  private async assertNotExternalClient(
    userId: string,
    workspaceId: string,
    code: string,
  ): Promise<void> {
    const secCtx = await this.authz
      .resolveUserSecurityContext?.(userId, workspaceId)
      .catch(() => null);
    if (secCtx?.accessRestrictions?.isClient || isClientMemberType(secCtx?.memberType)) {
      throw new ForbiddenException({
        code,
        message: 'External client accounts cannot access internal task lists or workspace inbox.',
      });
    }
  }

  private async assertTaskListAccess(
    userId: string,
    list: { workspaceId: string; projectId: string | null; isInbox: boolean; createdBy: string },
    permission: PermissionKey,
    projectAction: ProjectAction,
  ): Promise<PermissionScope> {
    await this.authz.assertPermission(userId, permission, { workspaceId: list.workspaceId });
    await this.assertActiveWorkspace(list.workspaceId);

    const scope =
      typeof this.authz.getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(userId, permission, { workspaceId: list.workspaceId })
        : PermissionScope.ALL;

    if (scope === PermissionScope.NO_ACCESS) {
      throw new ForbiddenException({
        code: 'TASK_LIST_ACCESS_DENIED',
        message: 'You do not have permission to access this task list.',
      });
    }

    if (list.isInbox) {
      await this.assertNotExternalClient(userId, list.workspaceId, 'INBOX_ACCESS_DENIED');
      if (list.createdBy !== userId) {
        throw new ForbiddenException({
          code: 'INBOX_ACCESS_DENIED',
          message: 'Personal Inbox can only be accessed by its owner.',
        });
      }
      return scope;
    }

    if (list.projectId) {
      await this.assertProjectPermission(userId, list.projectId, projectAction);
    } else if (scope === PermissionScope.OWN && list.createdBy !== userId) {
      throw new ForbiddenException({
        code: 'TASK_LIST_ACCESS_DENIED',
        message: 'You can only manage task lists you created.',
      });
    }

    if (scope === PermissionScope.OWN && list.createdBy !== userId) {
      throw new ForbiddenException({
        code: 'TASK_LIST_ACCESS_DENIED',
        message: 'You can only manage task lists you created.',
      });
    }

    return scope;
  }

  /**
   * Validates that defaultStatusId belongs to the same workspace and either is workspace-global
   * or belongs to the target project's workflow.
   */
  private async validateDefaultStatusId(
    workspaceId: string,
    projectId: string | null,
    defaultStatusId?: string | null,
  ): Promise<void> {
    if (!defaultStatusId) return;
    if (!this.hasPrismaMethod('taskStatus', 'findUnique')) {
      return;
    }
    const status = await this.prisma.taskStatus.findUnique({
      where: { id: defaultStatusId },
      select: { id: true, workspaceId: true, projectId: true },
    });
    if (
      !status ||
      status.workspaceId !== workspaceId ||
      (status.projectId !== null && (projectId === null || status.projectId !== projectId))
    ) {
      throw new BadRequestException({
        code: 'INVALID_DEFAULT_STATUS',
        message: 'Default status does not belong to this workspace or target project workflow.',
      });
    }
  }

  private async countReadableTasksByList(
    userId: string,
    workspaceId: string,
    taskListIds: string[],
  ): Promise<Map<string, number> | null> {
    if (taskListIds.length === 0 || !this.hasPrismaMethod('task', 'groupBy')) {
      return null;
    }

    const canResolveScope =
      typeof this.authz.getEffectiveScope === 'function' ||
      typeof this.authz.resolveEffectivePermissionMatrix === 'function';

    if (!canResolveScope) {
      return null;
    }

    if (!this.projectAccess && process.env.NODE_ENV !== 'test') {
      return new Map(taskListIds.map((id) => [id, 0]));
    }

    const readCtx = await resolveTaskReadContext(
      {
        prisma: this.prisma,
        authz: this.authz,
        projectAccess: this.projectAccess,
        devStore: this.devStore,
      },
      userId,
      workspaceId,
      { permission: PermissionKey.TASK_READ },
    );

    if (readCtx.readScope === PermissionScope.NO_ACCESS) {
      return new Map(taskListIds.map((id) => [id, 0]));
    }

    const rows = await this.prisma.task.groupBy({
      by: ['taskListId'],
      where: {
        workspaceId,
        taskListId: { in: taskListIds },
        deletedAt: null,
        AND: [readableTaskWhere(readCtx, userId)],
      },
      _count: { _all: true },
    });

    const map = new Map<string, number>(taskListIds.map((id) => [id, 0]));
    for (const r of rows) {
      if (r.taskListId) map.set(r.taskListId, r._count._all);
    }
    return map;
  }

  /**
   * Creates a Task List within a Project after validating project, folder, and workflow status boundaries.
   */
  async createTaskList(userId: string, projectId: string, dto: CreateTaskListDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, status: true, deletedAt: true },
    });

    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_CREATE, {
      workspaceId: project.workspaceId,
    });
    await this.assertActiveWorkspace(project.workspaceId);
    await this.assertProjectPermission(userId, projectId, 'manage_groups');

    if (project.status === 'ARCHIVED') {
      throw new BadRequestException({
        code: 'PROJECT_ARCHIVED',
        message: 'Cannot create task lists in an archived project.',
      });
    }

    if (dto.folderId) {
      const folder = await this.prisma.folder.findUnique({
        where: { id: dto.folderId },
        select: { id: true, workspaceId: true, projectId: true, status: true, deletedAt: true },
      });

      if (
        !folder ||
        folder.deletedAt ||
        folder.workspaceId !== project.workspaceId ||
        folder.projectId !== projectId
      ) {
        throw new BadRequestException({
          code: 'INVALID_FOLDER',
          message: 'Folder not found or does not belong to this project.',
        });
      }
      if (folder.status === 'ARCHIVED') {
        throw new BadRequestException({
          code: 'ARCHIVED_FOLDER',
          message: 'Cannot create a task list inside an archived folder.',
        });
      }
    }

    await this.validateDefaultStatusId(project.workspaceId, projectId, dto.defaultStatusId);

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
   * Get or create personal Quick Capture Inbox for a user in an active workspace.
   */
  async getOrCreateInbox(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_READ, {
      workspaceId,
    });
    await this.assertNotExternalClient(userId, workspaceId, 'INBOX_ACCESS_DENIED');

    try {
      await this.assertActiveWorkspace(workspaceId);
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

      const counts = await this.countReadableTasksByList(userId, workspaceId, [inbox.id]);
      if (counts) {
        return { ...inbox, _count: { tasks: counts.get(inbox.id) ?? 0 } };
      }

      return inbox;
    } catch (err: unknown) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devWs = this.devStore.workspaces.get(workspaceId);
        if (devWs && (devWs.deletedAt || (devWs.status && devWs.status !== 'ACTIVE'))) {
          throw new ForbiddenException({
            code: devWs.status === 'SUSPENDED' ? 'WORKSPACE_SUSPENDED' : 'WORKSPACE_ARCHIVED',
            message: 'This workspace is not active.',
          });
        }
        this.devStore.warnFallback('getOrCreateInbox');
        return this.devStore.ensureInbox(workspaceId, userId);
      }
      throw err;
    }
  }

  /**
   * Lists task lists in an authorized project with readable task counts.
   */
  async listTaskLists(userId: string, projectId: string) {
    const devProj = this.devStore?.projects.get(projectId);
    if (devProj && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_LIST_READ, {
        workspaceId: devProj.workspaceId,
      });
      await this.assertProjectPermission(userId, projectId, 'view');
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
    await this.assertActiveWorkspace(project.workspaceId);
    await this.assertProjectPermission(userId, projectId, 'view');

    const scope =
      typeof this.authz.getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(userId, PermissionKey.TASK_LIST_READ, {
            workspaceId: project.workspaceId,
          })
        : PermissionScope.ALL;

    if (scope === PermissionScope.NO_ACCESS) {
      return [];
    }

    const lists = await this.prisma.taskList.findMany({
      where: {
        workspaceId: project.workspaceId,
        projectId,
        deletedAt: null,
        ...(scope === PermissionScope.OWN ? { createdBy: userId } : {}),
      },
      include: {
        folder: { select: { id: true, name: true } },
        _count: { select: { tasks: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const readableCounts = await this.countReadableTasksByList(
      userId,
      project.workspaceId,
      lists.map((l) => l.id),
    );
    if (!readableCounts) return lists;

    return lists.map((l) => ({
      ...l,
      _count: { tasks: readableCounts.get(l.id) ?? 0 },
    }));
  }

  /**
   * Retrieves single task list details without exposing inaccessible project tasks or counts.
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

    await this.assertTaskListAccess(userId, list, PermissionKey.TASK_LIST_READ, 'view');

    const readableCounts = await this.countReadableTasksByList(userId, list.workspaceId, [list.id]);
    if (readableCounts) {
      return {
        ...list,
        _count: { tasks: readableCounts.get(list.id) ?? 0 },
      };
    }

    return list;
  }

  /**
   * Updates task list properties and validates workflow defaultStatusId.
   */
  async updateTaskList(userId: string, taskListId: string, dto: UpdateTaskListDto) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        isInbox: true,
        createdBy: true,
        deletedAt: true,
        project: { select: { status: true, deletedAt: true } },
      },
    });

    if (!list || list.deletedAt || list.project?.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    await this.assertTaskListAccess(userId, list, PermissionKey.TASK_LIST_UPDATE, 'manage_groups');

    if (list.project?.status === 'ARCHIVED') {
      throw new BadRequestException({
        code: 'PROJECT_ARCHIVED',
        message: 'Cannot modify task lists inside an archived project.',
      });
    }

    await this.validateDefaultStatusId(list.workspaceId, list.projectId, dto.defaultStatusId);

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
        archivedAt:
          dto.status === 'ARCHIVED' ? new Date() : dto.status === 'ACTIVE' ? null : undefined,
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
   * Atomically moves a task list to another authorized folder or project, validating
   * source/destination permissions, assignment policies, departments, subtasks, and workflow statuses.
   */
  async moveTaskList(userId: string, taskListId: string, dto: MoveTaskListDto) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        folderId: true,
        defaultStatusId: true,
        isInbox: true,
        createdBy: true,
        deletedAt: true,
        project: { select: { status: true, deletedAt: true } },
      },
    });

    if (!list || list.deletedAt || list.project?.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    if (list.isInbox) {
      throw new BadRequestException({
        code: 'CANNOT_MOVE_INBOX',
        message: 'Personal Inbox cannot be moved out of personal workspace scope.',
      });
    }

    await this.assertTaskListAccess(userId, list, PermissionKey.TASK_LIST_UPDATE, 'manage_groups');

    if (list.project?.status === 'ARCHIVED') {
      throw new BadRequestException({
        code: 'PROJECT_ARCHIVED',
        message: 'Cannot move task lists out of an archived project.',
      });
    }

    const targetProjectId = dto.targetProjectId || list.projectId;
    if (!targetProjectId) {
      throw new BadRequestException({
        code: 'INVALID_TARGET_PROJECT',
        message: 'Target project is required.',
      });
    }

    const isCrossProjectMove = targetProjectId !== list.projectId;
    if (isCrossProjectMove) {
      const targetProj = await this.prisma.project.findUnique({
        where: { id: targetProjectId },
        select: { id: true, workspaceId: true, status: true, deletedAt: true },
      });
      if (!targetProj || targetProj.deletedAt || targetProj.workspaceId !== list.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_PROJECT',
          message: 'Target project not found or in different workspace.',
        });
      }
      if (targetProj.status === 'ARCHIVED') {
        throw new BadRequestException({
          code: 'PROJECT_ARCHIVED',
          message: 'Cannot move a task list into an archived project.',
        });
      }
      await this.assertProjectPermission(userId, targetProjectId, 'manage_groups');
    }

    const nextFolderId =
      dto.targetFolderId !== undefined ? dto.targetFolderId : isCrossProjectMove ? null : undefined;

    if (nextFolderId) {
      const folder = await this.prisma.folder.findUnique({
        where: { id: nextFolderId },
        select: { id: true, workspaceId: true, projectId: true, status: true, deletedAt: true },
      });
      if (
        !folder ||
        folder.deletedAt ||
        folder.workspaceId !== list.workspaceId ||
        folder.projectId !== targetProjectId
      ) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_FOLDER',
          message: 'Target folder not found or does not belong to target project.',
        });
      }
      if (folder.status === 'ARCHIVED') {
        throw new BadRequestException({
          code: 'ARCHIVED_FOLDER',
          message: 'Cannot move a task list into an archived folder.',
        });
      }
    }

    let updated: Awaited<ReturnType<PrismaService['taskList']['update']>>;
    if (!isCrossProjectMove) {
      updated = await this.prisma.$transaction(async (tx) =>
        tx.taskList.update({
          where: { id: taskListId },
          data: {
            ...(nextFolderId !== undefined ? { folderId: nextFolderId } : {}),
          },
        }),
      );
    } else {
      const directTasks = await this.prisma.task.findMany({
        where: {
          workspaceId: list.workspaceId,
          taskListId,
          deletedAt: null,
        },
        select: {
          id: true,
          projectId: true,
          parentTaskId: true,
          departmentId: true,
          statusId: true,
          assignments: { select: { userId: true } },
          departments: { select: { departmentId: true } },
        },
      });

      const directTaskIdSet = new Set(directTasks.map((t) => t.id));
      for (const task of directTasks) {
        if (task.parentTaskId && !directTaskIdSet.has(task.parentTaskId)) {
          throw new BadRequestException({
            code: 'CANNOT_SPLIT_PARENT_SUBTASK_PROJECT',
            message:
              'A task in this list is a subtask of a parent task outside the list. Move the parent task instead.',
          });
        }
      }

      const inheritedSubtaskIds: string[] = [];
      const seenTasks = new Set(directTaskIdSet);
      let taskLevel = Array.from(directTaskIdSet);
      const extraAssigneeIds: string[] = [];
      const extraStatusIds: string[] = [];
      const extraDeptIds: string[] = [];

      while (taskLevel.length > 0) {
        const children = await this.prisma.task.findMany({
          where: {
            workspaceId: list.workspaceId,
            parentTaskId: { in: taskLevel },
            deletedAt: null,
            OR: [{ projectId: list.projectId }, { projectId: null }],
          },
          select: {
            id: true,
            departmentId: true,
            statusId: true,
            assignments: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        });
        const nextLevel: string[] = [];
        for (const child of children) {
          if (!seenTasks.has(child.id)) {
            seenTasks.add(child.id);
            inheritedSubtaskIds.push(child.id);
            nextLevel.push(child.id);
            extraStatusIds.push(child.statusId);
            if (child.departmentId) extraDeptIds.push(child.departmentId);
            for (const d of child.departments) extraDeptIds.push(d.departmentId);
            for (const a of child.assignments) extraAssigneeIds.push(a.userId);
          }
        }
        taskLevel = nextLevel;
      }

      const allMovedTaskIds = [...Array.from(directTaskIdSet), ...inheritedSubtaskIds];
      if (allMovedTaskIds.length > 0) {
        await this.authz.assertPermission(userId, PermissionKey.TASK_MOVE, {
          workspaceId: list.workspaceId,
        });
        if (list.projectId) {
          await this.assertProjectPermission(userId, list.projectId, 'create_edit_tasks');
        }
        await this.assertProjectPermission(userId, targetProjectId, 'create_edit_tasks');

        const assigneeIds = Array.from(
          new Set([
            ...directTasks.flatMap((t) => t.assignments.map((a) => a.userId)),
            ...extraAssigneeIds,
          ]),
        );
        const deptIds = Array.from(
          new Set([
            ...directTasks.flatMap((t) => [
              ...(t.departmentId ? [t.departmentId] : []),
              ...t.departments.map((d) => d.departmentId),
            ]),
            ...extraDeptIds,
          ]),
        );

        if (deptIds.length > 0 && this.hasPrismaMethod('department', 'findMany')) {
          const validDepts = await this.prisma.department.findMany({
            where: { id: { in: deptIds }, workspaceId: list.workspaceId, deletedAt: null },
            select: { id: true },
          });
          if (validDepts.length !== deptIds.length) {
            throw new BadRequestException({
              code: 'INVALID_TASK_DEPARTMENT',
              message: 'One or more tasks reference an invalid or deleted department.',
            });
          }
        }

        if (this.projectAccess && (assigneeIds.length > 0 || deptIds.length > 0)) {
          const eligibleInfo = await this.projectAccess.getEligibleAssignees(targetProjectId);
          if (assigneeIds.length > 0 && eligibleInfo.policy !== 'ANY_WORKSPACE_MEMBER') {
            const eligibleMemberSet = new Set(
              (eligibleInfo.members || []).map((m: { userId: string }) => m.userId),
            );
            const invalidUsers = assigneeIds.filter((uid) => !eligibleMemberSet.has(uid));
            if (invalidUsers.length > 0) {
              throw new ConflictException({
                code: 'MOVE_ASSIGNEE_CONFLICT',
                message: `${invalidUsers.length} assigned member(s) are ineligible under destination project policy (${eligibleInfo.policy}).`,
                policy: eligibleInfo.policy,
                ineligibleAssigneeIds: invalidUsers,
              });
            }
          }

          if (
            deptIds.length > 0 &&
            (eligibleInfo.policy === 'SELECTED_DEPARTMENTS_ONLY' ||
              eligibleInfo.policy === 'PROJECT_MEMBERS_ONLY')
          ) {
            const eligibleDeptSet = new Set(
              (eligibleInfo.departments || []).map((d: { id: string }) => d.id),
            );
            const invalidDepts = deptIds.filter((did) => !eligibleDeptSet.has(did));
            if (invalidDepts.length > 0) {
              throw new ConflictException({
                code: 'MOVE_DEPARTMENT_CONFLICT',
                message: `${invalidDepts.length} task department assignment(s) violate destination project policy (${eligibleInfo.policy}).`,
                policy: eligibleInfo.policy,
                ineligibleDepartmentIds: invalidDepts,
              });
            }
          }
        }
      }

      const referencedStatusIds = Array.from(
        new Set([
          ...(list.defaultStatusId ? [list.defaultStatusId] : []),
          ...directTasks.map((t) => t.statusId),
          ...extraStatusIds,
        ]),
      );

      let nextDefaultStatusId: string | null | undefined = undefined;
      const statusRemap = new Map<string, string>();

      if (referencedStatusIds.length > 0 && this.hasPrismaMethod('taskStatus', 'findMany')) {
        const [referencedStatuses, targetAvailableStatuses] = await Promise.all([
          this.prisma.taskStatus.findMany({
            where: { id: { in: referencedStatusIds } },
            select: { id: true, workspaceId: true, projectId: true, category: true },
          }),
          this.prisma.taskStatus.findMany({
            where: {
              workspaceId: list.workspaceId,
              OR: [{ projectId: null }, { projectId: targetProjectId }],
            },
            orderBy: [{ projectId: 'desc' }, { isDefault: 'desc' }, { sortOrder: 'asc' }],
            select: { id: true, category: true },
          }),
        ]);

        const byCategory = new Map<string, string>();
        for (const s of targetAvailableStatuses) {
          if (!byCategory.has(s.category)) byCategory.set(s.category, s.id);
        }
        const fallbackStatusId = targetAvailableStatuses[0]?.id;

        for (const st of referencedStatuses) {
          const invalidForTarget =
            st.workspaceId !== list.workspaceId ||
            (st.projectId !== null && st.projectId !== targetProjectId);
          if (invalidForTarget) {
            if (list.defaultStatusId === st.id) {
              nextDefaultStatusId = byCategory.get(st.category) || null;
            }
            if (directTasks.some((t) => t.statusId === st.id) || extraStatusIds.includes(st.id)) {
              const mapped = byCategory.get(st.category) || fallbackStatusId;
              if (!mapped) {
                throw new BadRequestException({
                  code: 'INCOMPATIBLE_WORKFLOW_STATUS',
                  message:
                    'Destination project lacks a compatible workflow status for tasks in this list.',
                });
              }
              statusRemap.set(st.id, mapped);
            }
          }
        }
      }

      updated = await this.prisma.$transaction(async (tx) => {
        const movedList = await tx.taskList.update({
          where: { id: taskListId },
          data: {
            projectId: targetProjectId,
            ...(nextFolderId !== undefined ? { folderId: nextFolderId } : {}),
            ...(nextDefaultStatusId !== undefined ? { defaultStatusId: nextDefaultStatusId } : {}),
          },
        });

        if (allMovedTaskIds.length > 0) {
          await tx.task.updateMany({
            where: { id: { in: allMovedTaskIds }, workspaceId: list.workspaceId },
            data: {
              projectId: targetProjectId,
              taskGroupId: null,
              milestoneId: null,
              visibility: 'INTERNAL_ONLY',
              visibleClientIds: null,
            },
          });

          for (const [oldStatusId, newStatusId] of statusRemap.entries()) {
            await tx.task.updateMany({
              where: {
                id: { in: allMovedTaskIds },
                workspaceId: list.workspaceId,
                statusId: oldStatusId,
              },
              data: { statusId: newStatusId },
            });
          }
        }

        return movedList;
      });
    }

    await this.audit.logEvent({
      userId,
      workspaceId: list.workspaceId,
      action: 'task_list.moved',
      resourceType: 'task_list',
      resourceId: taskListId,
      metadata: {
        sourceProjectId: list.projectId,
        targetProjectId,
        targetFolderId: nextFolderId !== undefined ? nextFolderId : list.folderId,
      },
    });

    return updated;
  }

  /**
   * Reorder task list using float indexing.
   */
  async reorderTaskList(userId: string, taskListId: string, dto: ReorderTaskListDto) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        isInbox: true,
        createdBy: true,
        deletedAt: true,
      },
    });

    if (!list || list.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    await this.assertTaskListAccess(userId, list, PermissionKey.TASK_LIST_UPDATE, 'manage_groups');

    return this.prisma.taskList.update({
      where: { id: taskListId },
      data: { sortOrder: dto.sortOrder },
    });
  }

  /**
   * Atomically soft-deletes a task list and its non-deleted tasks inside the workspace.
   */
  async deleteTaskList(userId: string, taskListId: string) {
    const list = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        isInbox: true,
        createdBy: true,
        deletedAt: true,
      },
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

    await this.assertTaskListAccess(userId, list, PermissionKey.TASK_LIST_DELETE, 'manage_groups');

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.taskList.update({
        where: { id: taskListId },
        data: { deletedAt: now },
      }),
      this.prisma.task.updateMany({
        where: { taskListId, workspaceId: list.workspaceId, deletedAt: null },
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
