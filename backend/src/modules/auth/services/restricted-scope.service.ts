import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  RESTRICTED_MEMBER_TYPES,
  isClientMemberType,
  isRestrictedMemberType,
} from '../../people/member-types';

const ids = (raw: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

type RouteParams = Record<string, string | undefined>;

/**
 * Keeps guests, project collaborators and external clients inside what was selected for them on every
 * task-addressed route, whichever service handles it.
 */
@Injectable()
export class RestrictedScopeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Route parameters that name a task or something that belongs to one. */
  static readonly TASK_PARAMS = [
    'taskId',
    'checklistId',
    'itemId',
    'attachmentId',
    'commentId',
    'dependencyId',
    'entryId',
  ] as const;

  /** Resolves the tasks behind a route and refuses it when one lies outside a restricted account's scope. */
  async assertRoute(userId: string, params: RouteParams): Promise<void> {
    if (!RestrictedScopeService.TASK_PARAMS.some((k) => params[k])) return;
    if (!(await this.isRestrictedAnywhere(userId))) return;
    for (const taskId of await this.tasksOf(params)) await this.assertTask(userId, taskId);
  }

  /** Cheap exit for the common case: people who have never held a restricted membership. */
  private async isRestrictedAnywhere(userId: string): Promise<boolean> {
    if (typeof this.prisma.workspaceMembership?.findFirst !== 'function') return false;
    const row = await this.prisma.workspaceMembership
      .findFirst({
        where: { userId, memberType: { in: [...RESTRICTED_MEMBER_TYPES] } },
        select: { id: true },
      })
      .catch(() => null);
    return Boolean(row);
  }

  /**
   * Every task named by the route. A dependency names two. Some parameter names are shared with other modules
   * (project and idea comments, attendance entries); an id that is not a task record simply resolves to nothing.
   */
  private async tasksOf(params: RouteParams): Promise<string[]> {
    const p = this.prisma;
    const found = new Set<string>();
    const add = (...taskIds: Array<string | null | undefined>) =>
      taskIds.forEach((id) => id && found.add(id));
    add(params.taskId);
    if (params.checklistId) {
      add(
        (
          await p.checklist?.findUnique?.({
            where: { id: params.checklistId },
            select: { taskId: true },
          })
        )?.taskId,
      );
    }
    if (params.itemId) {
      const item = await p.checklistItem?.findUnique?.({
        where: { id: params.itemId },
        select: { checklist: { select: { taskId: true } } },
      });
      add(item?.checklist?.taskId);
    }
    if (params.attachmentId) {
      add(
        (
          await p.taskAttachment?.findUnique?.({
            where: { id: params.attachmentId },
            select: { taskId: true },
          })
        )?.taskId,
      );
    }
    if (params.commentId) {
      add(
        (
          await p.taskComment?.findUnique?.({
            where: { id: params.commentId },
            select: { taskId: true },
          })
        )?.taskId,
      );
    }
    if (params.entryId) {
      add(
        (
          await p.timeEntry?.findUnique?.({
            where: { id: params.entryId },
            select: { taskId: true },
          })
        )?.taskId,
      );
    }
    if (params.dependencyId) {
      const dep = await p.taskDependency?.findUnique?.({
        where: { id: params.dependencyId },
        select: { predecessorTaskId: true, successorTaskId: true },
      });
      add(dep?.predecessorTaskId, dep?.successorTaskId);
    }
    return [...found];
  }

  async assertTask(userId: string, taskId: string): Promise<void> {
    if (!(await this.isRestrictedAnywhere(userId))) return;
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        workspaceId: true,
        projectId: true,
        assignments: { where: { userId }, select: { id: true } },
      },
    });
    if (!task) return;
    const m = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId: task.workspaceId, userId } },
      select: {
        status: true,
        expiresAt: true,
        memberType: true,
        scopedProjectIds: true,
        scopedTaskIds: true,
        workspace: { select: { ownerId: true, deletedAt: true } },
      },
    });
    if (!m) return;
    if (m.workspace?.deletedAt) {
      throw new ForbiddenException({
        code: 'WORKSPACE_NOT_AVAILABLE',
        message: 'Workspace not found or no longer active.',
      });
    }
    const isOwner = m.workspace?.ownerId === userId;
    const expired = Boolean(m.expiresAt && m.expiresAt <= new Date());
    if (!isOwner && (m.status !== 'ACTIVE' || expired)) {
      if (expired && m.status === 'ACTIVE') {
        (this.prisma.workspaceMembership as any)
          ?.update?.({
            where: { workspaceId_userId: { workspaceId: task.workspaceId, userId } },
            data: { status: 'EXPIRED' },
          })
          ?.catch?.(() => null);
      }
      throw new ForbiddenException({
        code: 'MEMBERSHIP_INACTIVE',
        message: expired
          ? 'Your temporary access to this workspace has expired.'
          : 'Your workspace membership is not active.',
      });
    }
    if (!isRestrictedMemberType(m.memberType)) return;
    if (isClientMemberType(m.memberType)) {
      // These routes return the internal side of a task: comments, files, dependencies, time. A client uses the
      // shared deliverable through the client portal, which returns only what was made visible to them.
      throw new ForbiddenException({
        code: 'CLIENT_PORTAL_ONLY',
        message: 'Open shared work from the client portal.',
      });
    }
    if (task.assignments.length || ids(m.scopedTaskIds).includes(taskId)) return;
    if (task.projectId) {
      if (ids(m.scopedProjectIds).includes(task.projectId)) return;
      const direct = await this.prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId: task.projectId, userId } },
        select: { id: true },
      });
      if (direct) return;
    }
    throw new ForbiddenException({
      code: 'OUTSIDE_GRANTED_SCOPE',
      message: 'Your access does not include this task.',
    });
  }
}
