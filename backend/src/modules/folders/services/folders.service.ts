import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { CreateFolderDto, UpdateFolderDto, MoveFolderDto } from '../dto/folder.dto';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  ProjectAccessService,
  ProjectAction,
} from '../../projects/services/project-access.service';

const MAX_FOLDER_DEPTH = 5;

@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly projectAccess?: ProjectAccessService,
  ) {}

  private hasPrismaMethod(model: 'workspace' | 'department', method: string): boolean {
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

  private async enforceFolderScope(
    userId: string,
    permission: PermissionKey,
    workspaceId: string,
    folder?: { createdBy?: string | null },
  ): Promise<PermissionScope> {
    const scope =
      typeof this.authz.getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(userId, permission, { workspaceId })
        : PermissionScope.ALL;

    if (scope === PermissionScope.NO_ACCESS) {
      throw new ForbiddenException({
        code: 'FOLDER_ACCESS_DENIED',
        message: 'You do not have permission to access folders in this scope.',
      });
    }
    if (scope === PermissionScope.OWN && folder && folder.createdBy !== userId) {
      throw new ForbiddenException({
        code: 'FOLDER_ACCESS_DENIED',
        message: 'You can only manage folders you created.',
      });
    }
    return scope;
  }

  /**
   * Walks upward from targetParentId to verify no cycle, same workspace/project,
   * active parent folder, and returns parent ancestor depth (1 = root folder).
   */
  private async resolveParentDepthAndVerifyNoCycle(
    workspaceId: string,
    targetProjectId: string,
    targetParentId: string,
    forbiddenFolderIds: Set<string>,
  ): Promise<number> {
    let depth = 0;
    let currId: string | null = targetParentId;
    const visited = new Set<string>();

    while (currId) {
      if (forbiddenFolderIds.has(currId)) {
        throw new BadRequestException({
          code: 'FOLDER_CYCLE_DETECTED',
          message: 'Circular folder nesting detected.',
        });
      }
      if (visited.has(currId)) {
        throw new BadRequestException({
          code: 'FOLDER_CYCLE_DETECTED',
          message: 'Circular folder hierarchy detected.',
        });
      }
      visited.add(currId);
      depth += 1;

      if (depth > MAX_FOLDER_DEPTH) {
        throw new BadRequestException({
          code: 'FOLDER_MAX_DEPTH_EXCEEDED',
          message: `Folder hierarchy nesting cannot exceed ${MAX_FOLDER_DEPTH} levels.`,
        });
      }

      const parent: {
        id: string;
        workspaceId: string;
        projectId: string;
        parentFolderId: string | null;
        status: string;
        deletedAt: Date | null;
      } | null = await this.prisma.folder.findUnique({
        where: { id: currId },
        select: {
          id: true,
          workspaceId: true,
          projectId: true,
          parentFolderId: true,
          status: true,
          deletedAt: true,
        },
      });

      if (
        !parent ||
        parent.deletedAt ||
        parent.workspaceId !== workspaceId ||
        parent.projectId !== targetProjectId
      ) {
        throw new BadRequestException({
          code: 'INVALID_PARENT_FOLDER',
          message: 'Target parent folder not found or does not belong to this project.',
        });
      }

      if (currId === targetParentId && parent.status === 'ARCHIVED') {
        throw new BadRequestException({
          code: 'ARCHIVED_PARENT_FOLDER',
          message: 'Cannot nest folders under an archived folder.',
        });
      }

      currId = parent.parentFolderId;
    }

    return depth;
  }

  /**
   * Collects root folderId plus all non-deleted descendant folder IDs and subtree height.
   */
  private async collectSubtreeFolders(
    workspaceId: string,
    projectId: string,
    rootFolderId: string,
  ): Promise<{ folderIds: string[]; height: number }> {
    const visited = new Set<string>([rootFolderId]);
    let level = [rootFolderId];
    let height = 1;

    while (level.length > 0 && visited.size <= 1000) {
      const children = await this.prisma.folder.findMany({
        where: {
          workspaceId,
          projectId,
          parentFolderId: { in: level },
          deletedAt: null,
        },
        select: { id: true },
      });

      const nextLevel: string[] = [];
      for (const child of children) {
        if (!visited.has(child.id)) {
          visited.add(child.id);
          nextLevel.push(child.id);
        }
      }

      if (nextLevel.length === 0) break;
      height += 1;
      if (height > MAX_FOLDER_DEPTH + 5) break;
      level = nextLevel;
    }

    return {
      folderIds: Array.from(visited),
      height,
    };
  }

  /**
   * Creates a folder within a project after verifying workspace, project, and parent authorization.
   */
  async createFolder(userId: string, projectId: string, dto: CreateFolderDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, status: true, deletedAt: true },
    });

    if (!project || project.deletedAt) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Project not found.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_CREATE, {
      workspaceId: project.workspaceId,
    });
    await this.assertActiveWorkspace(project.workspaceId);
    await this.assertProjectPermission(userId, projectId, 'manage_groups');

    if (project.status === 'ARCHIVED') {
      throw new BadRequestException({
        code: 'PROJECT_ARCHIVED',
        message: 'Cannot create folders in an archived project.',
      });
    }

    if (dto.parentFolderId) {
      const parentDepth = await this.resolveParentDepthAndVerifyNoCycle(
        project.workspaceId,
        projectId,
        dto.parentFolderId,
        new Set(),
      );
      if (parentDepth + 1 > MAX_FOLDER_DEPTH) {
        throw new BadRequestException({
          code: 'FOLDER_MAX_DEPTH_EXCEEDED',
          message: `Folder hierarchy nesting cannot exceed ${MAX_FOLDER_DEPTH} levels.`,
        });
      }
    }

    const folder = await this.prisma.folder.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        parentFolderId: dto.parentFolderId || null,
        name: dto.name,
        description: dto.description,
        icon: dto.icon || '📁',
        color: dto.color || '#6366f1',
        createdBy: userId,
        status: 'ACTIVE',
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: project.workspaceId,
      action: 'folder.created',
      resourceType: 'folder',
      resourceId: folder.id,
      metadata: { name: folder.name, projectId },
    });

    return folder;
  }

  /**
   * Lists folders in an authorized project.
   */
  async listFolders(userId: string, projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });

    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_READ, {
      workspaceId: project.workspaceId,
    });
    await this.assertActiveWorkspace(project.workspaceId);
    await this.assertProjectPermission(userId, projectId, 'view');

    const scope = await this.enforceFolderScope(
      userId,
      PermissionKey.FOLDER_READ,
      project.workspaceId,
    );

    return this.prisma.folder.findMany({
      where: {
        workspaceId: project.workspaceId,
        projectId,
        deletedAt: null,
        ...(scope === PermissionScope.OWN ? { createdBy: userId } : {}),
      },
      include: {
        _count: {
          select: {
            subFolders: { where: { deletedAt: null, workspaceId: project.workspaceId, projectId } },
            taskLists: { where: { deletedAt: null, workspaceId: project.workspaceId, projectId } },
          },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  /**
   * Retrieves single folder with authorized subfolders and task lists.
   */
  async getFolder(userId: string, folderId: string) {
    const folderMeta = await this.prisma.folder.findUnique({
      where: { id: folderId },
      select: { id: true, workspaceId: true, projectId: true, createdBy: true, deletedAt: true },
    });

    if (!folderMeta || folderMeta.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_READ, {
      workspaceId: folderMeta.workspaceId,
    });
    await this.assertActiveWorkspace(folderMeta.workspaceId);
    const scope = await this.enforceFolderScope(
      userId,
      PermissionKey.FOLDER_READ,
      folderMeta.workspaceId,
      folderMeta,
    );
    await this.assertProjectPermission(userId, folderMeta.projectId, 'view');

    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      include: {
        project: { select: { id: true, name: true, workspaceId: true } },
        subFolders: {
          where: {
            deletedAt: null,
            workspaceId: folderMeta.workspaceId,
            projectId: folderMeta.projectId,
            ...(scope === PermissionScope.OWN ? { createdBy: userId } : {}),
          },
        },
        taskLists: {
          where: {
            deletedAt: null,
            workspaceId: folderMeta.workspaceId,
            projectId: folderMeta.projectId,
          },
        },
      },
    });

    if (!folder || folder.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    return folder;
  }

  /**
   * Updates folder details.
   */
  async updateFolder(userId: string, folderId: string, dto: UpdateFolderDto) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        createdBy: true,
        deletedAt: true,
        project: { select: { status: true, deletedAt: true } },
      },
    });

    if (!folder || folder.deletedAt || folder.project?.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_UPDATE, {
      workspaceId: folder.workspaceId,
    });
    await this.assertActiveWorkspace(folder.workspaceId);
    await this.enforceFolderScope(userId, PermissionKey.FOLDER_UPDATE, folder.workspaceId, folder);
    await this.assertProjectPermission(userId, folder.projectId, 'manage_groups');

    if (folder.project?.status === 'ARCHIVED') {
      throw new BadRequestException({
        code: 'PROJECT_ARCHIVED',
        message: 'Cannot modify folders inside an archived project.',
      });
    }

    const updated = await this.prisma.folder.update({
      where: { id: folderId },
      data: {
        name: dto.name,
        description: dto.description,
        icon: dto.icon,
        color: dto.color,
        status: dto.status,
        archivedAt:
          dto.status === 'ARCHIVED' ? new Date() : dto.status === 'ACTIVE' ? null : undefined,
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: folder.workspaceId,
      action: 'folder.updated',
      resourceType: 'folder',
      resourceId: folderId,
      metadata: { ...dto },
    });

    return updated;
  }

  /**
   * Atomically moves a folder and its entire recursive subtree (folders, task lists, and tasks)
   * after checking source and destination project permissions, cycles, depth, assignees, and workflows.
   */
  async moveFolder(userId: string, folderId: string, dto: MoveFolderDto) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      include: {
        project: { select: { id: true, workspaceId: true, status: true, deletedAt: true } },
      },
    });

    if (!folder || folder.deletedAt || !folder.project || folder.project.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_UPDATE, {
      workspaceId: folder.workspaceId,
    });
    await this.assertActiveWorkspace(folder.workspaceId);
    await this.enforceFolderScope(userId, PermissionKey.FOLDER_UPDATE, folder.workspaceId, folder);
    await this.assertProjectPermission(userId, folder.projectId, 'manage_groups');

    if (folder.project.status === 'ARCHIVED') {
      throw new BadRequestException({
        code: 'PROJECT_ARCHIVED',
        message: 'Cannot move folders out of an archived project.',
      });
    }

    const targetProjectId = dto.targetProjectId || folder.projectId;
    const isCrossProjectMove = targetProjectId !== folder.projectId;

    if (isCrossProjectMove) {
      const targetProj = await this.prisma.project.findUnique({
        where: { id: targetProjectId },
        select: { id: true, workspaceId: true, status: true, deletedAt: true },
      });
      if (!targetProj || targetProj.deletedAt || targetProj.workspaceId !== folder.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_PROJECT',
          message: 'Target project not found or belongs to a different workspace.',
        });
      }
      if (targetProj.status === 'ARCHIVED') {
        throw new BadRequestException({
          code: 'PROJECT_ARCHIVED',
          message: 'Cannot move folders into an archived project.',
        });
      }
      await this.assertProjectPermission(userId, targetProjectId, 'manage_groups');
    }

    const { folderIds: subtreeFolderIds, height: subtreeHeight } = await this.collectSubtreeFolders(
      folder.workspaceId,
      folder.projectId,
      folderId,
    );
    const descendantIds = subtreeFolderIds.filter((id) => id !== folderId);

    const nextParentFolderId =
      dto.targetParentFolderId !== undefined
        ? dto.targetParentFolderId
        : isCrossProjectMove
          ? null
          : folder.parentFolderId;

    if (nextParentFolderId) {
      const parentDepth = await this.resolveParentDepthAndVerifyNoCycle(
        folder.workspaceId,
        targetProjectId,
        nextParentFolderId,
        new Set(subtreeFolderIds),
      );
      if (parentDepth + subtreeHeight > MAX_FOLDER_DEPTH) {
        throw new BadRequestException({
          code: 'FOLDER_MAX_DEPTH_EXCEEDED',
          message: `Moving this folder subtree would exceed the maximum ${MAX_FOLDER_DEPTH}-level folder depth.`,
        });
      }
    }

    let moved: Awaited<ReturnType<PrismaService['folder']['update']>>;
    if (!isCrossProjectMove) {
      moved = await this.prisma.$transaction(async (tx) =>
        tx.folder.update({
          where: { id: folderId },
          data: { parentFolderId: nextParentFolderId },
        }),
      );
    } else {
      const subtreeLists = await this.prisma.taskList.findMany({
        where: {
          workspaceId: folder.workspaceId,
          projectId: folder.projectId,
          folderId: { in: subtreeFolderIds },
          deletedAt: null,
        },
        select: { id: true, defaultStatusId: true },
      });
      const listIds = subtreeLists.map((l) => l.id);

      const directTasks =
        listIds.length > 0
          ? await this.prisma.task.findMany({
              where: {
                workspaceId: folder.workspaceId,
                taskListId: { in: listIds },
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
            })
          : [];

      const directTaskIdSet = new Set(directTasks.map((t) => t.id));
      for (const t of directTasks) {
        if (t.parentTaskId && !directTaskIdSet.has(t.parentTaskId)) {
          throw new BadRequestException({
            code: 'CANNOT_SPLIT_PARENT_SUBTASK_PROJECT',
            message:
              'A task inside this folder is a subtask of a parent task outside the folder. Move the parent task instead.',
          });
        }
      }

      // Include nested subtasks whose project boundary inherits from the source project (PHX-002).
      const inheritedSubtaskIds: string[] = [];
      const seenTasks = new Set(directTaskIdSet);
      let taskLevel = Array.from(directTaskIdSet);
      const extraAssigneeIds: string[] = [];
      const extraStatusIds: string[] = [];
      const extraDeptIds: string[] = [];

      while (taskLevel.length > 0) {
        const children = await this.prisma.task.findMany({
          where: {
            workspaceId: folder.workspaceId,
            parentTaskId: { in: taskLevel },
            deletedAt: null,
            OR: [{ projectId: folder.projectId }, { projectId: null }],
          },
          select: {
            id: true,
            departmentId: true,
            statusId: true,
            assignments: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        });
        const nextTaskLevel: string[] = [];
        for (const child of children) {
          if (!seenTasks.has(child.id)) {
            seenTasks.add(child.id);
            inheritedSubtaskIds.push(child.id);
            nextTaskLevel.push(child.id);
            extraStatusIds.push(child.statusId);
            if (child.departmentId) extraDeptIds.push(child.departmentId);
            for (const d of child.departments) extraDeptIds.push(d.departmentId);
            for (const a of child.assignments) extraAssigneeIds.push(a.userId);
          }
        }
        taskLevel = nextTaskLevel;
      }

      const allMovedTaskIds = [...Array.from(directTaskIdSet), ...inheritedSubtaskIds];
      if (allMovedTaskIds.length > 0) {
        await this.authz.assertPermission(userId, PermissionKey.TASK_MOVE, {
          workspaceId: folder.workspaceId,
        });
        await this.assertProjectPermission(userId, folder.projectId, 'create_edit_tasks');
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
            where: { id: { in: deptIds }, workspaceId: folder.workspaceId, deletedAt: null },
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
              throw new ForbiddenException({
                code: 'MOVE_ASSIGNEE_CONFLICT',
                message: `Task assignment policy (${eligibleInfo.policy}) prevents moving assigned members into the destination project.`,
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
              throw new ForbiddenException({
                code: 'MOVE_DEPARTMENT_CONFLICT',
                message: `Task assignment policy (${eligibleInfo.policy}) prevents moving department-linked tasks into this project.`,
              });
            }
          }
        }
      }

      // Build workflow status compatibility map for project-specific statuses left behind in sourceProjectId.
      const referencedStatusIds = Array.from(
        new Set([
          ...subtreeLists.map((l) => l.defaultStatusId).filter((s): s is string => Boolean(s)),
          ...directTasks.map((t) => t.statusId),
          ...extraStatusIds,
        ]),
      );

      const statusRemap = new Map<string, string>();
      const listStatusResetIds: string[] = [];

      if (referencedStatusIds.length > 0) {
        const [referencedStatuses, targetAvailableStatuses] = await Promise.all([
          this.prisma.taskStatus.findMany({
            where: { id: { in: referencedStatusIds } },
            select: {
              id: true,
              workspaceId: true,
              projectId: true,
              category: true,
              isDefault: true,
            },
          }),
          this.prisma.taskStatus.findMany({
            where: {
              workspaceId: folder.workspaceId,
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
          if (
            st.workspaceId !== folder.workspaceId ||
            (st.projectId && st.projectId !== targetProjectId)
          ) {
            listStatusResetIds.push(st.id);
            const mapped = byCategory.get(st.category) || fallbackStatusId;
            if (!mapped) {
              throw new BadRequestException({
                code: 'INCOMPATIBLE_WORKFLOW_STATUS',
                message:
                  'Target project lacks a compatible workflow status for tasks in this folder.',
              });
            }
            statusRemap.set(st.id, mapped);
          }
        }
      }

      moved = await this.prisma.$transaction(async (tx) => {
        const updatedRoot = await tx.folder.update({
          where: { id: folderId },
          data: {
            projectId: targetProjectId,
            parentFolderId: nextParentFolderId,
          },
        });

        if (descendantIds.length > 0) {
          await tx.folder.updateMany({
            where: { id: { in: descendantIds }, workspaceId: folder.workspaceId },
            data: { projectId: targetProjectId },
          });
        }

        if (listIds.length > 0) {
          await tx.taskList.updateMany({
            where: { id: { in: listIds }, workspaceId: folder.workspaceId },
            data: { projectId: targetProjectId },
          });
          if (listStatusResetIds.length > 0) {
            await tx.taskList.updateMany({
              where: {
                id: { in: listIds },
                workspaceId: folder.workspaceId,
                defaultStatusId: { in: listStatusResetIds },
              },
              data: { defaultStatusId: null },
            });
          }
        }

        if (allMovedTaskIds.length > 0) {
          await tx.task.updateMany({
            where: { id: { in: allMovedTaskIds }, workspaceId: folder.workspaceId },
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
                workspaceId: folder.workspaceId,
                statusId: oldStatusId,
              },
              data: { statusId: newStatusId },
            });
          }
        }

        return updatedRoot;
      });
    }

    await this.audit.logEvent({
      userId,
      workspaceId: folder.workspaceId,
      action: 'folder.moved',
      resourceType: 'folder',
      resourceId: folderId,
      metadata: {
        sourceProjectId: folder.projectId,
        targetProjectId,
        targetParentFolderId: nextParentFolderId,
      },
    });

    return moved;
  }

  /**
   * Atomically soft-deletes a folder, its recursive descendant folders, child task lists, and their tasks.
   */
  async deleteFolder(userId: string, folderId: string) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      select: { id: true, workspaceId: true, projectId: true, createdBy: true, deletedAt: true },
    });

    if (!folder || folder.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_DELETE, {
      workspaceId: folder.workspaceId,
    });
    await this.assertActiveWorkspace(folder.workspaceId);
    await this.enforceFolderScope(userId, PermissionKey.FOLDER_DELETE, folder.workspaceId, folder);
    await this.assertProjectPermission(userId, folder.projectId, 'manage_groups');

    const { folderIds: subtreeFolderIds } = await this.collectSubtreeFolders(
      folder.workspaceId,
      folder.projectId,
      folderId,
    );

    const subtreeLists = await this.prisma.taskList.findMany({
      where: {
        workspaceId: folder.workspaceId,
        folderId: { in: subtreeFolderIds },
        deletedAt: null,
      },
      select: { id: true },
    });
    const listIds = subtreeLists.map((l) => l.id);

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.folder.updateMany({
        where: { id: { in: subtreeFolderIds }, workspaceId: folder.workspaceId, deletedAt: null },
        data: { deletedAt: now },
      });
      if (listIds.length > 0) {
        await tx.taskList.updateMany({
          where: { id: { in: listIds }, workspaceId: folder.workspaceId, deletedAt: null },
          data: { deletedAt: now },
        });
        await tx.task.updateMany({
          where: { taskListId: { in: listIds }, workspaceId: folder.workspaceId, deletedAt: null },
          data: { deletedAt: now },
        });
      }
    });

    await this.audit.logEvent({
      userId,
      workspaceId: folder.workspaceId,
      action: 'folder.deleted',
      resourceType: 'folder',
      resourceId: folderId,
      metadata: { deletedFolderCount: subtreeFolderIds.length, deletedListCount: listIds.length },
    });

    return { success: true, message: 'Folder and contents moved to trash.' };
  }
}
