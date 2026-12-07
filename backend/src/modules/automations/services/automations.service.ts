import { ApprovalGateService } from '../../approvals/services/approval-gate.service';
import { MeteringService } from '../../saas/core/metering.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleInit, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { OutboxService } from '../../events/services/outbox.service';
import { TaskCompletionEngineService } from '../../tasks/services/task-completion-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  CreateAutomationRuleDto,
  UpdateAutomationRuleDto,
  SimulateAutomationDto,
} from '../dto/automation.dto';
import { DomainEvent } from '../../events/interfaces/domain-event.interface';
import { v4 as uuidv4 } from 'uuid';
import { TaskLocationService } from '../../tasks/location/task-location.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { assertTaskReadable } from '../../tasks/services/task-read-policy.helper';
import {
  assertActiveWorkspacePrincipal,
  assertCanAssignTaskTargets,
  assertDepartmentsInWorkspace,
} from '../../tasks/services/task-write-policy.helper';
import { Prisma } from '@prisma/client';
import {
  AutomationFoundationService,
  definitionInvalid,
} from '../foundation/automation-foundation.service';
import { definitionHash, WorkflowDefinition } from '../foundation/workflow-definition';

@Injectable()
export class AutomationsService implements OnModuleInit {
  @Optional() @Inject(forwardRef(() => ApprovalGateService)) private readonly approvalGate?: ApprovalGateService;
  @Optional() @Inject(forwardRef(() => TaskLocationService)) private readonly taskLocation?: TaskLocationService;
  @Optional() @Inject(ProjectAccessService) private readonly projectAccess?: ProjectAccessService;
  private readonly logger = new Logger(AutomationsService.name);
  private recentExecutions = new Map<string, number>();
  private processedEventIds = new Set<string>();

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(MeteringService) private readonly metering?: MeteringService;
  @Optional() @Inject(NotificationEngineService) private readonly notificationEngine?: NotificationEngineService;
  @Optional()
  @Inject(AutomationFoundationService)
  private readonly foundation?: AutomationFoundationService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly outboxService: OutboxService,
    @Optional()
    @Inject(forwardRef(() => TaskCompletionEngineService))
    private readonly completionEngine?: TaskCompletionEngineService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  onModuleInit() {
    // Subscribe to domain events to drive automation execution
    this.outboxService.subscribe('*', (event) => this.handleDomainEvent(event));
  }

  /**
   * Creates a new automation rule with initial immutable version 1.
   */
  async createRule(userId: string, workspaceId: string, dto: CreateAutomationRuleDto) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId });
    await this.entitlements?.assertCapacity(workspaceId, 'automations_max');
    const definition = await this.legacyDefinitionOrThrow(
      workspaceId,
      { trigger: dto.trigger, conditions: dto.conditions ?? null, actions: dto.actions },
      {
        scopeType: dto.scopeType || 'WORKSPACE',
        scopeId: dto.scopeId || null,
        executionPolicy: dto.executionPolicy || 'STOP_ON_FAILURE',
      },
    );

    const createdId = await this.prisma.$transaction(async (tx) => {
      const rule = await tx.automationRule.create({
        data: {
          workspaceId,
          name: dto.name,
          description: dto.description || null,
          scopeType: dto.scopeType || 'WORKSPACE',
          scopeId: dto.scopeId || null,
          status: 'ACTIVE',
          executionPolicy: dto.executionPolicy || 'STOP_ON_FAILURE',
          activeVersion: 1,
          createdById: userId,
        },
      });

      await tx.automationRuleVersion.create({
        data: {
          ruleId: rule.id,
          version: 1,
          triggerConfig: JSON.stringify(dto.trigger),
          conditionConfig: dto.conditions ? JSON.stringify(dto.conditions) : null,
          actionConfig: JSON.stringify(dto.actions),
          createdById: userId,
          ...this.definitionColumns(definition),
        },
      });

      return rule.id;
    });

    return this.getRule(userId, createdId);
  }

  /**
   * Retrieves a single automation rule with its active version and statistics.
   */
  async getRule(userId: string, ruleId: string) {
    const rule = await this.prisma.automationRule.findUnique({
      where: { id: ruleId },
      include: {
        creator: { select: { id: true, displayName: true, avatarUrl: true } },
        versions: {
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });

    if (!rule || rule.status === 'ARCHIVED') {
      throw new NotFoundException({ code: 'AUTOMATION_NOT_FOUND', message: 'Automation rule not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, {
      workspaceId: rule.workspaceId,
    });

    const activeVersion = rule.versions[0] || null;

    // Fetch execution aggregate stats
    const [totalRuns, successCount, lastExecution] = await Promise.all([
      this.prisma.automationExecution.count({ where: { ruleId } }),
      this.prisma.automationExecution.count({ where: { ruleId, status: 'SUCCEEDED' } }),
      this.prisma.automationExecution.findFirst({
        where: { ruleId },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      ...rule,
      activeVersionConfig: activeVersion
        ? {
            version: activeVersion.version,
            trigger: JSON.parse(activeVersion.triggerConfig),
            conditions: activeVersion.conditionConfig ? JSON.parse(activeVersion.conditionConfig) : null,
            actions: JSON.parse(activeVersion.actionConfig),
          }
        : null,
      stats: {
        totalRuns,
        successCount,
        lastRunAt: lastExecution?.startedAt || null,
        lastStatus: lastExecution?.status || null,
      },
    };
  }

  /**
   * Lists all automations in a workspace.
   */
  async listRules(userId: string, workspaceId: string, status?: string) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });

    const rules = await this.prisma.automationRule.findMany({
      where: {
        workspaceId,
        ...(status ? { status } : { status: { not: 'ARCHIVED' } }),
      },
      include: {
        creator: { select: { id: true, displayName: true } },
        versions: {
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rules.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      name: r.name,
      description: r.description,
      status: r.status,
      scopeType: r.scopeType,
      activeVersion: r.activeVersion,
      createdAt: r.createdAt,
      creator: r.creator,
      activeConfig: r.versions[0]
        ? {
            trigger: JSON.parse(r.versions[0].triggerConfig),
            conditions: r.versions[0].conditionConfig ? JSON.parse(r.versions[0].conditionConfig) : null,
            actions: JSON.parse(r.versions[0].actionConfig),
          }
        : null,
    }));
  }

  /**
   * Updates an existing rule by bumping version.
   */
  async updateRule(userId: string, ruleId: string, dto: UpdateAutomationRuleDto) {
    const rule = await this.prisma.automationRule.findUnique({
      where: { id: ruleId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!rule || rule.status === 'ARCHIVED') {
      throw new NotFoundException({ code: 'AUTOMATION_NOT_FOUND', message: 'Automation rule not found.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, {
      workspaceId: rule.workspaceId,
    });

    const currentVersion = rule.versions[0];
    const newVersionNumber = rule.activeVersion + 1;

    const triggerConfig = dto.trigger
      ? JSON.stringify(dto.trigger)
      : currentVersion?.triggerConfig || '{}';
    const conditionConfig = dto.conditions !== undefined
      ? (dto.conditions ? JSON.stringify(dto.conditions) : null)
      : currentVersion?.conditionConfig || null;
    const actionConfig = dto.actions
      ? JSON.stringify(dto.actions)
      : currentVersion?.actionConfig || '[]';
    if (rule.engine !== 'LEGACY') {
      throw new BadRequestException({
        code: 'AUTOMATION_ENGINE_MISMATCH',
        message: 'This automation is edited in Automation Studio.',
      });
    }
    const definition = await this.legacyDefinitionOrThrow(
      rule.workspaceId,
      {
        trigger: JSON.parse(triggerConfig),
        conditions: conditionConfig ? JSON.parse(conditionConfig) : null,
        actions: JSON.parse(actionConfig),
      },
      { scopeType: rule.scopeType, scopeId: rule.scopeId, executionPolicy: rule.executionPolicy },
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.automationRule.update({
        where: { id: ruleId },
        data: {
          name: dto.name || rule.name,
          description: dto.description !== undefined ? dto.description : rule.description,
          status: dto.status || rule.status,
          activeVersion: newVersionNumber,
        },
      });

      await tx.automationRuleVersion.create({
        data: {
          ruleId,
          version: newVersionNumber,
          triggerConfig,
          conditionConfig,
          actionConfig,
          createdById: userId,
          ...this.definitionColumns(definition),
        },
      });
    });

    return this.getRule(userId, ruleId);
  }

  /** Which worker runs a rule (the controller hands Studio rules to Studio, P8-001). */
  async engineOf(ruleId: string): Promise<string | null> {
    const r = await this.prisma.automationRule.findUnique({
      where: { id: ruleId },
      select: { engine: true },
    });
    return r?.engine ?? null;
  }

  async activateRule(userId: string, ruleId: string) {
    return this.updateRuleStatus(userId, ruleId, 'ACTIVE');
  }

  async pauseRule(userId: string, ruleId: string) {
    return this.updateRuleStatus(userId, ruleId, 'PAUSED');
  }

  async archiveRule(userId: string, ruleId: string) {
    return this.updateRuleStatus(userId, ruleId, 'ARCHIVED');
  }

  private async updateRuleStatus(userId: string, ruleId: string, status: string) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule) throw new NotFoundException({ code: 'AUTOMATION_NOT_FOUND', message: 'Automation rule not found.' });
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_MANAGE, { workspaceId: rule.workspaceId });
    // Studio rules re-validate against today's permissions, plan and limits before they run again
    if (status === 'ACTIVE') await this.foundation?.assertActivatable(userId, ruleId);

    await this.prisma.automationRule.update({
      where: { id: ruleId },
      data: { status, archivedAt: status === 'ARCHIVED' ? new Date() : null },
    });

    return { success: true, status };
  }

  /**
   * Simulates rule evaluation without applying mutations or side effects.
   */
  async simulateRule(userId: string, dto: SimulateAutomationDto) {
    const task = await this.prisma.task.findUnique({
      where: { id: dto.taskId },
      include: {
        status: true,
        assignments: { include: { user: { select: { id: true, displayName: true } } } },
        departments: { include: { department: true } },
      },
    });

    if (!task) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Sample task not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, {
      workspaceId: task.workspaceId,
    });

    const triggerMatched = true; // In simulation, trigger matches the test execution

    // Evaluate conditions
    const conditionEvaluation = this.evaluateConditions(dto.conditions, task);

    return {
      simulationId: uuidv4(),
      taskId: task.id,
      taskTitle: task.title,
      triggerType: dto.triggerType,
      triggerMatched,
      conditionsPassed: conditionEvaluation.passed,
      conditionDetails: conditionEvaluation.details,
      actionsPlanned: conditionEvaluation.passed
        ? dto.actions.map((act) => ({
            actionType: act.actionType,
            config: act.config,
            willExecute: true,
          }))
        : [],
    };
  }

  /**
   * Handles asynchronous domain events and triggers active automation rules.
   */
  /** Runs one active rule for a task, as the step of an approval workflow. `key` makes a retry harmless. */
  async runForTask(ruleId: string, workspaceId: string, taskId: string, key: string) {
    const rule = await this.prisma.automationRule.findFirst({
      where: { id: ruleId, workspaceId, status: 'ACTIVE', engine: 'LEGACY' },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!rule?.versions[0]) return { skipped: 'The automation is not active.' };
    if (await this.prisma.automationExecution.findFirst({ where: { ruleId, correlationId: key } })) return { skipped: 'Already run.' };
    const task = await this.prisma.task.findFirst({ where: { id: taskId, workspaceId, deletedAt: null }, include: { status: true, assignments: true, departments: true } });
    if (!task) return { skipped: 'The task is gone.' };
    const version: any = rule.versions[0];
    const actions = JSON.parse(version.actionConfig || '[]');
    await this.executeActions(
      rule,
      version,
      actions,
      task,
      {
        eventId: key,
        eventType: 'approval.workflow',
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        workspaceId,
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: 1,
        correlationId: key,
        data: {},
      } as any,
      1,
      { isApprovalWorkflow: true },
    );
    return { ruleId };
  }

  /**
   * Runs one classic task action for the Automation Studio worker as `principalId`, with the same per-action
   * permission, project and assignment checks as classic rules. Throws on denial or failure.
   */
  async runStudioAction(input: {
    workspaceId: string;
    taskId: string;
    principalId: string;
    actionType: string;
    config: Record<string, unknown>;
    chainDepth: number;
  }): Promise<Record<string, unknown> | null> {
    const task = await this.prisma.task.findFirst({
      where: { id: input.taskId, workspaceId: input.workspaceId, deletedAt: null },
      include: { status: true, assignments: true, departments: true },
    });
    if (!task) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'The task is gone.' });
    }
    const ruleLike = {
      id: 'studio',
      workspaceId: input.workspaceId,
      createdById: input.principalId,
      name: 'Automation Studio',
      executionPolicy: 'STOP_ON_FAILURE',
    };
    return this.executeAction(
      { actionType: input.actionType, config: input.config },
      task,
      ruleLike,
      input.chainDepth,
    );
  }

  async handleDomainEvent(event: DomainEvent) {
    if (!event.workspaceId || event.workspaceId === 'global') return;

    // Event-ID level deduplication guard
    if (event.eventId) {
      if (this.processedEventIds.has(event.eventId)) return;
      this.processedEventIds.add(event.eventId);
      if (this.processedEventIds.size > 1000) {
        const first = this.processedEventIds.values().next().value;
        if (first) this.processedEventIds.delete(first);
      }
    }

    // Map domain event to trigger types
    const triggerType = this.mapEventToTriggerType(event.eventType);
    if (!triggerType) return;

    // Deduplication check: prevent same rule/event within 1500ms
    const dedupKey = `${event.workspaceId}:${triggerType}:${event.resourceId}`;
    const now = Date.now();
    if (this.recentExecutions.has(dedupKey) && now - this.recentExecutions.get(dedupKey)! < 1500) {
      return;
    }
    this.recentExecutions.set(dedupKey, now);

    // Find active automation rules for this workspace matching triggerType
    let rules: any[] = [];
    try {
      rules = await this.prisma.automationRule.findMany({
        where: {
          workspaceId: event.workspaceId,
          status: 'ACTIVE',
          // Cutover rule: rules moved to Automation Studio are run by its worker only, never twice
          engine: 'LEGACY',
        },
        include: {
          versions: {
            orderBy: { version: 'desc' },
            take: 1,
          },
        },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) return;
      throw err;
    }

    for (const rule of rules) {
      const activeVersion = rule.versions[0];
      if (!activeVersion) continue;

      try {
        const triggerConfig = JSON.parse(activeVersion.triggerConfig);
        if (triggerConfig.triggerType !== triggerType) continue;

        // Loop prevention: check correlation and chain depth
        const chainDepth = (event.data as any)?._chainDepth || 0;
        if (chainDepth >= 5) {
          this.logger.warn(`Automation chain depth limit reached (5) for rule ${rule.id}. Halting cascade.`);
          await this.recordExecutionFailure(rule.id, activeVersion.id, event, 'CHAIN_DEPTH_EXCEEDED');
          continue;
        }

        // Persistent duplicate execution guard per rule + causation event ID
        if (event.eventId && typeof this.prisma.automationExecution?.findFirst === 'function') {
          const existingExec = await this.prisma.automationExecution.findFirst({
            where: {
              ruleId: rule.id,
              causationId: event.eventId,
              status: { in: ['RUNNING', 'SUCCEEDED'] },
            },
            select: { id: true },
          });
          if (existingExec) continue;
        }

        // Fetch resource context (Task)
        if (event.resourceType === 'task') {
          const task = await this.prisma.task.findUnique({
            where: { id: event.resourceId },
            include: {
              status: true,
              assignments: true,
              watchers: { select: { userId: true } },
              departments: true,
            },
          });
          if (!task || task.deletedAt) continue;

          // Check scope filter if scoped to project or department
          if (rule.scopeType === 'PROJECT' && rule.scopeId && task.projectId !== rule.scopeId) {
            continue;
          }
          if (rule.scopeType === 'DEPARTMENT' && rule.scopeId && task.departmentId !== rule.scopeId) {
            continue;
          }

          // Evaluate conditions
          const conditions = activeVersion.conditionConfig
            ? JSON.parse(activeVersion.conditionConfig)
            : null;
          const conditionResult = this.evaluateConditions(conditions, task);
          if (!conditionResult.passed) continue;

          // Execute actions
          const actions = JSON.parse(activeVersion.actionConfig) || [];
          await this.executeActions(rule, activeVersion, actions, task, event, chainDepth + 1);
        }
      } catch (err: any) {
        this.logger.error(`Error processing automation rule ${rule.id}: ${err.message}`, err.stack);
      }
    }
  }

  private mapEventToTriggerType(eventType: string): string | null {
    switch (eventType) {
      case 'task.created':
        return 'TASK_CREATED';
      case 'task.status.changed':
        return 'TASK_STATUS_CHANGED';
      case 'task.priority.changed':
        return 'TASK_PRIORITY_CHANGED';
      case 'task.assignee.added':
        return 'TASK_ASSIGNEE_ADDED';
      case 'task.completed':
        return 'TASK_COMPLETED';
      case 'task.reopened':
        return 'TASK_REOPENED';
      case 'comment.created':
        return 'COMMENT_CREATED';
      default:
        return null;
    }
  }

  /**
   * Evaluates structured conditions safely without dynamic eval.
   */
  private evaluateConditions(conditions: any, task: any): { passed: boolean; details: any[] } {
    if (!conditions) return { passed: true, details: [] };

    const rules: any[] = Array.isArray(conditions)
      ? conditions
      : conditions.conditions || [];
    const logicalOp = conditions.logicalOperator || 'AND';

    const details: any[] = [];
    let allPassed = true;
    let anyPassed = false;

    for (const rule of rules) {
      const fieldVal = this.getTaskFieldValue(task, rule.field);
      const passed = this.checkOperator(fieldVal, rule.operator, rule.value);
      details.push({
        field: rule.field,
        expected: rule.value,
        actual: fieldVal,
        operator: rule.operator,
        passed,
      });

      if (passed) anyPassed = true;
      if (!passed) allPassed = false;
    }

    const overallPassed = rules.length === 0 ? true : logicalOp === 'AND' ? allPassed : anyPassed;
    return { passed: overallPassed, details };
  }

  private getTaskFieldValue(task: any, field: string): any {
    switch (field) {
      case 'priority':
        return task.priority;
      case 'status':
        return task.status?.name || task.statusId;
      case 'statusCategory':
        return task.status?.category;
      case 'departmentId':
        return task.departmentId;
      case 'title':
        return task.title;
      case 'dueDate':
        return task.dueDate ? new Date(task.dueDate).toISOString() : null;
      default:
        return task[field];
    }
  }

  private checkOperator(actual: any, operator: string, expected: any): boolean {
    switch (operator) {
      case 'EQUALS':
        return actual === expected;
      case 'NOT_EQUALS':
        return actual !== expected;
      case 'CONTAINS':
        return typeof actual === 'string' && typeof expected === 'string'
          ? actual.toLowerCase().includes(expected.toLowerCase())
          : false;
      case 'DOES_NOT_CONTAIN':
        return typeof actual === 'string' && typeof expected === 'string'
          ? !actual.toLowerCase().includes(expected.toLowerCase())
          : false;
      case 'IN':
        return Array.isArray(expected) ? expected.includes(actual) : false;
      case 'NOT_IN':
        return Array.isArray(expected) ? !expected.includes(actual) : true;
      case 'IS_EMPTY':
        return actual === null || actual === undefined || actual === '';
      case 'IS_NOT_EMPTY':
        return actual !== null && actual !== undefined && actual !== '';
      default:
        return false;
    }
  }

  /**
   * Executes ordered automation actions with execution recording.
   */
  private async executeActions(
    rule: any,
    version: any,
    actions: any[],
    task: any,
    triggerEvent: DomainEvent,
    chainDepth: number,
    options?: { isApprovalWorkflow?: boolean },
  ) {
    const e = await this.entitlements?.forWorkspace(rule.workspaceId);
    const over =
      e &&
      (e.access !== 'FULL' ||
        !e.modules.has('automation') ||
        (await this.metering?.blockedReason(rule.workspaceId, 'automation_runs')));
    if (over) {
      // Visible in the execution history instead of silently doing nothing
      await this.prisma.automationExecution.create({
        data: {
          ruleId: rule.id,
          versionId: version.id,
          workspaceId: rule.workspaceId,
          resourceId: task.id,
          triggerEvent: triggerEvent.eventType,
          status: 'SKIPPED',
          chainDepth,
          failureCode: typeof over === 'string' ? over : 'PLAN_NOT_ACTIVE',
          completedAt: new Date(),
        },
      });
      return;
    }

    // Re-evaluate automation creator membership and AUTOMATION_MANAGE capability at execution time
    if (!options?.isApprovalWorkflow) {
      try {
        const principalId = await assertActiveWorkspacePrincipal(
          { prisma: this.prisma, devStore: this.devStore },
          rule.workspaceId,
          rule.createdById,
        );
        await this.authz.assertPermission(principalId, PermissionKey.AUTOMATION_MANAGE, {
          workspaceId: rule.workspaceId,
        });
      } catch (err: any) {
        const code = err?.response?.code || err?.message || 'AUTOMATION_PRINCIPAL_DENIED';
        await this.recordExecutionFailure(rule.id, version.id, triggerEvent, code);
        return;
      }
    }

    const startTime = Date.now();
    const execution = await this.prisma.automationExecution.create({
      data: {
        ruleId: rule.id,
        versionId: version.id,
        workspaceId: rule.workspaceId,
        resourceId: task.id,
        triggerEvent: triggerEvent.eventType,
        status: 'RUNNING',
        chainDepth,
        correlationId: triggerEvent.correlationId || uuidv4(),
        causationId: triggerEvent.eventId,
      },
    });

    await this.metering?.record(rule.workspaceId, 'automation_runs', `auto:${execution.id}`);
    let overallStatus = 'SUCCEEDED';
    let failureCode: string | null = null;

    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      const actionStartTime = new Date();

      try {
        const result = await this.executeAction(action, task, rule, chainDepth, options);

        await this.prisma.automationActionExecution.create({
          data: {
            executionId: execution.id,
            actionIndex: i,
            actionType: action.actionType,
            status: 'SUCCEEDED',
            safeResult: JSON.stringify(result || {}),
            startedAt: actionStartTime,
            completedAt: new Date(),
          },
        });
      } catch (err: any) {
        this.logger.error(`Action ${action.actionType} failed in rule ${rule.id}: ${err.message}`);
        overallStatus = rule.executionPolicy === 'STOP_ON_FAILURE' ? 'FAILED' : 'PARTIALLY_SUCCEEDED';
        failureCode = err?.response?.code || err.message || 'ACTION_FAILED';

        await this.prisma.automationActionExecution.create({
          data: {
            executionId: execution.id,
            actionIndex: i,
            actionType: action.actionType,
            status: 'FAILED',
            failureCode,
            startedAt: actionStartTime,
            completedAt: new Date(),
          },
        });

        if (rule.executionPolicy === 'STOP_ON_FAILURE') {
          break;
        }
      }
    }

    const durationMs = Date.now() - startTime;
    await this.prisma.automationExecution.update({
      where: { id: execution.id },
      data: {
        status: overallStatus,
        durationMs,
        completedAt: new Date(),
        failureCode,
      },
    });

    if (overallStatus === 'FAILED') {
      await this.outboxService
        ?.recordEvent({
          eventType: 'automation.failed',
          workspaceId: rule.workspaceId,
          actorId: null,
          resourceType: 'task',
          resourceId: task.id,
          resourceVersion: 1,
          data: {
            automationId: rule.id,
            automation_name: rule.name,
            failure_code: failureCode || 'ACTION_FAILED',
            taskId: task.id,
            taskKey: task.taskKey,
            taskTitle: task.title,
            projectId: task.projectId || null,
            departmentId: task.departmentId || null,
            targetUserId: rule.createdById || null,
            recipientUserIds: rule.createdById ? [rule.createdById] : [],
          },
        })
        ?.catch?.(() => null);
    }
  }

  private async assertPrincipalTaskAction(
    rule: any,
    task: any,
    permission: PermissionKey,
    projectAction?: 'view' | 'create_edit_tasks' | 'assign_tasks',
    options?: { isApprovalWorkflow?: boolean },
  ): Promise<string> {
    if (options?.isApprovalWorkflow) {
      return rule.createdById || task.ownerId || task.createdBy;
    }
    const principalId = await assertActiveWorkspacePrincipal(
      { prisma: this.prisma, devStore: this.devStore },
      task.workspaceId,
      rule.createdById,
    );
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      principalId,
      task,
      { permission },
    );
    if (projectAction && task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(principalId, task.projectId, projectAction);
    }
    return principalId;
  }

  private async executeAction(
    action: any,
    task: any,
    rule: any,
    chainDepth: number,
    options?: { isApprovalWorkflow?: boolean },
  ): Promise<any> {
    const { actionType, config = {} } = action;

    switch (actionType) {
      case 'UPDATE_TASK_STATUS': {
        if (!config.statusId) return null;
        const targetStatus = await this.prisma.taskStatus
          .findFirst({ where: { id: config.statusId, workspaceId: task.workspaceId } })
          .catch(() => null);
        if (!targetStatus) {
          throw new BadRequestException({ code: 'INVALID_STATUS', message: 'Target status not found in workspace.' });
        }

        const principalId = await this.assertPrincipalTaskAction(
          rule,
          task,
          targetStatus.category === 'DONE' ? PermissionKey.TASK_COMPLETE : PermissionKey.TASK_UPDATE,
          'create_edit_tasks',
          options,
        );

        if (targetStatus.category === 'DONE' && this.completionEngine) {
          await this.completionEngine.completeTaskAuthoritatively(
            principalId,
            task.id,
            {
              skipPermissionCheck: Boolean(options?.isApprovalWorkflow),
              targetDoneStatusId: config.statusId,
              source: 'AUTOMATION',
            },
          );
          return { updatedStatus: config.statusId, completedAuthoritatively: true };
        }
        await this.approvalGate?.status(principalId, task, targetStatus);
        await this.taskLocation?.assertStartGate(task, targetStatus.category);

        await this.prisma.task.update({
          where: { id: task.id },
          data: { statusId: config.statusId },
        });

        await this.outboxService.recordEvent({
          eventType: 'task.status.changed',
          workspaceId: task.workspaceId,
          actorId: principalId,
          resourceType: 'task',
          resourceId: task.id,
          resourceVersion: 1,
          data: { taskId: task.id, statusId: config.statusId, _chainDepth: chainDepth },
        });
        return { updatedStatus: config.statusId };
      }

      case 'UPDATE_TASK_PRIORITY': {
        if (!config.priority) return null;
        const principalId = await this.assertPrincipalTaskAction(
          rule,
          task,
          PermissionKey.TASK_UPDATE,
          'create_edit_tasks',
          options,
        );
        await this.prisma.task.update({
          where: { id: task.id },
          data: { priority: config.priority },
        });

        await this.outboxService.recordEvent({
          eventType: 'task.priority.changed',
          workspaceId: task.workspaceId,
          actorId: principalId,
          resourceType: 'task',
          resourceId: task.id,
          resourceVersion: 1,
          data: { taskId: task.id, priority: config.priority, _chainDepth: chainDepth },
        });
        return { updatedPriority: config.priority };
      }

      case 'ASSIGN_USER': {
        const principalId = await this.assertPrincipalTaskAction(
          rule,
          task,
          PermissionKey.TASK_ASSIGN,
          'assign_tasks',
          options,
        );

        let targetUserId: string | null = config.userId || null;

        if (config.strategy === 'ROUND_ROBIN' && config.departmentId) {
          await assertDepartmentsInWorkspace(
            { prisma: this.prisma, devStore: this.devStore },
            task.workspaceId,
            [config.departmentId],
          );

          const deptMembers = await this.prisma.departmentMember.findMany({
            where: {
              departmentId: config.departmentId,
              department: { workspaceId: task.workspaceId, deletedAt: null },
            },
            select: { userId: true },
          });

          const rawCandidateIds = Array.from(new Set(deptMembers.map((m) => m.userId).filter(Boolean)));
          const activeMembers =
            rawCandidateIds.length > 0
              ? await this.prisma.workspaceMembership.findMany({
                  where: {
                    workspaceId: task.workspaceId,
                    userId: { in: rawCandidateIds },
                    status: 'ACTIVE',
                  },
                  select: {
                    userId: true,
                    expiresAt: true,
                    user: { select: { status: true, deletedAt: true, accountType: true } },
                  },
                })
              : [];

          const now = new Date();
          let eligibleIds = activeMembers
            .filter(
              (m: any) =>
                (!m.expiresAt || new Date(m.expiresAt) > now) &&
                !m.user?.deletedAt &&
                (!m.user?.status || m.user.status === 'ACTIVE') &&
                m.user?.accountType !== 'CLIENT_EXTERNAL' &&
                m.user?.accountType !== 'EXTERNAL_CLIENT',
            )
            .map((m: any) => m.userId);

          if (task.projectId && this.projectAccess) {
            const eligibleInfo = await this.projectAccess.getEligibleAssignees(task.projectId);
            if (eligibleInfo.policy !== 'ANY_WORKSPACE_MEMBER') {
              const projEligible = new Set((eligibleInfo.members || []).map((m: any) => m.userId));
              eligibleIds = eligibleIds.filter((uid) => projEligible.has(uid));
            }
          }

          const scopedCandidates: string[] = [];
          for (const uid of eligibleIds) {
            try {
              await assertCanAssignTaskTargets(
                { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
                {
                  actorId: principalId,
                  workspaceId: task.workspaceId,
                  projectId: task.projectId || null,
                  candidateAssigneeIds: [uid],
                  requireAssignPermissionForSelf: true,
                  skipProjectPolicyCheck: true,
                },
              );
              scopedCandidates.push(uid);
            } catch {
              // Exclude candidates outside the rule principal's current assignment scope
            }
          }

          if (scopedCandidates.length === 0) {
            throw new BadRequestException({
              code: 'AUTOMATION_NO_ELIGIBLE_ASSIGNEE',
              message: 'No eligible active internal workspace assignee found for round-robin.',
            });
          }

          const runRoundRobinTx = async (tx: any) => {
            if (typeof tx.$executeRaw === 'function') {
              // Serialises picks per workspace. A failed lock must fail the pick (AUTO-004): without it two
              // concurrent automations could both pick the same least-loaded person.
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`automation-rr:${task.workspaceId}`}))`;
            }

            const existingOnTask = new Set(
              (
                await tx.taskAssignment.findMany({
                  where: { taskId: task.id },
                  select: { userId: true },
                })
              ).map((a: any) => a.userId),
            );
            const unassignedPool = scopedCandidates.filter((id) => !existingOnTask.has(id));
            const selectionPool = unassignedPool.length > 0 ? unassignedPool : scopedCandidates;

            let countsMap = new Map<string, number>();
            if (typeof tx.taskAssignment?.groupBy === 'function') {
              const grouped = await tx.taskAssignment.groupBy({
                by: ['userId'],
                where: {
                  workspaceId: task.workspaceId,
                  userId: { in: selectionPool },
                  task: {
                    workspaceId: task.workspaceId,
                    deletedAt: null,
                    isArchived: false,
                    status: { category: { notIn: ['DONE', 'CANCELLED'] } },
                  },
                },
                _count: { id: true },
              });
              countsMap = new Map(grouped.map((g: any) => [g.userId, Number(g._count?.id || 0)]));
            } else {
              const counts = await Promise.all(
                selectionPool.map(async (uid) => ({
                  uid,
                  c: await tx.taskAssignment.count({
                    where: {
                      workspaceId: task.workspaceId,
                      userId: uid,
                      task: {
                        workspaceId: task.workspaceId,
                        deletedAt: null,
                        isArchived: false,
                        status: { category: { notIn: ['DONE', 'CANCELLED'] } },
                      },
                    },
                  }),
                })),
              );
              countsMap = new Map(counts.map((x) => [x.uid, x.c]));
            }

            const ranked = [...selectionPool].sort((a, b) => {
              const diff = (countsMap.get(a) || 0) - (countsMap.get(b) || 0);
              return diff !== 0 ? diff : a.localeCompare(b);
            });
            const picked = ranked[0];
            await tx.taskAssignment.upsert({
              where: { taskId_userId: { taskId: task.id, userId: picked } },
              create: { taskId: task.id, userId: picked, assignedBy: principalId, workspaceId: task.workspaceId },
              update: {},
            });
            return picked;
          };

          targetUserId =
            typeof this.prisma.$transaction === 'function'
              ? await this.prisma.$transaction((tx) => runRoundRobinTx(tx))
              : await runRoundRobinTx(this.prisma);
        } else if (targetUserId) {
          await assertCanAssignTaskTargets(
            { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
            {
              actorId: principalId,
              workspaceId: task.workspaceId,
              projectId: task.projectId || null,
              candidateAssigneeIds: [targetUserId],
              requireAssignPermissionForSelf: true,
            },
          );
          await this.prisma.taskAssignment.upsert({
            where: { taskId_userId: { taskId: task.id, userId: targetUserId } },
            create: { taskId: task.id, userId: targetUserId, assignedBy: principalId, workspaceId: task.workspaceId },
            update: {},
          });
        }

        if (targetUserId) {
          await this.outboxService.recordEvent({
            eventType: 'task.assignee.added',
            workspaceId: task.workspaceId,
            actorId: principalId,
            resourceType: 'task',
            resourceId: task.id,
            resourceVersion: 1,
            data: { taskId: task.id, assignedUserId: targetUserId, _chainDepth: chainDepth },
          });
          return { assignedUserId: targetUserId };
        }
        return null;
      }

      case 'ASSIGN_DEPARTMENT': {
        if (!config.departmentId) return null;
        await this.assertPrincipalTaskAction(
          rule,
          task,
          PermissionKey.TASK_UPDATE,
          'create_edit_tasks',
          options,
        );
        await assertDepartmentsInWorkspace(
          { prisma: this.prisma, devStore: this.devStore },
          task.workspaceId,
          [config.departmentId],
        );
        await this.prisma.task.update({
          where: { id: task.id },
          data: { departmentId: config.departmentId },
        });
        return { assignedDepartmentId: config.departmentId };
      }

      case 'ADD_COMMENT': {
        if (!config.content) return null;
        const principalId = await this.assertPrincipalTaskAction(
          rule,
          task,
          PermissionKey.COMMENT_CREATE,
          'view',
          options,
        );
        const comment = await this.prisma.taskComment.create({
          data: {
            workspaceId: task.workspaceId,
            taskId: task.id,
            authorId: principalId,
            content: `🤖 **Automation**: ${config.content}`,
          },
        });
        return { commentId: comment.id };
      }

      case 'SEND_NOTIFICATION': {
        if (!this.notificationEngine) return { skipped: true };
        const principalId = await this.assertPrincipalTaskAction(
          rule,
          task,
          PermissionKey.TASK_READ,
          'view',
          options,
        );
        const res = await this.notificationEngine.dispatch({
          eventKey: config.eventKey || 'task.updated',
          workspaceId: task.workspaceId,
          actorId: principalId || null,
          resourceType: 'TASK',
          resourceId: task.id,
          projectId: task.projectId || null,
          departmentId: task.departmentId || null,
          recipientUserIds: Array.isArray(config.recipientUserIds) ? config.recipientUserIds : undefined,
          variables: {
            task_key: task.taskKey,
            task_title: task.title,
            custom_message: config.message || config.body || '',
            automation_name: rule.name,
          },
          metadata: {
            overrideChannels: Array.isArray(config.channels) ? config.channels : undefined,
            overrideRecipientTypes: Array.isArray(config.recipientTypes) ? config.recipientTypes : undefined,
          },
        });
        return { notificationDispatched: res.dispatched, deliveryIds: res.deliveryIds };
      }

      default:
        // A stored action no code implements must fail visibly, never count as a successful run
        throw new BadRequestException({
          code: 'AUTOMATION_ACTION_UNSUPPORTED',
          message: `Action type ${String(actionType)} is not supported.`,
        });
    }
  }

  /**
   * Validates a classic rule against the capability registry and the workspace (scope and ids), and returns its
   * schema v1 definition for dual-writing. Null only where the foundation is not wired (hand-built unit tests).
   */
  private async legacyDefinitionOrThrow(
    workspaceId: string,
    config: { trigger: unknown; conditions: unknown; actions: unknown },
    ctx: { scopeType: string | null; scopeId: string | null; executionPolicy: string | null },
  ): Promise<WorkflowDefinition | null> {
    if (!this.foundation) return null;
    const definition = this.foundation.assertLegacyConfigValid(config, ctx);
    const issues = await this.foundation.checkWorkspaceReferences(
      this.prisma,
      workspaceId,
      definition,
    );
    if (issues.length) throw definitionInvalid(issues);
    return definition;
  }

  private definitionColumns(definition: WorkflowDefinition | null) {
    return definition
      ? {
          definition: definition as unknown as Prisma.InputJsonValue,
          schemaVersion: definition.schemaVersion,
          definitionHash: definitionHash(definition),
        }
      : {};
  }

  private async recordExecutionFailure(
    ruleId: string,
    versionId: string,
    event: DomainEvent,
    code: string,
  ) {
    await this.prisma.automationExecution.create({
      data: {
        ruleId,
        versionId,
        workspaceId: event.workspaceId,
        resourceId: event.resourceId,
        triggerEvent: event.eventType,
        status: 'FAILED',
        failureCode: code,
        completedAt: new Date(),
      },
    });

    const rule = await this.prisma.automationRule
      .findUnique({ where: { id: ruleId }, select: { name: true, createdById: true } })
      .catch(() => null);
    await this.outboxService
      ?.recordEvent({
        eventType: 'automation.failed',
        workspaceId: event.workspaceId,
        actorId: null,
        resourceType: event.resourceType || 'task',
        resourceId: event.resourceId,
        resourceVersion: 1,
        data: {
          automationId: ruleId,
          automation_name: rule?.name || 'Automation Rule',
          failure_code: code,
          taskId: event.resourceId,
          targetUserId: rule?.createdById || null,
          recipientUserIds: rule?.createdById ? [rule.createdById] : [],
        },
      })
      ?.catch?.(() => null);
  }

  async getExecutions(userId: string, ruleId: string) {
    const rule = await this.prisma.automationRule.findUnique({ where: { id: ruleId } });
    if (!rule) throw new NotFoundException({ code: 'AUTOMATION_NOT_FOUND', message: 'Rule not found.' });
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId: rule.workspaceId });

    return this.prisma.automationExecution.findMany({
      where: { ruleId },
      include: {
        actions: { orderBy: { actionIndex: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
