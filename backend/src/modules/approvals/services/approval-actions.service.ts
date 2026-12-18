import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { ApprovalActionExecution, ApprovalRequest } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { CustomFieldsService } from '../../custom-fields/services/custom-fields.service';
import { OutboxService } from '../../events/services/outbox.service';
import { LabelsService } from '../../labels/services/labels.service';
import { ProjectCollaborationService } from '../../projects/services/project-collaboration.service';
import { TaskCompletionEngineService } from '../../tasks/services/task-completion-engine.service';
import { TasksService } from '../../tasks/services/tasks.service';
import { applying, conflict, json } from './approval-support';

const MAX_ATTEMPTS = 6;

/** Runs what an approval leads to. Every action is stored first and claimed before it runs, so nothing runs twice. */
@Injectable()
export class ApprovalActionsService {
  private readonly logger = new Logger(ApprovalActionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    @Inject(forwardRef(() => TasksService)) private readonly tasks: TasksService,
    @Inject(forwardRef(() => TaskCompletionEngineService)) private readonly completion: TaskCompletionEngineService,
    @Inject(forwardRef(() => LabelsService)) private readonly labels: LabelsService,
    @Inject(forwardRef(() => CustomFieldsService)) private readonly customFields: CustomFieldsService,
    @Inject(forwardRef(() => ProjectCollaborationService)) private readonly projects: ProjectCollaborationService,
  ) {}

  /** Runs the actions of a request in order. One failure holds back the ones behind it until it is retried. */
  async drain(requestId: string): Promise<void> {
    for (let i = 0; i < 60; i++) {
      const next = await this.prisma.approvalActionExecution.findFirst({ where: { requestId, status: { in: ['PENDING', 'RUNNING'] } }, orderBy: [{ actionKey: 'asc' }] });
      if (!next || next.status === 'RUNNING' || next.nextRunAt > new Date()) return;
      if (!(await this.runOne(next))) return;
    }
  }

  private async runOne(a: ApprovalActionExecution): Promise<boolean> {
    const claimed = await this.prisma.approvalActionExecution.updateMany({ where: { id: a.id, status: 'PENDING' }, data: { status: 'RUNNING', attempts: { increment: 1 }, nextRunAt: new Date(Date.now() + 5 * 60_000) } });
    if (!claimed.count) return false;
    const request = await this.prisma.approvalRequest.findUnique({ where: { id: a.requestId } });
    try {
      const result = request ? await this.execute(a, request) : { skipped: 'The request is gone.' };
      await this.prisma.approvalActionExecution.update({ where: { id: a.id }, data: { status: (result as any)?.skipped ? 'SKIPPED' : 'SUCCEEDED', result: json(result || {}), finishedAt: new Date(), lastError: null } });
      return true;
    } catch (e: any) {
      const attempts = a.attempts + 1;
      const message = e?.response?.message || e?.message || 'Action failed';
      // Missing proof, an open dependency and the like need people; they are retried when the task changes
      const failed = attempts >= MAX_ATTEMPTS;
      this.logger.warn(`${a.type} of request ${a.requestId} failed (${attempts}/${MAX_ATTEMPTS}): ${message}`);
      await this.prisma.approvalActionExecution.update({ where: { id: a.id }, data: { status: failed ? 'FAILED' : 'PENDING', lastError: String(message).slice(0, 500), nextRunAt: new Date(Date.now() + Math.min(3_600_000, 2 ** attempts * 10_000)), finishedAt: failed ? new Date() : null } });
      if (failed && request)
        await this.prisma.approvalAuditLog.create({ data: { workspaceId: request.workspaceId, requestId: request.id, action: 'ACTION_FAILED', actorId: a.actorId || request.requestedById, notes: `${a.type}: ${String(message).slice(0, 300)}` } });
      return failed;
    }
  }

  /** Actions whose worker died come back; due retries run. */
  async recover(limit = 25): Promise<number> {
    await this.prisma.approvalActionExecution.updateMany({ where: { status: 'RUNNING', nextRunAt: { lt: new Date() } }, data: { status: 'PENDING' } });
    const due = await this.prisma.approvalActionExecution.findMany({ where: { status: 'PENDING', nextRunAt: { lte: new Date() } }, distinct: ['requestId'], select: { requestId: true }, take: limit });
    for (const d of due) await this.drain(d.requestId);
    return due.length;
  }

  /** The completion of an approved task, after whatever held it back was resolved. */
  async retry(requestId: string) {
    await this.prisma.approvalActionExecution.updateMany({ where: { requestId, status: { in: ['FAILED', 'PENDING'] } }, data: { status: 'PENDING', nextRunAt: new Date(), attempts: 0 } });
    await this.drain(requestId);
  }

  private async execute(a: ApprovalActionExecution, request: ApprovalRequest): Promise<unknown> {
    const c: any = a.config || {};
    const actor = a.actorId || request.requestedById;
    const taskId = request.taskId;
    const run = <T>(fn: () => Promise<T>) => applying.run({ taskId: taskId || undefined, entityId: request.entityId || undefined, checkpoint: request.checkpoint, requestId: request.id }, fn);
    const task = taskId ? await this.prisma.task.findUnique({ where: { id: taskId }, include: { status: true } }) : null;
    if (a.type !== 'APPLY_CHANGE' || !['MILESTONE', 'HRMS_WORKFORCE'].includes(String(c.type || ''))) {
      if (!task || task.deletedAt) return { skipped: 'The task is gone.' };
      if (task.isArchived) return { skipped: 'The task is archived.' };
    }
    switch (a.type) {
      case 'COMPLETE_TASK': {
        if (task!.status.category === 'DONE') return { skipped: 'Already completed.' };
        const now = await this.prisma.approvalRequest.findUnique({ where: { id: request.id }, select: { status: true, invalidatedAt: true } });
        if (now?.status !== 'APPROVED' || now.invalidatedAt) return { skipped: 'The approval is no longer valid.' };
        await run(() => this.completion.completeTaskAuthoritatively(actor, taskId!, { skipPermissionCheck: true, targetDoneStatusId: c.statusId || undefined, source: 'APPROVAL_FINAL' }));
        await this.assertCompleted(taskId!, request.id);
        return { completed: true };
      }
      case 'APPLY_CHANGE':
        return run(() => this.apply(c, request, actor));
      case 'REOPEN_TASK':
        if (task!.status.category !== 'DONE') return { skipped: 'The task is open.' };
        await run(() => this.tasks.reopenTask(actor, taskId!));
        return { reopened: true };
      case 'CANCEL_TASK': {
        if (['DONE', 'CANCELLED'].includes(task!.status.category)) return { skipped: 'The task is closed.' };
        const s = await this.prisma.taskStatus.findFirst({ where: { workspaceId: request.workspaceId, category: 'CANCELLED' }, orderBy: { sortOrder: 'asc' } });
        if (!s) return { skipped: 'The workspace has no cancelled status.' };
        await this.setStatus(request, s, actor);
        return { statusId: s.id };
      }
      case 'UPDATE_STATUS': {
        const s = await this.prisma.taskStatus.findFirst({ where: { id: String(c.statusId), workspaceId: request.workspaceId } });
        if (!s) return { skipped: 'The status no longer exists.' };
        if (task!.statusId === s.id) return { skipped: 'Already in this status.' };
        // Completing has its own gates
        if (s.category === 'DONE') {
          await run(() => this.completion.completeTaskAuthoritatively(actor, taskId!, { skipPermissionCheck: true, targetDoneStatusId: s.id, source: 'APPROVAL_FINAL' }));
          await this.assertCompleted(taskId!, request.id);
          return { statusId: s.id };
        }
        if (task!.status.category === 'DONE') return { skipped: 'The task is completed.' };
        await this.setStatus(request, s, actor);
        return { statusId: s.id };
      }
      case 'ADD_COMMENT': {
        const content = this.fill(String(c.content || ''), request, task);
        const row = await this.prisma.taskComment.create({ data: { workspaceId: request.workspaceId, taskId: taskId!, authorId: actor, content } });
        return { commentId: row.id };
      }
      case 'ADD_TAG':
        await this.prisma.taskLabel.createMany({ data: [{ taskId: taskId!, labelId: String(c.labelId) }], skipDuplicates: true });
        return { labelId: c.labelId };
      case 'REMOVE_TAG':
        await this.prisma.taskLabel.deleteMany({ where: { taskId: taskId!, labelId: String(c.labelId) } });
        return { labelId: c.labelId };
      case 'UPDATE_FIELD':
        await this.customFields.setTaskFieldValue(actor, taskId!, String(c.customFieldId), { value: c.value == null ? '' : String(c.value) } as any);
        return { customFieldId: c.customFieldId };
      case 'CREATE_TASK': {
        const t = await this.tasks.createTask(actor, task!.taskListId!, {
          title: this.fill(String(c.title), request, task),
          description: c.description ? this.fill(String(c.description), request, task) : undefined,
          projectId: task!.projectId || undefined,
          assigneeIds: c.assigneeIds?.length ? c.assigneeIds : undefined,
          priority: c.priority || task!.priority,
          ...(c.dueInDays ? { dueDate: new Date(Date.now() + Number(c.dueInDays) * 86_400_000).toISOString() } : {}),
          idempotencyKey: `approval:${a.id}`,
        } as any);
        return { taskId: (t as any)?.id };
      }
      case 'ASSIGN_TASK': {
        // The next task: the first open blocking successor, or the next open task of the same parent
        const dep = await this.prisma.taskDependency.findFirst({
          where: {
            predecessorTaskId: taskId!,
            dependencyType: { notIn: ['RELATED_TO', 'RELATES_TO'] },
            successor: { deletedAt: null, status: { category: { notIn: ['DONE', 'CANCELLED'] } } },
          },
          orderBy: { createdAt: 'asc' },
        });
        const next = dep?.successorTaskId || (task!.parentTaskId ? (await this.prisma.task.findFirst({ where: { parentTaskId: task!.parentTaskId, id: { not: taskId! }, deletedAt: null, status: { category: 'NOT_STARTED' } }, orderBy: { sortOrder: 'asc' } }))?.id : null);
        if (!next) return { skipped: 'There is no next task.' };
        await this.tasks.assignUsers(actor, next, { userIds: [String(c.userId)] });
        return { taskId: next };
      }
      case 'ACTIVATE_DEPENDENTS': {
        const active = await this.prisma.taskStatus.findFirst({ where: { workspaceId: request.workspaceId, category: 'ACTIVE' }, orderBy: { sortOrder: 'asc' } });
        const deps = await this.prisma.taskDependency.findMany({
          where: {
            predecessorTaskId: taskId!,
            dependencyType: { notIn: ['RELATED_TO', 'RELATES_TO'] },
            successor: { deletedAt: null, status: { category: 'NOT_STARTED' } },
          },
          take: 50,
        });
        const started: string[] = [];
        const nowMs = Date.now();
        for (const d of deps) {
          const blockingPreds = await this.prisma.taskDependency.findMany({
            where: {
              successorTaskId: d.successorTaskId,
              dependencyType: { notIn: ['RELATED_TO', 'RELATES_TO'] },
              predecessor: { deletedAt: null },
            },
            include: { predecessor: { select: { completedAt: true, status: { select: { category: true } } } } },
          });
          const stillBlocked = blockingPreds.some((p) => {
            const cat = p.predecessor?.status?.category || 'NOT_STARTED';
            const dtype = (p.dependencyType || 'FINISH_TO_START').toUpperCase();
            if (dtype === 'START_TO_START' || dtype === 'START_TO_FINISH') {
              return cat === 'NOT_STARTED';
            }
            if (cat !== 'DONE' && cat !== 'CANCELLED') return true;
            if (cat === 'DONE' && p.lagMinutes > 0 && p.predecessor?.completedAt) {
              return nowMs < new Date(p.predecessor.completedAt).getTime() + p.lagMinutes * 60_000;
            }
            return false;
          });
          if (stillBlocked || !active) continue;
          try {
            await this.tasks.updateTask(actor, d.successorTaskId, { statusId: active.id } as any);
            started.push(d.successorTaskId);
          } catch (e: any) {
            // Starting it needs an approval of its own
            if (!['APPROVAL_SUBMITTED', 'APPROVAL_PENDING'].includes(e?.response?.code)) throw e;
          }
        }
        return { started };
      }
      case 'SEND_NOTIFICATION': {
        const to = new Set<string>(c.userIds || []);
        if (c.to === 'SUBMITTER' || !c.to) to.add(request.requestedById);
        if (c.to === 'PERFORMERS') request.performerIds.forEach((x) => to.add(x));
        if (c.to === 'CREATOR' && task) to.add(task.createdBy);
        if (c.to === 'APPROVERS' || c.reminder)
          for (const s of await this.prisma.approvalStageApprover.findMany({ where: { status: 'PENDING', stage: { requestId: request.id, status: 'ACTIVE' } }, select: { userId: true } })) to.add(s.userId);
        const members = await this.prisma.workspaceMembership.findMany({ where: { workspaceId: request.workspaceId, userId: { in: [...to] }, status: 'ACTIVE' }, select: { userId: true } });
        await this.outbox.recordEvent({ eventType: c.reminder ? 'approval.reminder' : 'approval.workflow.completed', workspaceId: request.workspaceId, actorId: null, resourceType: 'approval', resourceId: request.id, resourceVersion: 1, data: { approvalRequestId: request.id, taskId, taskTitle: task?.title, taskKey: task?.taskKey, title: request.title, message: c.message || '', approval_status: c.message || request.status, recipientUserIds: members.map((m) => m.userId), requestedById: request.requestedById } });
        return { sent: members.length };
      }
    }
    return { skipped: `Unknown action ${a.type}.` };
  }

  private fill(text: string, request: ApprovalRequest, task: any) {
    return text.replace(/\{\{(\w+)\}\}/g, (_, k) => ({ task_title: task?.title, task_key: task?.taskKey, attempt: String(request.submissionVersion), request: request.title })[k as string] ?? '');
  }

  /** An approved completion is recorded as done only when the task really is: anything else stays retryable. */
  private async assertCompleted(taskId: string, requestId: string) {
    // An automatic approval runs inside the completion that asked for it; that completion writes DONE on return
    if (this.completion.isCompletingInThisChain(taskId)) return;
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { completedAt: true, status: { select: { category: true } } } });
    if (t?.status?.category !== 'DONE' || !t.completedAt) {
      throw conflict('APPROVAL_EXECUTION_BLOCKED', `The approved completion of request ${requestId} did not complete the task.`);
    }
  }

  private async setStatus(request: ApprovalRequest, s: { id: string; name: string; category: string }, actor: string) {
    const t = await this.prisma.task.update({ where: { id: request.taskId! }, data: { statusId: s.id, completedAt: s.category === 'CANCELLED' ? new Date() : null, version: { increment: 1 } } });
    await this.prisma.taskActivity.create({ data: { workspaceId: request.workspaceId, taskId: t.id, actorId: actor, activityType: 'task.status.updated', changedField: 'statusId', newValue: s.name } });
    await this.outbox.recordEvent({ eventType: 'task.status.changed', workspaceId: request.workspaceId, actorId: actor, resourceType: 'task', resourceId: t.id, resourceVersion: t.version, data: { taskId: t.id, newStatusId: s.id, newStatusCategory: s.category, isCancelled: s.category === 'CANCELLED', source: 'APPROVAL' } });
    await this.outbox.recordEvent({ eventType: 'task.updated', workspaceId: request.workspaceId, actorId: actor, resourceType: 'task', resourceId: t.id, resourceVersion: t.version, data: { changedFields: ['statusId'], suppressNotification: true } });
  }

  /** The step that was held until its approval. */
  private async apply(c: any, request: ApprovalRequest, actor: string): Promise<unknown> {
    switch (c.type) {
      case 'STATUS':
        await this.tasks.updateTask(actor, request.taskId!, { statusId: c.statusId } as any);
        return { statusId: c.statusId };
      case 'ASSIGN':
        await this.tasks.assignUsers(actor, request.taskId!, { userIds: c.userIds });
        // Ownership that waited with the assignment, unless somebody else took the task over since
        if (c.ownerId && c.userIds.includes(c.ownerId)) await this.prisma.task.updateMany({ where: { id: request.taskId!, ownerId: request.requestedById }, data: { ownerId: c.ownerId } });
        return { userIds: c.userIds };
      case 'REOPEN':
        await this.tasks.reopenTask(actor, request.taskId!);
        return { reopened: true };
      case 'MILESTONE':
        if (!request.projectId) return { skipped: 'The milestone has no project.' };
        await this.projects.updateMilestone(actor, request.projectId, c.milestoneId, { status: c.status, forceCompleteWithPendingTasks: true } as any);
        await this.prisma.milestone.update({ where: { id: c.milestoneId }, data: { approvalStatus: 'APPROVED' } });
        return { milestoneId: c.milestoneId };
      case 'HRMS_WORKFORCE': {
        const approverActorId = request.resolvedById || actor;
        await this.outbox.recordEvent({
          eventType: 'hrms.approval.apply',
          workspaceId: request.workspaceId,
          actorId: approverActorId,
          resourceType: request.entityType || 'HRMS_WORKFORCE',
          resourceId: request.entityId || request.id,
          resourceVersion: request.lockVersion + 1,
          data: {
            approvalRequestId: request.id,
            entityType: request.entityType,
            entityId: request.entityId,
            actorId: approverActorId,
            decision: 'APPROVED',
            ...(c || {}),
          },
        });
        return { applied: true, entityType: request.entityType, entityId: request.entityId };
      }
      case 'RELEASE':
        return { released: true };
    }
    return { skipped: 'Nothing to apply.' };
  }
}
