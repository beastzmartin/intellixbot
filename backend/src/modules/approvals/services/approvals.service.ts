import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional, Inject, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { OutboxService } from '../../events/services/outbox.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { TaskCompletionEngineService } from '../../tasks/services/task-completion-engine.service';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  BulkApprovalActionDto,
  CreateApprovalCommentDto,
  CreateApprovalDelegationDto,
  CreateApprovalRequestDto,
  CreateApprovalWorkflowDto,
  ResubmitApprovalRequestDto,
  SubmitApprovalDecisionDto,
  UpdateApprovalSettingsDto,
  UpdateApprovalWorkflowDto,
} from '../dto/approval.dto';
import { ApprovalActionsService } from './approval-actions.service';
import { ApprovalContextService, MATERIAL_PARTS } from './approval-context.service';
import { ApprovalEngineService } from './approval-engine.service';
import { ApprovalQueryService, ListQuery } from './approval-query.service';
import { ApprovalRulesService, legacyDefinition } from './approval-rules.service';
import { applying, audit, bad, denied, json, notFound } from './approval-support';

/**
 * Entry point of the approvals module. PostgreSQL work is done by the engine; the branches named "dev" serve the
 * offline store that local development and unit tests use when no database is connected.
 */
@Injectable()
export class ApprovalsService {
  @Inject(forwardRef(() => ApprovalEngineService)) readonly engine!: ApprovalEngineService;
  @Inject(forwardRef(() => ApprovalRulesService)) readonly rules!: ApprovalRulesService;
  @Inject(forwardRef(() => ApprovalQueryService)) readonly queries!: ApprovalQueryService;
  @Inject(forwardRef(() => ApprovalContextService)) readonly context!: ApprovalContextService;
  @Inject(forwardRef(() => ApprovalActionsService)) readonly actions!: ApprovalActionsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly outboxService: OutboxService,
    @Optional() private readonly taskConfigService?: TaskConfigurationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() @Inject(forwardRef(() => TaskCompletionEngineService)) private readonly completionEngine?: TaskCompletionEngineService,
  ) {}

  private devRequest(id: string): any {
    return this.devStore?.isDevModeActive() ? this.devStore.approvals.get(id) : undefined;
  }

  // ---------------------------------------------------------------- workflows (earlier API, same rules)

  async createWorkflow(userId: string, workspaceId: string, dto: CreateApprovalWorkflowDto) {
    if (!dto.stages?.length) throw bad('STAGES_REQUIRED', 'At least one approval stage is required to create a workflow.');
    const rule = await this.rules.create(userId, workspaceId, { name: dto.name, description: dto.description, definition: legacyDefinition({ ...dto, autoCompleteAction: dto.autoCompleteAction ?? true }) });
    return this.workflow(dto.status && dto.status !== 'ACTIVE' ? rule : await this.rules.publish(userId, rule.id), dto.isDefault ? await this.makeDefault(userId, workspaceId, rule.id) : undefined);
  }

  private async makeDefault(userId: string, workspaceId: string, workflowId: string) {
    await this.updateSettings(userId, workspaceId, { defaultWorkflowId: workflowId });
    return true;
  }

  private workflow(r: any, isDefault?: boolean) {
    return {
      id: r.id,
      workspaceId: r.workspaceId,
      name: r.name,
      description: r.description,
      module: 'TASK',
      status: r.status === 'PUBLISHED' ? 'ACTIVE' : r.status === 'DISABLED' ? 'INACTIVE' : r.status,
      isActive: r.isActive,
      isDefault: isDefault ?? false,
      version: r.publishedVersion || 0,
      priority: r.priority,
      stages: r.definition.levels.map((l: any, i: number) => ({ ...l, stageIndex: i + 1, approverType: l.approvers[0]?.type, policy: l.mode })),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  async listWorkflows(userId: string, workspaceId: string, query?: { module?: string; status?: string }) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });
    if (query?.module && query.module !== 'TASK') return [];
    try {
      const [rows, st] = await Promise.all([
        this.prisma.approvalWorkflow.findMany({ where: { workspaceId, module: 'TASK', archivedAt: null, ...(query?.status === 'ACTIVE' ? { isActive: true, publishedVersion: { not: null } } : {}) }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] }),
        this.context.settings(workspaceId),
      ]);
      return rows.filter((r) => r.definition).map((r) => this.workflow({ ...r, status: r.publishedVersion ? (r.isActive ? 'PUBLISHED' : 'DISABLED') : 'DRAFT', definition: r.definition }, st.defaultWorkflowId === r.id));
    } catch (err: any) {
      if (this.devStore?.isDevModeActive()) return [];
      throw err;
    }
  }

  async getWorkflow(userId: string, id: string) {
    const r = await this.rules.get(userId, id);
    return { ...this.workflow(r), versions: r.versions };
  }

  async updateWorkflow(userId: string, id: string, dto: UpdateApprovalWorkflowDto) {
    const before = await this.rules.get(userId, id);
    const definition = dto.stages || dto.conditions || dto.scopeDepartmentIds || dto.scopeProjectIds ? legacyDefinition(dto) : undefined;
    let r: any = await this.rules.update(userId, id, { name: dto.name, description: dto.description, definition });
    if (before.publishedVersion && definition) r = await this.rules.publish(userId, id);
    return this.workflow(r);
  }

  async duplicateWorkflow(userId: string, id: string) {
    return this.workflow(await this.rules.duplicate(userId, id));
  }

  async setWorkflowStatus(userId: string, id: string, status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED') {
    return this.workflow(status === 'ARCHIVED' ? await this.rules.archive(userId, id) : await this.rules.setActive(userId, id, status === 'ACTIVE'));
  }

  async simulateWorkflow(userId: string, workspaceId: string, input: any) {
    return this.rules.simulate(userId, workspaceId, { values: { ...(input.attributes || {}), department: input.departmentId ? [input.departmentId] : [], project: input.projectId, priority: input.priority, assignee: input.employeeId ? [input.employeeId] : [] } });
  }

  // ---------------------------------------------------------------- requests

  async createApprovalRequest(userId: string, workspaceId: string, dto: CreateApprovalRequestDto): Promise<any> {
    if (dto.module === 'IDEA') throw denied('USE_IDEA_REVIEW', 'Open the idea to review it.');
    const dev = this.devStore?.isDevModeActive() ? this.devStore : null;
    const devTask = dev && dto.taskId ? dev.tasks.get(dto.taskId) : null;
    if (dev && (devTask || dev.isDevEntityId(workspaceId))) return this.createInDevStore(userId, workspaceId, dto, devTask);

    const task = dto.taskId ? await this.prisma.task.findUnique({ where: { id: dto.taskId }, select: { workspaceId: true, deletedAt: true } }) : null;
    if (dto.taskId && (!task || task.deletedAt)) throw notFound('TASK_NOT_FOUND', 'Task not found.');
    const ws = (workspaceId || '').trim() || task?.workspaceId || '';
    if (task && task.workspaceId !== ws) throw denied('WORKSPACE_MISMATCH', 'Task does not belong to the selected workspace.');
    if (dto.taskId) await this.queries.assertTaskOpen(userId, dto.taskId);
    if (dto.projectId && !(await this.prisma.project.count({ where: { id: dto.projectId, workspaceId: ws } }))) throw notFound('PROJECT_NOT_FOUND', 'Project not found.');
    const r = await this.engine.submit(userId, {
      workspaceId: ws,
      taskId: dto.taskId,
      workflowId: dto.workflowId,
      title: dto.taskId ? undefined : dto.title,
      module: dto.module,
      entityType: dto.entityType,
      entityId: dto.entityId || dto.projectId,
      projectId: dto.projectId,
      departmentId: dto.departmentId,
      priority: dto.priority,
      remarks: dto.evidenceDescription || dto.notes,
      evidenceUrls: dto.evidenceUrls,
      attachments: dto.attachments,
      idempotencyKey: dto.idempotencyKey,
    });
    if (!r) throw bad('APPROVAL_NOT_REQUIRED', 'No approval rule applies. The task can be completed directly.');
    return this.queries.details(userId, r.id);
  }

  private async createInDevStore(userId: string, workspaceId: string, dto: CreateApprovalRequestDto, devTask: any) {
    const store = this.devStore!;
    const task = devTask && !devTask.deletedAt ? devTask : null;
    const effectiveWorkspaceId = (workspaceId || '').trim() || task?.workspaceId;
    if (task && task.workspaceId !== effectiveWorkspaceId) throw denied('WORKSPACE_MISMATCH', 'Task does not belong to the selected workspace.');
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_SUBMIT, { workspaceId: effectiveWorkspaceId });
    const projectId = dto.projectId || task?.projectId;
    const project = projectId ? store.projects.get(projectId) || task?.project || null : null;
    const moduleType = dto.module || (dto.taskId ? 'TASK' : dto.projectId ? 'PROJECT' : 'GENERAL');
    const workflow: any = null;
    const matchedRule: any = null;
    const totalStages = 1;
    const computedDueAt = dto.dueAt ? new Date(dto.dueAt) : new Date(Date.now() + 48 * 3600 * 1000);
    const title = dto.title || (task ? `Task Approval: ${task.title}` : project ? `Project Approval: ${project.name}` : 'Approval Request');
      const now = new Date();
      const requester = store.findUserSummary(userId);
      const reqId = store.nextId('apr');
      const devReq: any = {
        id: reqId,
        workspaceId: effectiveWorkspaceId,
        title,
        module: moduleType,
        entityType: dto.entityType || (task ? 'TASK' : project ? 'PROJECT' : 'GENERAL'),
        entityId: dto.entityId || dto.taskId || dto.projectId || null,
        taskId: dto.taskId || null,
        projectId: dto.projectId || task?.projectId || null,
        departmentId: dto.departmentId || task?.departmentId || null,
        workflowId: workflow?.id || null,
        workflowVersion: workflow?.version || 1,
        workflow,
        ruleId: matchedRule?.id || null,
        requestedById: userId,
        requester: requester
          ? {
              id: requester.id,
              displayName: requester.displayName,
              avatarUrl: requester.avatarUrl || null,
              email: requester.email || null,
              phoneNumber: requester.phoneNumber || null,
            }
          : { id: userId, displayName: 'Requester' },
        priority: dto.priority || task?.priority || 'MEDIUM',
        status: 'PENDING',
        currentStage: 1,
        totalStages,
        submissionVersion: 1,
        requestedAt: now,
        dueAt: computedDueAt,
        notes: dto.notes || null,
        evidenceDescription: dto.evidenceDescription || null,
        evidenceUrls: dto.evidenceUrls ? JSON.stringify(dto.evidenceUrls) : null,
        decisions: [],
        submissions: [
          {
            id: store.nextId('asub'),
            requestId: reqId,
            version: 1,
            submittedById: userId,
            description: dto.evidenceDescription || dto.notes || 'Initial submission for approval.',
            evidenceUrls: dto.evidenceUrls ? JSON.stringify(dto.evidenceUrls) : null,
            attachments: dto.attachments ? JSON.stringify(dto.attachments) : null,
            notes: dto.notes || null,
            createdAt: now,
          },
        ],
        comments: [],
        auditLogs: [
          {
            id: store.nextId('aaud'),
            workspaceId: effectiveWorkspaceId,
            requestId: reqId,
            action: 'REQUEST_CREATED',
            actorId: userId,
            stageIndex: 1,
            toState: 'PENDING',
            notes: `Submitted approval request "${title}"`,
            createdAt: now,
          },
        ],
        task: task
          ? {
              id: task.id,
              taskKey: task.taskKey,
              title: task.title,
              priority: task.priority,
              status: task.status || null,
              project: project || task.project || null,
            }
          : null,
        createdAt: now,
        updatedAt: now,
      };
      store.approvals.set(reqId, devReq);
      if (task) {
        task.requiresApproval = true;
        task.approvalWorkflowId = workflow?.id || task.approvalWorkflowId || null;
        task.approvalStatus = 'SUBMITTED';
        task.updatedAt = now;
        const acts = store.taskActivities.get(task.id) || [];
        acts.unshift({
          id: store.nextId('tact'),
          workspaceId: effectiveWorkspaceId,
          taskId: task.id,
          actorId: userId,
          activityType: 'approval.requested',
          newValue: `Submitted for approval: ${title}`,
          createdAt: now,
        });
        store.taskActivities.set(task.id, acts);
      }
      await this.outboxService
        .recordEvent({
          eventType: 'approval.requested',
          workspaceId: effectiveWorkspaceId,
          actorId: userId,
          resourceType: 'approval',
          resourceId: devReq.id,
          resourceVersion: 1,
          data: {
            approvalRequestId: devReq.id,
            title: devReq.title,
            module: devReq.module,
            taskId: devReq.taskId,
            requestedById: userId,
            currentStage: 1,
            totalStages,
          },
        })
        .catch(() => null);
      return devReq;
  }

  async listRequests(userId: string, workspaceId: string, query: ListQuery = {}): Promise<any> {
    if (this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId)) {
      await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });
      const page = Math.max(1, Number(query.page || 1));
      const limit = Math.min(100, Math.max(1, Number(query.limit || 50)));
      const skip = (page - 1) * limit;
      let devItems = Array.from(this.devStore.approvals.values()).filter(
        (r) => r.workspaceId === workspaceId,
      );
      if (query.module) devItems = devItems.filter((r) => r.module === query.module);
      if (query.status) devItems = devItems.filter((r) => r.status === query.status);
      if (query.priority) devItems = devItems.filter((r) => r.priority === query.priority);
      if (query.projectId) devItems = devItems.filter((r) => r.projectId === query.projectId);
      if (query.departmentId) devItems = devItems.filter((r) => r.departmentId === query.departmentId);
      if (query.search?.trim()) {
        const q = query.search.trim().toLowerCase();
        devItems = devItems.filter(
          (r) =>
            String(r.title || '').toLowerCase().includes(q) ||
            String(r.notes || '').toLowerCase().includes(q) ||
            String(r.task?.title || '').toLowerCase().includes(q) ||
            String(r.task?.taskKey || '').toLowerCase().includes(q),
        );
      }
      const tab = query.tab || 'AWAITING_MY_APPROVAL';
      if (tab === 'AWAITING_MY_APPROVAL') {
        devItems = devItems.filter(
          (r) => ['PENDING', 'IN_REVIEW'].includes(r.status) && r.requestedById !== userId,
        );
      } else if (tab === 'ASSIGNED_TO_ME') {
        devItems = devItems.filter((r) => ['PENDING', 'IN_REVIEW'].includes(r.status));
      } else if (tab === 'SUBMITTED_BY_ME') {
        devItems = devItems.filter((r) => r.requestedById === userId);
      } else if (['APPROVED', 'REJECTED', 'CHANGES_REQUESTED'].includes(tab)) {
        devItems = devItems.filter((r) => r.status === tab);
      } else if (tab === 'OVERDUE') {
        const now = Date.now();
        devItems = devItems.filter(
          (r) => ['PENDING', 'IN_REVIEW'].includes(r.status) && r.dueAt && new Date(r.dueAt).getTime() < now,
        );
      }
      devItems.sort((a, b) => new Date(b.requestedAt || b.createdAt).getTime() - new Date(a.requestedAt || a.createdAt).getTime());
      const total = devItems.length;
      return {
        items: devItems.slice(skip, skip + limit),
        meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      };
    }
    return this.queries.list(userId, workspaceId, query);
  }

  async getRequestDetails(userId: string, requestId: string): Promise<any> {
    const devReq = this.devRequest(requestId);
    if (devReq) {
      await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId: devReq.workspaceId });
      const parsedStages = devReq.workflow
        ? JSON.parse(devReq.workflow.stages || '[]')
        : [];
      const currentStageDef =
        parsedStages.find((s: any) => s.stageIndex === devReq.currentStage) || parsedStages[0] || null;
      const eligibleApprovers = currentStageDef
        ? await this.resolveStageApprovers(devReq.workspaceId, currentStageDef, devReq.requestedById, {
            projectId: devReq.projectId || undefined,
            departmentId: devReq.departmentId || undefined,
          }).catch(() => [])
        : [];
      return {
        ...devReq,
        workflowStages: parsedStages,
        currentStageDefinition: currentStageDef,
        eligibleApprovers,
      };
    }
    return this.queries.details(userId, requestId);
  }

  async submitDecision(userId: string, requestId: string, dto: SubmitApprovalDecisionDto): Promise<any> {
    const devReq = this.devRequest(requestId);
    if (devReq) return this.submitDecisionInDevStore(userId, devReq, dto);
    await this.queries.assertVisible(userId, requestId);
    if (dto.decision === 'DELEGATE') {
      if (!dto.delegatedToId) throw bad('DELEGATE_REQUIRED', 'Choose who decides instead.');
      await this.engine.handOver(userId, requestId, { stageId: dto.stageId, toUserId: dto.delegatedToId, reason: dto.comment }, 'DELEGATE');
      return this.queries.details(userId, requestId).catch(() => ({ id: requestId }));
    }
    await this.engine.decide(userId, requestId, {
      decision: dto.decision,
      comment: dto.comment || dto.rejectionReason || dto.revisionInstructions,
      stageId: dto.stageId,
      submissionVersion: dto.submissionVersion,
      checklist: dto.checklist,
      attachments: dto.attachments,
      idempotencyKey: dto.idempotencyKey,
    });
    return this.queries.details(userId, requestId);
  }

  private async submitDecisionInDevStore(
    userId: string,
    devReq: any,
    dto: SubmitApprovalDecisionDto,
  ) {
    if (!this.devStore) {
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: 'Approval request not found.' });
    }
    if (devReq.status !== 'PENDING' && devReq.status !== 'IN_REVIEW') {
      throw new BadRequestException({
        code: 'APPROVAL_ALREADY_RESOLVED',
        message: `Approval request is already in ${devReq.status} status.`,
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_DECIDE, {
      workspaceId: devReq.workspaceId,
    });

    if (devReq.requestedById === userId && dto.decision === 'APPROVE') {
      const allowSelf = Boolean(devReq.workflow?.allowSelfApproval);
      if (!allowSelf) {
        const isOwner = await this.devOwner(userId, devReq.workspaceId);
        if (!isOwner) {
          throw new ForbiddenException({
            code: 'SELF_APPROVAL_DISALLOWED',
            message: 'Requester cannot self-approve their own submission without explicit permission.',
          });
        }
      }
    }

    if (dto.decision === 'APPROVE' && !dto.comment?.trim() && this.taskConfigService) {
      const cfg = await this.taskConfigService
        .resolveEffectiveConfiguration({
          workspaceId: devReq.workspaceId,
          departmentId: devReq.departmentId,
          projectId: devReq.projectId,
          userId,
        })
        .catch(() => null);
      if (cfg?.effective?.requireCommentOnApprove) {
        throw new BadRequestException({
          code: 'APPROVAL_COMMENT_REQUIRED',
          message: 'A review comment is required when approving this request.',
        });
      }
    }

    if (dto.decision === 'REJECT' && !dto.rejectionReason && !dto.comment) {
      throw new BadRequestException({
        code: 'REJECTION_REASON_REQUIRED',
        message: 'A rejection reason is mandatory when rejecting an approval request.',
      });
    }

    if (dto.decision === 'REQUEST_CHANGES' && !dto.revisionInstructions && !dto.comment) {
      throw new BadRequestException({
        code: 'REVISION_INSTRUCTIONS_REQUIRED',
        message: 'Revision instructions are mandatory when requesting changes.',
      });
    }

    const parsedStages = devReq.workflow ? JSON.parse(devReq.workflow.stages || '[]') : [];
    const currentStageDef =
      parsedStages.find((s: any) => s.stageIndex === devReq.currentStage) || null;
    if (
      currentStageDef &&
      (currentStageDef.approverType ||
        currentStageDef.approverId ||
        (Array.isArray(currentStageDef.approverIds) && currentStageDef.approverIds.length > 0))
    ) {
      const eligible = await this.resolveStageApprovers(
        devReq.workspaceId,
        currentStageDef,
        devReq.requestedById,
        { projectId: devReq.projectId || undefined, departmentId: devReq.departmentId || undefined },
      ).catch(() => []);
      if (eligible.length > 0 && !eligible.some((a) => a.id === userId)) {
        const isOwner = await this.devOwner(userId, devReq.workspaceId).catch(() => false);
        if (!isOwner) {
          throw new ForbiddenException({
            code: 'APPROVER_NOT_ELIGIBLE',
            message: 'You are not an assigned approver for this workflow stage.',
          });
        }
      }
    }

    const now = new Date();
    const approverUser = this.devStore.findUserSummary(userId);
    const decisions = Array.isArray(devReq.decisions) ? devReq.decisions : [];
    const existingIdx = decisions.findIndex(
      (d: any) =>
        d.stageIndex === devReq.currentStage &&
        d.approverId === userId &&
        d.submissionVersion === devReq.submissionVersion,
    );
    const decisionEntry = {
      id: existingIdx >= 0 ? decisions[existingIdx].id : this.devStore.nextId('adec'),
      requestId: devReq.id,
      stageIndex: devReq.currentStage,
      approverId: userId,
      approver: approverUser
        ? { id: approverUser.id, displayName: approverUser.displayName, avatarUrl: approverUser.avatarUrl || null }
        : { id: userId, displayName: 'Approver', avatarUrl: null },
      decision: dto.decision,
      comment: dto.comment || null,
      rejectionReason: dto.rejectionReason || null,
      revisionInstructions: dto.revisionInstructions || null,
      submissionVersion: devReq.submissionVersion,
      decidedAt: now,
    };
    if (existingIdx >= 0) decisions[existingIdx] = decisionEntry;
    else decisions.push(decisionEntry);
    devReq.decisions = decisions;

    const devTask = devReq.taskId ? this.devStore.tasks.get(devReq.taskId) : null;
    let nextStatus = devReq.status;
    let nextStage = devReq.currentStage;

    if (dto.decision === 'REJECT') {
      nextStatus = 'REJECTED';
      devReq.resolvedAt = now;
      devReq.resolvedById = userId;
      devReq.rejectionReason = dto.rejectionReason || dto.comment || null;
      if (devTask) {
        devTask.approvalStatus = 'REJECTED';
        devTask.updatedAt = now;
      }
    } else if (dto.decision === 'REQUEST_CHANGES') {
      nextStatus = 'CHANGES_REQUESTED';
      devReq.resolvedAt = now;
      devReq.resolvedById = userId;
      devReq.revisionNotes = dto.revisionInstructions || dto.comment || null;
      if (devTask) {
        devTask.approvalStatus = 'CHANGES_REQUESTED';
        devTask.updatedAt = now;
      }
    } else if (dto.decision === 'APPROVE') {
      const policy = currentStageDef?.policy || 'ANY_ONE';
      const approvedIds = new Set<string>(
        decisions
          .filter(
            (d: any) =>
              d.stageIndex === devReq.currentStage &&
              d.submissionVersion === devReq.submissionVersion &&
              d.decision === 'APPROVE',
          )
          .map((d: any) => d.approverId),
      );
      approvedIds.add(userId);

      let isStageSatisfied = true;
      if (policy === 'ALL' || policy === 'UNANIMOUS') {
        const eligible = await this.resolveStageApprovers(
          devReq.workspaceId,
          currentStageDef || {},
          devReq.requestedById,
          { projectId: devReq.projectId || undefined, departmentId: devReq.departmentId || undefined },
        ).catch(() => []);
        if (eligible.length > 0) {
          isStageSatisfied = eligible.every((e) => approvedIds.has(e.id));
        }
      } else if (policy === 'MINIMUM_COUNT' || policy === 'QUORUM') {
        const minCount = Math.max(
          1,
          Number(currentStageDef?.minApprovals || currentStageDef?.quorumCount || 1),
        );
        isStageSatisfied = approvedIds.size >= minCount;
      }

      if (!isStageSatisfied) {
        nextStatus = 'IN_REVIEW';
      } else if (devReq.currentStage >= devReq.totalStages) {
        nextStatus = 'APPROVED';
        devReq.resolvedAt = now;
        devReq.resolvedById = userId;
        if (devTask) {
          devTask.approvalStatus = 'APPROVED';
          devTask.updatedAt = now;
          const autoComplete = devReq.workflow?.autoCompleteAction !== false;
          if (this.completionEngine && autoComplete) {
            const readiness = await this.completionEngine
              .evaluateCompletionReadiness(userId, devTask.id, {
                skipPermissionCheck: true,
                bypassWholeTaskApprovalCheck: true,
              })
              .catch(() => null);
            if (readiness?.canComplete) {
              // The approved request is the authority to complete on the requester's behalf
              await applying.run({ taskId: devTask.id, checkpoint: 'COMPLETION', requestId: devReq.id }, () =>
                this.completionEngine!.completeTaskAuthoritatively(userId, devTask.id, {
                  skipPermissionCheck: true,
                  bypassWholeTaskApprovalCheck: true,
                  targetDoneStatusId: devReq.workflow?.approvedStatusId || undefined,
                  source: 'APPROVAL_FINAL',
                }),
              );
            }
          }
        }
      } else {
        nextStage = devReq.currentStage + 1;
        nextStatus = 'IN_REVIEW';
        if (devTask) {
          devTask.approvalStatus = 'IN_REVIEW';
          devTask.updatedAt = now;
        }
      }
    }

    devReq.status = nextStatus;
    devReq.currentStage = nextStage;
    devReq.updatedAt = now;
    devReq.auditLogs = Array.isArray(devReq.auditLogs) ? devReq.auditLogs : [];
    devReq.auditLogs.unshift({
      id: this.devStore.nextId('aaud'),
      workspaceId: devReq.workspaceId,
      requestId: devReq.id,
      action: `DECISION_${dto.decision}`,
      actorId: userId,
      stageIndex: nextStage,
      toState: nextStatus,
      notes: dto.comment || dto.rejectionReason || dto.revisionInstructions || null,
      createdAt: now,
    });

    await this.outboxService
      .recordEvent({
        eventType:
          dto.decision === 'APPROVE'
            ? 'approval.approved'
            : dto.decision === 'REJECT'
            ? 'approval.rejected'
            : 'approval.changes_requested',
        workspaceId: devReq.workspaceId,
        actorId: userId,
        resourceType: 'approval',
        resourceId: devReq.id,
        resourceVersion: devReq.submissionVersion,
        data: {
          approvalRequestId: devReq.id,
          taskId: devReq.taskId,
          requestedById: devReq.requestedById,
          title: devReq.title,
          status: nextStatus,
          stage: nextStage,
          decision: dto.decision,
        },
      })
      .catch(() => null);

    return devReq;
  }

  async resubmitRequest(userId: string, requestId: string, dto: ResubmitApprovalRequestDto): Promise<any> {
    const devReq = this.devRequest(requestId);
    if (devReq && this.devStore) {
      if (devReq.status !== 'CHANGES_REQUESTED') {
        throw new BadRequestException({
          code: 'INVALID_RESUBMIT_STATE',
          message: 'Only requests in CHANGES_REQUESTED status can be resubmitted.',
        });
      }
      if (devReq.requestedById !== userId) {
        throw new ForbiddenException({
          code: 'ONLY_REQUESTER_CAN_RESUBMIT',
          message: 'Only the original requester can resubmit this approval request.',
        });
      }
      const nextVer = (devReq.submissionVersion || 1) + 1;
      const now = new Date();
      devReq.submissionVersion = nextVer;
      devReq.status = 'IN_REVIEW';
      devReq.currentStage = devReq.workflow?.resubmissionMode === 'FIRST_STAGE' ? 1 : devReq.currentStage;
      devReq.resolvedAt = null;
      devReq.resolvedById = null;
      devReq.updatedAt = now;
      devReq.submissions = [
        {
          id: this.devStore.nextId('asub'),
          requestId,
          version: nextVer,
          submittedById: userId,
          description: dto.evidenceDescription || 'Resubmission with requested corrections.',
          notes: dto.notes || null,
          createdAt: now,
        },
        ...(devReq.submissions || []),
      ];
      const devTask = devReq.taskId ? this.devStore.tasks.get(devReq.taskId) : null;
      if (devTask) devTask.approvalStatus = 'IN_REVIEW';
      return devReq;
    }
    await this.queries.assertVisible(userId, requestId);
    await this.engine.resubmit(userId, requestId, { remarks: dto.evidenceDescription || dto.notes, evidenceUrls: dto.evidenceUrls, attachments: dto.attachments });
    return this.queries.details(userId, requestId);
  }

  async withdrawRequest(userId: string, requestId: string, reason?: string): Promise<any> {
    const devReq = this.devRequest(requestId);
    if (devReq && this.devStore) {
      if (devReq.status !== 'PENDING' && devReq.status !== 'IN_REVIEW') {
        throw new BadRequestException({
          code: 'CANNOT_WITHDRAW',
          message: `Cannot withdraw request currently in ${devReq.status} status.`,
        });
      }
      if (devReq.requestedById !== userId) {
        throw new ForbiddenException({
          code: 'ONLY_REQUESTER_CAN_WITHDRAW',
          message: 'Only the original requester can withdraw an approval request.',
        });
      }
      devReq.status = 'WITHDRAWN';
      devReq.cancelledAt = new Date();
      devReq.cancelledReason = reason || 'Withdrawn by requester.';
      const devTask = devReq.taskId ? this.devStore.tasks.get(devReq.taskId) : null;
      if (devTask) devTask.approvalStatus = 'NONE';
      return devReq;
    }
    await this.queries.assertVisible(userId, requestId);
    await this.engine.withdraw(userId, requestId, reason);
    return this.queries.details(userId, requestId);
  }

  async cancelRequest(userId: string, requestId: string, reason: string) {
    await this.queries.assertVisible(userId, requestId);
    await this.engine.cancel(userId, requestId, reason);
    return this.queries.details(userId, requestId);
  }

  async handOver(userId: string, requestId: string, kind: 'REASSIGN' | 'DELEGATE', d: { stageId?: string; fromUserId?: string; toUserId: string; reason?: string }) {
    await this.queries.assertVisible(userId, requestId);
    const r = await this.engine.handOver(userId, requestId, d, kind);
    return this.queries.details(userId, requestId).catch(() => ({ id: r.id, status: r.status }));
  }

  async escalate(userId: string, requestId: string, d: { stageId?: string; reason: string }) {
    await this.queries.assertVisible(userId, requestId);
    await this.engine.escalateNow(userId, requestId, d);
    return this.queries.details(userId, requestId);
  }

  async override(userId: string, requestId: string, d: { decision: 'APPROVE' | 'REJECT'; stageId?: string; reason: string }) {
    await this.queries.assertVisible(userId, requestId);
    await this.engine.override(userId, requestId, d);
    return this.queries.details(userId, requestId);
  }

  async retryBlocked(userId: string, requestId: string) {
    await this.queries.assertVisible(userId, requestId);
    await this.engine.retryBlocked(userId, requestId);
    return this.queries.details(userId, requestId);
  }

  async retryActions(userId: string, requestId: string) {
    const peek = await this.queries.assertVisible(userId, requestId);
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_MANAGE, { workspaceId: peek.workspaceId });
    await this.prisma.$transaction((tx) => audit(tx, { workspaceId: peek.workspaceId, requestId, action: 'ACTIONS_RETRIED', actorId: userId }));
    await this.actions.retry(requestId);
    return this.queries.details(userId, requestId);
  }

  async bulkAction(userId: string, workspaceId: string, dto: BulkApprovalActionDto) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_BULK, { workspaceId });
    if (dto.requestIds.length > 50) throw bad('TOO_MANY', 'Decide at most 50 requests at once.');
    if (!['APPROVE', 'REJECT'].includes(dto.action)) throw bad('INVALID_ACTION', 'Only approving and rejecting are possible in bulk.');
    const results = { successful: [] as string[], failed: [] as Array<{ id: string; code?: string; error: string }> };
    for (const id of [...new Set(dto.requestIds)]) {
      try {
        const peek = await this.queries.assertVisible(userId, id);
        if (peek.workspaceId !== workspaceId) throw notFound();
        await this.engine.decide(userId, id, { decision: dto.action as 'APPROVE' | 'REJECT', comment: dto.comment, bulk: true });
        results.successful.push(id);
      } catch (err: any) {
        results.failed.push({ id, code: err?.response?.code, error: err?.response?.message || 'Action failed' });
      }
    }
    return results;
  }

  async addComment(userId: string, requestId: string, dto: CreateApprovalCommentDto) {
    const peek = await this.queries.assertVisible(userId, requestId);
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.approvalComment.create({
        data: { requestId, authorId: userId, content: dto.content, isInternalOnly: dto.isInternalOnly ?? false, ...(dto.attachments?.length ? { attachments: json(dto.attachments) } : {}) },
        include: { author: { select: { id: true, displayName: true, avatarUrl: true } } },
      });
      await audit(tx, { workspaceId: peek.workspaceId, requestId, action: 'COMMENTED', actorId: userId, notes: dto.content.slice(0, 300) });
      return c;
    });
  }

  // ---------------------------------------------------------------- delegation

  async createDelegation(userId: string, workspaceId: string, dto: CreateApprovalDelegationDto) {
    const settings = await this.context.settings(workspaceId);
    if (!settings.allowDelegation) throw denied('DELEGATION_NOT_ALLOWED', 'Delegation is turned off in this workspace.');
    const primaryUserId = dto.primaryUserId || userId;
    await this.authz.assertPermission(userId, primaryUserId === userId ? PermissionKey.APPROVAL_DELEGATE : PermissionKey.APPROVAL_REASSIGN, { workspaceId });
    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);
    if (!(endDate > startDate)) throw bad('INVALID_DATES', 'End date must be after start date.');
    if (endDate <= new Date()) throw bad('INVALID_DATES', 'The delegation has already ended.');
    if (dto.backupUserId === primaryUserId) throw bad('SELF_DELEGATION', 'Choose somebody else.');
    for (const id of [primaryUserId, dto.backupUserId]) {
      const m = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: id } }, select: { status: true, memberType: true } });
      if (m?.status !== 'ACTIVE' || ['GUEST', 'EXTERNAL_CLIENT'].includes(m.memberType)) throw bad('DELEGATE_NOT_ELIGIBLE', 'Both people must be active members of this workspace.');
    }
    if (!(await this.authz.can(dto.backupUserId, PermissionKey.APPROVAL_DECIDE, { workspaceId }))) throw bad('DELEGATE_NOT_ELIGIBLE', 'That person may not decide approvals.');
    const [deps, projects] = await Promise.all([
      this.prisma.department.count({ where: { workspaceId, id: { in: dto.departmentIds || [] } } }),
      this.prisma.project.count({ where: { workspaceId, id: { in: dto.projectIds || [] } } }),
    ]);
    if (deps !== new Set(dto.departmentIds || []).size || projects !== new Set(dto.projectIds || []).size) throw bad('INVALID_SCOPE', 'A chosen department or project does not exist.');
    const d = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`delegation:${workspaceId}`}))`;
      // A chain of overlapping delegations must not come back to its start
      let next = [dto.backupUserId];
      const seen = new Set<string>(next);
      while (next.length) {
        const rows = await tx.approvalDelegation.findMany({ where: { workspaceId, primaryUserId: { in: next }, isActive: true, startDate: { lt: endDate }, endDate: { gt: startDate } }, select: { backupUserId: true } });
        if (rows.some((r) => r.backupUserId === primaryUserId)) throw bad('CIRCULAR_DELEGATION', 'This would form a circle of delegations.');
        next = rows.map((r) => r.backupUserId).filter((id) => !seen.has(id));
        next.forEach((id) => seen.add(id));
      }
      const created = await tx.approvalDelegation.create({
        data: { workspaceId, primaryUserId, backupUserId: dto.backupUserId, startDate, endDate, reason: dto.reason || null, departmentIds: dto.departmentIds || [], projectIds: dto.projectIds || [], approvalTypes: dto.approvalTypes || [], applyToExisting: dto.applyToExisting ?? false, createdById: userId },
        include: { primaryUser: { select: { id: true, displayName: true } }, backupUser: { select: { id: true, displayName: true } } },
      });
      await audit(tx, { workspaceId, action: 'DELEGATION_CREATED', actorId: userId, notes: `${created.primaryUser.displayName} to ${created.backupUser.displayName}`, metadata: { delegationId: created.id, startDate, endDate } });
      return created;
    });
    const moved = d.applyToExisting && startDate <= new Date() ? await this.engine.applyDelegation(d.id) : 0;
    return { ...d, movedRequests: moved };
  }

  async listDelegations(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });
    const all = await this.queries.seesAll(userId, workspaceId);
    const rows = await this.prisma.approvalDelegation.findMany({
      where: { workspaceId, ...(all ? {} : { OR: [{ primaryUserId: userId }, { backupUserId: userId }] }) },
      include: { primaryUser: { select: { id: true, displayName: true, avatarUrl: true } }, backupUser: { select: { id: true, displayName: true, avatarUrl: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const now = new Date();
    return rows.map((r) => ({ ...r, state: r.revokedAt ? 'ENDED' : r.endDate <= now ? 'EXPIRED' : !r.isActive ? 'ENDED' : r.startDate > now ? 'SCHEDULED' : 'ACTIVE' }));
  }

  async revokeDelegation(userId: string, delegationId: string) {
    const del = await this.prisma.approvalDelegation.findUnique({ where: { id: delegationId } });
    if (!del) throw notFound('DELEGATION_NOT_FOUND', 'Delegation not found.');
    if (del.primaryUserId !== userId) await this.authz.assertPermission(userId, PermissionKey.APPROVAL_REASSIGN, { workspaceId: del.workspaceId });
    const updated = await this.prisma.$transaction(async (tx) => {
      const d = await tx.approvalDelegation.update({ where: { id: delegationId }, data: { isActive: false, revokedAt: new Date() } });
      await audit(tx, { workspaceId: del.workspaceId, action: 'DELEGATION_REVOKED', actorId: userId, metadata: { delegationId } });
      return d;
    });
    // What the delegate has not decided goes back at once
    const seats = await this.prisma.approvalStageApprover.findMany({ where: { delegationId, status: 'PENDING' }, select: { id: true } });
    for (const s of seats) await this.engine.repairSeat(s.id);
    return updated;
  }

  // ---------------------------------------------------------------- settings and summary

  async getSettings(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });
    return this.context.settings(workspaceId);
  }

  async updateSettings(userId: string, workspaceId: string, dto: UpdateApprovalSettingsDto & { defaultWorkflowId?: string | null }) {
    if (!(await this.authz.can(userId, PermissionKey.APPROVAL_MANAGE, { workspaceId }))) await this.authz.assertPermission(userId, PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE, { workspaceId });
    if (dto.defaultWorkflowId && !(await this.prisma.approvalWorkflow.count({ where: { id: dto.defaultWorkflowId, workspaceId, archivedAt: null, publishedVersion: { not: null } } })))
      throw bad('RULE_NOT_PUBLISHED', 'The default policy must be a published rule.');
    for (const list of [dto.materialFields, dto.criticalFields]) if (list?.some((f) => !MATERIAL_PARTS.includes(f))) throw bad('INVALID_FIELD', 'Unknown task field.');
    if (dto.businessStart && dto.businessEnd && dto.businessStart >= dto.businessEnd) throw bad('INVALID_HOURS', 'Business hours end after they start.');
    const before = await this.context.settings(workspaceId);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.approvalSettings.update({
        where: { workspaceId },
        data: { ...dto, updatedById: userId, ...(dto.enabled === false && before.enabled ? { disabledAt: new Date() } : dto.enabled ? { disabledAt: null } : {}) },
      });
      const changed = Object.keys(dto).filter((k) => JSON.stringify((before as any)[k]) !== JSON.stringify((after as any)[k]));
      if (changed.length) await audit(tx, { workspaceId, action: 'SETTINGS_UPDATED', actorId: userId, notes: changed.join(', '), metadata: { before: Object.fromEntries(changed.map((k) => [k, (before as any)[k]])), after: Object.fromEntries(changed.map((k) => [k, (after as any)[k]])) } });
      return after;
    });
  }

  async getDashboardSummary(userId: string, workspaceId: string) {
    return this.queries.summary(userId, workspaceId);
  }

  // ---------------------------------------------------------------- offline store

  async resolveStageApprovers(workspaceId: string, stageDef: any, requesterId: string, context: { projectId?: string; departmentId?: string }): Promise<Array<{ id: string; displayName: string; role?: string; avatarUrl?: string | null }>> {
    if (!this.devStore?.isDevModeActive()) return [];
    const approverType = stageDef.approverType;
    const explicitIds = [...(stageDef.approverId ? [stageDef.approverId] : []), ...(Array.isArray(stageDef.approverIds) ? stageDef.approverIds : [])].filter(Boolean);
      const toInfo = (uid: string, fallbackName = 'Approver') => {
        const u = this.devStore!.findUserSummary(uid);
        return u
          ? { id: u.id, displayName: u.displayName || fallbackName, avatarUrl: u.avatarUrl || null }
          : null;
      };
      if ((approverType === 'SPECIFIC_USER' || explicitIds.length > 0) && explicitIds.length > 0) {
        return explicitIds.map((id) => toInfo(id)).filter(Boolean) as any;
      }
      if (approverType === 'REPORTING_MANAGER') {
        const mems = Array.from(this.devStore.memberships.values()).filter(
          (m: any) => m.workspaceId === workspaceId,
        );
        const mine = mems.find((m: any) => m.userId === requesterId);
        const mgrId = mine?.employee?.reportingManagerId || mine?.reportingManagerId;
        if (mgrId) {
          const mgr = toInfo(mgrId, 'Reporting Manager');
          if (mgr) return [mgr];
        }
      }
      if ((approverType === 'DEPARTMENT_HEAD' || approverType === 'DEPARTMENT_MANAGER') && context.departmentId) {
        const dept = this.devStore.departments.get(context.departmentId);
        if (dept?.managerId && dept.workspaceId === workspaceId) {
          const mgr = toInfo(dept.managerId, `${dept.name} Head`);
          if (mgr) return [mgr];
        }
      }
      if ((approverType === 'PROJECT_OWNER' || approverType === 'PROJECT_MANAGER') && context.projectId) {
        const prj = this.devStore.projects.get(context.projectId);
        if (prj?.ownerId) {
          const own = toInfo(prj.ownerId, 'Project Owner');
          if (own) return [own];
        }
      }
      const ws = this.devStore.workspaces.get(workspaceId);
      if (ws?.ownerId) {
        const own = toInfo(ws.ownerId, 'Workspace Owner');
        if (own) return [own];
      }
      return [];
  }

  private async devOwner(userId: string, workspaceId: string): Promise<boolean> {
    const ws = this.devStore?.workspaces.get(workspaceId);
    if (ws?.ownerId === userId) return true;
    return Array.from(this.devStore?.memberships.values() || []).some((m: any) => m.workspaceId === workspaceId && m.userId === userId && m.role?.key === 'OWNER');
  }
}
