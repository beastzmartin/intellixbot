import { Inject, Injectable, Logger, OnModuleInit, forwardRef } from '@nestjs/common';
import { ApprovalRequest, ApprovalRequestStage, ApprovalStageApprover, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TaskCompletionEngineService } from '../../tasks/services/task-completion-engine.service';
import { addMinutes } from '../engine/business-time';
import { evaluate } from '../engine/conditions';
import { ACTION_NODES, ApproverRef, Checkpoint, Graph, GraphNode, Level, RuleDefinition, approvalSteps, compile, normalizeDefinition, portOf, reaches } from '../engine/definition';
import { BUILT_IN } from '../engine/templates';
import { levelOutcome } from '../engine/outcome';
import { ApprovalActionsService } from './approval-actions.service';
import { ApprovalContextService, TaskContext } from './approval-context.service';
import { ApprovalRulesService, legacyDefinition, Selection } from './approval-rules.service';
import { ACTIVE_REQUEST, LIVE_STAGE, OPEN, TX, Tx, audit, bad, conflict, denied, json, limited, lockRequest, notFound } from './approval-support';
import { ApproverResolverService } from './approver-resolver.service';
import { lockSignOff, refreshSignOff } from '../../clients/services/client-signoff.helper';

export interface SubmitInput {
  workspaceId: string;
  taskId?: string | null;
  checkpoint?: Checkpoint;
  checkpointKey?: string;
  pendingChange?: unknown;
  selection?: Selection;
  workflowId?: string;
  title?: string;
  module?: string;
  entityType?: string;
  entityId?: string | null;
  projectId?: string | null;
  departmentId?: string | null;
  milestoneId?: string | null;
  priority?: string;
  remarks?: string | null;
  evidenceUrls?: string[];
  attachments?: unknown[];
  idempotencyKey?: string;
  skipReadiness?: boolean;
}
export interface DecideInput {
  decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'REQUEST_PROOF';
  comment?: string | null;
  stageId?: string;
  submissionVersion?: number;
  checklist?: string[];
  attachments?: unknown[];
  idempotencyKey?: string;
  bulk?: boolean;
}
type Stage = ApprovalRequestStage & { approvers: ApprovalStageApprover[] };
interface Run {
  tx: Tx;
  request: ApprovalRequest;
  def: RuleDefinition;
  graph: Graph;
  ctx: TaskContext;
  settings: any;
  calendar: any;
  fields: Map<string, any>;
  actorId: string;
  carry: Map<string, Stage>;
  hops: number;
  ended: 'APPROVED' | 'REJECTED' | null;
  changes: string | null;
}

@Injectable()
export class ApprovalEngineService implements OnModuleInit {
  private readonly logger = new Logger(ApprovalEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly outbox: OutboxService,
    @Inject(forwardRef(() => ApprovalContextService)) private readonly context: ApprovalContextService,
    @Inject(forwardRef(() => ApproverResolverService)) private readonly resolver: ApproverResolverService,
    @Inject(forwardRef(() => ApprovalRulesService)) private readonly rules: ApprovalRulesService,
    @Inject(forwardRef(() => ApprovalActionsService)) private readonly actions: ApprovalActionsService,
    @Inject(forwardRef(() => TaskCompletionEngineService)) private readonly completion: TaskCompletionEngineService,
  ) {}

  onModuleInit() {
    // Work that changes after it was submitted loses its approvals
    for (const type of ['task.updated', 'task.checklist.updated'])
      this.outbox.subscribe(type, async (e) => {
        const id = (e.data as any)?.taskId || (e.resourceType === 'task' ? e.resourceId : null);
        if (id) await this.taskChanged(id, e.actorId || null).catch((x) => this.logger.warn(`Revision check failed for ${id}: ${x.message}`));
      });
    this.outbox.subscribe('client.approval.decided', async (e) => {
      const id = (e.data as any)?.approvalId;
      if (id) await this.clientDecided(id).catch((x) => this.logger.warn(`Client decision ${id} failed: ${x.message}`));
    });
  }

  // ---------------------------------------------------------------- helpers

  /**
   * Engine transactions hold a connection while permission checks need another one. Only a few run at once, so they can
   * never use up the pool and wait for each other.
   */
  private transact<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return limited(() => this.prisma.$transaction(fn, TX));
  }

  private async run(tx: Tx, request: ApprovalRequest, actorId: string): Promise<Run> {
    const settings = await this.context.settings(request.workspaceId, tx);
    const def = normalizeDefinition(request.definition);
    const ctx =
      (request.taskId ? await this.context.load(request.taskId, tx, settings.materialFields, request.submissionVersion) : null) ||
      this.context.hypothetical(request.workspaceId, {
        creatorId: request.requestedById,
        projectId: request.projectId,
        departmentIds: request.departmentId ? [request.departmentId] : [],
        assigneeIds: [request.requestedById],
        title: request.title || '',
        facts: { priority: request.priority, attempt: request.submissionVersion },
      });
    // A milestone belongs to a project; its request carries the project
    if (!ctx.projectId && request.projectId) ctx.projectId = request.projectId;
    return {
      tx,
      request,
      def,
      graph: compile(def),
      ctx,
      settings,
      calendar: await this.context.calendar(request.workspaceId, tx),
      fields: await this.context.fields(request.workspaceId, false, tx),
      actorId,
      carry: new Map(),
      hops: 0,
      ended: null,
      changes: null,
    };
  }

  private async stages(tx: Tx, request: { id: string; submissionVersion: number }): Promise<Stage[]> {
    return tx.approvalRequestStage.findMany({ where: { requestId: request.id, submissionVersion: request.submissionVersion }, include: { approvers: true }, orderBy: { sequence: 'asc' } });
  }

  async notify(tx: Tx | null, request: ApprovalRequest, eventType: string, recipients: string[], actorId: string | null, data: Record<string, unknown> = {}) {
    const muted: string[] = (request.definition as any)?.mutedEvents || [];
    const ids = [...new Set(recipients)].filter(Boolean);
    const task = request.taskId ? await (tx || this.prisma).task.findUnique({ where: { id: request.taskId }, select: { taskKey: true, title: true } }) : null;
    const people = await (tx || this.prisma).user.findMany({ where: { id: { in: [request.requestedById, actorId || ''].filter(Boolean) } }, select: { id: true, displayName: true } });
    const name = (id: string | null) => people.find((p) => p.id === id)?.displayName || '';
    await this.outbox.recordEvent(
      {
        eventType,
        workspaceId: request.workspaceId,
        actorId,
        resourceType: 'approval',
        resourceId: request.id,
        resourceVersion: request.submissionVersion,
        data: {
          approvalRequestId: request.id,
          title: request.title,
          module: request.module,
          entityType: request.entityType,
          entityId: request.entityId,
          taskId: request.taskId,
          taskKey: task?.taskKey || '',
          taskTitle: task?.title || request.title,
          projectId: request.projectId,
          departmentId: request.departmentId,
          requestedById: request.requestedById,
          requester_name: name(request.requestedById),
          approver_name: name(actorId),
          approval_status: request.status,
          submissionVersion: request.submissionVersion,
          submission_attempt: request.submissionVersion,
          checkpoint: request.checkpoint,
          recipientUserIds: ids,
          ...data,
          ...(muted.includes(eventType) ? { __engineDispatched: true } : {}),
        },
      },
      tx || undefined,
    );
  }

  private setTask(tx: Tx, request: ApprovalRequest, data: Prisma.TaskUncheckedUpdateInput) {
    return request.taskId ? tx.task.update({ where: { id: request.taskId }, data }) : null;
  }

  private activity(tx: Tx, request: ApprovalRequest, actorId: string, activityType: string, newValue: string) {
    return request.taskId ? tx.taskActivity.create({ data: { workspaceId: request.workspaceId, taskId: request.taskId, actorId, activityType, newValue } }) : null;
  }

  levelOf(stage: ApprovalRequestStage): Level {
    return (stage.config || {}) as unknown as Level;
  }

  private independentFor(level: Level, def: RuleDefinition, settings: any) {
    // An exception needs both the workspace setting and the rule or level, and never applies to independent levels
    const allowed = settings.allowSelfApproval && (def.allowSelf || level.allowSelf) && !level.independent;
    return settings.independentReview || level.independent ? !allowed : !settings.allowSelfApproval;
  }

  // ---------------------------------------------------------------- submission

  /** What still has to be done before this rule accepts the work. */
  requirementIssues(def: RuleDefinition, ctx: TaskContext, remarks?: string | null): Array<{ code: string; message: string }> {
    const r = def.requirements || {};
    const t = ctx.task;
    const out: Array<{ code: string; message: string }> = [];
    if (!t) return out;
    const items = t.checklists.flatMap((c: any) => c.items);
    if (r.checklist && items.some((i: any) => i.isRequired !== false && !i.isCompleted)) out.push({ code: 'CHECKLIST_INCOMPLETE', message: 'Complete the required checklist items.' });
    for (const id of r.customFieldIds || []) {
      const v = t.customValues.find((x: any) => x.customFieldId === id);
      if (!v || v.value === '' || v.value === '[]') out.push({ code: 'CUSTOM_FIELD_REQUIRED', message: 'Fill in the required custom fields.' });
    }
    if (r.attachments && t.attachments.length < r.attachments) out.push({ code: 'ATTACHMENTS_REQUIRED', message: `Attach at least ${r.attachments} file${r.attachments > 1 ? 's' : ''}.` });
    if (r.remarks && !remarks?.trim()) out.push({ code: 'REMARKS_REQUIRED', message: 'Write completion remarks.' });
    if (r.proof && !ctx.facts.hasProof) out.push({ code: 'PROOF_REQUIRED', message: 'Submit completion proof.' });
    if (r.timeLogs && !ctx.facts.timeLogs) out.push({ code: 'TIME_LOG_REQUIRED', message: 'Log the time you worked.' });
    return out.filter((x, i) => out.findIndex((y) => y.code === x.code) === i);
  }

  async openSubtasks(taskId: string) {
    return this.prisma.task.count({ where: { parentTaskId: taskId, deletedAt: null, isArchived: false, status: { category: { notIn: ['DONE', 'CANCELLED'] } } } });
  }

  private async assertReady(userId: string, def: RuleDefinition, ctx: TaskContext, remarks?: string | null) {
    const issues = this.requirementIssues(def, ctx, remarks);
    if (def.requirements.subtasks && ctx.taskId && (await this.openSubtasks(ctx.taskId))) issues.push({ code: 'SUBTASKS_OPEN', message: 'Complete the subtasks.' });
    const readiness = await this.completion.evaluateCompletionReadiness(userId, ctx.taskId!, { bypassWholeTaskApprovalCheck: true });
    const blockers = readiness.blockers.filter((b) => b.category !== 'APPROVAL' && b.category !== 'CLIENT_APPROVAL');
    const permission = blockers.find((b) => b.category === 'PERMISSIONS');
    if (permission) throw denied(permission.code, permission.message);
    if (blockers.length || issues.length)
      throw bad('SUBMISSION_NOT_READY', [...blockers.map((b) => b.message), ...issues.map((i) => i.message)][0], {
        actionRequired: 'BLOCKED',
        blockers: [...blockers, ...issues.map((i) => ({ code: i.code, category: 'APPROVAL_REQUIREMENT', title: i.message, message: i.message, nextAction: 'FIX' }))],
      });
  }

  /**
   * Creates the request and activates its first steps. `null` when no rule asks for an approval.
   * `outer`: the transaction that also writes the held work, so neither exists without the other. Its caller runs
   * `applyQueued` after the commit.
   */
  async submit(userId: string, input: SubmitInput, outer?: Tx): Promise<ApprovalRequest | null> {
    const { workspaceId } = input;
    const db = outer || this.prisma;
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_SUBMIT, { workspaceId });
    if (input.idempotencyKey) {
      const same = await db.approvalRequest.findUnique({ where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: input.idempotencyKey } } });
      if (same) return same;
    }
    const settings = await this.context.settings(workspaceId, db);
    if (!settings.enabled) throw bad('APPROVALS_DISABLED', 'Approvals are turned off in this workspace.');
    const checkpoint: Checkpoint = input.checkpoint || 'COMPLETION';
    const ctx = input.taskId ? await this.context.load(input.taskId, db, settings.materialFields) : null;
    if (input.taskId && (!ctx || ctx.workspaceId !== workspaceId)) throw notFound('TASK_NOT_FOUND', 'Task not found.');
    if (ctx?.task.isArchived) throw bad('TASK_ARCHIVED', 'Archived tasks cannot be submitted.');
    if (checkpoint === 'COMPLETION' && ctx?.statusCategory === 'DONE') throw bad('TASK_ALREADY_DONE', 'The task is already completed.');
    const where = ctx ||
      this.context.hypothetical(workspaceId, {
        creatorId: userId,
        assigneeIds: [userId],
        projectId: input.projectId || null,
        milestoneId: input.milestoneId || null,
        departmentIds: input.departmentId ? [input.departmentId] : [],
        title: input.title || '',
        facts: { priority: input.priority || 'MEDIUM' },
      });

    const selection =
      input.selection ||
      (await this.rules.select(where, checkpoint, {
        key: input.checkpointKey,
        workflowId: input.workflowId,
        explicit: !ctx || Boolean(ctx.task.requiresApproval) || Boolean(input.workflowId),
        db,
      }));
    if (!selection.definition) {
      await this.rules.logExecution(workspaceId, selection, { taskId: input.taskId, actorId: userId, checkpoint }, db);
      return null;
    }
    const def = selection.definition;
    if (checkpoint === 'COMPLETION' && ctx) {
      const approved = await this.prisma.approvalRequest.findFirst({ where: { taskId: ctx.taskId!, checkpoint, status: 'APPROVED', invalidatedAt: null, engineVersion: { gte: 2 } }, orderBy: { resolvedAt: 'desc' } });
      if (approved && !(await this.drift(approved)).length) {
        // Approved already; only the completion was held back
        await this.actions.retry(approved.id);
        return this.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approved.id } });
      }
    }
    if (checkpoint === 'COMPLETION' && ctx && !input.skipReadiness) await this.assertReady(userId, def, ctx, input.remarks);

    const performers = [...new Set([userId, ...(checkpoint === 'COMPLETION' ? where.assigneeIds : [])])];
    try {
      const write = async (tx: Tx) => {
        const created = await tx.approvalRequest.create({
          data: {
            workspaceId,
            title: input.title || this.titleFor(checkpoint, ctx),
            module: input.module || (ctx ? 'TASK' : input.entityType || 'GENERAL'),
            entityType: input.entityType || (ctx ? 'TASK' : 'GENERAL'),
            entityId: input.entityId || input.taskId || null,
            taskId: input.taskId || null,
            projectId: ctx?.projectId || input.projectId || null,
            departmentId: ctx?.departmentIds[0] || input.departmentId || null,
            workflowId: selection.workflowId,
            workflowVersion: selection.version || 1,
            workflowVersionId: selection.versionId,
            definition: json(def),
            engineVersion: 2,
            checkpoint,
            checkpointKey: input.checkpointKey || '',
            pendingChange: input.pendingChange === undefined ? Prisma.DbNull : json(input.pendingChange),
            performerIds: performers,
            requestedById: userId,
            priority: ctx?.task.priority || input.priority || 'MEDIUM',
            status: 'PENDING',
            totalStages: Math.max(1, approvalSteps(compile(def)).length),
            snapshotHash: checkpoint === 'COMPLETION' ? ctx?.hash || null : null,
            notes: input.remarks || null,
            evidenceUrls: input.evidenceUrls?.length ? JSON.stringify(input.evidenceUrls) : null,
            workCompletedAt: checkpoint === 'COMPLETION' ? new Date() : null,
            idempotencyKey: input.idempotencyKey || null,
          },
        });
        await this.addSubmission(tx, created, userId, where, input);
        if (created.taskId) {
          if (checkpoint === 'COMPLETION')
            await this.setTask(tx, created, {
              requiresApproval: true,
              approvalStatus: 'SUBMITTED',
              workCompletedAt: new Date(),
              ...(def.statuses.submitted ? { statusId: def.statuses.submitted } : {}),
              version: { increment: 1 },
            });
          await this.activity(tx, created, userId, 'approval.requested', `Submitted for approval: ${created.title}`);
        }
        await this.rules.logExecution(workspaceId, selection, { taskId: input.taskId, actorId: userId, checkpoint, requestId: created.id }, tx);
        await audit(tx, {
          workspaceId,
          requestId: created.id,
          action: 'REQUEST_CREATED',
          actorId: userId,
          toState: 'PENDING',
          notes: `Submitted under "${selection.name}"`,
          metadata: { rule: selection.name, workflowId: selection.workflowId, version: selection.version, outcome: selection.outcome, checkpoint },
        });
        return this.begin(tx, created, userId);
      };
      if (outer) {
        const held = await write(outer);
        return outer.approvalRequest.findUniqueOrThrow({ where: { id: held.id } });
      }
      const request = await this.transact(write);
      await this.actions.drain(request.id);
      return this.prisma.approvalRequest.findUniqueOrThrow({ where: { id: request.id } });
    } catch (e: any) {
      // A failed statement ends the caller's transaction: nothing can be looked up in it any more
      if (e?.code === 'P2002' && !outer) {
        const live = await this.prisma.approvalRequest.findFirst({
          where: { ...(input.taskId ? { taskId: input.taskId } : { entityType: input.entityType, entityId: input.entityId }), checkpoint, status: { in: ACTIVE_REQUEST }, engineVersion: { gte: 2 } },
        });
        throw conflict('APPROVAL_ALREADY_PENDING', 'This is already waiting for approval.', { approvalRequestId: live?.id });
      }
      throw e;
    }
  }

  maySubmit(userId: string, workspaceId: string): Promise<boolean> {
    return this.authz.can(userId, PermissionKey.APPROVAL_SUBMIT, { workspaceId });
  }

  /** Runs what a request decided inside somebody else's transaction has queued. Call it after that commit. */
  async applyQueued(requestId: string): Promise<void> {
    await this.actions.drain(requestId);
  }

  private titleFor(checkpoint: Checkpoint, ctx: TaskContext | null) {
    const what: Record<Checkpoint, string> = {
      COMPLETION: 'Completion',
      CREATION: 'New task',
      ASSIGNMENT: 'Assignment',
      START: 'Start of work',
      STATUS: 'Status change',
      MILESTONE: 'Milestone',
      REOPEN: 'Reopening',
    };
    return ctx ? `${what[checkpoint]}: ${ctx.taskKey} ${ctx.title}` : `${what[checkpoint]} approval`;
  }

  private async addSubmission(tx: Tx, request: ApprovalRequest, userId: string, ctx: TaskContext, d: { remarks?: string | null; evidenceUrls?: string[]; attachments?: unknown[] }, resubmission = false) {
    await tx.approvalSubmission.create({
      data: {
        requestId: request.id,
        version: request.submissionVersion,
        submittedById: userId,
        description: d.remarks || (resubmission ? 'Submitted again.' : 'Submitted for approval.'),
        notes: d.remarks || null,
        evidenceUrls: d.evidenceUrls?.length ? JSON.stringify(d.evidenceUrls) : null,
        attachments: d.attachments?.length ? JSON.stringify(d.attachments) : null,
        snapshot: json({ data: ctx.snapshot, parts: ctx.parts, facts: ctx.facts }),
        snapshotHash: ctx.hash || null,
        resubmission,
      },
    });
  }

  private async begin(tx: Tx, request: ApprovalRequest, actorId: string, carry?: Map<string, Stage>): Promise<ApprovalRequest> {
    const run = await this.run(tx, request, actorId);
    if (carry) run.carry = carry;
    const start = run.graph.nodes.find((n) => n.type === 'START');
    if (!start) throw bad('WORKFLOW_BROKEN', 'The workflow has no start.');
    await this.follow(run, start.id, 'next');
    return this.settle(run);
  }

  // ---------------------------------------------------------------- walking the graph

  private async follow(run: Run, fromId: string, port: string): Promise<boolean> {
    const from = run.graph.nodes.find((n) => n.id === fromId);
    const edges = run.graph.edges.filter((e) => e.from === fromId && portOf(e, from) === port);
    for (const e of edges) {
      if (run.changes || run.ended === 'REJECTED') break;
      await this.enter(run, e.to);
    }
    return edges.length > 0;
  }

  private async enter(run: Run, nodeId: string): Promise<void> {
    if (++run.hops > 400) throw bad('WORKFLOW_TOO_LONG', 'The workflow does not come to an end.');
    const n = run.graph.nodes.find((x) => x.id === nodeId);
    if (!n) throw bad('WORKFLOW_BROKEN', 'A step of the workflow is missing.');
    const next = () => this.follow(run, n.id, 'next');
    switch (n.type) {
      case 'START':
      case 'TRIGGER':
        await next();
        return;
      case 'CONDITION': {
        const r = evaluate(n.config?.conditions, run.ctx.facts, run.fields);
        await this.follow(run, n.id, r.passed ? 'yes' : 'no');
        return;
      }
      case 'BRANCH': {
        const b = (n.config?.branches || []).find((x: any) => evaluate(x.conditions, run.ctx.facts, run.fields).passed);
        await this.follow(run, n.id, b ? String(b.id) : 'else');
        return;
      }
      case 'APPROVAL':
      case 'PARALLEL_APPROVAL':
        await this.activate(run, n);
        return;
      case 'MERGE':
        await this.createStage(run, n, { status: 'WAITING', nodeType: 'MERGE' });
        return;
      case 'WAIT': {
        const at = addMinutes(new Date(), Number(n.config?.minutes) || 1, n.config?.businessHours ? run.calendar : null);
        await this.createStage(run, n, { status: 'WAITING', nodeType: 'WAIT', nextActionAt: at, dueAt: at });
        return;
      }
      case 'REQUEST_CHANGES':
        run.changes = n.config?.message || 'The workflow asks for changes.';
        return;
      case 'END':
        run.ended = n.config?.outcome === 'REJECTED' ? 'REJECTED' : run.ended || 'APPROVED';
        return;
      case 'REASSIGN':
        await this.reassignNode(run, n);
        await next();
        return;
      case 'ESCALATION': {
        const live = (await this.stages(run.tx, run.request)).find((s) => s.status === 'ACTIVE');
        const r = await this.resolver.resolve(n.config?.approvers || [], undefined, run.ctx, { performerIds: [], independent: false, db: run.tx });
        await run.tx.approvalRequest.update({ where: { id: run.request.id }, data: { escalatedAt: new Date() } });
        await this.notify(run.tx, run.request, 'approval.escalated', r.approvers.map((a) => a.userId), null, { level_name: live?.name || n.name || '', overdue_duration: '' });
        await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'ESCALATED', actorId: run.actorId, notes: `Escalated to ${r.approvers.map((a) => a.name).join(', ') || 'nobody'}` });
        await next();
        return;
      }
      default:
        if (ACTION_NODES.includes(n.type)) {
          // Completing waits for the final approval; everything else runs after this step commits
          if (n.type === 'COMPLETE_TASK') await next();
          else {
            await this.queue(run.tx, run.request, `node:${n.id}`, n.type === 'NOTIFY' || n.type === 'REMINDER' ? 'SEND_NOTIFICATION' : n.type, { ...(n.config || {}), reminder: n.type === 'REMINDER' }, run.actorId);
            await next();
          }
        }
    }
  }

  private async createStage(run: Run, n: GraphNode, data: Partial<Prisma.ApprovalRequestStageUncheckedCreateInput> & { status: string; nodeType: string }): Promise<Stage | null> {
    const there = await run.tx.approvalRequestStage.findUnique({
      where: { requestId_submissionVersion_nodeId: { requestId: run.request.id, submissionVersion: run.request.submissionVersion, nodeId: n.id } },
      include: { approvers: true },
    });
    if (there) return null; // Reached over another path already
    const last = await run.tx.approvalRequestStage.aggregate({ where: { requestId: run.request.id }, _max: { sequence: true } });
    return run.tx.approvalRequestStage.create({
      data: {
        workspaceId: run.request.workspaceId,
        requestId: run.request.id,
        submissionVersion: run.request.submissionVersion,
        sequence: (last._max.sequence || 0) + 1,
        nodeId: n.id,
        name: n.name || n.config?.name || n.type,
        config: json(n.config || {}),
        ...data,
      } as Prisma.ApprovalRequestStageUncheckedCreateInput,
      include: { approvers: true },
    });
  }

  private async activate(run: Run, n: GraphNode) {
    const level: Level = { ...(n.config || {}), id: n.id, name: n.name || n.config?.name || 'Approval' };
    const levelNumber = n.config?.levelNumber || approvalSteps(run.graph).findIndex((x) => x.id === n.id) + 1;
    const base = { nodeType: 'APPROVAL', levelNumber, mode: level.mode || 'ANY_ONE', minApprovals: level.minApprovals || null };
    if (level.entryConditions) {
      const r = evaluate(level.entryConditions, run.ctx.facts, run.fields);
      if (!r.passed) {
        const s = await this.createStage(run, n, { ...base, status: 'SKIPPED', completedAt: new Date(), resolution: json({ skipped: 'The entry conditions do not apply.', trace: r.trace }) });
        if (s) await this.follow(run, n.id, 'approved');
        return;
      }
    }
    const kept = run.carry.get(n.id);
    if (kept) {
      const s = await this.createStage(run, n, { ...base, status: 'APPROVED', carriedOver: true, completedAt: kept.completedAt, resolution: json({ carriedFrom: kept.submissionVersion }) });
      if (s) {
        await run.tx.approvalStageApprover.createMany({
          data: kept.approvers.map((a) => ({ workspaceId: a.workspaceId, stageId: s.id, userId: a.userId, originalUserId: a.originalUserId, source: a.source, reason: a.reason, status: a.status === 'PENDING' ? 'CLOSED' : a.status, respondedAt: a.respondedAt })),
        });
        await this.follow(run, n.id, 'approved');
      }
      return;
    }
    if (level.autoApprove && level.mandatory === false) {
      const r = evaluate(level.autoApprove, run.ctx.facts, run.fields);
      if (r.passed && r.trace.length) {
        const s = await this.createStage(run, n, { ...base, status: 'APPROVED', completedAt: new Date(), resolution: json({ automatic: true, trace: r.trace }) });
        if (s) {
          await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'LEVEL_AUTO_APPROVED', actorId: run.actorId, stageIndex: s.sequence, notes: `"${s.name}" approved automatically` });
          await this.follow(run, n.id, 'approved');
        }
        return;
      }
    }

    const earlier = (await this.stages(run.tx, run.request)).filter((s) => s.nodeType === 'APPROVAL' && s.status === 'APPROVED').flatMap((s) => s.approvers.filter((a) => a.status === 'APPROVED').map((a) => a.userId));
    const exclude = level.independent || run.settings.samePersonPolicy === 'EXCLUDE_LATER' ? earlier : [];
    const r = await this.resolver.resolve(level.approvers || [], level.fallback, run.ctx, {
      performerIds: run.request.performerIds,
      independent: this.independentFor(level, run.def, run.settings),
      excludeIds: exclude,
      allowDelegation: run.settings.allowDelegation && level.allowDelegation !== false,
      checkpoint: run.request.checkpoint,
      allowExternal: run.settings.allowExternalClient,
      db: run.tx,
    });
    const people = base.mode === 'SINGLE' ? r.approvers.slice(0, 1) : r.approvers.slice(0, 50);
    const tooFew = base.mode === 'MIN_COUNT' && people.length > 0 && people.length < (level.minApprovals || 1);
    const blocked = r.blockedReason || (tooFew ? `The level needs ${level.minApprovals} approvals, but only ${people.length} reviewer${people.length === 1 ? ' is' : 's are'} eligible.` : null);
    const now = new Date();
    const dueAt = level.deadlineMinutes ? addMinutes(now, level.deadlineMinutes, level.businessHours ? run.calendar : null) : null;
    const stage = await this.createStage(run, n, {
      ...base,
      status: blocked ? 'BLOCKED' : 'ACTIVE',
      activatedAt: now,
      dueAt,
      blockedReason: blocked,
      config: json(level),
      resolution: json({ approvers: people, excluded: r.excluded, steps: r.steps, fallbackUsed: r.fallbackUsed }),
    });
    if (!stage) return;
    for (const p of people) await this.seat(run, stage.id, p);
    if (run.settings.allowSelfApproval && people.some((p) => run.request.performerIds.includes(p.userId)))
      await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'SELF_APPROVAL_EXCEPTION', actorId: run.actorId, stageIndex: stage.sequence, notes: `"${stage.name}" may be decided by somebody who did the work, as configured.` });
    const next = this.nextActionAt(stage, level, run.calendar, new Set());
    if (next) await run.tx.approvalRequestStage.update({ where: { id: stage.id }, data: { nextActionAt: next } });
    if (blocked) return this.block(run, stage, blocked);

    await audit(run.tx, {
      workspaceId: run.request.workspaceId,
      requestId: run.request.id,
      action: 'LEVEL_ACTIVATED',
      actorId: run.actorId,
      stageIndex: stage.sequence,
      notes: `"${stage.name}" waits for ${people.map((p) => p.name).join(', ')}`,
      metadata: { approvers: people, fallbackUsed: r.fallbackUsed, excluded: r.excluded, dueAt },
    });
    await this.notify(run.tx, run.request, levelNumber <= 1 && run.request.submissionVersion === 1 ? 'approval.requested' : 'approval.level_activated', people.filter((p) => !p.isExternal).map((p) => p.userId), run.actorId, {
      level_name: stage.name,
      due_at: dueAt?.toISOString().slice(0, 16).replace('T', ' ') || '',
    });

    // Somebody who approved an earlier level counts here when the workspace says so
    if (run.settings.samePersonPolicy === 'COUNT_ONCE' && !level.independent) {
      const again = people.filter((p) => earlier.includes(p.userId));
      if (again.length) {
        await run.tx.approvalStageApprover.updateMany({ where: { stageId: stage.id, userId: { in: again.map((p) => p.userId) } }, data: { status: 'APPROVED', respondedAt: now, reason: 'Already approved an earlier level' } });
        await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'EARLIER_APPROVAL_COUNTED', actorId: run.actorId, stageIndex: stage.sequence, notes: again.map((p) => p.name).join(', ') });
        await this.evaluateStage(run, stage.id);
      }
    }
  }

  private async seat(run: Run, stageId: string, p: { userId: string; source: string; reason: string; originalUserId?: string; delegationId?: string; isExternal?: boolean; clientId?: string }) {
    const old = await run.tx.approvalStageApprover.findUnique({ where: { stageId_userId: { stageId, userId: p.userId } } });
    if (old && ['PENDING', 'APPROVED', 'REJECTED'].includes(old.status)) return false;
    const data = { status: 'PENDING', source: p.source, reason: p.reason, originalUserId: p.originalUserId || null, delegationId: p.delegationId || null, isExternal: p.isExternal || false, assignedAt: new Date(), respondedAt: null };
    if (old) await run.tx.approvalStageApprover.update({ where: { id: old.id }, data });
    else await run.tx.approvalStageApprover.create({ data: { workspaceId: run.request.workspaceId, stageId, userId: p.userId, ...data } });
    if (p.isExternal && run.request.projectId) {
      const entityType = run.request.entityType || (run.request.taskId ? 'TASK' : 'GENERAL');
      const entityId = run.request.taskId || run.request.entityId || run.request.id;
      // PHX-022: the client signs off the task's current completion cycle
      const of =
        entityType === 'TASK' && run.request.taskId
          ? await run.tx.task.findUnique({
              where: { id: run.request.taskId },
              select: { completionCycle: true },
            })
          : null;
      await run.tx.clientApproval.create({
        data: {
          completionCycle: of ? (of.completionCycle ?? 1) : null,
          workspaceId: run.request.workspaceId,
          projectId: run.request.projectId,
          clientId: p.clientId || null,
          entityType,
          entityId,
          title: run.request.title || 'Approval',
          description: run.request.notes,
          requestedById: run.request.requestedById,
          submissionCount: run.request.submissionVersion,
          approvalStageId: stageId,
        },
      });
    }
    return true;
  }

  private async block(run: Run, stage: { id: string; sequence: number; name: string }, reason: string) {
    await run.tx.approvalRequest.update({ where: { id: run.request.id }, data: { blockedAt: new Date(), blockedReason: reason } });
    run.request.blockedAt = new Date();
    await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'BLOCKED', actorId: run.actorId, stageIndex: stage.sequence, notes: `"${stage.name}": ${reason}` });
    await this.notify(run.tx, run.request, 'approval.blocked', await this.resolver.administrators(run.request.workspaceId, run.tx), null, { level_name: stage.name, reason });
  }

  /** After a seat changed: is the level decided? */
  private async evaluateStage(run: Run, stageId: string) {
    const stage = await run.tx.approvalRequestStage.findUniqueOrThrow({ where: { id: stageId }, include: { approvers: true } });
    if (stage.status !== 'ACTIVE') return;
    const level = this.levelOf(stage);
    const outcome = levelOutcome((stage.mode || 'ANY_ONE') as any, stage.approvers, { minApprovals: stage.minApprovals, rejectionPolicy: level.rejectionPolicy });
    if (outcome === 'OPEN') return;
    await this.closeStage(run, stage, outcome);
    if (outcome === 'APPROVED') {
      await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'LEVEL_APPROVED', actorId: run.actorId, stageIndex: stage.sequence, notes: `"${stage.name}" approved` });
      await this.follow(run, stage.nodeId, 'approved');
      return;
    }
    await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'LEVEL_REJECTED', actorId: run.actorId, stageIndex: stage.sequence, notes: `"${stage.name}" rejected` });
    if (await this.follow(run, stage.nodeId, 'rejected')) return;
    if (level.onReject === 'CHANGES') run.changes = 'Rejected: changes are needed.';
    else run.ended = 'REJECTED';
  }

  private async closeStage(run: Run, stage: { id: string }, status: string) {
    await run.tx.approvalRequestStage.update({ where: { id: stage.id }, data: { status, completedAt: new Date(), nextActionAt: null } });
    await run.tx.approvalStageApprover.updateMany({ where: { stageId: stage.id, status: 'PENDING' }, data: { status: 'CLOSED' } });
    const pendingClientSignOffs =
      typeof (run.tx.clientApproval as any)?.findMany === 'function'
        ? await run.tx.clientApproval.findMany({
            where: { approvalStageId: stage.id, status: 'AWAITING_CLIENT_APPROVAL' },
            select: { projectId: true, entityType: true, entityId: true },
          })
        : [];
    const signOffTargets = Array.from(
      new Map(
        pendingClientSignOffs
          .filter((c) => c.projectId && (c.entityType === 'TASK' || c.entityType === 'MILESTONE'))
          .map((c) => [
            `${c.projectId}:${c.entityType}:${c.entityId}`,
            { projectId: c.projectId!, entityType: c.entityType, entityId: c.entityId },
          ]),
      ).values(),
    ).sort((a, b) =>
      `${a.projectId}:${a.entityType}:${a.entityId}`.localeCompare(`${b.projectId}:${b.entityType}:${b.entityId}`),
    );
    if (typeof (run.tx as any).$executeRaw === 'function') {
      for (const target of signOffTargets) {
        await lockSignOff(run.tx, target);
      }
    }
    await run.tx.clientApproval.updateMany({ where: { approvalStageId: stage.id, status: 'AWAITING_CLIENT_APPROVAL' }, data: { status: 'NOT_REQUESTED' } });
    for (const target of signOffTargets) {
      await refreshSignOff(run.tx, target);
    }
  }

  private async closeLive(run: Run, status: string) {
    for (const s of await this.stages(run.tx, run.request)) if (LIVE_STAGE.includes(s.status)) await this.closeStage(run, s, s.nodeType === 'APPROVAL' ? status : 'CANCELLED');
  }

  /** Lets merges through, finishes the request when nothing is left, and stores where it stands. */
  private async settle(run: Run): Promise<ApprovalRequest> {
    const { tx, request } = run;
    if (run.changes) return this.finishChanges(run, run.changes, 'CHANGES');
    if (run.ended === 'REJECTED') return this.finishRejected(run);
    for (let i = 0; i < 100; i++) {
      const live = (await this.stages(tx, request)).filter((s) => LIVE_STAGE.includes(s.status));
      const merge = live.find((m) => m.nodeType === 'MERGE' && !live.some((o) => o.id !== m.id && reaches(run.graph, o.nodeId, m.nodeId)));
      if (!merge) break;
      await this.closeStage(run, merge, 'DONE');
      await this.follow(run, merge.nodeId, 'next');
      if (run.changes) return this.finishChanges(run, run.changes, 'CHANGES');
      if ((run.ended as string) === 'REJECTED') return this.finishRejected(run);
    }
    const all = await this.stages(tx, request);
    const live = all.filter((s) => LIVE_STAGE.includes(s.status));
    if (!live.length) {
      const reviewed = all.some((s) => s.nodeType === 'APPROVAL' && s.status === 'APPROVED');
      if (run.def.method === 'APPROVAL' && !reviewed) {
        // Nothing applied, so nobody looked at it: people decide, not the absence of people
        await this.block(run, { id: '', sequence: 0, name: 'Workflow' }, 'No approval level applies to this task.');
        return tx.approvalRequest.update({ where: { id: request.id }, data: { status: 'IN_REVIEW', lockVersion: { increment: 1 } } });
      }
      return this.finishApproved(run);
    }
    const steps = approvalSteps(run.graph);
    const current = live.filter((s) => s.nodeType === 'APPROVAL');
    const blocked = live.find((s) => s.status === 'BLOCKED');
    const due = current.map((s) => s.dueAt).filter(Boolean).sort((a, b) => a!.getTime() - b!.getTime())[0] || null;
    const number = Math.max(1, ...current.map((s) => s.levelNumber || 1));
    const decided = all.some((s) => ['APPROVED', 'REJECTED'].includes(s.status)) || (await tx.approvalDecision.count({ where: { requestId: request.id, submissionVersion: request.submissionVersion } })) > 0;
    const status = decided ? 'IN_REVIEW' : 'PENDING';
    if (request.taskId && request.checkpoint === 'COMPLETION' && decided) await this.setTask(tx, request, { approvalStatus: 'IN_REVIEW' });
    return tx.approvalRequest.update({
      where: { id: request.id },
      data: {
        status,
        currentStage: number,
        totalStages: Math.max(1, steps.length),
        dueAt: due,
        isOverdue: Boolean(due && due < new Date()),
        blockedAt: blocked ? request.blockedAt || new Date() : null,
        blockedReason: blocked?.blockedReason || null,
        startedAt: request.startedAt || new Date(),
        resolvedAt: null,
        resolvedById: null,
        lockVersion: { increment: 1 },
      },
    });
  }

  private async queue(tx: Tx, request: ApprovalRequest, key: string, type: string, config: unknown, actorId: string) {
    await tx.approvalActionExecution.createMany({
      data: [{ workspaceId: request.workspaceId, requestId: request.id, actionKey: `v${request.submissionVersion}:${key}`, type, config: json(config), actorId }],
      skipDuplicates: true,
    });
  }

  private async finishApproved(run: Run): Promise<ApprovalRequest> {
    const { tx, request, def } = run;
    const now = new Date();
    await this.closeLive(run, 'CANCELLED');
    if (request.taskId && request.checkpoint === 'COMPLETION') {
      await this.setTask(tx, request, { approvalStatus: 'APPROVED', approvedAt: now, version: { increment: 1 }, ...(def.statuses.approved && !def.completeOnApprove ? { statusId: def.statuses.approved } : {}) });
      if (def.completeOnApprove) await this.queue(tx, request, '000:complete', 'COMPLETE_TASK', { statusId: def.statuses.approved || null }, run.actorId);
    }
    if (request.checkpoint === 'CREATION' && request.taskId) await this.release(tx, request, run.actorId);
    if (request.pendingChange) {
      const pendingType = (request.pendingChange as Record<string, unknown> | null)?.type;
      const applyActorId = pendingType === 'HRMS_WORKFORCE' ? run.actorId : request.requestedById;
      await this.queue(
        tx,
        request,
        '001:apply',
        'APPLY_CHANGE',
        request.pendingChange,
        applyActorId,
      );
    }
    let i = 10;
    for (const a of def.actions.approved) await this.queue(tx, request, `${String(i++).padStart(3, '0')}:approved`, a.type, a.config || {}, run.actorId);
    for (const n of run.graph.nodes.filter((x) => x.type === 'COMPLETE_TASK')) await this.queue(tx, request, `${String(i++).padStart(3, '0')}:${n.id}`, 'COMPLETE_TASK', n.config || {}, run.actorId);
    const updated = await tx.approvalRequest.update({
      where: { id: request.id },
      data: { status: 'APPROVED', resolvedAt: now, resolvedById: run.actorId, finalizedAt: now, startedAt: request.startedAt || now, dueAt: request.dueAt, blockedAt: null, blockedReason: null, currentStage: request.totalStages, lockVersion: { increment: 1 } },
    });
    await audit(tx, { workspaceId: request.workspaceId, requestId: request.id, action: 'FINAL_APPROVAL', actorId: run.actorId, fromState: request.status, toState: 'APPROVED' });
    await this.activity(tx, request, run.actorId, 'approval.approved', 'Approved.');
    await this.notify(tx, updated, 'approval.approved', [request.requestedById, ...request.performerIds], run.actorId, { status: 'APPROVED', decision: 'APPROVE' });
    await this.notify(tx, updated, 'approval.workflow.completed', [request.requestedById], run.actorId, { approval_status: 'Approved' });
    return updated;
  }

  /**
   * The task may begin now. Its people, and those of the subtasks created with it, hear about their work here and
   * not while it was held. Written with the decision, so it happens exactly once.
   */
  private async release(tx: Tx, request: ApprovalRequest, actorId: string) {
    const task = await this.setTask(tx, request, { approvalHold: null });
    if (!task) return;
    const subtree = await tx.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE tree AS (
        SELECT id, approval_hold FROM tasks WHERE id = ${task.id}
        UNION ALL
        SELECT c.id, c.approval_hold FROM tasks c JOIN tree p ON c.parent_task_id = p.id
        WHERE c.deleted_at IS NULL AND c.approval_hold IS NULL
      ) SELECT id FROM tree`;
    const assigned = await tx.taskAssignment.findMany({
      where: { taskId: { in: subtree.map((t) => t.id) } },
      select: { userId: true, assignedBy: true, task: { select: { id: true, taskKey: true, title: true, version: true } } },
      orderBy: { assignedAt: 'asc' },
    });
    for (const a of assigned)
      await this.outbox.recordEvent(
        {
          eventType: 'task.assignee.added',
          workspaceId: request.workspaceId,
          actorId: a.assignedBy || actorId,
          resourceType: 'task',
          resourceId: a.task.id,
          resourceVersion: a.task.version,
          data: { assignedUserId: a.userId, taskId: a.task.id, taskKey: a.task.taskKey, taskTitle: a.task.title, releasedByApprovalId: request.id },
        },
        tx,
      );
  }

  private async finishRejected(run: Run): Promise<ApprovalRequest> {
    const { tx, request, def } = run;
    const now = new Date();
    await this.closeLive(run, 'CANCELLED');
    const reason = (await tx.approvalDecision.findFirst({ where: { requestId: request.id, submissionVersion: request.submissionVersion, decision: 'REJECT' }, orderBy: { decidedAt: 'desc' } }))?.rejectionReason || null;
    const updated = await tx.approvalRequest.update({
      where: { id: request.id },
      data: { status: 'REJECTED', resolvedAt: now, resolvedById: run.actorId, finalizedAt: now, rejectionReason: reason, blockedAt: null, blockedReason: null, lockVersion: { increment: 1 } },
    });
    if (request.taskId && request.checkpoint === 'COMPLETION') await this.setTask(tx, request, { approvalStatus: 'REJECTED', version: { increment: 1 } });
    if (def.rejection.mode === 'CANCEL_TASK' && request.taskId) await this.queue(tx, request, '000:rejected', 'CANCEL_TASK', {}, run.actorId);
    if (def.rejection.mode === 'STATUS' && request.taskId) await this.queue(tx, request, '000:rejected', 'UPDATE_STATUS', { statusId: def.rejection.statusId }, run.actorId);
    if (request.checkpoint === 'CREATION' && request.taskId && def.rejection.mode === 'RETURN') await this.queue(tx, request, '000:rejected', 'CANCEL_TASK', {}, run.actorId);
    let i = 10;
    for (const a of def.actions.rejected) await this.queue(tx, request, `${String(i++).padStart(3, '0')}:rejected`, a.type, a.config || {}, run.actorId);
    await audit(tx, { workspaceId: request.workspaceId, requestId: request.id, action: 'REJECTED', actorId: run.actorId, fromState: request.status, toState: 'REJECTED', notes: reason });
    await this.activity(tx, request, run.actorId, 'approval.rejected', reason || 'Rejected.');
    await this.notify(tx, updated, 'approval.rejected', [request.requestedById, ...request.performerIds], run.actorId, { decision_reason: reason || '', status: 'REJECTED', decision: 'REJECT' });
    return updated;
  }

  private async finishChanges(run: Run, reason: string, kind: 'CHANGES' | 'PROOF' | 'INVALIDATED'): Promise<ApprovalRequest> {
    const { tx, request, def } = run;
    const now = new Date();
    await this.closeLive(run, kind === 'INVALIDATED' ? 'INVALIDATED' : 'CANCELLED');
    const updated = await tx.approvalRequest.update({
      where: { id: request.id },
      data: {
        status: 'CHANGES_REQUESTED',
        changeKind: kind,
        resolvedAt: now,
        resolvedById: run.actorId,
        revisionNotes: reason,
        invalidatedAt: kind === 'INVALIDATED' ? now : null,
        blockedAt: null,
        blockedReason: null,
        lockVersion: { increment: 1 },
      },
    });
    if (request.taskId && request.checkpoint === 'COMPLETION')
      await this.setTask(tx, request, { approvalStatus: 'CHANGES_REQUESTED', approvedAt: null, version: { increment: 1 }, ...(def.statuses.changes ? { statusId: def.statuses.changes } : {}) });
    let i = 10;
    for (const a of def.actions.changes) await this.queue(tx, request, `${String(i++).padStart(3, '0')}:changes`, a.type, a.config || {}, run.actorId);
    await audit(tx, { workspaceId: request.workspaceId, requestId: request.id, action: kind === 'INVALIDATED' ? 'INVALIDATED' : kind === 'PROOF' ? 'PROOF_REQUESTED' : 'CHANGES_REQUESTED', actorId: run.actorId, fromState: request.status, toState: 'CHANGES_REQUESTED', notes: reason });
    await this.activity(tx, request, run.actorId, 'approval.changes_requested', reason);
    await this.notify(tx, updated, 'approval.changes_requested', [request.requestedById, ...request.performerIds], run.actorId, { decision_reason: reason, status: 'CHANGES_REQUESTED', kind });
    return updated;
  }

  // ---------------------------------------------------------------- freshness

  /** Approvals belong to exactly what was submitted. Returns the changed parts when that is no longer what the task holds. */
  private async drift(request: ApprovalRequest, db: Tx | PrismaService = this.prisma): Promise<string[]> {
    if (!request.taskId || request.checkpoint !== 'COMPLETION' || !request.snapshotHash) return [];
    const settings = await this.context.settings(request.workspaceId, db);
    const ctx = await this.context.load(request.taskId, db, settings.materialFields, request.submissionVersion);
    if (!ctx || ctx.hash === request.snapshotHash) return [];
    const sub = await db.approvalSubmission.findUnique({ where: { requestId_version: { requestId: request.id, version: request.submissionVersion } } });
    const changed = this.context.changedParts((sub?.snapshot as any)?.parts, ctx.parts, settings.materialFields);
    return changed;
  }

  async invalidate(requestId: string, changed: string[], actorId: string | null) {
    const r = await this.transact(async (tx) => {
      const request = await lockRequest(tx, requestId);
      if (![...OPEN, 'APPROVED'].includes(request.status) || request.invalidatedAt) return null;
      const run = await this.run(tx, request, actorId || request.requestedById);
      return this.finishChanges(run, `The work changed after it was submitted (${changed.map((c) => PART_LABEL[c] || c).join(', ')}). Submit it again.`, 'INVALIDATED');
    });
    if (r) await this.actions.drain(requestId);
    return r;
  }

  async taskChanged(taskId: string, actorId: string | null) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { isArchived: true, deletedAt: true, status: { select: { category: true } } } });
    if (!task || task.status.category === 'DONE') return;
    const list = await this.prisma.approvalRequest.findMany({ where: { taskId, engineVersion: { gte: 2 }, checkpoint: 'COMPLETION', status: { in: [...OPEN, 'APPROVED'] }, invalidatedAt: null } });
    for (const r of list) {
      const changed = await this.drift(r);
      if (changed.length) await this.invalidate(r.id, changed, actorId);
    }
  }

  /** Reopening a task uses up the approval it was completed with. */
  async retire(taskId: string) {
    await this.prisma.approvalRequest.updateMany({ where: { taskId, checkpoint: { in: ['COMPLETION', 'REOPEN'] }, status: 'APPROVED', invalidatedAt: null }, data: { invalidatedAt: new Date() } });
    await this.prisma.task.update({ where: { id: taskId }, data: { approvalStatus: 'NONE', approvedAt: null, workCompletedAt: null } });
  }

  // ---------------------------------------------------------------- decisions

  private async load(requestId: string): Promise<ApprovalRequest> {
    const r = await this.prisma.approvalRequest.findUnique({ where: { id: requestId } });
    if (!r) throw notFound();
    if (r.module === 'IDEA') throw denied('USE_IDEA_REVIEW', 'Open the idea to review it.');
    if (r.engineVersion < 2) throw conflict('APPROVAL_LEGACY', 'This request was closed before the current approval system.');
    return r;
  }

  async decide(userId: string, requestId: string, d: DecideInput): Promise<ApprovalRequest> {
    const peek = await this.load(requestId);
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_DECIDE, { workspaceId: peek.workspaceId });
    if (d.idempotencyKey) {
      const same = await this.prisma.approvalDecision.findFirst({ where: { requestId, approverId: userId, idempotencyKey: d.idempotencyKey } });
      if (same) return peek;
    }
    if (OPEN.includes(peek.status)) {
      const changed = await this.drift(peek);
      if (changed.length) {
        await this.invalidate(peek.id, changed, userId);
        throw conflict('APPROVAL_STALE', 'The work changed after it was submitted. The employee was asked to submit it again.', { changed });
      }
    }
    const updated = await this.transact(async (tx) => {
      const request = await lockRequest(tx, requestId);
      if (!OPEN.includes(request.status)) throw conflict('APPROVAL_ALREADY_RESOLVED', `This request is already ${request.status.toLowerCase().replace('_', ' ')}.`);
      if (d.submissionVersion && d.submissionVersion !== request.submissionVersion) throw conflict('APPROVAL_STALE', 'A newer submission exists. Reload the request.');
      if (request.taskId) {
        const t = await tx.task.findUnique({ where: { id: request.taskId }, select: { isArchived: true, deletedAt: true } });
        if (!t || t.deletedAt || t.isArchived) throw conflict('TASK_NOT_AVAILABLE', 'The task was archived or deleted.');
      }
      const run = await this.run(tx, request, userId);
      const stages = await this.stages(tx, request);
      const mine = stages.filter((s) => s.status === 'ACTIVE' && s.approvers.some((a) => a.userId === userId && a.status === 'PENDING'));
      const stage = d.stageId ? mine.find((s) => s.id === d.stageId) : mine[0];
      if (!stage) {
        const answered = stages.some((s) => s.approvers.some((a) => a.userId === userId && a.respondedAt));
        throw answered ? conflict('ALREADY_RESPONDED', 'You have already decided this.') : denied('APPROVER_NOT_ELIGIBLE', 'This approval is not waiting for you.');
      }
      const seat = stage.approvers.find((a) => a.userId === userId)!;
      if (seat.isExternal) throw denied('USE_CLIENT_PORTAL', 'Client reviewers decide in the client portal.');
      const level = this.levelOf(stage);
      const why = await this.resolver.problem(userId, run.ctx, { performerIds: request.performerIds, independent: this.independentFor(level, run.def, run.settings), db: tx }, tx);
      if (why) throw denied(why.startsWith('did the work') ? 'SELF_APPROVAL_DISALLOWED' : 'APPROVER_NOT_ELIGIBLE', why.startsWith('did the work') ? 'You cannot approve work you did yourself.' : `You cannot decide this: your account ${why}.`);
      this.assertEvidence(d, level, run);
      await this.record(tx, request, stage, userId, d, { originalApproverId: seat.originalUserId, delegationId: seat.delegationId });

      const to = { APPROVE: 'APPROVED', REJECT: 'REJECTED', REQUEST_CHANGES: 'CHANGES_REQUESTED', REQUEST_PROOF: 'PROOF_REQUESTED' }[d.decision];
      await tx.approvalStageApprover.update({ where: { id: seat.id }, data: { status: to, respondedAt: new Date() } });
      await audit(tx, {
        workspaceId: request.workspaceId,
        requestId,
        action: `DECISION_${d.decision}`,
        actorId: userId,
        stageIndex: stage.sequence,
        fromState: request.status,
        notes: d.comment || null,
        metadata: { stageId: stage.id, level: stage.name, submissionVersion: request.submissionVersion, originalApproverId: seat.originalUserId, delegationId: seat.delegationId, bulk: d.bulk || false },
      });
      if (d.decision === 'REQUEST_CHANGES' || d.decision === 'REQUEST_PROOF') {
        await this.closeStage(run, stage, 'CHANGES_REQUESTED');
        return this.finishChanges(run, d.comment!.trim(), d.decision === 'REQUEST_PROOF' ? 'PROOF' : 'CHANGES');
      }
      await this.evaluateStage(run, stage.id);
      return this.settle(run);
    });
    await this.actions.drain(requestId);
    return (await this.prisma.approvalRequest.findUnique({ where: { id: requestId } })) || updated;
  }

  private assertEvidence(d: DecideInput, level: Level, run: Run) {
    const comment = d.comment?.trim();
    if (d.decision === 'REJECT' && !comment) throw bad('REJECTION_REASON_REQUIRED', 'Write why you reject this.');
    if (d.decision === 'REQUEST_CHANGES' && !comment) throw bad('REVISION_INSTRUCTIONS_REQUIRED', 'Write what has to change.');
    if (d.decision === 'REQUEST_PROOF' && !comment) throw bad('PROOF_INSTRUCTIONS_REQUIRED', 'Write which proof is missing.');
    if (d.decision !== 'APPROVE') return;
    if ((level.requireComment || run.settings.approveCommentRequired) && !comment) throw bad('APPROVAL_COMMENT_REQUIRED', 'A comment is required to approve.');
    const missing = (level.reviewChecklist || []).filter((c) => c.required !== false && !d.checklist?.includes(c.id));
    if (missing.length) throw bad('REVIEW_CHECKLIST_INCOMPLETE', `Confirm every review point: ${missing.map((m) => m.label).join(', ')}.`);
    if (level.requireProof && !run.ctx.facts.hasProof && !d.attachments?.length) throw bad('REVIEW_PROOF_REQUIRED', 'This level needs proof. Ask for it or attach it.');
    if (d.bulk) {
      if (!run.def.allowBulk || !run.settings.allowBulkApproval) throw denied('BULK_NOT_ALLOWED', 'This rule has to be reviewed one by one.');
      if ((level.reviewChecklist || []).length || level.requireProof) throw denied('BULK_NOT_ALLOWED', 'This level needs individual review evidence.');
    }
  }

  private async record(tx: Tx, request: ApprovalRequest, stage: Stage, userId: string, d: DecideInput, extra: { originalApproverId?: string | null; delegationId?: string | null; isOverride?: boolean }) {
    await tx.approvalDecision.create({
      data: {
        requestId: request.id,
        stageId: stage.id,
        stageIndex: stage.sequence,
        approverId: userId,
        decision: d.decision,
        comment: d.comment || null,
        rejectionReason: d.decision === 'REJECT' ? d.comment || null : null,
        revisionInstructions: d.decision === 'REQUEST_CHANGES' || d.decision === 'REQUEST_PROOF' ? d.comment || null : null,
        submissionVersion: request.submissionVersion,
        reviewChecklist: d.checklist ? json(d.checklist) : Prisma.DbNull,
        attachments: d.attachments?.length ? json(d.attachments) : Prisma.DbNull,
        idempotencyKey: d.idempotencyKey || null,
        ...extra,
      },
    });
  }

  private async clientDecided(clientApprovalId: string) {
    const ca = await this.prisma.clientApproval.findUnique({ where: { id: clientApprovalId } });
    if (!ca?.approvalStageId || !ca.reviewedByUserId) return;
    const stage = await this.prisma.approvalRequestStage.findUnique({ where: { id: ca.approvalStageId } });
    if (!stage) return;
    const decision = ({ APPROVED: 'APPROVE', REJECTED: 'REJECT', CHANGES_REQUESTED: 'REQUEST_CHANGES' } as Record<string, 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES'>)[ca.status];
    if (!decision) return;
    await this.transact(async (tx) => {
      const request = await lockRequest(tx, stage.requestId);
      const fresh = (await this.stages(tx, request)).find((s) => s.id === stage.id);
      const seat = fresh?.approvers.find((a) => a.userId === ca.reviewedByUserId && a.isExternal && a.status === 'PENDING');
      if (!OPEN.includes(request.status) || fresh?.status !== 'ACTIVE' || !seat) return;
      const run = await this.run(tx, request, seat.userId);
      const comment = ca.feedback || (decision === 'APPROVE' ? null : 'Decided in the client portal.');
      await this.record(tx, request, fresh, seat.userId, { decision, comment }, {});
      await tx.approvalStageApprover.update({ where: { id: seat.id }, data: { status: { APPROVE: 'APPROVED', REJECT: 'REJECTED', REQUEST_CHANGES: 'CHANGES_REQUESTED' }[decision], respondedAt: new Date() } });
      await audit(tx, { workspaceId: request.workspaceId, requestId: request.id, action: `DECISION_${decision}`, actorId: seat.userId, stageIndex: fresh.sequence, notes: comment, metadata: { external: true, clientApprovalId } });
      if (decision === 'REQUEST_CHANGES') {
        await this.closeStage(run, fresh, 'CHANGES_REQUESTED');
        await this.finishChanges(run, comment!, 'CHANGES');
        return;
      }
      await this.evaluateStage(run, fresh.id);
      await this.settle(run);
    });
    await this.actions.drain(stage.requestId);
  }

  // ---------------------------------------------------------------- submitter

  async resubmit(userId: string, requestId: string, d: { remarks?: string; evidenceUrls?: string[]; attachments?: unknown[]; idempotencyKey?: string }): Promise<ApprovalRequest> {
    const peek = await this.load(requestId);
    if (peek.requestedById !== userId && !peek.performerIds.includes(userId)) throw denied('ONLY_REQUESTER_CAN_RESUBMIT', 'Only the people who did the work can submit it again.');
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_SUBMIT, { workspaceId: peek.workspaceId });
    if (peek.status !== 'CHANGES_REQUESTED') throw conflict('INVALID_RESUBMIT_STATE', 'Only requests that were sent back can be submitted again.');
    const settings = await this.context.settings(peek.workspaceId);
    const def = normalizeDefinition(peek.definition);
    const max = def.resubmission.maxRevisions || settings.maxRevisions;
    if (peek.submissionVersion > max) throw conflict('REVISION_LIMIT_REACHED', `This may be submitted again at most ${max} times. Ask an administrator.`);
    if (peek.taskId && peek.checkpoint === 'COMPLETION') {
      const ctx = await this.context.load(peek.taskId, this.prisma, settings.materialFields, peek.submissionVersion + 1);
      if (!ctx) throw notFound('TASK_NOT_FOUND', 'Task not found.');
      await this.assertReady(userId, def, ctx, d.remarks);
      const last = await this.prisma.approvalSubmission.findUnique({ where: { requestId_version: { requestId, version: peek.submissionVersion } } });
      const proofId = (s: any) => s?.proof?.id || null;
      if (peek.changeKind === 'PROOF' && proofId((last?.snapshot as any)?.data) === proofId(ctx.snapshot) && ctx.parts.attachments === (last?.snapshot as any)?.parts?.attachments && !d.attachments?.length && !d.evidenceUrls?.length)
        throw bad('PROOF_REQUIRED', 'Add the proof that was asked for.');
    }
    await this.transact(async (tx) => {
      const request = await lockRequest(tx, requestId);
      if (request.status !== 'CHANGES_REQUESTED') throw conflict('INVALID_RESUBMIT_STATE', 'This was already submitted again.');
      const before = await this.stages(tx, request);
      const last = await tx.approvalSubmission.findUnique({ where: { requestId_version: { requestId, version: request.submissionVersion } } });
      const run = await this.run(tx, { ...request, submissionVersion: request.submissionVersion + 1 }, userId);
      const changed = this.context.changedParts((last?.snapshot as any)?.parts, run.ctx.parts, settings.materialFields);
      const carry = this.carry(run.def, before, changed, settings);
      const next = await tx.approvalRequest.update({
        where: { id: requestId },
        data: {
          status: 'PENDING',
          submissionVersion: { increment: 1 },
          changeKind: null,
          invalidatedAt: null,
          resolvedAt: null,
          resolvedById: null,
          isOverdue: false,
          escalatedAt: null,
          notes: d.remarks || request.notes,
          performerIds: [...new Set([...request.performerIds, userId, ...run.ctx.assigneeIds])],
          snapshotHash: request.checkpoint === 'COMPLETION' ? run.ctx.hash || null : null,
        },
      });
      await this.addSubmission(tx, next, userId, run.ctx, d, true);
      if (next.taskId && next.checkpoint === 'COMPLETION')
        await this.setTask(tx, next, { approvalStatus: 'SUBMITTED', workCompletedAt: new Date(), version: { increment: 1 }, ...(run.def.statuses.submitted ? { statusId: run.def.statuses.submitted } : {}) });
      await audit(tx, { workspaceId: next.workspaceId, requestId, action: 'RESUBMITTED', actorId: userId, fromState: 'CHANGES_REQUESTED', toState: 'PENDING', notes: d.remarks || null, metadata: { attempt: next.submissionVersion, changed, keptLevels: [...carry.values()].map((s) => s.name) } });
      const done = await this.begin(tx, next, userId, carry);
      const waiting = (await this.stages(tx, done)).filter((s) => s.status === 'ACTIVE').flatMap((s) => s.approvers.filter((a) => a.status === 'PENDING').map((a) => a.userId));
      await this.notify(tx, done, 'approval.resubmitted', waiting, userId, {});
    });
    await this.actions.drain(requestId);
    return this.prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId } });
  }

  /** Levels whose approval survives a new submission. */
  private carry(def: RuleDefinition, before: Stage[], changed: string[], settings: any): Map<string, Stage> {
    const critical = (settings.criticalFields || []).some((f: string) => changed.includes(f));
    if (critical || def.resubmission.mode === 'RESTART') return new Map();
    const approved = before.filter((s) => s.nodeType === 'APPROVAL' && s.status === 'APPROVED');
    const keep = def.resubmission.mode === 'FROM_LEVEL' ? approved : approved.filter((s) => {
      const fields = this.levelOf(s).reviewsFields;
      return fields?.length ? !fields.some((f) => changed.includes(f)) : changed.length === 0;
    });
    return new Map(keep.map((s) => [s.nodeId, s]));
  }

  async withdraw(userId: string, requestId: string, reason?: string): Promise<ApprovalRequest> {
    const peek = await this.load(requestId);
    if (peek.requestedById !== userId) throw denied('ONLY_REQUESTER_CAN_WITHDRAW', 'Only the person who submitted this can withdraw it.');
    const settings = await this.context.settings(peek.workspaceId);
    if (!settings.allowWithdrawal) throw denied('WITHDRAWAL_NOT_ALLOWED', 'Withdrawing is turned off in this workspace.');
    return this.close(userId, requestId, 'WITHDRAWN', reason || 'Withdrawn by the submitter.');
  }

  async cancel(userId: string, requestId: string, reason: string): Promise<ApprovalRequest> {
    const peek = await this.load(requestId);
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_CANCEL, { workspaceId: peek.workspaceId });
    if (!reason?.trim()) throw bad('REASON_REQUIRED', 'Write why the request is cancelled.');
    return this.close(userId, requestId, 'CANCELLED', reason.trim());
  }

  async close(userId: string, requestId: string, status: 'WITHDRAWN' | 'CANCELLED', reason: string): Promise<ApprovalRequest> {
    const r = await this.transact(async (tx) => {
      const request = await lockRequest(tx, requestId);
      if (!ACTIVE_REQUEST.includes(request.status)) throw conflict('CANNOT_WITHDRAW', `This request is already ${request.status.toLowerCase().replace('_', ' ')}.`);
      const run = await this.run(tx, request, userId);
      await this.closeLive(run, 'CANCELLED');
      const updated = await tx.approvalRequest.update({ where: { id: requestId }, data: { status, cancelledAt: new Date(), cancelledReason: reason, finalizedAt: new Date(), blockedAt: null, blockedReason: null, lockVersion: { increment: 1 } } });
      if (request.taskId && request.checkpoint === 'COMPLETION') await this.setTask(tx, request, { approvalStatus: 'NONE', workCompletedAt: null, version: { increment: 1 } });
      let i = 10;
      for (const a of run.def.actions.cancelled) await this.queue(tx, request, `${String(i++).padStart(3, '0')}:cancelled`, a.type, a.config || {}, userId);
      await audit(tx, { workspaceId: request.workspaceId, requestId, action: status, actorId: userId, fromState: request.status, toState: status, notes: reason });
      await this.activity(tx, request, userId, status === 'WITHDRAWN' ? 'approval.withdrawn' : 'approval.cancelled', reason);
      await this.notify(tx, updated, 'approval.withdrawn', [request.requestedById, ...(await this.waiting(tx, request))], userId, { reason });
      return updated;
    });
    await this.actions.drain(requestId);
    return r;
  }

  private async waiting(tx: Tx, request: ApprovalRequest) {
    const s = await tx.approvalStageApprover.findMany({ where: { stage: { requestId: request.id, submissionVersion: request.submissionVersion }, status: { in: ['PENDING', 'CLOSED'] } }, select: { userId: true } });
    return s.map((x) => x.userId);
  }

  // ---------------------------------------------------------------- handing over

  /** Gives a pending seat to somebody else. `kind` says why and which permission it needed. */
  async handOver(userId: string, requestId: string, d: { stageId?: string; fromUserId?: string; toUserId: string; reason?: string }, kind: 'REASSIGN' | 'DELEGATE'): Promise<ApprovalRequest> {
    const peek = await this.load(requestId);
    const fromUserId = kind === 'DELEGATE' ? userId : d.fromUserId;
    const settings = await this.context.settings(peek.workspaceId);
    if (kind === 'DELEGATE') {
      await this.authz.assertPermission(userId, PermissionKey.APPROVAL_DELEGATE, { workspaceId: peek.workspaceId });
      if (!settings.allowDelegation) throw denied('DELEGATION_NOT_ALLOWED', 'Delegation is turned off in this workspace.');
    } else await this.authz.assertPermission(userId, PermissionKey.APPROVAL_REASSIGN, { workspaceId: peek.workspaceId });
    if (!d.reason?.trim()) throw bad('REASON_REQUIRED', 'Write the reason.');
    await this.transact(async (tx) => {
      const request = await lockRequest(tx, requestId);
      if (!OPEN.includes(request.status)) throw conflict('APPROVAL_ALREADY_RESOLVED', 'This request is no longer open.');
      const run = await this.run(tx, request, userId);
      const open = (await this.stages(tx, request)).filter((s) => ['ACTIVE', 'BLOCKED'].includes(s.status) && s.nodeType === 'APPROVAL' && (!d.stageId || s.id === d.stageId));
      const stage = open.find((s) => !fromUserId || s.approvers.some((a) => a.userId === fromUserId && a.status === 'PENDING')) || (kind === 'REASSIGN' && !fromUserId ? open[0] : undefined);
      if (!stage) throw denied('APPROVER_NOT_ELIGIBLE', kind === 'DELEGATE' ? 'This approval is not waiting for you.' : 'That person is not an open approver.');
      const level = this.levelOf(stage);
      if (kind === 'DELEGATE' && level.allowDelegation === false) throw denied('DELEGATION_NOT_ALLOWED', 'This level may not be delegated.');
      if (kind === 'REASSIGN' && level.allowReassign === false) throw denied('REASSIGN_NOT_ALLOWED', 'This level may not be reassigned.');
      const why = await this.resolver.problem(d.toUserId, run.ctx, { performerIds: request.performerIds, independent: this.independentFor(level, run.def, run.settings), db: tx }, tx);
      if (why) throw bad('APPROVER_NOT_ELIGIBLE', `That person cannot approve this: ${why}.`);
      const old = fromUserId ? stage.approvers.find((a) => a.userId === fromUserId && a.status === 'PENDING') : undefined;
      // Handing over must never lead back to somebody who already passed it on
      if (kind === 'DELEGATE' && stage.approvers.some((a) => a.userId === d.toUserId && ['DELEGATED', 'REASSIGNED'].includes(a.status))) throw bad('CIRCULAR_DELEGATION', 'That person already handed this approval over.');
      if (old) await tx.approvalStageApprover.update({ where: { id: old.id }, data: { status: kind === 'DELEGATE' ? 'DELEGATED' : 'REASSIGNED', respondedAt: new Date() } });
      const added = await this.seat(run, stage.id, { userId: d.toUserId, source: kind === 'DELEGATE' ? 'DELEGATION' : 'REASSIGNED', reason: d.reason!.trim(), originalUserId: old?.originalUserId || fromUserId || undefined });
      if (!added) throw bad('ALREADY_APPROVER', 'That person already reviews this level.');
      if (stage.status === 'BLOCKED') await this.unblock(run, stage);
      await audit(tx, { workspaceId: request.workspaceId, requestId, action: kind === 'DELEGATE' ? 'DELEGATED' : 'REASSIGNED', actorId: userId, stageIndex: stage.sequence, notes: d.reason, metadata: { from: fromUserId || null, to: d.toUserId, stageId: stage.id } });
      await this.notify(tx, request, kind === 'DELEGATE' ? 'approval.delegated' : 'approval.reassigned', [d.toUserId, ...(fromUserId && fromUserId !== userId ? [fromUserId] : [])], userId, { level_name: stage.name, reason: d.reason });
      await this.settle(run);
    });
    return this.prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId } });
  }

  private async unblock(run: Run, stage: Stage) {
    const pending = await run.tx.approvalStageApprover.count({ where: { stageId: stage.id, status: { in: ['PENDING', 'APPROVED'] } } });
    if (stage.mode === 'MIN_COUNT' && pending < (stage.minApprovals || 1)) return;
    await run.tx.approvalRequestStage.update({ where: { id: stage.id }, data: { status: 'ACTIVE', blockedReason: null } });
    run.request.blockedAt = null;
  }

  private async reassignNode(run: Run, n: GraphNode) {
    const target = (await this.stages(run.tx, run.request)).find((s) => s.nodeId === n.config?.targetNodeId && s.status === 'ACTIVE');
    if (!target) return;
    await this.replacePending(run, target, n.config?.approvers || [], 'REASSIGNED', 'Reassigned by the workflow');
  }

  /** Replaces whoever has not answered. Nobody new means nothing changes. */
  private async replacePending(run: Run, stage: Stage, refs: ApproverRef[], source: string, reason: string): Promise<string[]> {
    const level = this.levelOf(stage);
    const pending = stage.approvers.filter((a) => a.status === 'PENDING');
    const r = await this.resolver.resolve(refs, undefined, run.ctx, {
      performerIds: run.request.performerIds,
      independent: this.independentFor(level, run.def, run.settings),
      excludeIds: stage.approvers.map((a) => a.userId),
      checkpoint: run.request.checkpoint,
      db: run.tx,
    });
    if (!r.approvers.length) return [];
    for (const p of r.approvers) await this.seat(run, stage.id, { ...p, source, reason: `${reason}: ${p.reason}`, originalUserId: pending[0]?.userId });
    await run.tx.approvalStageApprover.updateMany({ where: { id: { in: pending.map((p) => p.id) } }, data: { status: 'REASSIGNED', respondedAt: new Date() } });
    const ids = r.approvers.map((a) => a.userId);
    await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'REASSIGNED', actorId: run.actorId, stageIndex: stage.sequence, notes: `${reason}: ${r.approvers.map((a) => a.name).join(', ')}`, metadata: { from: pending.map((p) => p.userId), to: ids } });
    await this.notify(run.tx, run.request, 'approval.reassigned', ids, null, { level_name: stage.name, reason });
    return ids;
  }

  async escalateNow(userId: string, requestId: string, d: { stageId?: string; reason: string }): Promise<ApprovalRequest> {
    const peek = await this.load(requestId);
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_ESCALATE, { workspaceId: peek.workspaceId });
    if (!d.reason?.trim()) throw bad('REASON_REQUIRED', 'Write the reason.');
    await this.transact(async (tx) => {
      const request = await lockRequest(tx, requestId);
      const run = await this.run(tx, request, userId);
      const stage = (await this.stages(tx, request)).find((s) => s.status === 'ACTIVE' && s.nodeType === 'APPROVAL' && (!d.stageId || s.id === d.stageId));
      if (!OPEN.includes(request.status) || !stage) throw conflict('APPROVAL_ALREADY_RESOLVED', 'Nothing is waiting for approval.');
      if (this.levelOf(stage).allowEscalate === false) throw denied('ESCALATION_NOT_ALLOWED', 'This level may not be escalated.');
      const step = 1000 + (await tx.approvalEscalationLog.count({ where: { stageId: stage.id, step: { gte: 1000 } } }));
      await this.escalate(run, stage, { action: 'NEXT_REVIEWER', afterMinutes: 0 }, step, d.reason.trim());
      await this.settle(run);
    });
    return this.prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId } });
  }

  /** One escalation step. It asks more people; it never counts as an approval. */
  private async escalate(run: Run, stage: Stage, e: { action: string; approvers?: ApproverRef[]; afterMinutes: number }, step: number, reason: string) {
    const { tx, request } = run;
    const pending = stage.approvers.filter((a) => a.status === 'PENDING');
    let targets: string[] = [];
    const resolve = async (refs: ApproverRef[]) => (await this.resolver.resolve(refs, undefined, run.ctx, { performerIds: request.performerIds, independent: true, db: tx })).approvers.map((a) => a.userId);
    switch (e.action) {
      case 'REMIND':
        targets = pending.map((p) => p.userId);
        await this.notify(tx, request, 'approval.reminder', targets, null, { level_name: stage.name });
        break;
      case 'NOTIFY_MANAGER':
        targets = (await Promise.all(pending.map((p) => this.resolver.managerOf(request.workspaceId, p.userId, tx)))).filter(Boolean) as string[];
        break;
      case 'NOTIFY_DEPARTMENT_HEAD':
        targets = await resolve([{ type: 'DEPARTMENT_HEAD', spread: 'ALL' }]);
        break;
      case 'NOTIFY_ADMIN':
        targets = await this.resolver.administrators(request.workspaceId, tx);
        break;
      case 'REASSIGN_BACKUP':
        targets = await this.replacePending(run, stage, [{ type: 'BACKUP_APPROVER', spread: 'ALL' }, ...(this.levelOf(stage).fallback || [])], 'ESCALATION', 'Escalated to the backup approver');
        break;
      case 'ADD_APPROVER': {
        const r = await this.resolver.resolve(e.approvers || [], undefined, run.ctx, { performerIds: request.performerIds, independent: this.independentFor(this.levelOf(stage), run.def, run.settings), db: tx });
        for (const a of r.approvers) if (await this.seat(run, stage.id, { ...a, source: 'ESCALATION', reason: `Added by escalation: ${a.reason}` })) targets.push(a.userId);
        break;
      }
      case 'NEXT_REVIEWER': {
        const managers = (await Promise.all(pending.map((p) => this.resolver.managerOf(request.workspaceId, p.userId, tx)))).filter(Boolean) as string[];
        targets = managers.length ? await this.replacePending(run, stage, [{ type: 'MEMBER', userIds: managers }], 'ESCALATION', 'Escalated to the next reviewer') : [];
        if (!targets.length) targets = await this.replacePending(run, stage, [{ type: 'WORKSPACE_ADMIN' }, { type: 'WORKSPACE_OWNER' }], 'ESCALATION', 'Escalated to the next reviewer');
        break;
      }
      case 'BLOCK':
        await tx.approvalRequestStage.update({ where: { id: stage.id }, data: { status: 'BLOCKED', blockedReason: 'Not decided in time.' } });
        await this.block(run, stage, 'Not decided in time.');
        break;
      case 'MARK_OVERDUE':
        await tx.approvalRequestStage.update({ where: { id: stage.id }, data: { overdueAt: stage.overdueAt || new Date() } });
        await tx.approvalRequest.update({ where: { id: request.id }, data: { isOverdue: true } });
        break;
    }
    await tx.approvalEscalationLog.create({ data: { workspaceId: request.workspaceId, requestId: request.id, stageId: stage.id, step, kind: 'ESCALATION', action: e.action, targetIds: targets, details: json({ reason }) } });
    if (e.action !== 'REMIND' && e.action !== 'MARK_OVERDUE') {
      const now = new Date();
      await tx.approvalRequestStage.update({ where: { id: stage.id }, data: { escalatedAt: now, escalationStep: { increment: 1 } } });
      await tx.approvalRequest.update({ where: { id: request.id }, data: { escalatedAt: now } });
      const hours = Math.floor((now.getTime() - stage.activatedAt.getTime()) / 3_600_000);
      await this.notify(tx, request, 'approval.escalated', targets, null, { level_name: stage.name, overdue_duration: hours ? `${hours} hours` : 'less than an hour', reason });
    }
    await audit(tx, { workspaceId: request.workspaceId, requestId: request.id, action: 'ESCALATED', actorId: run.actorId, stageIndex: stage.sequence, notes: `${e.action}: ${reason}`, metadata: { targets } });
  }

  // ---------------------------------------------------------------- administration

  async override(userId: string, requestId: string, d: { decision: 'APPROVE' | 'REJECT'; stageId?: string; reason: string }): Promise<ApprovalRequest> {
    const peek = await this.load(requestId);
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_OVERRIDE, { workspaceId: peek.workspaceId });
    if (!d.reason?.trim()) throw bad('REASON_REQUIRED', 'An override needs a reason. It stays in the audit trail.');
    if (peek.performerIds.includes(userId)) throw denied('SELF_APPROVAL_DISALLOWED', 'You cannot override the review of your own work.');
    const changed = OPEN.includes(peek.status) ? await this.drift(peek) : [];
    if (changed.length) {
      await this.invalidate(peek.id, changed, userId);
      throw conflict('APPROVAL_STALE', 'The work changed after it was submitted.');
    }
    await this.transact(async (tx) => {
      const request = await lockRequest(tx, requestId);
      const run = await this.run(tx, request, userId);
      if (!run.def.overridable) throw denied('OVERRIDE_NOT_ALLOWED', 'This policy cannot be overridden.');
      if (!OPEN.includes(request.status)) throw conflict('APPROVAL_ALREADY_RESOLVED', 'This request is no longer open.');
      const open = (await this.stages(tx, request)).filter((s) => ['ACTIVE', 'BLOCKED'].includes(s.status) && s.nodeType === 'APPROVAL');
      const stage = d.stageId ? open.find((s) => s.id === d.stageId) : open[0];
      if (!stage && !(request.blockedAt && !open.length)) throw conflict('APPROVAL_ALREADY_RESOLVED', 'Nothing is waiting for approval.');
      await audit(tx, { workspaceId: request.workspaceId, requestId, action: 'ADMIN_OVERRIDE', actorId: userId, stageIndex: stage?.sequence, notes: d.reason, metadata: { decision: d.decision, stageId: stage?.id || null } });
      if (!stage) {
        // Blocked because no level applied
        if (d.decision === 'REJECT') {
          run.ended = 'REJECTED';
          await this.finishRejected(run);
        } else await this.finishApproved(run);
        return;
      }
      await this.record(tx, request, stage, userId, { decision: d.decision, comment: d.reason }, { isOverride: true });
      await this.closeStage(run, stage, d.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED');
      if (d.decision === 'APPROVE') await this.follow(run, stage.nodeId, 'approved');
      else if (!(await this.follow(run, stage.nodeId, 'rejected'))) run.ended = 'REJECTED';
      run.request.blockedAt = null;
      await this.settle(run);
    });
    await this.actions.drain(requestId);
    return this.prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId } });
  }

  /** Looks again for approvers of a blocked level, for example after a manager was assigned. */
  async retryBlocked(userId: string, requestId: string): Promise<ApprovalRequest> {
    const peek = await this.load(requestId);
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_REASSIGN, { workspaceId: peek.workspaceId });
    await this.transact(async (tx) => {
      const request = await lockRequest(tx, requestId);
      const run = await this.run(tx, request, userId);
      const blocked = (await this.stages(tx, request)).filter((s) => s.status === 'BLOCKED');
      if (!OPEN.includes(request.status) || !blocked.length) throw conflict('NOT_BLOCKED', 'This request is not blocked.');
      for (const s of blocked) await this.refill(run, s);
      await this.settle(run);
    });
    return this.prisma.approvalRequest.findUniqueOrThrow({ where: { id: requestId } });
  }

  private async refill(run: Run, stage: Stage) {
    const level = this.levelOf(stage);
    const r = await this.resolver.resolve(level.approvers || [], level.fallback, run.ctx, {
      performerIds: run.request.performerIds,
      independent: this.independentFor(level, run.def, run.settings),
      excludeIds: stage.approvers.filter((a) => ['APPROVED', 'REJECTED'].includes(a.status)).map((a) => a.userId),
      allowDelegation: run.settings.allowDelegation && level.allowDelegation !== false,
      allowExternal: run.settings.allowExternalClient,
      checkpoint: run.request.checkpoint,
      db: run.tx,
    });
    const added: string[] = [];
    for (const p of stage.mode === 'SINGLE' ? r.approvers.slice(0, 1) : r.approvers) if (await this.seat(run, stage.id, p)) added.push(p.userId);
    const live = await run.tx.approvalStageApprover.count({ where: { stageId: stage.id, status: 'PENDING' } });
    if (!live) {
      const reason = r.blockedReason || 'Nobody can approve this level.';
      if (stage.status !== 'BLOCKED') {
        await run.tx.approvalRequestStage.update({ where: { id: stage.id }, data: { status: 'BLOCKED', blockedReason: reason } });
        await this.block(run, stage, reason);
      }
      return;
    }
    if (stage.status === 'BLOCKED') await this.unblock(run, stage);
    if (added.length) {
      await audit(run.tx, { workspaceId: run.request.workspaceId, requestId: run.request.id, action: 'APPROVERS_RESOLVED', actorId: run.actorId, stageIndex: stage.sequence, notes: r.approvers.map((a) => `${a.name} (${a.reason})`).join(', '), metadata: { approvers: r.approvers, excluded: r.excluded, fallbackUsed: r.fallbackUsed } });
      await this.notify(run.tx, run.request, 'approval.reassigned', added, null, { level_name: stage.name });
    }
  }

  // ---------------------------------------------------------------- time

  private schedule(stage: { activatedAt: Date; dueAt: Date | null }, level: Level, calendar: any) {
    const cal = level.businessHours ? calendar : null;
    const out: Array<{ at: Date; kind: 'REMINDER' | 'OVERDUE' | 'ESCALATION'; step: number }> = [];
    if (stage.dueAt) {
      (level.remindBefore || []).forEach((m, i) => {
        const at = new Date(stage.dueAt!.getTime() - m * 60_000);
        if (at > stage.activatedAt) out.push({ at, kind: 'REMINDER', step: i });
      });
      out.push({ at: stage.dueAt, kind: 'OVERDUE', step: 0 });
      (level.remindAfter || []).forEach((m, i) => out.push({ at: addMinutes(stage.dueAt!, m, cal), kind: 'REMINDER', step: 100 + i }));
    }
    (level.escalations || []).forEach((e, i) => out.push({ at: addMinutes(stage.activatedAt, e.afterMinutes, cal), kind: 'ESCALATION', step: i }));
    return out.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  private nextActionAt(stage: { activatedAt: Date; dueAt: Date | null }, level: Level, calendar: any, done: Set<string>): Date | null {
    return this.schedule(stage, level, calendar).find((s) => !done.has(`${s.kind}:${s.step}`))?.at || null;
  }

  /** Reminders, overdue marks, escalations and waits of one stage that are due. Safe to run again at any time. */
  async runDue(stageId: string): Promise<void> {
    const peek = await this.prisma.approvalRequestStage.findUnique({ where: { id: stageId }, select: { requestId: true } });
    if (!peek) return;
    await this.transact(async (tx) => {
      const request = await lockRequest(tx, peek.requestId);
      const stage = (await this.stages(tx, request)).find((s) => s.id === stageId);
      const now = new Date();
      if (!stage || !OPEN.includes(request.status) || !stage.nextActionAt || stage.nextActionAt > now || !['ACTIVE', 'WAITING'].includes(stage.status)) {
        if (stage && (!OPEN.includes(request.status) || !['ACTIVE', 'WAITING'].includes(stage.status))) await tx.approvalRequestStage.update({ where: { id: stageId }, data: { nextActionAt: null } });
        return;
      }
      const run = await this.run(tx, request, request.requestedById);
      if (stage.nodeType === 'WAIT') {
        await this.closeStage(run, stage, 'DONE');
        await this.follow(run, stage.nodeId, 'next');
        await this.settle(run);
        return;
      }
      const level = this.levelOf(stage);
      const logs = await tx.approvalEscalationLog.findMany({ where: { stageId }, select: { kind: true, step: true } });
      const done = new Set(logs.map((l) => `${l.kind}:${l.step}`));
      for (const s of this.schedule(stage, level, run.calendar)) {
        if (s.at > now) break;
        if (done.has(`${s.kind}:${s.step}`)) continue;
        const fresh = (await this.stages(tx, request)).find((x) => x.id === stageId)!;
        if (fresh.status !== 'ACTIVE') break;
        done.add(`${s.kind}:${s.step}`);
        if (s.kind === 'ESCALATION') {
          await this.escalate(run, fresh, level.escalations![s.step], s.step, 'Not decided in time.');
          continue;
        }
        const targets = fresh.approvers.filter((a) => a.status === 'PENDING' && !a.isExternal).map((a) => a.userId);
        await tx.approvalEscalationLog.create({ data: { workspaceId: request.workspaceId, requestId: request.id, stageId, step: s.step, kind: s.kind, action: s.kind, targetIds: targets } });
        if (s.kind === 'REMINDER') {
          await tx.approvalRequestStage.update({ where: { id: stageId }, data: { remindersSent: { increment: 1 } } });
          await this.notify(tx, request, s.step < 100 ? 'approval.deadline_approaching' : 'approval.reminder', targets, null, { level_name: stage.name, due_at: stage.dueAt?.toISOString().slice(0, 16).replace('T', ' ') || '' });
        } else {
          await tx.approvalRequestStage.update({ where: { id: stageId }, data: { overdueAt: now } });
          await tx.approvalRequest.update({ where: { id: request.id }, data: { isOverdue: true } });
          let i = 10;
          for (const a of run.def.actions.timeout) await this.queue(tx, request, `${String(i++).padStart(3, '0')}:timeout:${stage.nodeId}`, a.type, a.config || {}, request.requestedById);
          await audit(tx, { workspaceId: request.workspaceId, requestId: request.id, action: 'OVERDUE', actorId: request.requestedById, stageIndex: stage.sequence, notes: `"${stage.name}" is overdue` });
          await this.notify(tx, request, 'approval.overdue', targets, null, { level_name: stage.name });
        }
      }
      const after = await tx.approvalRequestStage.findUniqueOrThrow({ where: { id: stageId } });
      await tx.approvalRequestStage.update({ where: { id: stageId }, data: { nextActionAt: after.status === 'ACTIVE' ? this.nextActionAt(stage, level, run.calendar, done) : null } });
      if (after.status !== 'ACTIVE') await this.settle(run);
    });
    await this.actions.drain(peek.requestId);
  }

  /** Seats of people who left or were deactivated, and delegations that ended. Earlier decisions stay. */
  async repairSeat(seatId: string): Promise<void> {
    const peek = await this.prisma.approvalStageApprover.findUnique({ where: { id: seatId }, include: { stage: { select: { requestId: true } } } });
    if (!peek) return;
    await this.transact(async (tx) => {
      const request = await lockRequest(tx, peek.stage.requestId);
      const stage = (await this.stages(tx, request)).find((s) => s.id === peek.stageId);
      const seat = stage?.approvers.find((a) => a.id === seatId);
      if (!stage || !seat || seat.status !== 'PENDING' || stage.status !== 'ACTIVE' || !OPEN.includes(request.status)) return;
      const run = await this.run(tx, request, request.requestedById);
      const opts = { performerIds: request.performerIds, independent: this.independentFor(this.levelOf(stage), run.def, run.settings), allowExternal: run.settings.allowExternalClient, db: tx };
      let why = await this.resolver.problem(seat.userId, run.ctx, opts, tx, seat.isExternal);
      if (seat.delegationId && seat.originalUserId) {
        const d = await tx.approvalDelegation.findUnique({ where: { id: seat.delegationId } });
        if (!d || !d.isActive || d.endDate <= new Date()) why = 'the delegation ended';
      }
      if (!why) return;
      await tx.approvalStageApprover.update({ where: { id: seatId }, data: { status: 'INELIGIBLE', reason: why, respondedAt: new Date() } });
      await audit(tx, { workspaceId: request.workspaceId, requestId: request.id, action: 'APPROVER_UNAVAILABLE', actorId: run.actorId, stageIndex: stage.sequence, notes: why, metadata: { userId: seat.userId } });
      if (why === 'the delegation ended' && seat.originalUserId && !(await this.resolver.problem(seat.originalUserId, run.ctx, opts, tx))) {
        await this.seat(run, stage.id, { userId: seat.originalUserId, source: seat.source, reason: 'Delegation ended' });
        await this.notify(tx, request, 'approval.reassigned', [seat.originalUserId], null, { level_name: stage.name });
      } else {
        const live = (await this.stages(tx, request)).find((s) => s.id === stage.id)!;
        const others = live.approvers.filter((a) => a.status === 'PENDING').length;
        const needed = stage.mode === 'MIN_COUNT' ? (stage.minApprovals || 1) - live.approvers.filter((a) => a.status === 'APPROVED').length : 1;
        if (others < needed) await this.refill(run, live);
        else await this.evaluateStage(run, stage.id);
      }
      await this.settle(run);
    });
    await this.actions.drain(peek.stage.requestId);
  }

  /** Delegation that also covers what is already waiting. */
  async applyDelegation(delegationId: string): Promise<number> {
    const d = await this.prisma.approvalDelegation.findUnique({ where: { id: delegationId } });
    if (!d?.isActive) return 0;
    const seats = await this.prisma.approvalStageApprover.findMany({
      where: { workspaceId: d.workspaceId, userId: d.primaryUserId, status: 'PENDING', isExternal: false, stage: { status: 'ACTIVE', request: { status: { in: OPEN }, ...(d.approvalTypes.length ? { checkpoint: { in: d.approvalTypes } } : {}), ...(d.projectIds.length ? { projectId: { in: d.projectIds } } : {}), ...(d.departmentIds.length ? { departmentId: { in: d.departmentIds } } : {}) } } },
      include: { stage: { select: { requestId: true } } },
      take: 500,
    });
    let moved = 0;
    for (const s of seats) {
      await this.transact(async (tx) => {
        const request = await lockRequest(tx, s.stage.requestId);
        const stage = (await this.stages(tx, request)).find((x) => x.id === s.stageId);
        if (!stage || stage.status !== 'ACTIVE' || this.levelOf(stage).allowDelegation === false) return;
        const run = await this.run(tx, request, d.primaryUserId);
        if (await this.resolver.problem(d.backupUserId, run.ctx, { performerIds: request.performerIds, independent: this.independentFor(this.levelOf(stage), run.def, run.settings), db: tx }, tx)) return;
        if (!(await this.seat(run, stage.id, { userId: d.backupUserId, source: 'DELEGATION', reason: d.reason || 'Delegated', originalUserId: d.primaryUserId, delegationId: d.id }))) return;
        await tx.approvalStageApprover.update({ where: { id: s.id }, data: { status: 'DELEGATED', respondedAt: new Date() } });
        await audit(tx, { workspaceId: request.workspaceId, requestId: request.id, action: 'DELEGATED', actorId: d.primaryUserId, stageIndex: stage.sequence, notes: d.reason, metadata: { to: d.backupUserId, delegationId: d.id } });
        await this.notify(tx, request, 'approval.delegated', [d.backupUserId], d.primaryUserId, { level_name: stage.name });
        moved++;
      });
    }
    return moved;
  }

  /** Requests that were open before this engine existed go on here, under the workflow they were created with. */
  async adoptLegacy(): Promise<number> {
    const open = await this.prisma.approvalRequest.findMany({
      where: { engineVersion: 1, module: { not: 'IDEA' }, status: { in: ACTIVE_REQUEST } },
      include: { workflow: true },
      orderBy: { requestedAt: 'desc' },
      take: 500,
    });
    let moved = 0;
    for (const r of open) {
      try {
        let convertedHere = false;
        await this.transact(async (tx) => {
          const now = await lockRequest(tx, r.id);
          if (now.engineVersion !== 1) return;
          const settings = await this.context.settings(r.workspaceId, tx);
          const ctx = r.taskId ? await this.context.load(r.taskId, tx, settings.materialFields, r.submissionVersion) : null;
          const base = r.workflow?.definition
            ? normalizeDefinition(r.workflow.definition)
            : r.workflow
              ? legacyDefinition(r.workflow)
              : BUILT_IN;
          // Levels that were decided before stay decided
          const rawLevels = base.levels.length ? base.levels : BUILT_IN.levels;
          const levels = rawLevels.slice(Math.min(Math.max(0, (r.currentStage || 1) - 1), Math.max(0, rawLevels.length - 1)));
          const def = normalizeDefinition({ ...base, levels: levels.length ? levels : BUILT_IN.levels });
          const next = await tx.approvalRequest.update({
            where: { id: r.id },
            data: { engineVersion: 2, checkpoint: 'COMPLETION', definition: json(def), performerIds: [...new Set([r.requestedById, ...(ctx?.assigneeIds || [])])], snapshotHash: ctx?.hash || null, totalStages: Math.max(1, levels.length), currentStage: 1 },
          });
          await audit(tx, { workspaceId: r.workspaceId, requestId: r.id, action: 'REQUEST_ADOPTED', actorId: r.requestedById, notes: 'Continued after the approval system was upgraded.' });
          if (OPEN.includes(next.status)) await this.begin(tx, next, r.requestedById);
          convertedHere = true;
        });
        if (convertedHere) moved++;
      } catch (e: any) {
        // A second open request for the same task cannot stay open
        if (e?.code === 'P2002') await this.prisma.approvalRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledReason: 'A newer request for the same task exists.' } });
        else this.logger.warn(`Request ${r.id} could not be continued: ${e.message}`);
      }
    }
    return moved;
  }

  /** The state of the completion checkpoint of a task. */
  /** `db`: a caller's transaction, so uncommitted edits of the task are what drift is measured against. */
  async completionState(ctx: TaskContext, db: Tx | PrismaService = this.prisma): Promise<{ required: boolean; satisfied: boolean; request: ApprovalRequest | null; selection: Selection | null; changed: string[] }> {
    const list = await db.approvalRequest.findMany({ where: { taskId: ctx.taskId!, checkpoint: 'COMPLETION', status: { in: [...ACTIVE_REQUEST, 'APPROVED', 'REJECTED'] } }, orderBy: { requestedAt: 'desc' }, take: 5 });
    const active = list.find((r) => ACTIVE_REQUEST.includes(r.status));
    if (active) return { required: true, satisfied: false, request: active, selection: null, changed: [] };
    const approved = list.find((r) => r.status === 'APPROVED' && !r.invalidatedAt);
    if (approved) {
      const changed = await this.drift(approved, db);
      if (!changed.length) return { required: true, satisfied: true, request: approved, selection: null, changed: [] };
      return { required: true, satisfied: false, request: approved, selection: null, changed };
    }
    const settings = await this.context.settings(ctx.workspaceId, db);
    const rejected = list.find((r) => r.status === 'REJECTED') || null;
    if (!settings.enabled) return { required: false, satisfied: true, request: null, selection: null, changed: [] };
    // Approved before requests were kept
    if (ctx.task?.approvalStatus === 'APPROVED' && !list.length) return { required: true, satisfied: true, request: null, selection: null, changed: [] };
    const selection = await this.rules.select(ctx, 'COMPLETION', { explicit: Boolean(ctx.task?.requiresApproval), db });
    return { required: Boolean(selection.definition), satisfied: !selection.definition, request: rejected, selection, changed: [] };
  }
}

const PART_LABEL: Record<string, string> = {
  title: 'title',
  description: 'description',
  checklists: 'checklist',
  customValues: 'custom fields',
  attachments: 'attachments',
  proof: 'completion proof',
  assignees: 'assignees',
  project: 'project',
  department: 'department',
  priority: 'priority',
  dueDate: 'due date',
  timeLogs: 'time logs',
  tags: 'tags',
};
