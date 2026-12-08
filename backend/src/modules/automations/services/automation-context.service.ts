import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { getZonedParts, normalizeTimeZone } from '../../../common/utils/timezone-date.util';
import { TriggerDef } from '../domain/catalog';
import { Vars } from '../domain/definition';

const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

/**
 * Builds rule variables from the database, never from event payloads: an event only says which record changed, so
 * conditions always see the record as it is now, inside the rule's own workspace.
 */
@Injectable()
export class AutomationContextService {
  constructor(private readonly prisma: PrismaService) {}

  async load(
    trig: TriggerDef,
    workspaceId: string,
    resourceId: string | null,
    now = new Date(),
  ): Promise<Vars | null> {
    const base: Vars = { 'time.now': now.toISOString() };
    if (trig.resourceType === 'task' && resourceId) return this.task(workspaceId, resourceId, base);
    if (trig.resourceType === 'idea' && resourceId) return this.idea(workspaceId, resourceId, base);
    if (trig.resourceType === 'approval' && resourceId)
      return this.approval(workspaceId, resourceId, base);
    if (trig.resourceType === 'none') {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { timezone: true },
      });
      const p = getZonedParts(now, normalizeTimeZone(ws?.timezone));
      const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() || 7;
      return {
        ...base,
        'time.weekday': WEEKDAYS[weekday - 1],
        'time.date': `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`,
      };
    }
    return null;
  }

  async task(workspaceId: string, taskId: string, base: Vars = {}): Promise<Vars | null> {
    const t = await this.prisma.task.findFirst({
      where: { id: taskId, workspaceId, deletedAt: null },
      select: {
        id: true,
        title: true,
        taskKey: true,
        priority: true,
        dueDate: true,
        startDate: true,
        departmentId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        status: { select: { name: true, category: true } },
        creator: { select: { displayName: true } },
        department: { select: { name: true, managerId: true } },
        project: { select: { name: true } },
        assignments: { select: { userId: true, user: { select: { displayName: true } } } },
      },
    });
    if (!t) return null;
    return {
      ...base,
      'task.id': t.id,
      'task.title': t.title,
      'task.key': t.taskKey,
      'task.priority': t.priority,
      'task.status': t.status?.name ?? null,
      'task.statusCategory': t.status?.category ?? null,
      'task.dueDate': t.dueDate ? t.dueDate.toISOString() : null,
      'task.startDate': t.startDate ? t.startDate.toISOString() : null,
      'task.assigneeIds': t.assignments.map((a) => a.userId),
      'task.assigneeNames': t.assignments.map((a) => a.user?.displayName || 'Someone').join(', '),
      'task.creatorId': t.createdBy,
      'task.creatorName': t.creator?.displayName || '',
      'task.departmentId': t.departmentId,
      'task.departmentName': t.department?.name || '',
      'task.departmentManagerId': t.department?.managerId || null,
      'task.projectId': t.projectId,
      'task.projectName': t.project?.name || '',
      'task.isSubtask': Boolean(t.parentTaskId),
      'task.url': `/tasks/${t.id}`,
    };
  }

  private async idea(workspaceId: string, ideaId: string, base: Vars): Promise<Vars | null> {
    const i = await this.prisma.workspaceIdea.findFirst({
      where: { id: ideaId, workspaceId, deletedAt: null },
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        category: true,
        authorId: true,
        departmentId: true,
        visibility: true,
        stage: { select: { name: true } },
        author: { select: { displayName: true } },
      },
    });
    // Private ideas are never visible to rules
    if (!i || i.visibility === 'PRIVATE') return null;
    return {
      ...base,
      'idea.id': i.id,
      'idea.title': i.title,
      'idea.status': i.status,
      'idea.stage': i.stage?.name || '',
      'idea.priority': i.priority,
      'idea.category': i.category,
      'idea.authorId': i.authorId,
      'idea.authorName': i.author?.displayName || '',
      'idea.departmentId': i.departmentId,
      'idea.url': `/ideas/${i.id}`,
    };
  }

  private async approval(workspaceId: string, requestId: string, base: Vars): Promise<Vars | null> {
    const a = await this.prisma.approvalRequest.findFirst({
      where: { id: requestId, workspaceId },
      select: {
        id: true,
        title: true,
        module: true,
        requestedById: true,
        taskId: true,
        requester: { select: { displayName: true } },
      },
    });
    if (!a) return null;
    return {
      ...base,
      'approval.id': a.id,
      'approval.title': a.title || '',
      'approval.module': a.module,
      'approval.requesterId': a.requestedById,
      'approval.requesterName': a.requester?.displayName || '',
      'approval.taskId': a.taskId,
      'approval.url': `/approvals/${a.id}`,
    };
  }
}
