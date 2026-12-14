import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { Checkpoint } from '../engine/definition';
import { ApprovalContextService, Db } from './approval-context.service';
import { ApprovalEngineService } from './approval-engine.service';
import { ApprovalRulesService, Selection } from './approval-rules.service';
import { ACTIVE_REQUEST, TX, Tx, applying, conflict, denied, limited } from './approval-support';

const WHAT: Record<string, string> = {
  CREATION: 'The task',
  ASSIGNMENT: 'The assignment',
  START: 'Starting the task',
  STATUS: 'This status change',
  MILESTONE: 'Completing the milestone',
  REOPEN: 'Reopening the task',
};

/** Tasks nest at most five levels deep. */
const MAX_DEPTH = 6;

/** What the approval rules decided about a task while it was being written. */
export interface CreationOutcome {
  /** The request that holds the task itself, or else the one that holds its assignments */
  held: { id: string; checkpoint: string } | null;
  /** The people on the task are told when it is released (or were told already), not by whoever created it */
  announced: boolean;
  /** Requests whose queued steps have to run once the task is committed */
  requestIds: string[];
}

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
      hold: await this.holdOf(taskId, db, ctx.task),
      method: s.selection?.definition?.method || null,
    };
  }

  private async active(where: { taskId?: string; entityId?: string }, checkpoint: Checkpoint, key: string) {
    return this.prisma.approvalRequest.findFirst({ where: { ...where, checkpoint, checkpointKey: key, status: { in: ACTIVE_REQUEST }, engineVersion: { gte: 2 } } });
  }

  /** The checkpoint a task, or the nearest task above it, still waits for. Work inside a held task is held too. */
  async holdOf(taskId: string, db: Db = this.prisma, known?: { approvalHold?: string | null; parentTaskId?: string | null }): Promise<string | null> {
    return (await this.heldBy(taskId, db, known))?.hold || null;
  }

  private async heldBy(taskId: string, db: Db, known?: { approvalHold?: string | null; parentTaskId?: string | null }) {
    let id: string | null | undefined = taskId;
    let row: { approvalHold?: string | null; parentTaskId?: string | null } | null | undefined = known;
    for (let i = 0; id && i < MAX_DEPTH; i++) {
      row = row || (await db.task.findUnique({ where: { id }, select: { approvalHold: true, parentTaskId: true } }));
      if (row?.approvalHold) return { taskId: id, hold: row.approvalHold };
      id = row?.parentTaskId;
      row = null;
    }
    return null;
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
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { workspaceId: true, approvalHold: true, parentTaskId: true } });
    if (!task) return;
    const held = checkpoint === 'ASSIGNMENT' ? null : await this.heldBy(taskId, this.prisma, task);
    if (held) {
      const hold = await this.prisma.approvalRequest.findFirst({ where: { taskId: held.taskId, checkpoint: 'CREATION', status: { in: ACTIVE_REQUEST } } });
      if (hold) this.wait(hold, 'CREATION', false);
      if (await this.holdAgain(userId, held.taskId)) return this.guard(userId, taskId, checkpoint, key, change);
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
    let request: { id: string; status: string } | null;
    try {
      request = await this.engine.submit(userId, { workspaceId: task.workspaceId, taskId, checkpoint, checkpointKey: key, pendingChange: change, selection });
    } catch (e: any) {
      // The same step was asked for twice at once: both callers wait for the one request there is
      const same = e?.response?.code === 'APPROVAL_ALREADY_PENDING' ? await this.active({ taskId }, checkpoint, key) : null;
      if (same) this.wait(same, checkpoint, false);
      throw e;
    }
    if (!request) return;
    if (request.status === 'APPROVED') {
      // Approved automatically: the engine has applied the change already, or lets this one through
      return;
    }
    this.wait(request, checkpoint, true);
  }

  /**
   * The request that held a new task was withdrawn or cancelled, which is no approval: moving the task asks again.
   * True when nothing holds it any more, because no rule asks for an approval now or one granted it on its own.
   * A rejected task stays where the rejection left it.
   */
  private async holdAgain(userId: string, taskId: string): Promise<boolean> {
    const last = await this.prisma.approvalRequest.findFirst({ where: { taskId, checkpoint: 'CREATION' }, orderBy: { requestedAt: 'desc' }, select: { status: true } });
    if (!last || !['WITHDRAWN', 'CANCELLED'].includes(last.status)) return false;
    const t = await this.prisma.task.findUnique({ where: { id: taskId }, select: { workspaceId: true } });
    const settings = await this.context.settings(t!.workspaceId);
    const ctx = settings.enabled ? await this.context.load(taskId, this.prisma, settings.materialFields) : null;
    const selection = ctx && (await this.rules.select(ctx, 'CREATION'));
    if (!selection?.definition) {
      await this.prisma.task.update({ where: { id: taskId }, data: { approvalHold: null } });
      return true;
    }
    const r = await this.engine.submit(userId, { workspaceId: t!.workspaceId, taskId, checkpoint: 'CREATION', pendingChange: { type: 'RELEASE' }, selection });
    if (r && r.status !== 'APPROVED') this.wait(r, 'CREATION', true);
    return Boolean(r);
  }

  /** Cheap answer to "could any rule care about this?". */
  private async uses(workspaceId: string, checkpoint: Checkpoint, db: Db = this.prisma) {
    return (await db.approvalWorkflow.count({ where: { workspaceId, module: 'TASK', isActive: true, archivedAt: null, publishedVersion: { not: null }, triggerEvent: checkpoint } })) > 0;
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

  /** Who asks for an approval when the work comes from outside: the person who answers for it, or else the workspace's owner. */
  async submitterFor(workspaceId: string, preferredUserId: string): Promise<string> {
    if (await this.engine.maySubmit(preferredUserId, workspaceId)) return preferredUserId;
    return (await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { ownerId: true } })).ownerId;
  }

  /**
   * Writes new work together with what holds it. `work` gets the transaction and must call `created` for every task
   * it writes; the steps that approvals queued run after the commit.
   */
  async write<T>(workspaceId: string, work: (tx: Tx) => Promise<T>, outcomes: (result: T) => CreationOutcome[]): Promise<T> {
    // Creates the workspace's settings when they are missing: two first tasks at once would otherwise collide inside it
    await this.context.settings(workspaceId);
    const governed = await this.prisma.approvalWorkflow.count({ where: { workspaceId, module: 'TASK', isActive: true, archivedAt: null, publishedVersion: { not: null } } });
    // Checking rules needs a second connection while this one is held, so only a few of those run at once
    const result = governed ? await limited(() => this.prisma.$transaction(work, TX)) : await this.prisma.$transaction(work, TX);
    for (const o of outcomes(result)) for (const id of o.requestIds) await this.engine.applyQueued(id);
    return result;
  }

  /**
   * Applies the rules for new work inside the transaction that writes it: a task that needs an approval is never
   * visible without its hold. Pass `tx` from `write`.
   *
   * A subtask of a held task needs no hold of its own: it is released together with that task.
   * `facts`: what is known about the task but written later, such as its checklists.
   */
  async created(
    userId: string,
    taskId: string,
    tx: Tx,
    o: { facts?: Record<string, unknown> } = {},
  ): Promise<CreationOutcome> {
    const out: CreationOutcome = { held: null, announced: false, requestIds: [] };
    await this.openAtBirth(taskId, tx);
    const t = await tx.task.findUnique({ where: { id: taskId }, select: { workspaceId: true, createdBy: true, ownerId: true, parentTaskId: true, assignments: { select: { userId: true } } } });
    if (!t) return out;
    const parentHeld = t.parentTaskId ? Boolean(await this.holdOf(t.parentTaskId, tx)) : false;
    out.announced = parentHeld;
    const settings = await this.context.settings(t.workspaceId, tx);
    if (!settings.enabled) return out;
    const creation = !parentHeld && (await this.uses(t.workspaceId, 'CREATION', tx));
    const others = t.assignments.map((a) => a.userId).filter((id) => id !== userId);
    const assignment = others.length > 0 && (await this.uses(t.workspaceId, 'ASSIGNMENT', tx));
    if (!creation && !assignment) return out;
    const loaded = await this.context.load(taskId, tx, settings.materialFields);
    if (!loaded) return out;
    const ctx = o.facts ? { ...loaded, facts: { ...loaded.facts, ...o.facts } as typeof loaded.facts } : loaded;
    // Both are chosen before either changes the task
    const forCreation = creation ? await this.rules.select(ctx, 'CREATION', { db: tx }) : null;
    const forAssignment = assignment ? await this.rules.select(ctx, 'ASSIGNMENT', { db: tx }) : null;

    if (forCreation?.definition) {
      await tx.task.update({ where: { id: taskId }, data: { approvalHold: 'CREATION' } });
      const r = await this.engine.submit(userId, { workspaceId: t.workspaceId, taskId, checkpoint: 'CREATION', pendingChange: { type: 'RELEASE' }, selection: forCreation }, tx);
      // A task whose rule matched is either released by its request or held by it
      if (!r) throw denied('APPROVAL_HOLD_FAILED', 'The approval of this task could not be created.');
      out.announced = true;
      out.requestIds.push(r.id);
      if (r.status !== 'APPROVED') out.held = { id: r.id, checkpoint: 'CREATION' };
    }
    if (forAssignment?.definition) {
      await tx.taskAssignment.deleteMany({ where: { taskId, userId: { in: others } } });
      // Being the owner would give the same people the task before their assignment is approved
      const ownerHeld = others.includes(t.ownerId) && t.ownerId !== t.createdBy;
      await tx.task.updateMany({ where: { id: taskId, primaryAssigneeId: { in: others } }, data: { primaryAssigneeId: null } });
      if (ownerHeld) await tx.task.update({ where: { id: taskId }, data: { ownerId: t.createdBy } });
      const r = await this.engine.submit(
        userId,
        { workspaceId: t.workspaceId, taskId, checkpoint: 'ASSIGNMENT', pendingChange: { type: 'ASSIGN', userIds: others, ...(ownerHeld ? { ownerId: t.ownerId } : {}) }, selection: forAssignment },
        tx,
      );
      if (!r) throw denied('APPROVAL_HOLD_FAILED', 'The approval of this assignment could not be created.');
      out.requestIds.push(r.id);
      out.held = out.held || (r.status === 'APPROVED' ? null : { id: r.id, checkpoint: 'ASSIGNMENT' });
    }
    return out;
  }

  /**
   * New work starts where its rules let it start. A status picked at creation skips no gate: a task is not born
   * completed while its completion still needs an approval, proof, a location or the client, and not born started
   * while starting it (or that status) needs an approval.
   */
  private async openAtBirth(taskId: string, tx: Tx): Promise<void> {
    const t = await tx.task.findUnique({
      where: { id: taskId },
      select: {
        workspaceId: true,
        statusId: true,
        requiresCompletionProof: true,
        completionEvidenceRules: true,
        requiresLocationVerification: true,
        requiresClientApproval: true,
        status: { select: { category: true } },
      },
    });
    const category = t?.status?.category;
    if (!t || !category || category === 'NOT_STARTED') return;
    const unproven = t.requiresCompletionProof || Boolean(t.completionEvidenceRules) || t.requiresLocationVerification || t.requiresClientApproval;
    const unfinished = category === 'DONE' && (unproven || !(await this.completion(taskId, { db: tx })).satisfied);
    if (!unfinished && !(await this.stepNeedsApproval(t.workspaceId, taskId, category, t.statusId, tx))) return;
    const started = unfinished && !(await this.stepNeedsApproval(t.workspaceId, taskId, 'ACTIVE', null, tx));
    const open = await tx.taskStatus.findFirst({
      where: { workspaceId: t.workspaceId, category: { in: started ? ['NOT_STARTED', 'ACTIVE'] : ['NOT_STARTED'] } },
      orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
    });
    if (open) await tx.task.update({ where: { id: taskId }, data: { statusId: open.id, completedAt: null, progress: 0 } });
  }

  /** Whether a START or STATUS rule stands before this status. */
  private async stepNeedsApproval(workspaceId: string, taskId: string, category: string, statusId: string | null, tx: Tx): Promise<boolean> {
    const settings = await this.context.settings(workspaceId, tx);
    if (!settings.enabled) return false;
    const starts = ['ACTIVE', 'DONE'].includes(category) && (await this.uses(workspaceId, 'START', tx));
    const status = Boolean(statusId) && category !== 'DONE' && (await this.uses(workspaceId, 'STATUS', tx));
    if (!starts && !status) return false;
    const ctx = await this.context.load(taskId, tx, settings.materialFields);
    if (!ctx) return false;
    if (starts && (await this.rules.select(ctx, 'START', { db: tx })).definition) return true;
    return status && Boolean((await this.rules.select(ctx, 'STATUS', { key: statusId!, db: tx })).definition);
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
