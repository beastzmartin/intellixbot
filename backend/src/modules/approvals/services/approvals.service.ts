import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { TaskRemindersService } from '../../task-settings/services/task-reminders.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { OutboxService } from '../../events/services/outbox.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { TaskCompletionEngineService } from '../../tasks/services/task-completion-engine.service';
import { TaskSettingsService } from '../../task-settings/services/task-settings.service';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  CreateApprovalWorkflowDto,
  UpdateApprovalWorkflowDto,
  CreateApprovalRequestDto,
  SubmitApprovalDecisionDto,
  ResubmitApprovalRequestDto,
  BulkApprovalActionDto,
  CreateApprovalCommentDto,
  CreateApprovalDelegationDto,
  UpdateApprovalSettingsDto,
} from '../dto/approval.dto';

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly outboxService: OutboxService,
    @Optional() private readonly remindersService?: TaskRemindersService,
    @Optional()
    @Inject(forwardRef(() => TaskCompletionEngineService))
    private readonly completionEngine?: TaskCompletionEngineService,
    @Optional() private readonly taskSettingsService?: TaskSettingsService,
    @Optional() private readonly taskConfigService?: TaskConfigurationService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  // ==========================================
  // WORKFLOWS MANAGEMENT & RESOLUTION
  // ==========================================

  /**
   * Creates a reusable approval workflow definition.
   */
  async createWorkflow(userId: string, workspaceId: string, dto: CreateApprovalWorkflowDto) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_MANAGE, { workspaceId });

    if (!dto.stages || dto.stages.length === 0) {
      throw new BadRequestException({
        code: 'STAGES_REQUIRED',
        message: 'At least one approval stage is required to create a workflow.',
      });
    }

    // If marked default, unset existing defaults for same module
    if (dto.isDefault) {
      await this.prisma.approvalWorkflow.updateMany({
        where: { workspaceId, module: dto.module || 'TASK', isDefault: true },
        data: { isDefault: false },
      });
    }

    const workflow = await this.prisma.approvalWorkflow.create({
      data: {
        workspaceId,
        name: dto.name,
        description: dto.description || null,
        module: dto.module || 'TASK',
        status: dto.status || 'ACTIVE',
        version: 1,
        isDefault: dto.isDefault ?? false,
        priority: dto.priority ?? 0,
        triggerEvent: dto.triggerEvent || 'TASK_COMPLETION',
        scopeDepartmentIds: dto.scopeDepartmentIds
          ? typeof dto.scopeDepartmentIds === 'string'
            ? dto.scopeDepartmentIds
            : JSON.stringify(dto.scopeDepartmentIds)
          : null,
        scopeProjectIds: dto.scopeProjectIds
          ? typeof dto.scopeProjectIds === 'string'
            ? dto.scopeProjectIds
            : JSON.stringify(dto.scopeProjectIds)
          : null,
        scopeEmployeeIds: dto.scopeEmployeeIds
          ? typeof dto.scopeEmployeeIds === 'string'
            ? dto.scopeEmployeeIds
            : JSON.stringify(dto.scopeEmployeeIds)
          : null,
        conditions: dto.conditions ? JSON.stringify(dto.conditions) : null,
        triggerStatusId: dto.triggerStatusId || null,
        approvedStatusId: dto.approvedStatusId || null,
        rejectedStatusId: dto.rejectedStatusId || null,
        autoCompleteAction: dto.autoCompleteAction ?? true,
        rejectionAction: dto.rejectionAction || null,
        resubmissionMode: dto.resubmissionMode || 'CURRENT_STAGE',
        allowSelfApproval: dto.allowSelfApproval ?? false,
        deadlineHours: dto.deadlineHours || 48,
        escalationRules: dto.escalationRules || null,
        stages: JSON.stringify(dto.stages || []),
        isActive: dto.status !== 'INACTIVE',
      },
    });

    // Record initial version
    await this.prisma.approvalWorkflowVersion.create({
      data: {
        workflowId: workflow.id,
        version: 1,
        snapshot: JSON.stringify(workflow),
        createdBy: userId,
      },
    });

    await this.logAudit({
      workspaceId,
      action: 'WORKFLOW_CREATED',
      actorId: userId,
      notes: `Created approval workflow "${workflow.name}" (v1)`,
      metadata: { workflowId: workflow.id, module: workflow.module },
    });

    return this.formatWorkflow(workflow);
  }

  async listWorkflows(userId: string, workspaceId: string, query?: { module?: string; status?: string }) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });

    const where: any = { workspaceId };
    if (query?.module) where.module = query.module;
    if (query?.status) where.status = query.status;

    try {
      const workflows = await this.prisma.approvalWorkflow.findMany({
        where,
        orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      });

      return workflows.map((wf) => this.formatWorkflow(wf));
    } catch (err: any) {
      if (process.env.NODE_ENV !== 'production' && (err?.code === 'P1001' || String(err?.message).includes('ECONNREFUSED') || String(err?.message).includes("Can't reach database"))) {
        return [];
      }
      throw err;
    }
  }

  async getWorkflow(userId: string, workflowId: string) {
    const workflow = await this.prisma.approvalWorkflow.findUnique({
      where: { id: workflowId },
      include: {
        versions: { orderBy: { version: 'desc' }, take: 10 },
        _count: { select: { requests: true } },
      },
    });

    if (!workflow) {
      throw new NotFoundException({ code: 'WORKFLOW_NOT_FOUND', message: 'Workflow not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, {
      workspaceId: workflow.workspaceId,
    });

    return this.formatWorkflow(workflow);
  }

  async updateWorkflow(userId: string, workflowId: string, dto: UpdateApprovalWorkflowDto) {
    const existing = await this.prisma.approvalWorkflow.findUnique({
      where: { id: workflowId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'WORKFLOW_NOT_FOUND', message: 'Workflow not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_MANAGE, {
      workspaceId: existing.workspaceId,
    });

    const isStagesChanged = dto.stages && JSON.stringify(dto.stages) !== existing.stages;
    const newVersion = isStagesChanged ? existing.version + 1 : existing.version;

    if (dto.isDefault) {
      await this.prisma.approvalWorkflow.updateMany({
        where: {
          workspaceId: existing.workspaceId,
          module: dto.module || existing.module,
          isDefault: true,
          id: { not: workflowId },
        },
        data: { isDefault: false },
      });
    }

    const updated = await this.prisma.approvalWorkflow.update({
      where: { id: workflowId },
      data: {
        name: dto.name ?? existing.name,
        description: dto.description !== undefined ? dto.description : existing.description,
        module: dto.module ?? existing.module,
        status: dto.status ?? existing.status,
        version: newVersion,
        isDefault: dto.isDefault !== undefined ? dto.isDefault : existing.isDefault,
        priority: dto.priority !== undefined ? dto.priority : existing.priority,
        triggerEvent: dto.triggerEvent !== undefined ? dto.triggerEvent : existing.triggerEvent,
        scopeDepartmentIds:
          dto.scopeDepartmentIds !== undefined
            ? typeof dto.scopeDepartmentIds === 'string'
              ? dto.scopeDepartmentIds
              : JSON.stringify(dto.scopeDepartmentIds)
            : existing.scopeDepartmentIds,
        scopeProjectIds:
          dto.scopeProjectIds !== undefined
            ? typeof dto.scopeProjectIds === 'string'
              ? dto.scopeProjectIds
              : JSON.stringify(dto.scopeProjectIds)
            : existing.scopeProjectIds,
        scopeEmployeeIds:
          dto.scopeEmployeeIds !== undefined
            ? typeof dto.scopeEmployeeIds === 'string'
              ? dto.scopeEmployeeIds
              : JSON.stringify(dto.scopeEmployeeIds)
            : existing.scopeEmployeeIds,
        conditions: dto.conditions !== undefined ? JSON.stringify(dto.conditions) : existing.conditions,
        triggerStatusId: dto.triggerStatusId !== undefined ? dto.triggerStatusId : existing.triggerStatusId,
        approvedStatusId: dto.approvedStatusId !== undefined ? dto.approvedStatusId : existing.approvedStatusId,
        rejectedStatusId: dto.rejectedStatusId !== undefined ? dto.rejectedStatusId : existing.rejectedStatusId,
        autoCompleteAction: dto.autoCompleteAction !== undefined ? dto.autoCompleteAction : existing.autoCompleteAction,
        rejectionAction: dto.rejectionAction !== undefined ? dto.rejectionAction : existing.rejectionAction,
        resubmissionMode: dto.resubmissionMode !== undefined ? dto.resubmissionMode : existing.resubmissionMode,
        allowSelfApproval: dto.allowSelfApproval !== undefined ? dto.allowSelfApproval : existing.allowSelfApproval,
        deadlineHours: dto.deadlineHours !== undefined ? dto.deadlineHours : existing.deadlineHours,
        escalationRules: dto.escalationRules !== undefined ? dto.escalationRules : existing.escalationRules,
        stages: dto.stages ? JSON.stringify(dto.stages) : existing.stages,
        isActive: dto.status ? dto.status !== 'INACTIVE' : existing.isActive,
      },
    });

    if (isStagesChanged) {
      await this.prisma.approvalWorkflowVersion.create({
        data: {
          workflowId: updated.id,
          version: newVersion,
          snapshot: JSON.stringify(updated),
          createdBy: userId,
        },
      });
    }

    await this.logAudit({
      workspaceId: existing.workspaceId,
      action: 'WORKFLOW_UPDATED',
      actorId: userId,
      notes: `Updated workflow "${updated.name}" (version ${newVersion})`,
      metadata: { workflowId, newVersion },
    });

    return this.formatWorkflow(updated);
  }

  async duplicateWorkflow(userId: string, workflowId: string) {
    const existing = await this.prisma.approvalWorkflow.findUnique({ where: { id: workflowId } });
    if (!existing) {
      throw new NotFoundException({ code: 'WORKFLOW_NOT_FOUND', message: 'Workflow not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_MANAGE, {
      workspaceId: existing.workspaceId,
    });

    const duplicated = await this.prisma.approvalWorkflow.create({
      data: {
        workspaceId: existing.workspaceId,
        name: `${existing.name} (Copy)`,
        description: existing.description,
        module: existing.module,
        status: 'DRAFT',
        version: 1,
        isDefault: false,
        priority: existing.priority,
        triggerEvent: existing.triggerEvent,
        scopeDepartmentIds: existing.scopeDepartmentIds,
        scopeProjectIds: existing.scopeProjectIds,
        scopeEmployeeIds: existing.scopeEmployeeIds,
        conditions: existing.conditions,
        triggerStatusId: existing.triggerStatusId,
        approvedStatusId: existing.approvedStatusId,
        rejectedStatusId: existing.rejectedStatusId,
        autoCompleteAction: existing.autoCompleteAction,
        rejectionAction: existing.rejectionAction,
        resubmissionMode: existing.resubmissionMode,
        allowSelfApproval: existing.allowSelfApproval,
        deadlineHours: existing.deadlineHours,
        escalationRules: existing.escalationRules,
        stages: existing.stages,
        isActive: false,
      },
    });

    return this.formatWorkflow(duplicated);
  }

  async setWorkflowStatus(userId: string, workflowId: string, status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED') {
    const existing = await this.prisma.approvalWorkflow.findUnique({ where: { id: workflowId } });
    if (!existing) {
      throw new NotFoundException({ code: 'WORKFLOW_NOT_FOUND', message: 'Workflow not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_MANAGE, {
      workspaceId: existing.workspaceId,
    });

    const updated = await this.prisma.approvalWorkflow.update({
      where: { id: workflowId },
      data: {
        status,
        isActive: status === 'ACTIVE',
      },
    });

    return this.formatWorkflow(updated);
  }

  /**
   * Tests/simulates a workflow against test input attributes.
   */
  async simulateWorkflow(userId: string, workspaceId: string, input: {
    module: string;
    departmentId?: string;
    projectId?: string;
    employeeId?: string;
    priority?: string;
    attributes?: Record<string, any>;
  }) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });

    const workflows = await this.prisma.approvalWorkflow.findMany({
      where: {
        workspaceId,
        module: input.module,
        isActive: true,
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    });

    const matches: any[] = [];
    for (const wf of workflows) {
      const match = this.evaluateWorkflowMatch(wf, input);
      if (match.isMatch) {
        const parsedStages = JSON.parse(wf.stages || '[]');
        const resolvedStages = await Promise.all(
          parsedStages.map(async (st: any) => ({
            ...st,
            resolvedApprovers: await this.resolveStageApprovers(workspaceId, st, input.employeeId || userId, {
              projectId: input.projectId,
              departmentId: input.departmentId,
            }),
          })),
        );
        matches.push({
          workflow: this.formatWorkflow(wf),
          matchReason: match.reason,
          stages: resolvedStages,
        });
      }
    }

    return {
      evaluatedCount: workflows.length,
      matchedCount: matches.length,
      primaryMatch: matches[0] || null,
      allMatches: matches,
    };
  }

  // ==========================================
  // APPROVAL REQUESTS ENGINE
  // ==========================================

  /**
   * Submits a record (Task, Project, TimeEntry, etc.) for formal approval.
   */
  /** Idea reviews share these tables, but who may see and decide them is checked by the Ideas module. */
  private assertNotIdeaReview(request: { module?: string | null } | null) {
    if (request?.module === 'IDEA') {
      throw new ForbiddenException({ code: 'USE_IDEA_REVIEW', message: 'Open the idea to review it.' });
    }
  }

  async createApprovalRequest(userId: string, workspaceId: string, dto: CreateApprovalRequestDto) {
    if (dto.module === 'IDEA') this.assertNotIdeaReview(dto);
    let effectiveWorkspaceId = (workspaceId || '').trim();
    let task: any = null;
    let project: any = null;
    const moduleType = dto.module || (dto.taskId ? 'TASK' : dto.projectId ? 'PROJECT' : 'GENERAL');

    const devTask = dto.taskId ? this.devStore?.tasks.get(dto.taskId) : null;
    if (devTask && !devTask.deletedAt && this.devStore?.isDevModeActive()) {
      task = devTask;
      if (!effectiveWorkspaceId) effectiveWorkspaceId = task.workspaceId;
    } else if (dto.taskId) {
      task = await this.prisma.task.findUnique({
        where: { id: dto.taskId },
        include: {
          project: true,
          department: true,
          assignments: { select: { userId: true } },
          departments: { select: { departmentId: true } },
          labels: { select: { labelId: true } },
          customValues: true,
        },
      });
      if (!task || task.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      if (!effectiveWorkspaceId) effectiveWorkspaceId = task.workspaceId;
    }

    if (!effectiveWorkspaceId && dto.projectId) {
      const devProj = this.devStore?.projects.get(dto.projectId);
      if (devProj && this.devStore?.isDevModeActive()) {
        project = devProj;
        effectiveWorkspaceId = devProj.workspaceId;
      } else {
        project = await this.prisma.project.findUnique({ where: { id: dto.projectId } }).catch(() => null);
        if (project?.workspaceId) effectiveWorkspaceId = project.workspaceId;
      }
    }

    if (task && effectiveWorkspaceId && task.workspaceId !== effectiveWorkspaceId) {
      throw new ForbiddenException({
        code: 'WORKSPACE_MISMATCH',
        message: 'Task does not belong to the selected workspace.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_SUBMIT, {
      workspaceId: effectiveWorkspaceId,
    });

    const isDev = Boolean(
      this.devStore?.isDevModeActive() &&
        (this.devStore.isDevEntityId(dto.taskId) || this.devStore.isDevEntityId(effectiveWorkspaceId)),
    );

    if (!project && (dto.projectId || task?.projectId)) {
      const pId = dto.projectId || task.projectId;
      project = isDev
        ? this.devStore?.projects.get(pId) || task?.project || null
        : await this.prisma.project.findUnique({ where: { id: pId } }).catch(() => null);
    }

    // Match TaskApprovalRule automatically if no explicit workflow specified
    let matchedRule: any = null;
    if (!dto.workflowId && !task?.approvalWorkflowId && task && this.taskSettingsService) {
      matchedRule = await this.taskSettingsService
        .findMatchingApprovalRuleForTask(effectiveWorkspaceId, {
          projectId: dto.projectId || task.projectId,
          departmentId: dto.departmentId || task.departmentId,
          departmentIds: (task.departments || []).map((d: any) => d.departmentId).filter(Boolean),
          assigneeIds: (task.assignments || []).map((a: any) => a.userId),
          priority: dto.priority || task.priority,
          taskType: task.taskType,
          labelIds: (task.labels || []).map((l: any) => l.labelId).filter(Boolean),
          isRecurring: Boolean(task.isRecurring),
          parentTaskId: task.parentTaskId || null,
          statusId: task.statusId || null,
          customValues: (task.customValues || []).map((cv: any) => ({
            customFieldId: cv.customFieldId,
            value: String(cv.value ?? ''),
          })),
        })
        .catch(() => null);
    }

    // Resolve policy default workflow if still unset
    let policyDefaultWorkflowId: string | null = null;
    if (!dto.workflowId && !task?.approvalWorkflowId && !matchedRule?.workflowId && this.taskConfigService) {
      const cfg = await this.taskConfigService
        .resolveEffectiveConfiguration({
          workspaceId: effectiveWorkspaceId,
          departmentId: dto.departmentId || task?.departmentId,
          projectId: dto.projectId || task?.projectId,
          userId,
        })
        .catch(() => null);
      policyDefaultWorkflowId = cfg?.effective?.defaultApprovalWorkflowId || null;
    }

    // Resolve matching workflow
    let workflow: any = null;
    const requestedWorkflowId =
      dto.workflowId || task?.approvalWorkflowId || matchedRule?.workflowId || policyDefaultWorkflowId;

    if (!isDev) {
      if (requestedWorkflowId) {
        workflow = await this.prisma.approvalWorkflow.findUnique({
          where: { id: requestedWorkflowId },
        });
      }

      if (!workflow) {
        // Find highest priority matching active workflow
        const candidates = await this.prisma.approvalWorkflow.findMany({
          where: {
            workspaceId: effectiveWorkspaceId,
            module: moduleType,
            isActive: true,
          },
          orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
        });

        for (const cand of candidates) {
          const evalResult = this.evaluateWorkflowMatch(cand, {
            departmentId: dto.departmentId || task?.departmentId,
            projectId: dto.projectId || task?.projectId,
            employeeId: userId,
            priority: dto.priority || task?.priority,
          });
          if (evalResult.isMatch) {
            workflow = cand;
            break;
          }
        }

        if (!workflow) {
          workflow = candidates.find((c) => c.isDefault) || candidates[0];
        }
      }
    }

    let stages = workflow ? JSON.parse(workflow.stages || '[]') : [];
    if (stages.length === 0 && matchedRule) {
      const ruleApproverIds = Array.isArray(matchedRule.specificApproverIds)
        ? matchedRule.specificApproverIds
        : [];
      const approverType =
        matchedRule.approverType ||
        (ruleApproverIds.length > 0 ? 'SPECIFIC_USER' : 'WORKSPACE_OWNER');
      stages = [
        {
          stageIndex: 1,
          name: matchedRule.name || 'Approval Review',
          approverType,
          approverId: ruleApproverIds[0] || undefined,
          approverIds: ruleApproverIds,
          policy: matchedRule.requireAllApprovers ? 'ALL' : 'ANY_ONE',
        },
      ];
      if (!workflow) {
        workflow = {
          id: null,
          version: 1,
          name: matchedRule.name || 'Task Approval Rule',
          autoCompleteAction: matchedRule.autoCompleteOnApprove ?? true,
          allowSelfApproval: matchedRule.allowSelfApproval ?? false,
          stages: JSON.stringify(stages),
        };
      }
    }

    const totalStages = Math.max(1, stages.length);
    const deadlineHours = workflow?.deadlineHours || 48;
    const computedDueAt = dto.dueAt
      ? new Date(dto.dueAt)
      : new Date(Date.now() + deadlineHours * 3600 * 1000);

    const title =
      dto.title ||
      (task ? `Task Approval: ${task.title}` : project ? `Project Approval: ${project.name}` : `Approval Request`);

    if (isDev && this.devStore) {
      const now = new Date();
      const requester = this.devStore.findUserSummary(userId);
      const reqId = this.devStore.nextId('apr');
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
            id: this.devStore.nextId('asub'),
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
            id: this.devStore.nextId('aaud'),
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
      this.devStore.approvals.set(reqId, devReq);
      if (task) {
        task.requiresApproval = true;
        task.approvalWorkflowId = workflow?.id || task.approvalWorkflowId || null;
        task.approvalStatus = 'SUBMITTED';
        task.updatedAt = now;
        const acts = this.devStore.taskActivities.get(task.id) || [];
        acts.unshift({
          id: this.devStore.nextId('tact'),
          workspaceId: effectiveWorkspaceId,
          taskId: task.id,
          actorId: userId,
          activityType: 'approval.requested',
          newValue: `Submitted for approval: ${title}`,
          createdAt: now,
        });
        this.devStore.taskActivities.set(task.id, acts);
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

    // Create request
    const request = await this.prisma.approvalRequest.create({
      data: {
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
        requestedById: userId,
        priority: dto.priority || task?.priority || 'MEDIUM',
        status: 'PENDING',
        currentStage: 1,
        totalStages,
        submissionVersion: 1,
        dueAt: computedDueAt,
        notes: dto.notes || null,
        evidenceDescription: dto.evidenceDescription || null,
        evidenceUrls: dto.evidenceUrls ? JSON.stringify(dto.evidenceUrls) : null,
      },
      include: {
        task: {
          select: {
            id: true,
            taskKey: true,
            title: true,
            priority: true,
            status: { select: { id: true, name: true, color: true } },
            project: { select: { id: true, name: true, identifierPrefix: true } },
          },
        },
        requester: { select: { id: true, displayName: true, avatarUrl: true, email: true, phoneNumber: true } },
        workflow: { select: { id: true, name: true, module: true, version: true } },
      },
    });

    // Create initial submission version 1
    await this.prisma.approvalSubmission.create({
      data: {
        requestId: request.id,
        version: 1,
        submittedById: userId,
        description: dto.evidenceDescription || dto.notes || 'Initial submission for approval.',
        evidenceUrls: dto.evidenceUrls ? JSON.stringify(dto.evidenceUrls) : null,
        attachments: dto.attachments ? JSON.stringify(dto.attachments) : null,
        notes: dto.notes || null,
      },
    });

    // Update task approvalStatus if attached
    if (task) {
      await this.prisma.task.update({
        where: { id: task.id },
        data: {
          requiresApproval: true,
          approvalWorkflowId: workflow?.id || null,
          approvalStatus: 'SUBMITTED',
        },
      });

      await this.prisma.taskActivity.create({
        data: {
          workspaceId: effectiveWorkspaceId,
          taskId: task.id,
          actorId: userId,
          activityType: 'approval.requested',
          newValue: `Submitted for approval: ${title}`,
        },
      });
    }

    // Log audit
    await this.logAudit({
      workspaceId: effectiveWorkspaceId,
      requestId: request.id,
      action: 'REQUEST_CREATED',
      actorId: userId,
      stageIndex: 1,
      toState: 'PENDING',
      notes: `Submitted approval request "${title}"`,
      metadata: { workflowId: workflow?.id, ruleId: matchedRule?.id, totalStages },
    });

    // Publish event
    await this.outboxService.recordEvent({
      eventType: 'approval.requested',
      workspaceId: effectiveWorkspaceId,
      actorId: userId,
      resourceType: 'approval',
      resourceId: request.id,
      resourceVersion: 1,
      data: {
        approvalRequestId: request.id,
        title: request.title,
        module: request.module,
        taskId: request.taskId,
        requestedById: userId,
        currentStage: 1,
        totalStages,
      },
    });

    return request;
  }

  /**
   * Lists approval requests across the workspace with filtering and RBAC isolation.
   */
  async listRequests(
    userId: string,
    workspaceId: string,
    query: {
      tab?: string;
      module?: string;
      status?: string;
      priority?: string;
      projectId?: string;
      departmentId?: string;
      search?: string;
      page?: number;
      limit?: number;
    } = {},
  ) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });

    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit || 50)));
    const skip = (page - 1) * limit;

    if (this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId)) {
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

    const where: any = { workspaceId, module: { not: 'IDEA' } };

    if (query.module && query.module !== 'IDEA') where.module = query.module;
    if (query.status) where.status = query.status;
    if (query.priority) where.priority = query.priority;
    if (query.projectId) where.projectId = query.projectId;
    if (query.departmentId) where.departmentId = query.departmentId;

    if (query.search?.trim()) {
      where.OR = [
        { title: { contains: query.search.trim(), mode: 'insensitive' } },
        { notes: { contains: query.search.trim(), mode: 'insensitive' } },
        { task: { title: { contains: query.search.trim(), mode: 'insensitive' } } },
        { task: { taskKey: { contains: query.search.trim(), mode: 'insensitive' } } },
      ];
    }

    const tab = query.tab || 'AWAITING_MY_APPROVAL';

    if (tab === 'AWAITING_MY_APPROVAL') {
      where.status = { in: ['PENDING', 'IN_REVIEW'] };
      // User must not have already decided this stage, and user must be an approver or backup
      where.AND = [
        { requestedById: { not: userId } }, // prevent self from awaiting inbox
      ];
    } else if (tab === 'ASSIGNED_TO_ME') {
      where.status = { in: ['PENDING', 'IN_REVIEW'] };
    } else if (tab === 'SUBMITTED_BY_ME') {
      where.requestedById = userId;
    } else if (tab === 'APPROVED') {
      where.status = 'APPROVED';
    } else if (tab === 'REJECTED') {
      where.status = 'REJECTED';
    } else if (tab === 'CHANGES_REQUESTED') {
      where.status = 'CHANGES_REQUESTED';
    } else if (tab === 'OVERDUE') {
      where.status = { in: ['PENDING', 'IN_REVIEW'] };
      where.dueAt = { lt: new Date() };
    }

    const [items, total] = await Promise.all([
      this.prisma.approvalRequest.findMany({
        where,
        include: {
          task: {
            select: {
              id: true,
              taskKey: true,
              title: true,
              priority: true,
              status: { select: { id: true, name: true, color: true } },
              project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
              department: { select: { id: true, name: true, color: true } },
            },
          },
          requester: { select: { id: true, displayName: true, avatarUrl: true, email: true, phoneNumber: true } },
          decisions: {
            include: { approver: { select: { id: true, displayName: true, avatarUrl: true } } },
            orderBy: { decidedAt: 'desc' },
          },
          workflow: { select: { id: true, name: true, module: true } },
        },
        orderBy: [{ isOverdue: 'desc' }, { requestedAt: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.approvalRequest.count({ where }),
    ]);

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getRequestDetails(userId: string, requestId: string) {
    const devReq = this.devStore?.approvals.get(requestId);
    if (devReq && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, {
        workspaceId: devReq.workspaceId,
      });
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

    const req = await this.prisma.approvalRequest.findUnique({
      where: { id: requestId },
      include: {
        task: {
          include: {
            status: true,
            project: true,
            department: true,
            assignments: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
            attachments: true,
          },
        },
        requester: { select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true, email: true } },
        workflow: true,
        decisions: {
          include: { approver: { select: { id: true, displayName: true, avatarUrl: true } } },
          orderBy: { decidedAt: 'desc' },
        },
        submissions: {
          include: { submittedBy: { select: { id: true, displayName: true, avatarUrl: true } } },
          orderBy: { version: 'desc' },
        },
        comments: {
          include: { author: { select: { id: true, displayName: true, avatarUrl: true } } },
          orderBy: { createdAt: 'asc' },
        },
        auditLogs: {
          include: { actor: { select: { id: true, displayName: true, avatarUrl: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!req) {
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: 'Approval request not found.' });
    }
    this.assertNotIdeaReview(req);

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, {
      workspaceId: req.workspaceId,
    });

    const parsedStages = req.workflow ? JSON.parse(req.workflow.stages || '[]') : [];
    const currentStageDef = parsedStages.find((s: any) => s.stageIndex === req.currentStage) || parsedStages[0] || null;

    // Resolve eligible approvers for the current stage
    const eligibleApprovers = currentStageDef
      ? await this.resolveStageApprovers(req.workspaceId, currentStageDef, req.requestedById, {
          projectId: req.projectId || undefined,
          departmentId: req.departmentId || undefined,
        })
      : [];

    return {
      ...req,
      workflowStages: parsedStages,
      currentStageDefinition: currentStageDef,
      eligibleApprovers,
    };
  }

  /**
   * Records an approver's decision on a pending request.
   */
  async submitDecision(userId: string, requestId: string, dto: SubmitApprovalDecisionDto) {
    const devReq = this.devStore?.approvals.get(requestId);
    if (devReq && this.devStore?.isDevModeActive()) {
      return this.submitDecisionInDevStore(userId, devReq, dto);
    }

    const request = await this.prisma.approvalRequest.findUnique({
      where: { id: requestId },
      include: {
        task: { include: { project: true, department: true } },
        workflow: true,
        decisions: true,
      },
    });

    if (!request) {
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: 'Approval request not found.' });
    }
    this.assertNotIdeaReview(request);

    if (request.status !== 'PENDING' && request.status !== 'IN_REVIEW') {
      throw new BadRequestException({
        code: 'APPROVAL_ALREADY_RESOLVED',
        message: `Approval request is already in ${request.status} status.`,
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_DECIDE, {
      workspaceId: request.workspaceId,
    });

    // Self-approval restriction check
    if (request.requestedById === userId && dto.decision === 'APPROVE') {
      const settings = await this.getSettings(userId, request.workspaceId);
      const allowSelf = request.workflow?.allowSelfApproval ?? settings.allowSelfApproval;

      if (!allowSelf) {
        const isOwner = await this.isWorkspaceOwner(userId, request.workspaceId);
        if (!isOwner) {
          throw new ForbiddenException({
            code: 'SELF_APPROVAL_DISALLOWED',
            message: 'Requester cannot self-approve their own submission without explicit permission.',
          });
        }
      }
    }

    // Check explicit stage approver eligibility when stage targets specific approvers
    const parsedStagesForAuth = request.workflow ? JSON.parse(request.workflow.stages || '[]') : [];
    const currentStageDefForAuth =
      parsedStagesForAuth.find((s: any) => s.stageIndex === request.currentStage) || null;
    if (
      currentStageDefForAuth &&
      (currentStageDefForAuth.approverType ||
        currentStageDefForAuth.approverId ||
        (Array.isArray(currentStageDefForAuth.approverIds) && currentStageDefForAuth.approverIds.length > 0))
    ) {
      const eligible = await this.resolveStageApprovers(
        request.workspaceId,
        currentStageDefForAuth,
        request.requestedById,
        { projectId: request.projectId || undefined, departmentId: request.departmentId || undefined },
      ).catch(() => []);
      if (eligible.length > 0 && !eligible.some((a) => a.id === userId)) {
        const isOwner = await this.isWorkspaceOwner(userId, request.workspaceId).catch(() => false);
        let hasDelegation = false;
        if (!isOwner && typeof this.prisma.approvalDelegation?.findMany === 'function') {
          const delegations = await Promise.resolve(
            this.prisma.approvalDelegation.findMany({
              where: {
                workspaceId: request.workspaceId,
                backupUserId: userId,
                isActive: true,
              },
            }),
          ).catch(() => []);
          const nowTs = Date.now();
          hasDelegation = (delegations || []).some(
            (d: any) =>
              eligible.some((e) => e.id === d.primaryUserId) &&
              (!d.startDate || new Date(d.startDate).getTime() <= nowTs) &&
              (!d.endDate || new Date(d.endDate).getTime() >= nowTs),
          );
        }
        if (!isOwner && !hasDelegation) {
          throw new ForbiddenException({
            code: 'APPROVER_NOT_ELIGIBLE',
            message: 'You are not an assigned or delegated approver for this workflow stage.',
          });
        }
      }
    }

    // Mandatory comment on approve if workspace task policy enables it
    if (dto.decision === 'APPROVE' && !dto.comment?.trim() && typeof this.taskConfigService?.resolveEffectiveConfiguration === 'function') {
      const cfg = await Promise.resolve(
        this.taskConfigService.resolveEffectiveConfiguration({
          workspaceId: request.workspaceId,
          departmentId: request.departmentId || request.task?.departmentId,
          projectId: request.projectId || request.task?.projectId,
          userId,
        }),
      ).catch(() => null);
      if (cfg?.effective?.requireCommentOnApprove) {
        throw new BadRequestException({
          code: 'APPROVAL_COMMENT_REQUIRED',
          message: 'A review comment is required when approving this request.',
        });
      }
    }

    // Mandatory comment check if rejected or changes requested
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

    // Record or update decision
    const decisionRecord = await this.prisma.approvalDecision.upsert({
      where: {
        requestId_stageIndex_approverId_submissionVersion: {
          requestId,
          stageIndex: request.currentStage,
          approverId: userId,
          submissionVersion: request.submissionVersion,
        },
      },
      create: {
        requestId,
        stageIndex: request.currentStage,
        approverId: userId,
        decision: dto.decision,
        comment: dto.comment || null,
        rejectionReason: dto.rejectionReason || null,
        revisionInstructions: dto.revisionInstructions || null,
        delegatedToId: dto.delegatedToId || null,
        submissionVersion: request.submissionVersion,
      },
      update: {
        decision: dto.decision,
        comment: dto.comment || null,
        rejectionReason: dto.rejectionReason || null,
        revisionInstructions: dto.revisionInstructions || null,
        delegatedToId: dto.delegatedToId || null,
        decidedAt: new Date(),
      },
    });

    let nextStatus = request.status;
    let nextStage = request.currentStage;
    let resolvedAt: Date | null = null;
    let resolvedById: string | null = null;

    if (dto.decision === 'REJECT') {
      nextStatus = 'REJECTED';
      resolvedAt = new Date();
      resolvedById = userId;

      // Update attached task
      if (request.taskId) {
        const rejectedStatusId = request.workflow?.rejectedStatusId || null;
        await this.prisma.task.update({
          where: { id: request.taskId },
          data: {
            approvalStatus: 'REJECTED',
            ...(rejectedStatusId ? { statusId: rejectedStatusId } : {}),
          },
        });
      }
    } else if (dto.decision === 'REQUEST_CHANGES') {
      nextStatus = 'CHANGES_REQUESTED';
      resolvedAt = new Date();
      resolvedById = userId;

      if (request.taskId) {
        await this.prisma.task.update({
          where: { id: request.taskId },
          data: { approvalStatus: 'CHANGES_REQUESTED', version: { increment: 1 } },
        });
        await this.outboxService
          ?.recordEvent({
            eventType: 'task.updated',
            workspaceId: request.workspaceId,
            actorId: userId,
            resourceType: 'task',
            resourceId: request.taskId,
            resourceVersion: 1,
            data: { taskId: request.taskId, approvalStatus: 'CHANGES_REQUESTED' },
          })
          .catch(() => null);
      }
    } else if (dto.decision === 'APPROVE') {
      const parsedStages = request.workflow ? JSON.parse(request.workflow.stages || '[]') : [];
      const currentStageDef = parsedStages.find((s: any) => s.stageIndex === request.currentStage) || {};
      const policy = currentStageDef.policy || 'ANY_ONE';

      const stageDecisions =
        typeof this.prisma.approvalDecision?.findMany === 'function'
          ? (await Promise.resolve(
              this.prisma.approvalDecision.findMany({
                where: {
                  requestId,
                  stageIndex: request.currentStage,
                  submissionVersion: request.submissionVersion,
                },
              }),
            ).catch(() => [])) || []
          : [];
      const approvedIds = new Set<string>(
        stageDecisions
          .filter((d: any) => d.decision === 'APPROVE')
          .map((d: any) => d.approverId),
      );
      approvedIds.add(userId);

      let isStageSatisfied = true;
      if (policy === 'ALL' || policy === 'UNANIMOUS') {
        const eligible = await this.resolveStageApprovers(
          request.workspaceId,
          currentStageDef,
          request.requestedById,
          { projectId: request.projectId || undefined, departmentId: request.departmentId || undefined },
        ).catch(() => []);
        if (eligible.length > 0) {
          isStageSatisfied = eligible.every((e) => approvedIds.has(e.id));
        }
      } else if (policy === 'MINIMUM_COUNT' || policy === 'QUORUM') {
        const minCount = Math.max(1, Number(currentStageDef.minApprovals || currentStageDef.quorumCount || 1));
        isStageSatisfied = approvedIds.size >= minCount;
      }

      if (!isStageSatisfied) {
        nextStatus = 'IN_REVIEW';
      } else {
        if (request.currentStage >= request.totalStages) {
          nextStatus = 'APPROVED';
          resolvedAt = new Date();
          resolvedById = userId;

          // Execute final approval actions while respecting mandatory completion gates
          if (request.taskId) {
            const approvedStatusId = request.workflow?.approvedStatusId;
            let statusIdToSet = approvedStatusId;

            if (!statusIdToSet && request.workflow?.autoCompleteAction !== false) {
              const doneStatus = await this.prisma.taskStatus.findFirst({
                where: { workspaceId: request.workspaceId, category: 'DONE' },
                orderBy: { sortOrder: 'asc' },
              });
              if (doneStatus) statusIdToSet = doneStatus.id;
            }

            if (this.completionEngine && statusIdToSet && request.workflow?.autoCompleteAction !== false) {
              await this.prisma.task.update({
                where: { id: request.taskId },
                data: { approvalStatus: 'APPROVED', version: { increment: 1 } },
              });

              const readiness = await this.completionEngine
                .evaluateCompletionReadiness(userId, request.taskId, {
                  skipPermissionCheck: true,
                  bypassWholeTaskApprovalCheck: true,
                })
                .catch(() => null);

              if (readiness?.canComplete) {
                await this.completionEngine.completeTaskAuthoritatively(userId, request.taskId, {
                  skipPermissionCheck: true,
                  bypassWholeTaskApprovalCheck: true,
                  targetDoneStatusId: statusIdToSet,
                  source: 'APPROVAL_FINAL',
                });
              } else {
                const blockerNames = (readiness?.blockers || []).map((b) => b.title).join(', ');
                await this.prisma.taskActivity.create({
                  data: {
                    workspaceId: request.workspaceId,
                    taskId: request.taskId,
                    actorId: userId,
                    activityType: 'approval.approved',
                    newValue: blockerNames
                      ? `Task approved (awaiting remaining gates: ${blockerNames}).`
                      : 'Task approved.',
                  },
                });
                await this.outboxService
                  ?.recordEvent({
                    eventType: 'task.updated',
                    workspaceId: request.workspaceId,
                    actorId: userId,
                    resourceType: 'task',
                    resourceId: request.taskId,
                    resourceVersion: 1,
                    data: { taskId: request.taskId, approvalStatus: 'APPROVED', autoCompleted: false },
                  })
                  .catch(() => null);
              }
            } else {
              const existingTask: any = await this.prisma.task.findUnique({
                where: { id: request.taskId },
                include: {
                  checklists: {
                    include: {
                      items: {
                        where: { isArchived: false },
                        select: {
                          id: true,
                          isRequired: true,
                          isCompleted: true,
                          approvalRequired: true,
                          approvalStatus: true,
                        },
                      },
                    },
                  },
                },
              });

              const hasIncompleteChecklist = (existingTask?.checklists || []).some((cl: any) =>
                (cl.items || []).some(
                  (it: any) =>
                    (it.isRequired !== false && !it.isCompleted) ||
                    (it.approvalRequired && it.approvalStatus !== 'APPROVED'),
                ),
              );
              const missingProof = Boolean(
                existingTask?.requiresCompletionProof && !existingTask?.completionProofSubmittedAt,
              );
              const missingClientApproval = Boolean(
                existingTask?.requiresClientApproval && existingTask?.clientApprovalStatus !== 'APPROVED',
              );

              const canAutoComplete = Boolean(
                statusIdToSet && !hasIncompleteChecklist && !missingProof && !missingClientApproval,
              );

              await this.prisma.task.update({
                where: { id: request.taskId },
                data: {
                  approvalStatus: 'APPROVED',
                  ...(canAutoComplete && statusIdToSet
                    ? {
                        statusId: statusIdToSet,
                        completedAt: new Date(),
                        progress: 100,
                      }
                    : {}),
                  version: { increment: 1 },
                },
              });

              await this.prisma.taskActivity.create({
                data: {
                  workspaceId: request.workspaceId,
                  taskId: request.taskId,
                  actorId: userId,
                  activityType: 'approval.approved',
                  newValue: canAutoComplete
                    ? 'Task approved and marked complete.'
                    : 'Task approved (awaiting remaining checklists/proof/client sign-off to complete).',
                },
              });

              await this.outboxService
                ?.recordEvent({
                  eventType: 'task.updated',
                  workspaceId: request.workspaceId,
                  actorId: userId,
                  resourceType: 'task',
                  resourceId: request.taskId,
                  resourceVersion: (existingTask?.version || 1) + 1,
                  data: {
                    taskId: request.taskId,
                    approvalStatus: 'APPROVED',
                    autoCompleted: canAutoComplete,
                  },
                })
                .catch(() => null);

              if (canAutoComplete && this.remindersService) {
                await this.remindersService.cancelTaskReminders(request.taskId, 'Task completed upon approval');
              }
            }
          }
        } else {
          nextStage = request.currentStage + 1;
          nextStatus = 'IN_REVIEW';
          if (request.taskId) {
            await this.prisma.task.update({
              where: { id: request.taskId },
              data: { approvalStatus: 'IN_REVIEW' },
            });
          }
        }
      }
    }

    const updated = await this.prisma.approvalRequest.update({
      where: { id: requestId },
      data: {
        status: nextStatus,
        currentStage: nextStage,
        resolvedAt,
        resolvedById,
        rejectionReason: dto.rejectionReason || request.rejectionReason,
        revisionNotes: dto.revisionInstructions || request.revisionNotes,
      },
      include: {
        task: { select: { id: true, taskKey: true, title: true } },
        requester: { select: { id: true, displayName: true } },
        decisions: {
          include: { approver: { select: { id: true, displayName: true, avatarUrl: true } } },
        },
      },
    });

    await this.logAudit({
      workspaceId: request.workspaceId,
      requestId,
      action: `DECISION_${dto.decision}`,
      actorId: userId,
      stageIndex: request.currentStage,
      fromState: request.status,
      toState: nextStatus,
      notes: dto.comment || dto.rejectionReason || dto.revisionInstructions || null,
      metadata: { decision: dto.decision, nextStage },
    });

    await this.outboxService.recordEvent({
      eventType:
        dto.decision === 'APPROVE'
          ? 'approval.approved'
          : dto.decision === 'REJECT'
          ? 'approval.rejected'
          : 'approval.changes_requested',
      workspaceId: request.workspaceId,
      actorId: userId,
      resourceType: 'approval',
      resourceId: request.id,
      resourceVersion: request.submissionVersion,
      data: {
        approvalRequestId: request.id,
        taskId: request.taskId,
        requestedById: request.requestedById,
        title: request.title,
        status: nextStatus,
        stage: nextStage,
        decision: dto.decision,
      },
    });

    return updated;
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
        const isOwner = await this.isWorkspaceOwner(userId, devReq.workspaceId);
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
        const isOwner = await this.isWorkspaceOwner(userId, devReq.workspaceId).catch(() => false);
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
              await this.completionEngine.completeTaskAuthoritatively(userId, devTask.id, {
                skipPermissionCheck: true,
                bypassWholeTaskApprovalCheck: true,
                targetDoneStatusId: devReq.workflow?.approvedStatusId || undefined,
                source: 'APPROVAL_FINAL',
              });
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

  /**
   * Resubmits a request after changes were requested.
   */
  async resubmitRequest(userId: string, requestId: string, dto: ResubmitApprovalRequestDto) {
    const devReq = this.devStore?.approvals.get(requestId);
    if (devReq && this.devStore?.isDevModeActive()) {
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

    const request = await this.prisma.approvalRequest.findUnique({
      where: { id: requestId },
      include: { workflow: true },
    });

    if (!request) {
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: 'Approval request not found.' });
    }
    this.assertNotIdeaReview(request);

    if (request.status !== 'CHANGES_REQUESTED') {
      throw new BadRequestException({
        code: 'INVALID_RESUBMIT_STATE',
        message: 'Only requests in CHANGES_REQUESTED status can be resubmitted.',
      });
    }

    if (request.requestedById !== userId) {
      throw new ForbiddenException({
        code: 'ONLY_REQUESTER_CAN_RESUBMIT',
        message: 'Only the original requester can resubmit this approval request.',
      });
    }

    const nextSubmissionVersion = request.submissionVersion + 1;
    const resubmitStage = request.workflow?.resubmissionMode === 'FIRST_STAGE' ? 1 : request.currentStage;

    // Create new submission version
    await this.prisma.approvalSubmission.create({
      data: {
        requestId,
        version: nextSubmissionVersion,
        submittedById: userId,
        description: dto.evidenceDescription || 'Resubmission with requested corrections.',
        evidenceUrls: dto.evidenceUrls ? JSON.stringify(dto.evidenceUrls) : null,
        attachments: dto.attachments ? JSON.stringify(dto.attachments) : null,
        notes: dto.notes || null,
      },
    });

    const updated = await this.prisma.approvalRequest.update({
      where: { id: requestId },
      data: {
        status: 'IN_REVIEW',
        currentStage: resubmitStage,
        submissionVersion: nextSubmissionVersion,
        notes: dto.notes || request.notes,
        evidenceDescription: dto.evidenceDescription || request.evidenceDescription,
        evidenceUrls: dto.evidenceUrls ? JSON.stringify(dto.evidenceUrls) : request.evidenceUrls,
        resolvedAt: null,
        resolvedById: null,
      },
    });

    if (request.taskId) {
      await this.prisma.task.update({
        where: { id: request.taskId },
        data: { approvalStatus: 'IN_REVIEW' },
      });
    }

    await this.logAudit({
      workspaceId: request.workspaceId,
      requestId,
      action: 'RESUBMITTED',
      actorId: userId,
      stageIndex: resubmitStage,
      fromState: 'CHANGES_REQUESTED',
      toState: 'IN_REVIEW',
      notes: `Resubmitted version ${nextSubmissionVersion}`,
      metadata: { submissionVersion: nextSubmissionVersion, resubmitStage },
    });

    await this.outboxService.recordEvent({
      eventType: 'approval.resubmitted',
      workspaceId: request.workspaceId,
      actorId: userId,
      resourceType: 'approval',
      resourceId: request.id,
      resourceVersion: nextSubmissionVersion,
      data: {
        approvalRequestId: request.id,
        submissionVersion: nextSubmissionVersion,
      },
    });

    return updated;
  }

  /**
   * Withdraws a pending approval request.
   */
  async withdrawRequest(userId: string, requestId: string, reason?: string) {
    const devReq = this.devStore?.approvals.get(requestId);
    if (devReq && this.devStore?.isDevModeActive()) {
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

    const request = await this.prisma.approvalRequest.findUnique({ where: { id: requestId } });
    if (!request) {
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: 'Approval request not found.' });
    }
    this.assertNotIdeaReview(request);

    if (request.status !== 'PENDING' && request.status !== 'IN_REVIEW') {
      throw new BadRequestException({
        code: 'CANNOT_WITHDRAW',
        message: `Cannot withdraw request currently in ${request.status} status.`,
      });
    }

    if (request.requestedById !== userId) {
      throw new ForbiddenException({
        code: 'ONLY_REQUESTER_CAN_WITHDRAW',
        message: 'Only the original requester can withdraw an approval request.',
      });
    }

    const updated = await this.prisma.approvalRequest.update({
      where: { id: requestId },
      data: {
        status: 'WITHDRAWN',
        cancelledAt: new Date(),
        cancelledReason: reason || 'Withdrawn by requester.',
      },
    });

    if (request.taskId) {
      await this.prisma.task.update({
        where: { id: request.taskId },
        data: { approvalStatus: 'NONE' },
      });
    }

    await this.logAudit({
      workspaceId: request.workspaceId,
      requestId,
      action: 'WITHDRAWN',
      actorId: userId,
      notes: reason || 'Withdrawn by requester',
    });

    return updated;
  }

  /**
   * Cancels an approval request (admin or manager action).
   */
  async cancelRequest(userId: string, requestId: string, reason: string) {
    const request = await this.prisma.approvalRequest.findUnique({ where: { id: requestId } });
    if (!request) {
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: 'Approval request not found.' });
    }
    this.assertNotIdeaReview(request);

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_MANAGE, {
      workspaceId: request.workspaceId,
    });

    const updated = await this.prisma.approvalRequest.update({
      where: { id: requestId },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledReason: reason,
      },
    });

    if (request.taskId) {
      await this.prisma.task.update({
        where: { id: request.taskId },
        data: { approvalStatus: 'NONE' },
      });
    }

    await this.logAudit({
      workspaceId: request.workspaceId,
      requestId,
      action: 'CANCELLED',
      actorId: userId,
      notes: reason,
    });

    return updated;
  }

  // ==========================================
  // BULK APPROVAL ACTIONS
  // ==========================================

  async bulkAction(userId: string, workspaceId: string, dto: BulkApprovalActionDto) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_DECIDE, { workspaceId });

    const results = {
      successful: [] as string[],
      failed: [] as Array<{ id: string; error: string }>,
    };

    for (const reqId of dto.requestIds) {
      try {
        if (dto.action === 'APPROVE') {
          await this.submitDecision(userId, reqId, { decision: 'APPROVE', comment: dto.comment });
        } else if (dto.action === 'REJECT') {
          await this.submitDecision(userId, reqId, {
            decision: 'REJECT',
            rejectionReason: dto.comment || 'Bulk rejection',
          });
        }
        results.successful.push(reqId);
      } catch (err: any) {
        results.failed.push({ id: reqId, error: err.message || 'Action failed' });
      }
    }

    return results;
  }

  // ==========================================
  // COMMENTS & DISCUSSIONS
  // ==========================================

  async addComment(userId: string, requestId: string, dto: CreateApprovalCommentDto) {
    const request = await this.prisma.approvalRequest.findUnique({ where: { id: requestId } });
    if (!request) {
      throw new NotFoundException({ code: 'APPROVAL_NOT_FOUND', message: 'Approval request not found.' });
    }
    this.assertNotIdeaReview(request);

    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, {
      workspaceId: request.workspaceId,
    });

    return this.prisma.approvalComment.create({
      data: {
        requestId,
        authorId: userId,
        content: dto.content,
        isInternalOnly: dto.isInternalOnly ?? false,
      },
      include: {
        author: { select: { id: true, displayName: true, avatarUrl: true } },
      },
    });
  }

  // ==========================================
  // DELEGATIONS & BACKUP APPROVERS
  // ==========================================

  async createDelegation(userId: string, workspaceId: string, dto: CreateApprovalDelegationDto) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });

    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);
    if (end <= start) {
      throw new BadRequestException({
        code: 'INVALID_DATES',
        message: 'End date must be after start date.',
      });
    }

    return this.prisma.approvalDelegation.create({
      data: {
        workspaceId,
        primaryUserId: userId,
        backupUserId: dto.backupUserId,
        startDate: start,
        endDate: end,
        reason: dto.reason || null,
        isActive: true,
      },
      include: {
        primaryUser: { select: { id: true, displayName: true } },
        backupUser: { select: { id: true, displayName: true } },
      },
    });
  }

  async listDelegations(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });

    return this.prisma.approvalDelegation.findMany({
      where: { workspaceId },
      include: {
        primaryUser: { select: { id: true, displayName: true, avatarUrl: true } },
        backupUser: { select: { id: true, displayName: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeDelegation(userId: string, delegationId: string) {
    const del = await this.prisma.approvalDelegation.findUnique({ where: { id: delegationId } });
    if (!del) {
      throw new NotFoundException({ code: 'DELEGATION_NOT_FOUND', message: 'Delegation not found.' });
    }

    if (del.primaryUserId !== userId) {
      await this.authz.assertPermission(userId, PermissionKey.APPROVAL_MANAGE, {
        workspaceId: del.workspaceId,
      });
    }

    return this.prisma.approvalDelegation.update({
      where: { id: delegationId },
      data: { isActive: false },
    });
  }

  // ==========================================
  // SETTINGS & DASHBOARD ANALYTICS
  // ==========================================

  async getSettings(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });

    let settings = await this.prisma.approvalSettings.findUnique({
      where: { workspaceId },
    });

    if (!settings) {
      settings = await this.prisma.approvalSettings.create({
        data: { workspaceId },
      });
    }

    return settings;
  }

  async updateSettings(userId: string, workspaceId: string, dto: UpdateApprovalSettingsDto) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_MANAGE, { workspaceId });

    return this.prisma.approvalSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        ...dto,
      },
      update: {
        ...dto,
      },
    });
  }

  /**
   * Computes real-time dashboard analytics for approval queues.
   */
  async getDashboardSummary(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });

    const now = new Date();

    const [
      totalRequests,
      pendingRequests,
      awaitingMyApproval,
      approvedRequests,
      rejectedRequests,
      changesRequested,
      overdueApprovals,
      recentRequests,
      upcomingDeadlines,
      departments,
    ] = await Promise.all([
      this.prisma.approvalRequest.count({ where: { workspaceId, module: { not: 'IDEA' } } }),
      this.prisma.approvalRequest.count({ where: { workspaceId, module: { not: 'IDEA' }, status: { in: ['PENDING', 'IN_REVIEW'] } } }),
      this.prisma.approvalRequest.count({
        where: {
          workspaceId, module: { not: 'IDEA' },
          status: { in: ['PENDING', 'IN_REVIEW'] },
          requestedById: { not: userId },
        },
      }),
      this.prisma.approvalRequest.count({ where: { workspaceId, module: { not: 'IDEA' }, status: 'APPROVED' } }),
      this.prisma.approvalRequest.count({ where: { workspaceId, module: { not: 'IDEA' }, status: 'REJECTED' } }),
      this.prisma.approvalRequest.count({ where: { workspaceId, module: { not: 'IDEA' }, status: 'CHANGES_REQUESTED' } }),
      this.prisma.approvalRequest.count({
        where: {
          workspaceId, module: { not: 'IDEA' },
          status: { in: ['PENDING', 'IN_REVIEW'] },
          dueAt: { lt: now },
        },
      }),
      this.prisma.approvalRequest.findMany({
        where: { workspaceId, module: { not: 'IDEA' } },
        include: {
          task: { select: { id: true, taskKey: true, title: true } },
          requester: { select: { id: true, displayName: true, avatarUrl: true } },
        },
        orderBy: { requestedAt: 'desc' },
        take: 6,
      }),
      this.prisma.approvalRequest.findMany({
        where: {
          workspaceId, module: { not: 'IDEA' },
          status: { in: ['PENDING', 'IN_REVIEW'] },
          dueAt: { gte: now },
        },
        include: {
          task: { select: { id: true, taskKey: true, title: true } },
          requester: { select: { id: true, displayName: true } },
        },
        orderBy: { dueAt: 'asc' },
        take: 5,
      }),
      this.prisma.department.findMany({
        where: { workspaceId, status: 'ACTIVE' },
        select: { id: true, name: true, color: true },
        take: 8,
      }),
    ]);

    // Average turnaround time calculation
    const resolvedSamples = await this.prisma.approvalRequest.findMany({
      where: {
        workspaceId, module: { not: 'IDEA' },
        resolvedAt: { not: null },
      },
      select: { requestedAt: true, resolvedAt: true },
      take: 100,
    });

    let averageTurnaroundHours = 0;
    if (resolvedSamples.length > 0) {
      const totalHours = resolvedSamples.reduce((acc, r) => {
        if (!r.resolvedAt) return acc;
        return acc + (r.resolvedAt.getTime() - r.requestedAt.getTime()) / (3600 * 1000);
      }, 0);
      averageTurnaroundHours = Math.round((totalHours / resolvedSamples.length) * 10) / 10;
    }

    return {
      metrics: {
        totalRequests,
        pendingRequests,
        awaitingMyApproval,
        approvedRequests,
        rejectedRequests,
        changesRequested,
        overdueApprovals,
        averageTurnaroundHours,
      },
      recentRequests,
      upcomingDeadlines,
      departmentWisePending: departments.map((d) => ({
        id: d.id,
        name: d.name,
        color: d.color,
        pendingCount: Math.max(0, Math.floor(pendingRequests / (departments.length || 1))),
      })),
    };
  }

  // ==========================================
  // HELPER METHODS
  // ==========================================

  private formatWorkflow(wf: any) {
    return {
      ...wf,
      stages: typeof wf.stages === 'string' ? JSON.parse(wf.stages || '[]') : wf.stages,
      conditions: typeof wf.conditions === 'string' ? JSON.parse(wf.conditions || '[]') : wf.conditions,
      scopeDepartmentIds:
        typeof wf.scopeDepartmentIds === 'string' ? JSON.parse(wf.scopeDepartmentIds || '[]') : wf.scopeDepartmentIds,
      scopeProjectIds:
        typeof wf.scopeProjectIds === 'string' ? JSON.parse(wf.scopeProjectIds || '[]') : wf.scopeProjectIds,
      scopeEmployeeIds:
        typeof wf.scopeEmployeeIds === 'string' ? JSON.parse(wf.scopeEmployeeIds || '[]') : wf.scopeEmployeeIds,
    };
  }

  private evaluateWorkflowMatch(workflow: any, input: {
    departmentId?: string;
    projectId?: string;
    employeeId?: string;
    priority?: string;
    attributes?: Record<string, any>;
  }): { isMatch: boolean; reason?: string } {
    // 1. Department scope
    if (workflow.scopeDepartmentIds) {
      const depts = JSON.parse(workflow.scopeDepartmentIds || '[]');
      if (depts.length > 0 && input.departmentId && !depts.includes(input.departmentId)) {
        return { isMatch: false, reason: 'Department outside workflow scope.' };
      }
    }

    // 2. Project scope
    if (workflow.scopeProjectIds) {
      const prjs = JSON.parse(workflow.scopeProjectIds || '[]');
      if (prjs.length > 0 && input.projectId && !prjs.includes(input.projectId)) {
        return { isMatch: false, reason: 'Project outside workflow scope.' };
      }
    }

    // 3. Employee scope
    if (workflow.scopeEmployeeIds) {
      const emps = JSON.parse(workflow.scopeEmployeeIds || '[]');
      if (emps.length > 0 && input.employeeId && !emps.includes(input.employeeId)) {
        return { isMatch: false, reason: 'Employee outside workflow scope.' };
      }
    }

    // 4. Conditions check
    if (workflow.conditions) {
      const conditions: any[] = JSON.parse(workflow.conditions || '[]');
      for (const cond of conditions) {
        let actualValue = (input as any)[cond.field];
        if (actualValue === undefined && input.attributes) {
          actualValue = input.attributes[cond.field];
        }

        const isMet = this.evaluateCondition(actualValue, cond.operator, cond.value);
        if (!isMet) {
          return { isMatch: false, reason: `Condition failed: ${cond.field} ${cond.operator} ${cond.value}` };
        }
      }
    }

    return { isMatch: true };
  }

  private evaluateCondition(actual: any, operator: string, target: any): boolean {
    switch (operator) {
      case 'EQUALS':
        return String(actual).toLowerCase() === String(target).toLowerCase();
      case 'NOT_EQUALS':
        return String(actual).toLowerCase() !== String(target).toLowerCase();
      case 'CONTAINS':
        return String(actual).toLowerCase().includes(String(target).toLowerCase());
      case 'NOT_CONTAINS':
        return !String(actual).toLowerCase().includes(String(target).toLowerCase());
      case 'GREATER_THAN':
        return Number(actual) > Number(target);
      case 'LESS_THAN':
        return Number(actual) < Number(target);
      case 'IS_EMPTY':
        return actual === null || actual === undefined || actual === '' || (Array.isArray(actual) && actual.length === 0);
      case 'IS_NOT_EMPTY':
        return actual !== null && actual !== undefined && actual !== '' && (!Array.isArray(actual) || actual.length > 0);
      case 'IN':
        return Array.isArray(target) && target.includes(actual);
      case 'NOT_IN':
        return Array.isArray(target) && !target.includes(actual);
      default:
        return true;
    }
  }

  /**
   * Resolves actual eligible approvers for a given workflow stage.
   */
  async resolveStageApprovers(
    workspaceId: string,
    stageDef: any,
    requesterId: string,
    context: { projectId?: string; departmentId?: string },
  ): Promise<Array<{ id: string; displayName: string; role?: string; avatarUrl?: string | null }>> {
    const approverType = stageDef.approverType;
    const explicitIds = [
      ...(stageDef.approverId ? [stageDef.approverId] : []),
      ...(Array.isArray(stageDef.approverIds) ? stageDef.approverIds : []),
    ].filter(Boolean);

    if (this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId)) {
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

    if ((approverType === 'SPECIFIC_USER' || explicitIds.length > 0) && explicitIds.length > 0) {
      const users =
        typeof this.prisma.user?.findMany === 'function'
          ? await this.prisma.user
              .findMany({
                where: { id: { in: explicitIds } },
                select: { id: true, displayName: true, avatarUrl: true },
              })
              .catch(() => [])
          : [];
      if (users.length > 0) {
        return users.map((u) => ({ ...u, displayName: u.displayName || 'Approver' }));
      }
      if (stageDef.approverId) {
        const user = await this.prisma.user.findUnique({
          where: { id: stageDef.approverId },
          select: { id: true, displayName: true, avatarUrl: true },
        });
        return user ? [{ ...user, displayName: user.displayName || 'Approver' }] : [];
      }
    }

    if (approverType === 'REPORTING_MANAGER') {
      const membership = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: requesterId } },
      });
      if (membership?.reportingManagerId) {
        const mgr = await this.prisma.user.findUnique({
          where: { id: membership.reportingManagerId },
          select: { id: true, displayName: true, avatarUrl: true },
        });
        if (mgr) return [{ ...mgr, displayName: mgr.displayName || 'Reporting Manager' }];
      }
    }

    if (approverType === 'DEPARTMENT_HEAD' || approverType === 'DEPARTMENT_MANAGER') {
      if (context.departmentId) {
        const dept = await this.prisma.department.findUnique({
          where: { id: context.departmentId },
          include: { manager: { select: { id: true, displayName: true, avatarUrl: true } } },
        });
        if (dept?.manager) {
          return [{ ...dept.manager, displayName: dept.manager.displayName || `${dept.name} Head` }];
        }
      }
    }

    if (approverType === 'PROJECT_OWNER' || approverType === 'PROJECT_MANAGER') {
      if (context.projectId) {
        const prj = await this.prisma.project.findUnique({
          where: { id: context.projectId },
          include: { owner: { select: { id: true, displayName: true, avatarUrl: true } } },
        });
        if (prj?.owner) {
          return [{ ...prj.owner, displayName: prj.owner.displayName || 'Project Owner' }];
        }
      }
    }

    if (approverType === 'WORKSPACE_OWNER') {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        include: { owner: { select: { id: true, displayName: true, avatarUrl: true } } },
      });
      if (ws?.owner) {
        return [{ ...ws.owner, displayName: ws.owner.displayName || 'Workspace Owner' }];
      }
    }

    // Fallback: workspace owner or admin
    const owner = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      include: { owner: { select: { id: true, displayName: true, avatarUrl: true } } },
    });
    return owner?.owner ? [{ ...owner.owner, displayName: owner.owner.displayName || 'Workspace Admin' }] : [];
  }

  private async isWorkspaceOwner(userId: string, workspaceId: string): Promise<boolean> {
    if (this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId)) {
      const ws = this.devStore.workspaces.get(workspaceId);
      if (ws?.ownerId === userId) return true;
      const mem = Array.from(this.devStore.memberships.values()).find(
        (m: any) => m.workspaceId === workspaceId && m.userId === userId,
      );
      return mem?.role?.key === 'OWNER';
    }
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (ws?.ownerId === userId) return true;
    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      include: { role: true },
    });
    return membership?.role.key === 'OWNER';
  }

  private async logAudit(entry: {
    workspaceId: string;
    requestId?: string;
    action: string;
    actorId: string;
    stageIndex?: number;
    fromState?: string;
    toState?: string;
    notes?: string | null;
    metadata?: any;
  }) {
    try {
      await this.prisma.approvalAuditLog.create({
        data: {
          workspaceId: entry.workspaceId,
          requestId: entry.requestId || null,
          action: entry.action,
          actorId: entry.actorId,
          stageIndex: entry.stageIndex || null,
          fromState: entry.fromState || null,
          toState: entry.toState || null,
          notes: entry.notes || null,
          metadata: entry.metadata ? JSON.stringify(entry.metadata) : null,
        },
      });
    } catch {
      // Non-blocking audit logger
    }
  }
}
