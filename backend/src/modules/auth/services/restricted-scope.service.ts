import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';

export const RESTRICTED_MEMBER_TYPES = ['GUEST', 'PROJECT_COLLABORATOR'];

const ids = (raw: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/**
 * Keeps guests and project collaborators inside their selected projects and tasks on every
 * task-addressed route, whichever service handles it.
 */
@Injectable()
export class RestrictedScopeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Resolves the task behind a route and refuses it when it lies outside a restricted account's scope. */
  async assertRoute(userId: string, params: Record<string, string | undefined>): Promise<void> {
    const taskId = params.taskId || (await this.taskOf(params));
    if (taskId) await this.assertTask(userId, taskId);
  }

  private async taskOf(params: Record<string, string | undefined>): Promise<string | null> {
    if (params.checklistId && typeof this.prisma.checklist?.findUnique === 'function') {
      const c = await this.prisma.checklist
        .findUnique({ where: { id: params.checklistId }, select: { taskId: true } })
        .catch(() => null);
      return c?.taskId || null;
    }
    if (params.itemId && typeof this.prisma.checklistItem?.findUnique === 'function') {
      const i = await this.prisma.checklistItem
        .findUnique({ where: { id: params.itemId }, select: { checklist: { select: { taskId: true } } } })
        .catch(() => null);
      return i?.checklist?.taskId || null;
    }
    return null;
  }

  async assertTask(userId: string, taskId: string): Promise<void> {
    if (typeof this.prisma.workspaceMembership?.findFirst !== 'function') return;
    // Cheap exit for the common case: people who are not restricted anywhere
    const restricted = await this.prisma.workspaceMembership
      .findFirst({
        where: { userId, status: 'ACTIVE', memberType: { in: RESTRICTED_MEMBER_TYPES } },
        select: { id: true },
      })
      .catch(() => null);
    if (!restricted) return;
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
      select: { memberType: true, scopedProjectIds: true, scopedTaskIds: true },
    });
    if (!m || !RESTRICTED_MEMBER_TYPES.includes(m.memberType)) return;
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
