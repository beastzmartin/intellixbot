import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { Checkpoint } from '../engine/definition';
import { ApprovalContextService, Db } from './approval-context.service';
import { ApprovalEngineService } from './approval-engine.service';
import { ApprovalRulesService, Selection } from './approval-rules.service';
import { ACTIVE_REQUEST, applying, conflict } from './approval-support';

const WHAT: Record<string, string> = {
  CREATION: 'The task',
  ASSIGNMENT: 'The assignment',
  START: 'Starting the task',
  STATUS: 'This status change',
  MILESTONE: 'Completing the milestone',
  REOPEN: 'Reopening the task',
};

/** Every way a task can move forward asks here first. */
@Injectable()
export class ApprovalGateService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => ApprovalContextService)) private readonly context: ApprovalContextService,
    @Inject(forwardRef(() => ApprovalRulesService)) private readonly rules: ApprovalRulesService,
    @Inject(forwardRef(() => ApprovalEngineService)) private readonly engine: ApprovalEngineService,
  ) {}

  private passes(id: string, checkpoint: Checkpoint) {
    const a = applying.getStore();
    return Boolean(a && (a.taskId === id || a.entityId === id) && a.checkpoint === checkpoint);
  }

  /**
   * Whether this task may be completed, and what is missing if not.
   * Read-only by default: an approval whose work drifted is reported as CHANGES_REQUESTED but only invalidated when
   * `persist` is set, which only the completion itself does. Showing readiness must never change approvals.
   */
  async completion(taskId: string, opts: { persist?: boolean; db?: Db } = {}) {
    // A transaction client sees the caller's uncommitted edits of the task
    const db = opts.db || this.prisma;
    const settings = await db.task.findUnique({ where: { id: taskId }, select: { workspaceId: true } });
    if (!settings) return { required: false, satisfied: true, status: 'NONE', request: null, ruleName: null, hold: null, method: null as string | null };
    const st = await this.context.settings(settings.workspaceId, db);
    const ctx = await this.context.load(taskId, db, st.materialFields);
    if (!ctx) return { required: false, satisfied: true, status: 'NONE', request: null, ruleName: null, hold: null, method: null as string | null };
    const s = await this.engine.completionState(ctx, db);
    if (opts.persist && s.changed.length && s.request) await this.engine.invalidate(s.request.id, s.changed, null);
    const status = s.changed.length ? 'CHANGES_REQUESTED' : s.request && !s.satisfied ? s.request.status : s.satisfied && s.required ? 'APPROVED' : 'NONE';
    return {
      required: s.required,
      satisfied: s.satisfied,
      status,
      request: s.request,
      ruleName: s.selection?.name || null,
      hold: (ctx.task.approvalHold as string | null) || null,
      method: s.selection?.definition?.method || null,
    };
  }

  private async active(where: { taskId?: string; entityId?: string }, checkpoint: Checkpoint, key: string) {
    return this.prisma.approvalRequest.findFirst({ where: { ...where, checkpoint, checkpointKey: key, status: { in: ACTIVE_REQUEST }, engineVersion: { gte: 2 } } });
  }

  private wait(request: { id: string }, checkpoint: Checkpoint, created: boolean): never {
    throw conflict(created ? 'APPROVAL_SUBMITTED' : 'APPROVAL_PENDING', created ? `${WHAT[checkpoint]} was sent for approval and happens once it is approved.` : `${WHAT[checkpoint]} is waiting for approval.`, {
      approvalRequestId: request.id,
      checkpoint,
      actionRequired: 'AWAIT_APPROVAL',
    });
  }

  /**
   * Holds a step until it is approved. Returns when the step may happen now; otherwise the request is created and the
   * caller is told that it was sent for approval.
   */
  async guard(userId: string, taskId: string, checkpoint: Checkpoint, key: string, change: unknown): Promise<void> {
    if (this.passes(taskId, checkpoint)) return;
    const pending = await this.active({ taskId }, checkpoint, key);
    if (pending) this.wait(pending, checkpoint, false);
    if (checkpoint === 'STATUS') {
      const otherActiveTransition = await this.prisma.approvalRequest.findFirst({
        where: { taskId, checkpoint: { in: ['START', 'STATUS', 'COMPLETION', 'REOPEN'] }, status: { in: ACTIVE_REQUEST }, engineVersion: { gte: 2 } },
      });
      if (otherActiveTransition) this.wait(otherActiveTransition, otherActiveTransition.checkpoint as Checkpoint, false);
    }
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { workspaceId: true, approvalHold: true } });
    if (!task) return;
    if (task.approvalHold && checkpoint !== 'ASSIGNMENT') {
      const hold = await this.prisma.approvalRequest.findFirst({ where: { taskId, checkpoint: 'CREATION', status: { in: ACTIVE_REQUEST } } });
      if (hold) this.wait(hold, 'CREATION', false);
      throw conflict('APPROVAL_PENDING', 'This task is on approval hold and cannot transition until released.', {
        checkpoint: 'CREATION',
        actionRequired: 'AWAIT_APPROVAL',
      });
    }
    const settings = await this.context.settings(task.workspaceId);
    if (!settings.enabled || !(await this.uses(task.workspaceId, checkpoint))) return;
    // An approval to start stays valid while the task is worked on
    if (checkpoint === 'START' && (await this.prisma.approvalRequest.findFirst({ where: { taskId, checkpoint, status: 'APPROVED', invalidatedAt: null } }))) return;
    const ctx = await this.context.load(taskId, this.prisma, settings.materialFields);
    if (!ctx) return;
    const selection = await this.rules.select(ctx, checkpoint, { key });
    if (!selection.definition) return;
    const request = await this.engine.submit(userId, { workspaceId: task.workspaceId, taskId, checkpoint, checkpointKey: key, pendingChange: change, selection });
    if (!request) return;
    if (request.status === 'APPROVED') {
      // Approved automatically: the engine has applied the change already, or lets this one through
      return;
    }
    this.wait(request, checkpoint, true);
  }

  /** Cheap answer to "could any rule care about this?". */
  private async uses(workspaceId: string, checkpoint: Checkpoint) {
    return (await this.prisma.approvalWorkflow.count({ where: { workspaceId, module: 'TASK', isActive: true, archivedAt: null, publishedVersion: { not: null }, triggerEvent: checkpoint } })) > 0;
  }

  /** Status changes: the START and STATUS checkpoints, and tasks held since their creation. */
  async status(userId: string, task: { id: string; workspaceId: string; statusId: string; status?: { category?: string } | null }, next: { id: string; category: string }) {
    if (task.statusId === next.id) return;
    const change = { type: 'STATUS', statusId: next.id };
    if ((next.category === 'ACTIVE' || next.category === 'DONE') && task.status?.category === 'NOT_STARTED') {
      await this.guard(userId, task.id, 'START', '', change);
    }
    if (next.category !== 'DONE') await this.guard(userId, task.id, 'STATUS', next.id, change);
    if (task.status?.category === 'DONE' && next.category !== 'DONE') await this.guard(userId, task.id, 'REOPEN', '', change);
  }

  /** Time may only be tracked on work that may begin. */
  async work(userId: string, taskId: string) {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { workspaceId: true, status: { select: { category: true } } } });
    if (t?.status.category !== 'NOT_STARTED') return;
    const active = await this.prisma.taskStatus.findFirst({ where: { workspaceId: t.workspaceId, category: 'ACTIVE' }, orderBy: { sortOrder: 'asc' } });
    if (active) await this.guard(userId, taskId, 'START', '', { type: 'STATUS', statusId: active.id });
  }

  async reopen(userId: string, taskId: string) {
    await this.guard(userId, taskId, 'REOPEN', '', { type: 'REOPEN' });
  }
  async reopened(taskId: string) {
    await this.engine.retire(taskId);
  }

  async assign(userId: string, taskId: string, userIds: string[]) {
    if (!userIds.length) return;
    await this.guard(userId, taskId, 'ASSIGNMENT', '', { type: 'ASSIGN', userIds });
  }

  /** A task that was just created. Returns the request when it is held. */
  async created(userId: string, taskId: string): Promise<{ id: string } | null> {
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { workspaceId: true, assignments: { select: { userId: true } } } });
    if (!t) return null;
    const settings = await this.context.settings(t.workspaceId);
    if (!settings.enabled) return null;
    const ctx = await this.context.load(taskId, this.prisma, settings.materialFields);
    if (!ctx) return null;
    let held: { id: string } | null = null;
    if (await this.uses(t.workspaceId, 'CREATION')) {
      const s = await this.rules.select(ctx, 'CREATION');
      if (s.definition) {
        await this.prisma.task.update({ where: { id: taskId }, data: { approvalHold: 'CREATION' } });
        const r = await this.engine.submit(userId, { workspaceId: t.workspaceId, taskId, checkpoint: 'CREATION', pendingChange: { type: 'RELEASE' }, selection: s });
        if (!r || r.status === 'APPROVED') {
          await this.prisma.task.update({ where: { id: taskId }, data: { approvalHold: null } });
        } else {
          held = r;
        }
      }
    }
    const others = t.assignments.map((a) => a.userId).filter((id) => id !== userId);
    if (others.length && (await this.uses(t.workspaceId, 'ASSIGNMENT'))) {
      const s = await this.rules.select(ctx, 'ASSIGNMENT');
      if (s.definition) {
        await this.prisma.$transaction([
          this.prisma.taskAssignment.deleteMany({ where: { taskId, userId: { in: others } } }),
          this.prisma.task.updateMany({ where: { id: taskId, primaryAssigneeId: { in: others } }, data: { primaryAssigneeId: null } }),
        ]);
        const r = await this.engine.submit(userId, { workspaceId: t.workspaceId, taskId, checkpoint: 'ASSIGNMENT', pendingChange: { type: 'ASSIGN', userIds: others }, selection: s });
        held = held || r;
      }
    }
    return held;
  }

  /** A task may not be created as completed when its completion needs approval. */
  async mayStartDone(taskId: string): Promise<boolean> {
    return (await this.completion(taskId)).satisfied;
  }

  async milestone(userId: string, m: { id: string; projectId: string; workspaceId: string; title: string }, status: string) {
    if (this.passes(m.id, 'MILESTONE')) return;
    const pending = await this.active({ entityId: m.id }, 'MILESTONE', m.id);
    if (pending) this.wait(pending, 'MILESTONE', false);
    const settings = await this.context.settings(m.workspaceId);
    if (!settings.enabled) return;
    const ctx = this.context.hypothetical(m.workspaceId, { creatorId: userId, assigneeIds: [userId], projectId: m.projectId, milestoneId: m.id, title: m.title });
    const selection: Selection = await this.rules.select(ctx, 'MILESTONE', { key: m.id });
    if (!selection.definition) return;
    const request = await this.engine.submit(userId, {
      workspaceId: m.workspaceId,
      checkpoint: 'MILESTONE',
      checkpointKey: m.id,
      entityType: 'MILESTONE',
      entityId: m.id,
      module: 'PROJECT',
      projectId: m.projectId,
      milestoneId: m.id,
      title: `Milestone: ${m.title}`,
      pendingChange: { type: 'MILESTONE', milestoneId: m.id, status },
      selection,
    });
    if (!request || request.status === 'APPROVED') return;
    this.wait(request, 'MILESTONE', true);
  }
}
