import { EntitlementsService } from '../../saas/core/entitlements.service';
import { isMyWorkTask } from '../domain/my-work-scope';
import { TaskLocationService } from '../location/task-location.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { storageProviderUnavailable } from '../../integrations/storage-errors';
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  FORBIDDEN_TASK_LINK_ENTITY_TYPES,
  inspectAndValidateUpload,
  isBlockedFilename,
  isDangerousMimeType,
  normalizeAndValidateStorageKey,
  resolveContainedStoragePath,
  sanitizeOriginalFilename,
} from '../../integrations/file-security.util';
import { readEvidenceRules, validateEvidenceRules } from '../domain/evidence-rules';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional, forwardRef } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  createWorkerInstanceId,
  recordWorkerTelemetry,
  sanitizeWorkerError,
} from '../../../core/database/worker-lease.util';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { TaskStatusesService } from '../../task-statuses/services/task-statuses.service';
import { OutboxService } from '../../events/services/outbox.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { ProjectProgressService } from '../../projects/services/project-progress.service';
import { ProjectCollaborationService } from '../../projects/services/project-collaboration.service';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { TaskSettingsService } from '../../task-settings/services/task-settings.service';
import { TaskRemindersService } from '../../task-settings/services/task-reminders.service';
import {
  getTimezoneDayBoundsUtc,
} from '../../task-settings/task-settings.constants';
import {
  computeNextOccurrenceDate,
  getDayBoundsInTimeZone,
} from '../../../common/utils/timezone-date.util';
import { TaskCompletionEngineService } from './task-completion-engine.service';
import {
  assertTaskReadable,
  isTaskEligibleForReadScope,
  readableTaskWhere,
  resolveActorDepartmentIds,
  resolveInheritedHiddenTaskIds,
  resolveTaskReadContext,
  taskProjectBoundaryWhere,
} from './task-read-policy.helper';
import { resolveTaskActionCapabilities } from './task-action-capabilities.helper';
import {
  resolveLedWorkspaceTeamMemberIds,
  resolvePrimaryReportSubtreeUserIds,
} from '../../hr/hierarchy-graph.helper';
import {
  assertCanAssignTaskTargets,
  assertDepartmentsInWorkspace,
  assertProjectInWorkspace,
  validateActiveInternalWorkspaceAssignees,
} from './task-write-policy.helper';
import { assertTaskReferencesInWorkspace } from './task-reference-policy.helper';
import { COMPLETION_RULE_FIELDS, asJsonText, checklistItemOf, changedCompletionRules, completionRulesLocked, completionRulesOf, mayChangeCompletionRules } from './task-completion-rules-policy.helper';
import { ChecklistsService } from '../../checklists/services/checklists.service';
import { CustomFieldsService, FieldChange, TaskFieldContext } from '../../custom-fields/services/custom-fields.service';
import { compareValues, matchesFilter, FieldShape, DisplayLookups } from '../../custom-fields/custom-field-types';
import { maskFieldActivity } from '../../custom-fields/custom-field-visibility';
import { ResolvedDeadline, TaskDeadlineService } from '../../task-settings/services/task-deadline.service';
import { TimeTrackingService } from '../../time-tracking/services/time-tracking.service';
import { WorkloadService } from '../../workload/services/workload.service';
import { ApprovalsService } from '../../approvals/services/approvals.service';
import { ApprovalGateService, CreationOutcome } from '../../approvals/services/approval-gate.service';
import { lockSignOff, refreshSignOff } from '../../clients/services/client-signoff.helper';
import { nextCompletionCycleData } from '../domain/completion-lifecycle';
import {
  CreateTaskDto,
  UpdateTaskDto,
  CreateSubtaskDto,
  ReparentTaskDto,
  MoveTaskDto,
  BulkMoveTasksProjectDto,
  ReorderTaskDto,
  DuplicateTaskDto,
  AssignTaskDto,
  TaskQueryDto,
  BulkTaskOperationDto,
  CreateTaskCommentDto,
  CreateTaskAttachmentDto,
  SubmitTaskCompletionProofDto,
  UpsertTaskRecurrenceDto,
} from '../dto/task.dto';
import { LabelsService } from '../../labels/services/labels.service';
import {
  createWouldCloseCycle,
  dependencyCycleError,
  invalidDependencyTaskError,
  normalizeCreateDependencies,
  type DependencyEdge,
  type NormalizedCreateDependency,
} from './task-create-dependencies.helper';
import { TaskRelationsService } from '../../task-relations/services/task-relations.service';
import {
  PermissionKey,
  PermissionScope,
} from '../../rbac/constants/permissions.constant';
import { Prisma } from '@prisma/client';

/** Validates client evidence rules; returns JSON text, null to clear, or throws a 400 listing the problems. */
function serializeEvidenceRules(input: unknown): string | null {
  if (input === null) return null;
  const { rules, issues } = validateEvidenceRules(input);
  if (issues.length) {
    throw new BadRequestException({
      code: 'EVIDENCE_RULES_INVALID',
      message: issues.map((x) => x.message).join(' '),
      issues,
    });
  }
  const stored = readEvidenceRules(rules);
  return stored ? JSON.stringify(stored) : null;
}

/** Copies stored rules (JSON text or an already-parsed object) onto another task. */
function copyEvidenceRules(value: unknown): string | null {
  const rules = readEvidenceRules(value);
  return rules ? JSON.stringify(rules) : null;
}

const CREATED_TASK_INCLUDE = {
  status: true,
  project: { select: { id: true, name: true, identifierPrefix: true } },
  taskList: { select: { id: true, name: true } },
  owner: { select: { id: true, displayName: true, phoneNumber: true } },
  department: { select: { id: true, name: true, code: true, icon: true, color: true } },
  assignments: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
} satisfies Prisma.TaskInclude;

/** More than this is a project, not a task: the copy would hold its transaction open for too long. */
const MAX_COPIED_SUBTASKS = 300;

@Injectable()
export class TasksService implements OnModuleInit, OnModuleDestroy {
  @Optional() @Inject(forwardRef(() => ApprovalGateService)) private readonly approvalGate?: ApprovalGateService;
  @Optional() @Inject(forwardRef(() => TaskLocationService)) private readonly taskLocation?: TaskLocationService;

  /** A copy of a finished task starts over. */
  private async openStatusFor(original: { workspaceId: string; statusId: string }): Promise<string> {
    const s = await this.prisma.taskStatus?.findUnique?.({ where: { id: original.statusId }, select: { category: true } });
    return s && ['DONE', 'CANCELLED'].includes(s.category) ? this.resolveStatus(original.workspaceId) : original.statusId;
  }

  /**
   * Every new task is written through here, together with whatever holds it: the work and its hold are committed
   * or rolled back as one.
   */
  private writeNewWork<T extends { outcomes: CreationOutcome[] }>(
    workspaceId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.approvalGate
      ? this.approvalGate.write(workspaceId, work, (r) => r.outcomes)
      : this.prisma.$transaction(work);
  }

  /**
   * The task an earlier delivery of the same request created. The key belongs to the person who used it: somebody
   * else's task is never handed out for a guessed or reused key.
   */
  private async findCreatedWithKey(userId: string, workspaceId: string, idempotencyKey: string): Promise<any | null> {
    if (typeof this.prisma.task?.findFirst !== 'function') return null;
    const existing = await this.prisma.task.findFirst({
      where: { workspaceId, idempotencyKey },
      include: CREATED_TASK_INCLUDE,
    });
    if (!existing) return null;
    if (existing.createdBy && existing.createdBy !== userId) {
      throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'This request key was already used by somebody else. Send a new one.' });
    }
    if (existing.deletedAt) {
      throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'The task this request created was deleted since. Send a new request to create another one.' });
    }
    return existing;
  }

  /** Of two deliveries at once the slower one ends here, after the faster one has committed. */
  private async resolveKeyRace(err: any, userId: string, workspaceId: string, idempotencyKey?: string | null) {
    const target = JSON.stringify(err?.meta?.target || '');
    if (err?.code !== 'P2002' || !idempotencyKey || !/idempotency/i.test(target)) return null;
    return this.findCreatedWithKey(userId, workspaceId, idempotencyKey);
  }

  /** While a task is held, its people are told about it by the release and not before. */
  private async hearsOnRelease(taskId: string, db?: any): Promise<boolean> {
    return Boolean(await this.approvalGate?.holdOf?.(taskId, db));
  }

  /** Taking the approval off a task is a decision about the policy, not about the work. */
  private async assertMayDropApproval(userId: string, task: { id: string; workspaceId: string; createdBy?: string }) {
    if (await this.authz.can(userId, PermissionKey.APPROVAL_MANAGE, { workspaceId: task.workspaceId })) return;
    const doing = await this.prisma.taskAssignment.count({ where: { taskId: task.id, userId } });
    if (task.createdBy === userId && !doing) return;
    throw new ForbiddenException({ code: 'APPROVAL_LOCKED', message: 'Only an approval administrator can change the approval of this task.' });
  }

  /** PHX-021: the stored proof, location and client rules stay what they are for the people who do the work. */
  private async assertCompletionRulesKept(userId: string, task: any, dto: UpdateTaskDto): Promise<void> {
    const changed = changedCompletionRules(task, dto as Parameters<typeof changedCompletionRules>[1]);
    if (!changed.length) return;
    const can = (key: PermissionKey) => this.authz.can(userId, key, { workspaceId: task.workspaceId });
    if (!(await mayChangeCompletionRules(can, userId, task))) throw completionRulesLocked(changed);
  }

  private readonly logger = new Logger(TasksService.name);
  private readonly instanceId = createWorkerInstanceId('recurrence');
  private recurrenceScheduler?: ReturnType<typeof setInterval>;
  private recurrenceTickInFlight = false;
  private readonly processingRecurrenceRules = new Set<string>();

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(PlatformStorageService) private readonly platformStorage?: PlatformStorageService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly taskStatusesService: TaskStatusesService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
    @Optional()
    @Inject(forwardRef(() => ProjectProgressService))
    private readonly projectProgress?: ProjectProgressService,
    @Optional()
    @Inject(forwardRef(() => ProjectCollaborationService))
    private readonly projectCollaboration?: ProjectCollaborationService,
    @Optional() private readonly taskConfigService?: TaskConfigurationService,
    @Optional() private readonly taskSettingsService?: TaskSettingsService,
    @Optional() private readonly taskRemindersService?: TaskRemindersService,
    @Optional() private readonly checklistsService?: ChecklistsService,
    @Optional() private readonly customFieldsService?: CustomFieldsService,
    @Optional() private readonly timeTrackingService?: TimeTrackingService,
    @Optional() private readonly workloadService?: WorkloadService,
    @Optional() private readonly approvalsService?: ApprovalsService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly labelsService?: LabelsService,
    @Optional()
    @Inject(forwardRef(() => TaskRelationsService))
    private readonly relationsService?: TaskRelationsService,
    @Optional()
    @Inject(forwardRef(() => TaskCompletionEngineService))
    private readonly completionEngine?: TaskCompletionEngineService,
  ) { }

  onModuleInit() {
    this.recurrenceScheduler = setInterval(() => {
      if (this.recurrenceTickInFlight) return;
      this.recurrenceTickInFlight = true;
      this.processDueRecurrences()
        .catch((err) => {
          this.logger.warn(`Scheduled recurrence tick failed: ${sanitizeWorkerError(err)}`);
        })
        .finally(() => {
          this.recurrenceTickInFlight = false;
        });
    }, 60_000);
    if (typeof this.recurrenceScheduler.unref === 'function') {
      this.recurrenceScheduler.unref();
    }
  }

  onModuleDestroy() {
    if (this.recurrenceScheduler) {
      clearInterval(this.recurrenceScheduler);
      this.recurrenceScheduler = undefined;
    }
  }

  private get deadlines() {
    return new TaskDeadlineService(this.taskConfigService);
  }

  /** Every deadline of a task goes through TaskDeadlineService. */
  private resolveDueDateForCreationOrUpdate(
    workspaceId: string,
    creatorId: string | null,
    rawDueDate: string | null | undefined,
    explicitTimezone?: string | null,
    context?: {
      projectId?: string | null;
      departmentId?: string | null;
      templateId?: string | null;
      hasExplicitTime?: boolean;
      isAllDay?: boolean;
    },
  ): Promise<ResolvedDeadline> {
    return this.deadlines.resolve({
      workspaceId,
      creatorId,
      dueDate: rawDueDate,
      timezone: explicitTimezone,
      projectId: context?.projectId,
      departmentId: context?.departmentId,
      templateId: context?.templateId,
      hasExplicitTime: context?.hasExplicitTime,
      isAllDay: context?.isAllDay,
    });
  }

  /**
   * A start is never given a default time: a date means the beginning of that day, and a local time means that
   * time, both in the task's time zone rather than the server's.
   */
  private async resolveStart(
    workspaceId: string,
    raw: string | null | undefined,
    timezone: string | null | undefined,
  ): Promise<Date | null> {
    if (!raw) return null;
    const local = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/);
    if (!local) return new Date(raw);
    const tz = timezone || (await this.deadlines.defaultTime(workspaceId, null)).timezone;
    return this.deadlines.at(local[1], local[2] || '00:00', tz);
  }

  private async assertWorkloadAllowedForAssignees(
    userId: string,
    workspaceId: string,
    assigneeIds: string[] | undefined,
    context?: {
      projectId?: string | null;
      departmentId?: string | null;
      estimatedMinutes?: number | null;
      priority?: string;
      overrideOverloadWarning?: boolean;
    },
  ) {
    if (!this.workloadService || !assigneeIds || assigneeIds.length === 0) return;
    const evaluation = await this.workloadService
      .evaluateAssignmentWorkload(userId, workspaceId, {
        assigneeIds,
        projectId: context?.projectId || undefined,
        departmentId: context?.departmentId || undefined,
        additionalEstimatedMinutes: context?.estimatedMinutes || undefined,
        priority: context?.priority,
      })
      .catch(() => null);
    if (!evaluation || !evaluation.hasOverloadRisk) return;

    const names = evaluation.overloadedTargets.map((t: any) => t.displayName).join(', ');
    if (evaluation.blocked) {
      throw new BadRequestException({
        code: 'WORKLOAD_OVERLOAD_BLOCKED',
        message: `Workspace workload policy blocks assigning overloaded employee(s): ${names}.`,
        evaluation,
      });
    }
    if (evaluation.requiresConfirmation && !context?.overrideOverloadWarning) {
      throw new BadRequestException({
        code: 'WORKLOAD_CONFIRMATION_REQUIRED',
        message: `Assigning ${names} exceeds the overloaded threshold. Confirm override to proceed.`,
        evaluation,
      });
    }
  }

  /**
   * Checks the `dependencies` of a task-create request before anything is written:
   * each referenced task must exist in this workspace and be visible to the creator,
   * and the links must not close a blocking cycle. Throws 400 with a field-level code.
   */
  private async validateCreateDependencies(
    userId: string,
    workspaceId: string,
    deps: CreateTaskDto['dependencies'],
  ): Promise<NormalizedCreateDependency[]> {
    const normalized = normalizeCreateDependencies(deps);
    if (normalized.length === 0) return normalized;
    const ids = normalized.map((d) => d.taskId);

    const store = this.devStore;
    if (store?.isDevModeActive()) {
      for (const id of ids) {
        const t = store.tasks.get(id);
        if (!t || t.deletedAt || t.workspaceId !== workspaceId) throw invalidDependencyTaskError(id);
        if (t.projectId && this.projectAccess) {
          await this.projectAccess.assertProjectAction(userId, t.projectId, 'view');
        }
      }
      const edges: DependencyEdge[] = store.taskDependencies.get(workspaceId) || [];
      const closes = await createWouldCloseCycle(normalized, async (from) =>
        edges.filter((e) => from.includes(e.predecessorTaskId)),
      );
      if (closes) throw dependencyCycleError();
      return normalized;
    }

    const found = await this.prisma.task.findMany({
      where: { id: { in: ids }, workspaceId, deletedAt: null },
      select: { id: true, projectId: true },
    });
    const foundById = new Map(found.map((t) => [t.id, t]));
    for (const id of ids) {
      const t = foundById.get(id);
      if (!t) throw invalidDependencyTaskError(id);
      if (t.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, t.projectId, 'view');
      }
    }
    const dependencyModel = (this.prisma as any).taskDependency;
    if (typeof dependencyModel?.findMany === 'function') {
      const closes = await createWouldCloseCycle(normalized, (from) =>
        dependencyModel.findMany({
          where: { workspaceId, predecessorTaskId: { in: from } },
          select: { predecessorTaskId: true, successorTaskId: true, dependencyType: true },
        }),
      );
      if (closes) throw dependencyCycleError();
    }
    return normalized;
  }

  /**
   * Helper to verify cycle and calculate nesting depth (Max 5 levels).
   */
  private async calculateDepthAndVerifyNoCycle(
    taskId: string | null,
    targetParentId: string | null,
  ): Promise<number> {
    if (!targetParentId) {
      return 1;
    }

    if (taskId && taskId === targetParentId) {
      throw new BadRequestException({
        code: 'TASK_CYCLE_DETECTED',
        message: 'A task cannot be its own parent.',
      });
    }

    let depth = 1;
    let currId: string | null = targetParentId;

    while (currId) {
      depth++;
      if (depth > 5) {
        throw new BadRequestException({
          code: 'TASK_MAX_DEPTH_EXCEEDED',
          message: 'Task hierarchy nesting cannot exceed 5 levels.',
        });
      }

      if (taskId && currId === taskId) {
        throw new BadRequestException({
          code: 'TASK_CYCLE_DETECTED',
          message: 'Circular task nesting detected.',
        });
      }

      const parent: { parentTaskId: string | null } | null = await this.prisma.task.findUnique({
        where: { id: currId },
        select: { parentTaskId: true },
      });

      currId = parent ? parent.parentTaskId : null;
    }

    return depth;
  }

  /**
   * Helper to recalculate parent task progress if its strategy is SUBTASK_BASED.
   */
  private async updateParentProgressIfSubtaskBased(parentTaskId: string | null) {
    if (!parentTaskId) return;

    const parent = await this.prisma.task.findUnique({
      where: { id: parentTaskId },
      include: {
        subtasks: {
          where: { deletedAt: null },
          select: { progress: true, status: { select: { category: true } } },
        },
      },
    });

    if (!parent || parent.progressStrategy !== 'SUBTASK_BASED' || parent.subtasks.length === 0) {
      return;
    }

    const totalSubtasks = parent.subtasks.length;
    const totalProgress = parent.subtasks.reduce((sum, sub) => {
      if (sub.status.category === 'DONE') return sum + 100;
      return sum + (sub.progress || 0);
    }, 0);

    const calculatedProgress = Math.round(totalProgress / totalSubtasks);

    await this.prisma.task.update({
      where: { id: parentTaskId },
      data: { progress: calculatedProgress },
    });
  }

  /**
   * Generates next task key atomically.
   */
  private async generateTaskKey(
    workspaceId: string,
    projectId: string | null,
    db?: Prisma.TransactionClient,
  ): Promise<{ taskNumber: number; taskKey: string }> {
    if (this.devStore?.isDevModeActive()) {
      if (projectId) {
        const proj = this.devStore.projects.get(projectId);
        if (proj) {
          proj.taskCounter = (proj.taskCounter || 0) + 1;
          return {
            taskNumber: proj.taskCounter,
            taskKey: `${proj.identifierPrefix || 'PROJ'}-${proj.taskCounter}`,
          };
        }
      }
      const wsTasks = Array.from(this.devStore.tasks.values()).filter(
        (t) => t.workspaceId === workspaceId,
      );
      const taskNumber = wsTasks.length + 1;
      return {
        taskNumber,
        taskKey: `TASK-${taskNumber}`,
      };
    }

    const client = (db || this.prisma) as any;
    if (projectId) {
      // Keys are unique per workspace, so a number already used under the same prefix is skipped
      for (let i = 0; ; i++) {
        const project = await client.project.update({
          where: { id: projectId },
          data: { taskCounter: { increment: 1 } },
          select: { identifierPrefix: true, taskCounter: true },
        });
        const taskKey = `${project.identifierPrefix}-${project.taskCounter}`;
        const used =
          i < 200 && typeof client.task?.findFirst === 'function'
            ? await client.task.findFirst({ where: { workspaceId, taskKey }, select: { id: true } })
            : null;
        if (!used) return { taskNumber: project.taskCounter, taskKey };
      }
    } else {
      if (typeof client.$queryRaw !== 'function') {
        const taskNumber = (await client.task.count({ where: { workspaceId } })) + 1;
        return { taskNumber, taskKey: `TASK-${taskNumber}` };
      }
      // One atomic counter per workspace; never below the highest existing number
      const [row] = await client.$queryRaw<Array<{ value: string }>>`
        INSERT INTO "system_settings" ("id","key","value","updated_at")
        VALUES (gen_random_uuid()::text, ${`taskkey.${workspaceId}`},
          (SELECT (COALESCE(MAX("task_number"), 0) + 1)::text FROM "tasks" WHERE "workspace_id" = ${workspaceId} AND "task_key" ~ '^TASK-[0-9]+$'), now())
        ON CONFLICT ("key") DO UPDATE SET
          "value" = (GREATEST("system_settings"."value"::int, EXCLUDED."value"::int - 1) + 1)::text, "updated_at" = now()
        RETURNING "value"`;
      const taskNumber = Number(row.value);
      return { taskNumber, taskKey: `TASK-${taskNumber}` };
    }
  }

  /**
   * Resolves default or provided status.
   */
  private async resolveStatus(workspaceId: string, statusId?: string): Promise<string> {
    if (statusId) {
      const status = await this.prisma.taskStatus.findUnique({ where: { id: statusId } });
      if (status && status.workspaceId === workspaceId) {
        return status.id;
      }
    }

    await this.taskStatusesService.ensureDefaultStatuses(workspaceId);

    const defaultStatus = await this.prisma.taskStatus.findFirst({
      where: { workspaceId, isDefault: true },
    });

    if (defaultStatus) {
      return defaultStatus.id;
    }

    const fallbackStatus = await this.prisma.taskStatus.findFirst({
      where: { workspaceId },
      orderBy: { sortOrder: 'asc' },
    });

    if (!fallbackStatus) {
      throw new BadRequestException({
        code: 'NO_TASK_STATUS_AVAILABLE',
        message: 'No task status available in this workspace.',
      });
    }

    return fallbackStatus.id;
  }

  /**
   * Creates a task directly inside a project (auto-resolving or creating a default task list).
   */
  async createProjectTask(userId: string, projectId: string, dto: CreateTaskDto) {
    const devProj = this.devStore?.projects.get(projectId);
    if (devProj && this.devStore?.isDevModeActive()) {
      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, projectId, 'create_edit_tasks');
      }
      const existingList = Array.from(this.devStore.taskLists.values()).find(
        (tl) => tl.projectId === projectId && !tl.deletedAt,
      );
      let taskListId = dto.taskListId || existingList?.id;
      if (!taskListId) {
        const createdList = {
          id: this.devStore.nextId('tasklist'),
          workspaceId: devProj.workspaceId,
          projectId,
          folderId: null,
          name: 'General Tasks',
          icon: '📋',
          color: devProj.color || '#4f46e5',
          createdBy: userId,
          status: 'ACTIVE',
          sortOrder: 0,
          deletedAt: null,
          _count: { tasks: 0 },
        };
        this.devStore.taskLists.set(createdList.id, createdList);
        taskListId = createdList.id;
      }
      return this.createTask(userId, taskListId, { ...dto, projectId });
    }

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, color: true, deletedAt: true },
    });
    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    if (this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, projectId, 'create_edit_tasks');
    }

    let taskListId = dto.taskListId;
    if (!taskListId) {
      const existingList = await this.prisma.taskList.findFirst({
        where: { projectId, deletedAt: null },
        orderBy: { sortOrder: 'asc' },
      });
      if (existingList) {
        taskListId = existingList.id;
      } else {
        const createdList = await this.prisma.taskList.create({
          data: {
            workspaceId: project.workspaceId,
            projectId,
            name: 'General Tasks',
            icon: '📋',
            color: project.color || '#4f46e5',
            createdBy: userId,
          },
        });
        taskListId = createdList.id;
      }
    }

    return this.createTask(userId, taskListId, { ...dto, projectId });
  }

  /**
   * Validates startDate/dueDate consistency cleanly.
   */
  private validateTaskDates(startDate?: string | null, dueDate?: string | null) {
    if (!startDate || !dueDate) return;
    // Local values are compared by day here; exact moments are compared once both are resolved
    const exact = (v: string) => /(Z|[+-]\d{2}:?\d{2})$/i.test(v) && v.length > 10;
    const late =
      exact(startDate) && exact(dueDate)
        ? new Date(startDate) > new Date(dueDate)
        : startDate.slice(0, 10) > dueDate.slice(0, 10);
    if (late) {
      throw new BadRequestException({
        code: 'INVALID_TASK_DATES',
        message: 'Task start date cannot be later than due date.',
      });
    }
  }

  /**
   * Filters candidate assignees strictly to active internal workspace members (excluding suspended/removed/external clients).
   */
  private async validateActiveInternalAssignees(workspaceId: string, rawAssigneeIds: string[]): Promise<string[]> {
    try {
      return await validateActiveInternalWorkspaceAssignees(
        { prisma: this.prisma, devStore: this.devStore },
        workspaceId,
        rawAssigneeIds,
      );
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err) && this.devStore.workspaces.has(workspaceId)) {
        const wsMembers = this.devStore.getWorkspaceMembers(workspaceId);
        const validIds = new Set(
          wsMembers
            .filter(
              (r: any) =>
                r.status === 'ACTIVE' &&
                (!r.user || (!r.user.deletedAt && (!r.user.status || r.user.status === 'ACTIVE') && r.user.accountType !== 'CLIENT_EXTERNAL' && r.user.accountType !== 'EXTERNAL_CLIENT')),
            )
            .map((r: any) => r.userId),
        );
        const uniqueIds = Array.from(new Set(rawAssigneeIds.filter(Boolean)));
        if (uniqueIds.some((id) => !validIds.has(id))) {
          throw new BadRequestException({
            code: 'INVALID_ASSIGNEE',
            message: 'One or more assignees are inactive, external clients, or not active members of this workspace.',
          });
        }
        return uniqueIds;
      }
      throw err;
    }
  }

  /** Location and proof rules are plan features, whichever way the task is saved. */
  private async assertPlanOptions(
    workspaceId: string,
    dto: {
      requiresLocationVerification?: boolean | null;
      locationVerificationConfig?: Record<string, any> | null;
      completionProofType?: string | null;
      completionProofTypes?: string[] | null;
    },
    existing?: { requiresLocationVerification?: boolean | null; locationVerificationConfig?: unknown },
  ): Promise<void> {
    // Location rules are validated and normalised on the server whichever client saved them.
    if (this.taskLocation && (dto.locationVerificationConfig !== undefined || dto.requiresLocationVerification !== undefined)) {
      const turningOff = dto.requiresLocationVerification === false && dto.locationVerificationConfig === undefined;
      const normalized = turningOff
        ? { requiresLocationVerification: false, locationVerificationConfig: null }
        : await this.taskLocation.normalizeForWrite(
            workspaceId,
            dto.requiresLocationVerification !== undefined ? dto.requiresLocationVerification : existing?.requiresLocationVerification,
            dto.locationVerificationConfig !== undefined ? dto.locationVerificationConfig : existing?.locationVerificationConfig ?? null,
          );
      dto.requiresLocationVerification = normalized.requiresLocationVerification;
      dto.locationVerificationConfig = normalized.locationVerificationConfig as Record<string, any> | null;
    }
    if (dto.requiresLocationVerification) {
      await this.entitlements?.assertFeature(workspaceId, 'location_verification');
    }
    const proof =
      (dto.completionProofType && dto.completionProofType !== 'NONE') || dto.completionProofTypes?.length;
    if (proof) await this.entitlements?.assertFeature(workspaceId, 'completion_proof');
  }

  /**
   * Creates a new task in a task list (supports full unified payload: departments, checklists with proof rules,
   * subtasks, dependencies, labels/inlineTags, watchers, attachments, reminders, recurrence, approvals, and idempotencyKey).
   */
  async createTask(userId: string, taskListId: string, dto: CreateTaskDto) {
    this.validateTaskDates(dto.startDate, dto.dueDate);

    // DEV-FALLBACK path when PostgreSQL is offline or entity lives in DevFallbackStore
    const devTaskList = this.devStore?.taskLists.get(taskListId);
    if (devTaskList && this.devStore?.isDevModeActive()) {
      return this.createTaskInDevStore(userId, devTaskList, dto);
    }

    let taskList: any;
    try {
      taskList = await this.prisma.taskList.findUnique({
        where: { id: taskListId },
        select: { id: true, workspaceId: true, projectId: true, defaultStatusId: true, deletedAt: true },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const fallbackList =
          this.devStore.taskLists.get(taskListId) ||
          (dto.projectId
            ? Array.from(this.devStore.taskLists.values()).find((tl) => tl.projectId === dto.projectId)
            : null) ||
          this.devStore.ensureInbox(
            this.devStore.isDevEntityId(userId) ? 'ws_dev_admin_1' : 'ws_dev_admin_1',
            userId,
          );
        return this.createTaskInDevStore(userId, fallbackList, dto);
      }
      throw err;
    }

    if (!taskList || taskList.deletedAt) {
      throw new NotFoundException({ code: 'TASK_LIST_NOT_FOUND', message: 'Task list not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, {
      workspaceId: taskList.workspaceId,
    });
    await this.assertPlanOptions(taskList.workspaceId, dto);

    // The same request delivered again returns what it created the first time
    if (dto.idempotencyKey) {
      const existing = await this.findCreatedWithKey(userId, taskList.workspaceId, dto.idempotencyKey);
      if (existing) return { ...existing, deduplicated: true };
    }

    const targetProjectId = dto.projectId || taskList.projectId || null;
    if (targetProjectId) {
      await assertProjectInWorkspace(
        { prisma: this.prisma, devStore: this.devStore },
        taskList.workspaceId,
        targetProjectId,
      );
      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, targetProjectId, 'create_edit_tasks');
      }
    }

    // PHX-006: every relation ID is checked against the task's workspace (and project-bound relations against
    // the target project) before anything is written.
    await assertTaskReferencesInWorkspace(this.prisma, {
      workspaceId: taskList.workspaceId,
      projectId: targetProjectId,
      taskGroupId: dto.taskGroupId,
      milestoneId: dto.milestoneId,
      approvalWorkflowId: dto.approvalWorkflowId,
      labelIds: dto.labelIds,
      watcherIds: dto.watcherIds,
      visibleClientIds: dto.visibleClientIds,
      ownerId: dto.ownerId,
      requestedByClientId: dto.requestedByClientId,
      checklistAssigneeIds: (dto.checklists || []).flatMap((cl) => (cl.items || []).map((i) => i.assignedUserId)).filter((id): id is string => Boolean(id)),
      attachments: dto.attachmentIds?.length ? { ids: dto.attachmentIds, uploadedBy: userId } : undefined,
    });

    const createDependencies = await this.validateCreateDependencies(userId, taskList.workspaceId, dto.dependencies);

    const statusId = await this.resolveStatus(
      taskList.workspaceId,
      dto.statusId || taskList.defaultStatusId || undefined,
    );

    const inlineSubAssigneeIds = (dto.subtasks || [])
      .map((s) => s.assigneeId)
      .filter((id): id is string => Boolean(id));
    const candidateAssigneeIds = Array.from(
      new Set([...(dto.assigneeIds || []), ...inlineSubAssigneeIds].filter(Boolean)),
    );

    await assertCanAssignTaskTargets(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      {
        actorId: userId,
        workspaceId: taskList.workspaceId,
        projectId: targetProjectId,
        candidateAssigneeIds,
        requireAssignPermissionForSelf: false,
      },
    );

    const uniqueAssigneeIds =
      dto.assigneeIds && dto.assigneeIds.length > 0
        ? await this.validateActiveInternalAssignees(taskList.workspaceId, dto.assigneeIds)
        : [];

    const uniqueDepartmentIds = Array.from(
      new Set([...(dto.departmentId ? [dto.departmentId] : []), ...(dto.departmentIds || [])].filter(Boolean)),
    );
    await assertDepartmentsInWorkspace(
      { prisma: this.prisma, devStore: this.devStore },
      taskList.workspaceId,
      uniqueDepartmentIds,
    );
    const primaryDepartmentId = dto.departmentId || uniqueDepartmentIds[0] || null;

    await this.assertWorkloadAllowedForAssignees(userId, taskList.workspaceId, uniqueAssigneeIds, {
      projectId: targetProjectId,
      departmentId: primaryDepartmentId,
      estimatedMinutes: dto.estimatedMinutes,
      priority: dto.priority,
      overrideOverloadWarning: dto.overrideOverloadWarning,
    });

    const resolvedDue = await this.resolveDueDateForCreationOrUpdate(
      taskList.workspaceId,
      userId,
      dto.dueDate,
      dto.dueTimezone,
      {
        projectId: targetProjectId,
        departmentId: primaryDepartmentId,
        templateId: dto.templateId,
        hasExplicitTime: dto.applyDefaultDueTime === false ? true : dto.hasExplicitTime,
        isAllDay: dto.isAllDay,
      },
    );

    const parsedStartDate = await this.resolveStart(
      taskList.workspaceId,
      dto.startDate,
      dto.dueTimezone || resolvedDue.dueTimezone,
    );
    if (parsedStartDate && resolvedDue.dueDate && parsedStartDate.getTime() > resolvedDue.dueDate.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'Start date cannot be after due date.',
      });
    }

    const fieldContext: TaskFieldContext = {
      projectId: targetProjectId,
      departmentIds: uniqueDepartmentIds,
      taskType: dto.taskType || 'TASK',
    };
    // Checked before anything is written, and saved together with the task
    const fieldChanges: FieldChange[] = this.customFieldsService
      ? await this.customFieldsService.prepareForCreate(userId, taskList.workspaceId, fieldContext, dto.customFieldValues, {
          enforceRequired: true,
        })
      : [];
    const subtaskDeadlines = await Promise.all(
      (dto.subtasks || []).map((sub) =>
        this.resolveDueDateForCreationOrUpdate(taskList.workspaceId, userId, sub.dueDate, dto.dueTimezone, {
          projectId: targetProjectId,
          departmentId: primaryDepartmentId,
        }),
      ),
    );

    const { taskNumber, taskKey } = await this.generateTaskKey(taskList.workspaceId, targetProjectId);
    const uniqueWatcherIds = Array.from(new Set((dto.watcherIds || []).filter(Boolean)));
    const primaryAssigneeId =
      dto.primaryAssigneeId && uniqueAssigneeIds.includes(dto.primaryAssigneeId)
        ? dto.primaryAssigneeId
        : uniqueAssigneeIds[0] || null;
    const ownerId = dto.ownerId || primaryAssigneeId || userId;
    const assignedAtNow = uniqueAssigneeIds.length > 0 ? new Date() : null;
    const subtaskStatusIds = this.approvalGate
      ? await Promise.all((dto.subtasks || []).map((sub) => this.openStatusFor({ workspaceId: taskList.workspaceId, statusId: sub.statusId || statusId })))
      : (dto.subtasks || []).map((sub) => sub.statusId || statusId);

    // PHX-020 (phase 04): checklists and dependencies sent with the task are part of its commit, so nobody can see,
    // start or complete the task without them, and a failure leaves no task behind for a retry to find incomplete
    const newChecklists =
      dto.checklists?.length && this.checklistsService
        ? await this.checklistsService.prepareNewTaskChecklists(
            userId,
            {
              workspaceId: taskList.workspaceId,
              projectId: targetProjectId,
              departmentId: primaryDepartmentId,
            },
            dto.checklists.map((cl) => ({
              title: cl.title,
              items: (cl.items || []).map((item) => ({
                title: item.title,
                instructions: item.instructions ?? undefined,
                isRequired: item.isRequired ?? true,
                assignedUserId: item.assignedUserId || undefined,
                dueDate: item.dueDate || undefined,
                sortOrder: item.sortOrder ?? undefined,
                approvalRequired: item.approvalRequired ?? undefined,
                proofRequired: item.proofRequired ?? undefined,
                proofType: item.proofType ?? undefined,
                proofTypes: item.proofTypes ?? undefined,
                proofPrompt: item.proofPrompt ?? undefined,
                attachments: item.attachments ?? undefined,
              })),
            })),
          )
        : [];

    const preparedAttachments = await this.resolveAndPrepareTaskAttachments({
      userId,
      workspaceId: taskList.workspaceId,
      projectId: targetProjectId,
      attachments: dto.attachments,
      attachmentIds: dto.attachmentIds,
      devMode: false,
    });

    const askedReminders = Boolean(
      this.taskRemindersService &&
      dto.reminders?.length &&
      !dto.remindersDisabled &&
      (resolvedDue.dueDate ||
        dto.reminders.some((r) => r.reminderType === 'SPECIFIC_TIME' && r.scheduledAt)),
    );
    const writeTask = async (tx: Prisma.TransactionClient) => {
      const subtaskIds: string[] = [];
      const created = await tx.task.create({
        data: {
          workspaceId: taskList.workspaceId,
          projectId: targetProjectId,
          taskListId,
          taskGroupId: dto.taskGroupId || null,
          milestoneId: dto.milestoneId || null,
          weight: dto.weight ?? 1,
          untilDone: dto.untilDone ?? false,
          originalDueDate: dto.untilDone && resolvedDue.dueDate ? resolvedDue.dueDate : null,
          carriedForwardCount: 0,
          completionProofMode: dto.completionProofMode || 'ANY_ONE',
          completionProofTypes: dto.completionProofTypes?.length ? JSON.stringify(dto.completionProofTypes) : null,
          completionProofMinAttachments: dto.completionProofMinAttachments ?? 1,
          completionEvidenceRules:
            dto.completionEvidenceRules !== undefined ? serializeEvidenceRules(dto.completionEvidenceRules) : null,
          completionProofStatus: 'NONE',
          locationVerificationStatus: 'NONE',
          isAllDay: dto.isAllDay ?? false,
          dueTimezone: resolvedDue.dueTimezone,
          defaultDueTimeApplied: resolvedDue.defaultApplied,
          taskNumber,
          taskKey,
          title: dto.title.trim(),
          description: dto.description,
          descriptionFormat: dto.descriptionFormat || 'MARKDOWN',
          instructions: dto.instructions ?? null,
          links: this.serializeJsonOrNull(dto.links),
          statusId,
          priority: dto.priority || 'MEDIUM',
          taskType: dto.taskType || 'TASK',
          category: dto.category?.trim() || null,
          createdBy: userId,
          ownerId,
          assignmentMode: dto.assignmentMode || 'COLLABORATIVE',
          primaryAssigneeId,
          assignedById: uniqueAssigneeIds.length > 0 ? userId : null,
          assignedAt: assignedAtNow,
          startDate: parsedStartDate,
          dueDate: resolvedDue.dueDate,
          remindersDisabled: dto.remindersDisabled ?? false,
          customReminderConfig:
            dto.reminders && dto.reminders.length > 0
              ? JSON.stringify(dto.reminders)
              : null,
          estimatedMinutes: dto.estimatedMinutes || null,
          progress: dto.progress || 0,
          progressStrategy: dto.progressStrategy || 'MANUAL',
          sortOrder: dto.sortOrder || 0,
          departmentId: primaryDepartmentId,
          visibility: dto.visibility || 'INTERNAL_ONLY',
          visibleClientIds: dto.visibleClientIds?.length
            ? JSON.stringify(dto.visibleClientIds)
            : null,
          requiresClientApproval: dto.requiresClientApproval ?? false,
          isClientRequest: dto.isClientRequest ?? false,
          requestedByClientId: dto.requestedByClientId || null,
          requiresApproval: dto.requiresApproval ?? false,
          approvalWorkflowId: dto.approvalWorkflowId || null,
          requiresCompletionProof: dto.requiresCompletionProof ?? false,
          completionProofType: dto.completionProofType || null,
          completionProofPrompt: dto.completionProofPrompt || null,
          requiresLocationVerification: dto.requiresLocationVerification ?? false,
          locationVerificationConfig: this.serializeJsonOrNull(dto.locationVerificationConfig),
          idempotencyKey: dto.idempotencyKey || null,
          sourceModule: dto.sourceModule || null,
          sourceRecordId: dto.sourceRecordId || null,
          version: 1,
        },
        include: {
          status: true,
          project: { select: { id: true, name: true, identifierPrefix: true } },
          taskList: { select: { id: true, name: true } },
          owner: { select: { id: true, displayName: true, phoneNumber: true } },
          department: { select: { id: true, name: true, code: true, icon: true, color: true } },
        },
      });

      if (uniqueAssigneeIds.length > 0) {
        await tx.taskAssignment.createMany({
          data: uniqueAssigneeIds.map((assigneeId) => ({
            workspaceId: taskList.workspaceId,
            taskId: created.id,
            userId: assigneeId,
            assignedBy: userId,
          })),
        });
      }

      if (uniqueDepartmentIds.length > 0 && (tx as any).taskDepartment?.createMany) {
        await (tx as any).taskDepartment.createMany({
          data: uniqueDepartmentIds.map((departmentId) => ({
            workspaceId: taskList.workspaceId,
            taskId: created.id,
            departmentId,
            assignedBy: userId,
          })),
          skipDuplicates: true,
        });
      }

      if (uniqueWatcherIds.length > 0 && (tx as any).taskWatcher?.createMany) {
        await (tx as any).taskWatcher.createMany({
          data: uniqueWatcherIds.map((wId) => ({
            workspaceId: taskList.workspaceId,
            taskId: created.id,
            userId: wId,
          })),
          skipDuplicates: true,
        });
      }

      // Persist Labels & inline tags atomically
      const resolvedLabelIds = new Set<string>(dto.labelIds || []);
      if (dto.inlineTags?.length && typeof (tx as any).label?.findFirst === 'function') {
        for (const tag of dto.inlineTags) {
          const cleanName = tag.name.trim();
          if (!cleanName) continue;
          let label = await (tx as any).label.findFirst({
            where: { workspaceId: taskList.workspaceId, name: { equals: cleanName, mode: 'insensitive' } },
          });
          if (!label) {
            label = await (tx as any).label.create({
              data: {
                workspaceId: taskList.workspaceId,
                name: cleanName,
                color: tag.color || '#4f46e5',
              },
            });
          }
          resolvedLabelIds.add(label.id);
        }
      }
      if (resolvedLabelIds.size > 0 && typeof (tx as any).taskLabel?.createMany === 'function') {
        await (tx as any).taskLabel.createMany({
          data: Array.from(resolvedLabelIds).map((labelId) => ({
            taskId: created.id,
            labelId,
          })),
          skipDuplicates: true,
        });
      }

      // Attach validated staged attachment IDs or resolved attachment descriptors
      if (preparedAttachments.validatedDraftIds.length && typeof (tx as any).taskAttachment?.updateMany === 'function') {
        await (tx as any).taskAttachment.updateMany({
          where: {
            id: { in: preparedAttachments.validatedDraftIds },
            workspaceId: taskList.workspaceId,
            taskId: null,
            uploadedBy: userId,
            deletedAt: null,
          },
          data: { taskId: created.id, status: 'ATTACHED' },
        });
      }
      if (preparedAttachments.preparedRows.length && typeof (tx as any).taskAttachment?.createMany === 'function') {
        await (tx as any).taskAttachment.createMany({
          data: preparedAttachments.preparedRows.map((row) => ({
            ...row,
            taskId: created.id,
          })),
        });
      }

      // Inline child subtasks (depth = 2)
      if (dto.subtasks && dto.subtasks.length > 0) {
        for (let i = 0; i < dto.subtasks.length; i++) {
          const sub = dto.subtasks[i];
          if (!sub.title?.trim()) continue;
          const subStatusId = subtaskStatusIds[i];
          const subKeyNum = `${taskKey}.${i + 1}`;
          const subRec = await tx.task.create({
            data: {
              workspaceId: taskList.workspaceId,
              projectId: targetProjectId,
              taskListId,
              parentTaskId: created.id,
              taskNumber: taskNumber * 100 + i + 1,
              taskKey: subKeyNum,
              title: sub.title.trim(),
              statusId: subStatusId,
              priority: sub.priority || dto.priority || 'MEDIUM',
              taskType: 'TASK',
              createdBy: userId,
              ownerId: sub.assigneeId || userId,
              dueDate: subtaskDeadlines[i].dueDate,
              dueTimezone: subtaskDeadlines[i].dueTimezone,
              defaultDueTimeApplied: subtaskDeadlines[i].defaultApplied,
              sortOrder: (i + 1) * 100,
              version: 1,
            },
          });
          subtaskIds.push(subRec.id);
          if (sub.assigneeId) {
            await tx.taskAssignment.create({
              data: {
                workspaceId: taskList.workspaceId,
                taskId: subRec.id,
                userId: sub.assigneeId,
                assignedBy: userId,
              },
            });
          }
        }
      }

      if (fieldChanges.length > 0) {
        await this.customFieldsService!.writeChanges(
          tx,
          { workspaceId: taskList.workspaceId, taskId: created.id, userId, history: false },
          fieldChanges,
        );
      }

      // Clean up TaskDraft if requested
      if ((dto.draftId || dto.contextKey) && typeof (tx as any).taskDraft?.deleteMany === 'function') {
        await (tx as any).taskDraft
          .deleteMany({
            where: {
              workspaceId: taskList.workspaceId,
              userId,
              ...(dto.draftId ? { id: dto.draftId } : { contextKey: dto.contextKey }),
            },
          })
          .catch(() => null);
      }

      await tx.taskActivity.create({
        data: {
          workspaceId: taskList.workspaceId,
          taskId: created.id,
          actorId: userId,
          activityType: 'task.created',
          newValue: created.title,
          metadata: JSON.stringify({
            taskKey: created.taskKey,
            assignmentMode: dto.assignmentMode || 'COLLABORATIVE',
            sourceModule: dto.sourceModule || null,
          }),
        },
      });

      if (newChecklists.length) {
        await this.checklistsService!.writeNewTaskChecklists(
          tx,
          taskList.workspaceId,
          created.id,
          newChecklists,
        );
      }
      // Every reference was checked (workspace, existence, access, cycles) before the task was written
      for (const dep of createDependencies) {
        if (dep.taskId === created.id) continue;
        await tx.taskDependency.create({
          data: {
            workspaceId: taskList.workspaceId,
            predecessorTaskId: dep.direction === 'BLOCKING' ? created.id : dep.taskId,
            successorTaskId: dep.direction === 'BLOCKING' ? dep.taskId : created.id,
            dependencyType: dep.direction === 'RELATED_TO' ? 'RELATED_TO' : 'BLOCKS',
            lagMinutes: (dep.lagHours || 0) * 60,
            createdBy: userId,
          },
        });
      }

      // Decision of 15 Dec: a repeat rule and the reminders the request asked for commit with the task, or not at all.
      // Reminders are rows the reminder worker picks up later; nothing is sent from inside this transaction.
      const writeSchedule = async () => {
        if (dto.recurrenceRule && tx.recurrenceRule) {
          const rulePayload = this.buildRecurrenceRuleData(dto.recurrenceRule, {
            fallbackTimezone: resolvedDue.dueTimezone || 'UTC',
            fallbackStartsAt: resolvedDue.dueDate || parsedStartDate || new Date(),
            taskSnapshot: created,
          });
          await tx.recurrenceRule.create({
            data: { workspaceId: taskList.workspaceId, sourceTaskId: created.id, ...rulePayload },
          });
        }
        if (askedReminders) {
          await this.taskRemindersService!.syncRemindersForTask(
            created.id,
            dto.reminders!,
            userId,
            {
              templateId: dto.templateId,
              remindersDisabled: dto.remindersDisabled,
              useSmartDefaults: false,
              db: tx,
            },
          );
        }
      };

      // PHX-020: the hold is part of the same commit, and so are the checklists above
      if (!this.approvalGate) {
        await writeSchedule();
        return {
          task: created as Record<string, unknown>,
          outcomes: [] as CreationOutcome[],
          kept: uniqueAssigneeIds,
        };
      }
      const items = (dto.checklists || []).flatMap((cl) => cl.items || []);
      const outcomes = [
        await this.approvalGate.created(userId, created.id, tx, {
          facts: items.length ? { checklistComplete: false, checklistPercent: 0 } : undefined,
        }),
      ];
      for (const id of subtaskIds) outcomes.push(await this.approvalGate.created(userId, id, tx));
      // After the hold, so that reminders go to the people who stay on the task
      await writeSchedule();
      const gated = await tx.task.findUniqueOrThrow({ where: { id: created.id }, include: CREATED_TASK_INCLUDE });
      const { assignments, ...task } = gated;
      return { task: task as any, outcomes, kept: assignments.map((a) => a.userId) };
    };

    let written: { task: any; outcomes: CreationOutcome[]; kept: string[] };
    try {
      written = await this.writeNewWork(taskList.workspaceId, writeTask);
    } catch (err) {
      await this.rollbackUploadedAttachments(preparedAttachments.newlyUploadedObjects);
      const existing = await this.resolveKeyRace(err, userId, taskList.workspaceId, dto.idempotencyKey);
      if (existing) return { ...existing, deduplicated: true };
      throw err;
    }
    await this.consumePendingAssetsForTask(
      taskList.workspaceId,
      written.task.id,
      preparedAttachments.consumedAssetIds,
    );
    const outcome = written.outcomes[0];
    // Only the people who are on the task now; those whose assignment waits are told when it is approved
    const keptAssigneeIds = uniqueAssigneeIds.filter((id) => written.kept.includes(id));
    // Automatic approvals ran after the commit and may have changed it
    const task = outcome?.requestIds.length
      ? await this.prisma.task.findUniqueOrThrow({ where: { id: written.task.id }, include: { status: true, project: CREATED_TASK_INCLUDE.project, taskList: CREATED_TASK_INCLUDE.taskList, owner: CREATED_TASK_INCLUDE.owner, department: CREATED_TASK_INCLUDE.department } })
      : written.task;

    if (newChecklists.length) {
      await this.checklistsService!.afterNewTaskChecklists(
        userId,
        taskList.workspaceId,
        task.id,
        newChecklists,
      );
    }

    if (this.taskSettingsService && this.taskConfigService) {
      const cfg = await this.taskConfigService
        .resolveEffectiveConfiguration({
          workspaceId: taskList.workspaceId,
          projectId: targetProjectId,
          departmentId: primaryDepartmentId,
          templateId: dto.templateId,
        })
        .catch(() => null);
      const matchedRule = await this.taskSettingsService
        .findMatchingApprovalRuleForTask(taskList.workspaceId, {
          projectId: targetProjectId,
          departmentId: primaryDepartmentId,
          departmentIds: uniqueDepartmentIds,
          assigneeIds: uniqueAssigneeIds,
          priority: dto.priority || 'MEDIUM',
          taskType: dto.taskType || 'TASK',
          isRecurring: Boolean(dto.recurrenceRule),
          customValues: fieldChanges.map((c) => ({ customFieldId: c.field.id, value: c.next?.value ?? '' })),
        })
        .catch(() => null);

      // Rules are evaluated when the work is submitted; only an explicit choice is stored on the task
      const finalRequiresApproval = this.approvalGate
        ? Boolean(dto.requiresApproval)
        : Boolean(dto.requiresApproval || matchedRule || cfg?.effective.approvalMasterEnabled);
      const finalWorkflowId =
        dto.approvalWorkflowId || (this.approvalGate ? null : matchedRule?.workflowId || cfg?.effective.defaultApprovalWorkflowId) || null;

      if (finalRequiresApproval) {
        await this.prisma.task
          .update({
            where: { id: task.id },
            data: {
              requiresApproval: true,
              approvalWorkflowId: finalWorkflowId,
            },
          })
          .catch(() => null);

        if (dto.submitForApprovalOnCreate && this.approvalsService) {
          await this.approvalsService
            .createApprovalRequest(userId, taskList.workspaceId, {
              taskId: task.id,
              projectId: targetProjectId || undefined,
              departmentId: primaryDepartmentId || undefined,
              workflowId: finalWorkflowId || undefined,
              title: `Task Approval: ${task.taskKey} - ${task.title}`,
              priority: (['URGENT', 'HIGH', 'MEDIUM', 'LOW'].includes(dto.priority || '')
                ? dto.priority
                : 'MEDIUM') as 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW',
            })
            .catch(() => null);
        }
      }
    }

    if (
      !askedReminders &&
      this.taskRemindersService &&
      resolvedDue.dueDate &&
      !dto.remindersDisabled
    ) {
      await this.taskRemindersService
        .syncRemindersForTask(task.id, dto.reminders || null, userId, {
          templateId: dto.templateId,
          remindersDisabled: dto.remindersDisabled,
          useSmartDefaults:
            dto.useSmartReminderDefaults !== false && (!dto.reminders || dto.reminders.length === 0),
        })
        .catch(() => null);
    }

    for (const assigneeId of outcome?.announced ? [] : keptAssigneeIds) {
      await this.outboxService
        ?.recordEvent({
          eventType: 'task.assignee.added',
          workspaceId: taskList.workspaceId,
          actorId: userId,
          resourceType: 'task',
          resourceId: task.id,
          resourceVersion: 1,
          data: {
            assignedUserId: assigneeId,
            taskId: task.id,
            taskKey: task.taskKey,
            taskTitle: task.title,
          },
        })
        .catch(() => null);
    }

    if (this.timeTrackingService && !outcome?.held && (task as any).status?.category === 'ACTIVE') {
      await this.timeTrackingService
        .handleTaskStatusTransition(task.id, userId, null, 'ACTIVE')
        .catch(() => null);
    }

    await this.audit.logEvent({
      userId,
      workspaceId: taskList.workspaceId,
      action: 'task.created',
      resourceType: 'task',
      resourceId: task.id,
      metadata: { taskKey: task.taskKey, title: task.title },
    });

    if (targetProjectId) {
      await this.projectProgress?.recalculateProjectProgress(targetProjectId);
      await this.projectCollaboration?.logProjectActivity({
        workspaceId: taskList.workspaceId,
        projectId: targetProjectId,
        actorId: userId,
        activityType: 'project.task.created',
        entityType: 'task',
        entityId: task.id,
        newValue: `${task.taskKey}: ${task.title}`,
      });
    }

    await this.emitTaskEvent('task.created', taskList.workspaceId, userId, task.id, 1, {
      taskId: task.id,
      taskKey: task.taskKey,
      title: task.title,
      projectId: targetProjectId,
      departmentId: primaryDepartmentId,
      assigneeIds: keptAssigneeIds,
      ...(outcome?.held ? { approvalRequestId: outcome.held.id, approvalCheckpoint: outcome.held.checkpoint } : {}),
    });

    return this.hydrateMutationResult(userId, task.id, task);
  }

  private async hydrateMutationResult(userId: string, taskId: string, writtenRecord: any) {
    const full = await this.getTask(userId, taskId).catch(() => null);
    if (!full) return writtenRecord;
    const maxVersion = Math.max(Number(full.version || 0), Number(writtenRecord?.version || 0));
    return {
      ...full,
      ...writtenRecord,
      ...(maxVersion > 0 ? { version: maxVersion } : {}),
      status: full.status ?? writtenRecord?.status,
    };
  }

  private serializeJsonOrNull(value: unknown): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch {
      return null;
    }
  }

  private async emitTaskEvent(
    eventType: string,
    workspaceId: string,
    actorId: string,
    taskId: string,
    resourceVersion: number,
    data: Record<string, any>,
    prismaTx?: Prisma.TransactionClient,
  ) {
    if (!this.outboxService) return;
    const payload = {
      eventType,
      workspaceId,
      actorId,
      resourceType: 'task',
      resourceId: taskId,
      resourceVersion,
      data: { taskId, ...data },
    };
    const req = prismaTx
      ? this.outboxService.recordEvent(payload, prismaTx)
      : this.outboxService.recordEvent(payload);
    if (prismaTx) {
      await req;
      return;
    }
    await req.catch((err) => this.logger.warn(`Outbox emit failed (${eventType}): ${sanitizeWorkerError(err)}`));
  }

  private recordDevActivity(
    workspaceId: string,
    taskId: string,
    actorId: string,
    activityType: string,
    opts?: {
      changedField?: string;
      previousValue?: any;
      newValue?: any;
      metadata?: any;
    },
  ) {
    if (!this.devStore) return;
    const list = this.devStore.taskActivities.get(taskId) || [];
    const member = this.devStore.getWorkspaceMembers(workspaceId).find((m) => m.userId === actorId);
    list.unshift({
      id: this.devStore.nextId('tact'),
      workspaceId,
      taskId,
      actorId,
      actor: member?.user || { id: actorId, displayName: 'Member' },
      activityType,
      changedField: opts?.changedField || null,
      previousValue: opts?.previousValue !== undefined && opts?.previousValue !== null ? String(opts.previousValue) : null,
      newValue: opts?.newValue !== undefined && opts?.newValue !== null ? String(opts.newValue) : null,
      metadata: opts?.metadata ? JSON.stringify(opts.metadata) : null,
      createdAt: new Date(),
    });
    this.devStore.taskActivities.set(taskId, list);
  }

  private computeCarriedForwardDays(task: any, workspaceTz = 'UTC'): number {
    const anchor = task.originalDueDate || task.dueDate;
    if (!task.untilDone || !anchor || task.isArchived) return 0;
    const cat = task.status?.category;
    if (cat === 'DONE' || cat === 'CANCELLED') return 0;
    try {
      const tz = workspaceTz || task.dueTimezone || 'UTC';
      const anchorBounds = getDayBoundsInTimeZone(new Date(anchor), tz);
      const todayBounds = getDayBoundsInTimeZone(new Date(), tz);
      if (todayBounds.startOfDay.getTime() <= anchorBounds.startOfDay.getTime()) return 0;
      return Math.max(
        0,
        Math.round((todayBounds.startOfDay.getTime() - anchorBounds.startOfDay.getTime()) / 86_400_000),
      );
    } catch {
      return 0;
    }
  }

  private enrichTaskPart08BFields(task: any, workspaceTz = 'UTC') {
    if (!task) return task;
    let parsedProofTypes: string[] = [];
    if (Array.isArray(task.completionProofTypes)) {
      parsedProofTypes = task.completionProofTypes;
    } else if (typeof task.completionProofTypes === 'string') {
      try {
        parsedProofTypes = JSON.parse(task.completionProofTypes);
      } catch {
        parsedProofTypes = [];
      }
    }
    if (parsedProofTypes.length === 0 && task.completionProofType && task.completionProofType !== 'NO_PROOF') {
      parsedProofTypes = [task.completionProofType];
    }

    const carriedForwardDays = this.computeCarriedForwardDays(task, workspaceTz);
    const originalDueDate = task.originalDueDate || (task.untilDone ? task.dueDate || null : null);

    let parsedProofSubmissions = task.proofSubmissions || [];
    if (Array.isArray(parsedProofSubmissions)) {
      parsedProofSubmissions = parsedProofSubmissions.map((ps: any) => ({
        ...ps,
        attachments:
          typeof ps.attachmentsJson === 'string'
            ? (() => {
              try {
                return JSON.parse(ps.attachmentsJson);
              } catch {
                return [];
              }
            })()
            : ps.attachments || [],
      }));
    }

    let parsedLocationConfig = task.locationVerificationConfig;
    if (typeof parsedLocationConfig === 'string') {
      try {
        parsedLocationConfig = JSON.parse(parsedLocationConfig);
      } catch {
        parsedLocationConfig = null;
      }
    }

    return {
      ...task,
      originalDueDate,
      carriedForwardCount: Math.max(Number(task.carriedForwardCount || 0), carriedForwardDays),
      carriedForwardDays,
      completionProofMode: task.completionProofMode || 'ANY_ONE',
      completionProofTypes: parsedProofTypes,
      completionProofMinAttachments: task.completionProofMinAttachments ?? 1,
      completionEvidenceRules: readEvidenceRules(task.completionEvidenceRules),
      completionProofStatus:
        task.completionProofStatus ||
        (task.completionProofSubmittedAt ? 'SUBMITTED' : 'NONE'),
      proofSubmissions: parsedProofSubmissions,
      locationVerificationConfig: parsedLocationConfig,
      locationVerificationStatus: task.locationVerificationStatus || 'NONE',
    };
  }

  private hydrateDevTask(task: any) {
    if (!this.devStore || !task) return task;
    const store = this.devStore;
    const wsId = task.workspaceId;
    const ws = store.workspaces.get(wsId);
    const subtasks = Array.from(store.tasks.values())
      .filter((t) => t.parentTaskId === task.id && !t.deletedAt)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

    const checklists = (task.checklists || [])
      .slice()
      .sort((a: any, b: any) => (a.sortOrder || 0) - (b.sortOrder || 0))
      .map((cl: any) => ({
        ...cl,
        items: (cl.items || [])
          .filter((it: any) => !it.isArchived)
          .slice()
          .sort((a: any, b: any) => (a.sortOrder || 0) - (b.sortOrder || 0))
          .map((it: any) => {
            const subs = store.checklistSubmissions.get(it.id) || [];
            let parsedProofTypes: string[] = [];
            if (Array.isArray(it.proofTypes)) parsedProofTypes = it.proofTypes;
            else if (typeof it.proofTypes === 'string') {
              try {
                parsedProofTypes = JSON.parse(it.proofTypes);
              } catch {
                parsedProofTypes = [];
              }
            } else if (it.proofType) {
              parsedProofTypes = [it.proofType];
            }
            return { ...it, proofTypes: parsedProofTypes, submissions: subs };
          }),
      }));

    const wsDeps = store.taskDependencies.get(wsId) || [];
    const predecessors = wsDeps
      .filter((d) => d.successorTaskId === task.id)
      .map((d) => {
        const pred = store.tasks.get(d.predecessorTaskId);
        return {
          ...d,
          predecessor: pred
            ? {
              id: pred.id,
              taskKey: pred.taskKey,
              title: pred.title,
              status: pred.status,
              dueDate: pred.dueDate || null,
              completedAt: pred.completedAt || null,
              project: pred.project || null,
              assignments: pred.assignments || [],
            }
            : null,
        };
      });
    const successors = wsDeps
      .filter((d) => d.predecessorTaskId === task.id)
      .map((d) => {
        const succ = store.tasks.get(d.successorTaskId);
        return {
          ...d,
          successor: succ
            ? {
              id: succ.id,
              taskKey: succ.taskKey,
              title: succ.title,
              status: succ.status,
              dueDate: succ.dueDate || null,
              completedAt: succ.completedAt || null,
              project: succ.project || null,
              assignments: succ.assignments || [],
            }
            : null,
        };
      });

    const watchers = store.taskWatchers.has(task.id) ? store.taskWatchers.get(task.id)! : task.watchers || [];
    const recurrenceSeriesRootId = task.recurrenceSeriesId || task.id;
    const recurrenceRule =
      store.recurrenceRules.get(task.id) ??
      store.recurrenceRules.get(recurrenceSeriesRootId) ??
      task.recurrenceRule ??
      null;
    const reminders = store.taskReminders.has(task.id)
      ? store.taskReminders.get(task.id)!
      : task.reminders || [];
    const attachments = store.taskAttachments.has(task.id)
      ? store.taskAttachments.get(task.id)!.filter((a) => !a.deletedAt)
      : task.attachments || [];
    const approvalRequests = Array.from(store.approvals.values()).filter((a) => a.taskId === task.id);
    const clientApprovals = Array.from(store.clientApprovals.values()).filter(
      (c) => c.entityType === 'TASK' && c.entityId === task.id,
    );
    const relationships = store.taskRelationships.get(task.id) || [];
    const proofSubmissions = store.taskCompletionProofs.get(task.id) || task.proofSubmissions || [];
    const locationVerifications =
      store.taskLocationVerifications.get(task.id) || task.locationVerifications || [];

    return this.enrichTaskPart08BFields(
      {
        ...task,
        checklists,
        subtasks,
        predecessors,
        successors,
        relationshipsA: relationships,
        watchers,
        recurrenceRule,
        reminders,
        attachments,
        approvalRequests,
        clientApprovals,
        proofSubmissions,
        locationVerifications,
      },
      ws?.timezone || 'UTC',
    );
  }

  /**
   * Handles task creation inside DevFallbackStore when PostgreSQL is offline in non-production environments.
   */
  private async createTaskInDevStore(userId: string, taskList: any, dto: CreateTaskDto) {
    const store = this.devStore!;
    const workspaceId = taskList.workspaceId;
    await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, { workspaceId });

    if (dto.idempotencyKey) {
      for (const existing of store.tasks.values()) {
        if (!existing.deletedAt && existing.workspaceId === workspaceId && existing.idempotencyKey === dto.idempotencyKey) {
          return { ...this.hydrateDevTask(existing), deduplicated: true };
        }
      }
    }

    const createDependencies = await this.validateCreateDependencies(userId, workspaceId, dto.dependencies);

    const targetProjectId = dto.projectId || taskList.projectId || null;
    if (targetProjectId) {
      await assertProjectInWorkspace(
        { prisma: this.prisma, devStore: this.devStore },
        workspaceId,
        targetProjectId,
      );
      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, targetProjectId, 'create_edit_tasks');
      }
    }
    const project = targetProjectId ? store.projects.get(targetProjectId) || null : null;
    const statuses = store.ensureStatuses(workspaceId);
    const status =
      (dto.statusId ? statuses.find((s) => s.id === dto.statusId) : null) ||
      statuses.find((s) => s.isDefault) ||
      statuses[0];

    const taskNumber =
      Array.from(store.tasks.values()).filter((t) =>
        targetProjectId ? t.projectId === targetProjectId : t.workspaceId === workspaceId,
      ).length + 1;
    const prefix = project?.identifierPrefix || 'TASK';
    const taskKey = `${prefix}-${taskNumber}`;

    const wsMembers = store.getWorkspaceMembers(workspaceId);
    const inlineSubAssigneeIds = (dto.subtasks || [])
      .map((s) => s.assigneeId)
      .filter((id): id is string => Boolean(id));
    const candidateAssigneeIds = Array.from(
      new Set([...(dto.assigneeIds || []), ...inlineSubAssigneeIds].filter(Boolean)),
    );
    await assertCanAssignTaskTargets(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      {
        actorId: userId,
        workspaceId,
        projectId: targetProjectId,
        candidateAssigneeIds,
        requireAssignPermissionForSelf: false,
      },
    );
    const uniqueAssigneeIds = Array.from(new Set((dto.assigneeIds || []).filter(Boolean)));

    const assignments = uniqueAssigneeIds.map((uid) => {
      const m = wsMembers.find((w) => w.userId === uid);
      return {
        id: store.nextId('assign'),
        workspaceId,
        userId: uid,
        assignedBy: userId,
        user: m?.user || { id: uid, displayName: 'Team Member', phoneNumber: null, avatarUrl: null },
      };
    });

    const uniqueDeptIds = Array.from(
      new Set([...(dto.departmentId ? [dto.departmentId] : []), ...(dto.departmentIds || [])].filter(Boolean)),
    );
    const primaryDeptId = dto.departmentId || uniqueDeptIds[0] || null;
    const dept = primaryDeptId ? store.departments.get(primaryDeptId) || null : null;
    const taskGroup = dto.taskGroupId
      ? (store.taskGroups.get(targetProjectId || '') || []).find((g: any) => g.id === dto.taskGroupId) || null
      : null;
    const milestone = dto.milestoneId
      ? (store.milestones.get(targetProjectId || '') || []).find((m: any) => m.id === dto.milestoneId) || null
      : null;

    const resolvedDue = await this.resolveDueDateForCreationOrUpdate(
      workspaceId,
      userId,
      dto.dueDate,
      dto.dueTimezone,
      {
        projectId: targetProjectId,
        departmentId: primaryDeptId,
        templateId: dto.templateId,
        hasExplicitTime: dto.applyDefaultDueTime === false ? true : dto.hasExplicitTime,
        isAllDay: dto.isAllDay,
      },
    );

    const parsedStartDate = await this.resolveStart(taskList.workspaceId, dto.startDate, dto.dueTimezone || resolvedDue.dueTimezone);
    if (parsedStartDate && resolvedDue.dueDate && parsedStartDate.getTime() > resolvedDue.dueDate.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'Start date cannot be after due date.',
      });
    }

    const now = new Date();
    const id = store.nextId('task');
    const primaryAssigneeId =
      dto.primaryAssigneeId && uniqueAssigneeIds.includes(dto.primaryAssigneeId)
        ? dto.primaryAssigneeId
        : uniqueAssigneeIds[0] || null;
    const created: any = {
      id,
      workspaceId,
      projectId: targetProjectId,
      taskListId: taskList.id,
      taskGroupId: dto.taskGroupId || null,
      taskGroup,
      milestoneId: dto.milestoneId || null,
      milestone,
      weight: dto.weight ?? 1,
      untilDone: dto.untilDone ?? false,
      originalDueDate: dto.untilDone && resolvedDue.dueDate ? resolvedDue.dueDate : null,
      carriedForwardCount: 0,
      isAllDay: dto.isAllDay ?? false,
      dueTimezone: resolvedDue.dueTimezone || dto.dueTimezone || 'Asia/Kolkata',
      defaultDueTimeApplied: resolvedDue.defaultApplied,
      taskNumber,
      taskKey,
      title: dto.title.trim(),
      description: dto.description || null,
      descriptionFormat: dto.descriptionFormat || 'MARKDOWN',
      instructions: dto.instructions ?? null,
      links: this.serializeJsonOrNull(dto.links),
      statusId: status.id,
      status,
      priority: dto.priority || 'MEDIUM',
      taskType: dto.taskType || 'TASK',
      createdBy: userId,
      ownerId: dto.ownerId || primaryAssigneeId || userId,
      assignmentMode: dto.assignmentMode || 'COLLABORATIVE',
      primaryAssigneeId,
      assignedById: uniqueAssigneeIds.length > 0 ? userId : null,
      assignedAt: uniqueAssigneeIds.length > 0 ? now : null,
      startDate: parsedStartDate,
      dueDate: resolvedDue.dueDate || null,
      completedAt: null,
      estimatedMinutes: dto.estimatedMinutes ?? null,
      progress: dto.progress ?? 0,
      progressStrategy: dto.progressStrategy || 'MANUAL',
      sortOrder: dto.sortOrder ?? 0,
      departmentId: primaryDeptId,
      department: dept ? { id: dept.id, name: dept.name, code: dept.code, icon: dept.icon, color: dept.color } : null,
      departments: uniqueDeptIds.map((dId) => {
        const d = store.departments.get(dId);
        return { departmentId: dId, department: d ? { id: d.id, name: d.name, code: d.code, color: d.color } : null };
      }),
      visibility: dto.visibility || 'INTERNAL_ONLY',
      visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
      requiresClientApproval: dto.requiresClientApproval ?? false,
      clientApprovalStatus: 'NOT_REQUESTED',
      isClientRequest: dto.isClientRequest ?? false,
      requestedByClientId: dto.requestedByClientId || null,
      requiresApproval: dto.requiresApproval ?? false,
      approvalWorkflowId: dto.approvalWorkflowId || null,
      approvalStatus: 'NONE',
      requiresCompletionProof: dto.requiresCompletionProof ?? false,
      completionProofType: dto.completionProofType || null,
      completionProofMode: dto.completionProofMode || 'ANY_ONE',
      completionProofTypes: dto.completionProofTypes?.length ? JSON.stringify(dto.completionProofTypes) : null,
      completionProofMinAttachments: dto.completionProofMinAttachments ?? 1,
      completionEvidenceRules:
        dto.completionEvidenceRules !== undefined ? serializeEvidenceRules(dto.completionEvidenceRules) : null,
      completionProofPrompt: dto.completionProofPrompt || null,
      completionProofStatus: 'NONE',
      completionProofSubmittedAt: null,
      requiresLocationVerification: dto.requiresLocationVerification ?? false,
      locationVerificationConfig: this.serializeJsonOrNull(dto.locationVerificationConfig),
      locationVerificationStatus: 'NONE',
      remindersDisabled: dto.remindersDisabled ?? false,
      customReminderConfig: dto.reminders?.length ? JSON.stringify(dto.reminders) : null,
      idempotencyKey: dto.idempotencyKey || null,
      sourceModule: dto.sourceModule || null,
      sourceRecordId: dto.sourceRecordId || null,
      project: project ? { id: project.id, name: project.name, identifierPrefix: project.identifierPrefix, color: project.color } : null,
      taskList: { id: taskList.id, name: taskList.name, icon: taskList.icon, color: taskList.color },
      owner: wsMembers.find((w) => w.userId === (dto.ownerId || primaryAssigneeId || userId))?.user || { id: userId, displayName: 'Muzammil Khan' },
      assignments,
      watchers: [],
      checklists: [],
      subtasks: [],
      labels: [],
      customValues: [],
      predecessors: [],
      successors: [],
      attachments: [],
      version: 1,
      isArchived: false,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      _devFallback: true,
    };

    store.tasks.set(id, created);

    // Delegate rich nested creation through unified domain services in DevFallbackStore
    if (dto.watcherIds?.length && this.relationsService) {
      await this.relationsService.setWatchers(userId, id, dto.watcherIds).catch(() => null);
    }

    const resolvedLabelIds = new Set<string>(dto.labelIds || []);
    if (dto.inlineTags?.length && this.labelsService) {
      const wsLabels = await this.labelsService.listLabels(userId, workspaceId).catch(() => []);
      for (const tag of dto.inlineTags) {
        const cleanName = tag.name?.trim();
        if (!cleanName) continue;
        let found = wsLabels.find((l: any) => l.name?.toLowerCase() === cleanName.toLowerCase());
        if (!found) {
          found = await this.labelsService
            .createLabel(userId, workspaceId, { name: cleanName, color: tag.color || '#4f46e5' })
            .catch(() => null);
        }
        if (found?.id) resolvedLabelIds.add(found.id);
      }
    }
    if (resolvedLabelIds.size > 0 && this.labelsService) {
      await this.labelsService.setTaskLabels(userId, id, Array.from(resolvedLabelIds)).catch(() => null);
    }

    if (dto.customFieldValues?.length && this.customFieldsService) {
      for (const cf of dto.customFieldValues) {
        await this.customFieldsService.setTaskFieldValue(userId, id, cf.customFieldId, { value: cf.value }).catch(() => null);
      }
    }

    if (dto.checklists?.length && this.checklistsService) {
      for (let i = 0; i < dto.checklists.length; i++) {
        const cl = dto.checklists[i];
        await this.checklistsService
          .createChecklist(userId, id, {
            title: cl.title,
            sortOrder: i * 100,
            items: (cl.items || []).map((item, j) => ({
              title: item.title,
              instructions: item.instructions ?? undefined,
              isRequired: item.isRequired ?? true,
              assignedUserId: item.assignedUserId || undefined,
              dueDate: item.dueDate || undefined,
              sortOrder: item.sortOrder ?? (j + 1) * 10,
              approvalRequired: item.approvalRequired ?? undefined,
              proofRequired: item.proofRequired ?? undefined,
              proofType: item.proofType ?? undefined,
              proofTypes: item.proofTypes ?? undefined,
              proofPrompt: item.proofPrompt ?? undefined,
              attachments: item.attachments ?? undefined,
            })),
          })
          .catch(() => null);
      }
    }

    if (dto.subtasks?.length) {
      await this.syncSubtasksForTask(userId, created, dto.subtasks).catch(() => null);
    }

    if (createDependencies.length && this.relationsService) {
      for (const dep of createDependencies) {
        if (dep.taskId === id) continue;
        const predId = dep.direction === 'BLOCKING' ? id : dep.taskId;
        const succId = dep.direction === 'BLOCKING' ? dep.taskId : id;
        await this.relationsService
          .addDependency(userId, predId, {
            successorTaskId: succId,
            dependencyType: dep.direction === 'RELATED_TO' ? 'RELATED_TO' : 'BLOCKS',
            lagMinutes: (dep.lagHours || 0) * 60,
          })
          .catch(() => null);
      }
    }

    if (dto.recurrenceRule) {
      await this.upsertTaskRecurrence(userId, id, dto.recurrenceRule as any).catch(() => null);
    }

    if (dto.attachments?.length) {
      const preparedDevAtts = await this.resolveAndPrepareTaskAttachments({
        userId,
        workspaceId,
        projectId: targetProjectId,
        taskId: id,
        attachments: dto.attachments,
        devMode: true,
      });
      const existingAtts = store.taskAttachments.get(id) || [];
      for (const row of preparedDevAtts.preparedRows) {
        const attId = store.nextId('tatt');
        existingAtts.push({
          id: attId,
          workspaceId,
          taskId: id,
          uploadedBy: userId,
          uploader: created.owner,
          originalFileName: row.originalFileName,
          mimeType: row.mimeType,
          sizeBytes: row.sizeBytes,
          storageKey: row.storageKey,
          storageProvider: row.storageProvider,
          storageBucket: row.storageBucket,
          checksum: row.checksum,
          downloadUrl: `/api/v1/attachments/${attId}/download`,
          visibility: row.visibility,
          visibleClientIds: row.visibleClientIds,
          status: row.status,
          deletedAt: null,
          createdAt: now,
        });
      }
      store.taskAttachments.set(id, existingAtts);
    }

    if (
      this.taskRemindersService &&
      (created.dueDate || dto.reminders?.some((r) => r.reminderType === 'SPECIFIC_TIME' && r.scheduledAt)) &&
      !dto.remindersDisabled
    ) {
      await this.taskRemindersService
        .syncRemindersForTask(id, dto.reminders || null, userId, {
          templateId: dto.templateId,
          remindersDisabled: dto.remindersDisabled,
          useSmartDefaults:
            dto.useSmartReminderDefaults !== false && (!dto.reminders || dto.reminders.length === 0),
        })
        .catch(() => null);
    }

    if (dto.contextKey) {
      store.taskDrafts.delete(`${workspaceId}:${userId}:${dto.contextKey}`);
    }

    this.recordDevActivity(workspaceId, id, userId, 'task.created', {
      newValue: created.title,
      metadata: { taskKey: created.taskKey, assignmentMode: created.assignmentMode },
    });

    await this.emitTaskEvent('task.created', workspaceId, userId, id, 1, {
      taskId: id,
      taskKey: created.taskKey,
      title: created.title,
      projectId: targetProjectId,
      departmentId: primaryDeptId,
      assigneeIds: uniqueAssigneeIds,
    });

    return this.hydrateDevTask(created);
  }

  /**
   * Retrieves full task details.
   */
  async getTask(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      const hydrated = this.hydrateDevTask(devTask);
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        hydrated,
      );
      const actionCapabilities = await resolveTaskActionCapabilities(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        hydrated,
      );
      return { ...hydrated, actionCapabilities };
    }

    try {
      const task: any = await this.prisma.task.findUnique({
        where: { id: taskId },
        include: {
          status: true,
          project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
          parentTask: {
            select: {
              id: true,
              projectId: true,
              createdBy: true,
              ownerId: true,
              departmentId: true,
              approvalHold: true,
              assignments: { select: { userId: true } },
              watchers: { select: { userId: true } },
              departments: { select: { departmentId: true } },
            },
          },
          taskList: { select: { id: true, name: true, icon: true, color: true } },
          taskGroup: { select: { id: true, name: true, color: true } },
          milestone: { select: { id: true, title: true, targetDate: true } },
          owner: { select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true } },
          creator: { select: { id: true, displayName: true } },
          department: { select: { id: true, name: true, code: true, icon: true, color: true } },
          departments: {
            include: {
              department: { select: { id: true, name: true, code: true, icon: true, color: true } },
            },
          },
          assignments: {
            include: {
              user: { select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true } },
            },
          },
          watchers: {
            include: {
              user: { select: { id: true, displayName: true, avatarUrl: true } },
            },
          },
          checklists: {
            include: {
              items: {
                where: { isArchived: false },
                include: {
                  reviewer: { select: { id: true, displayName: true, avatarUrl: true } },
                  submissions: {
                    include: {
                      submittedBy: { select: { id: true, displayName: true, avatarUrl: true } },
                      reviewedBy: { select: { id: true, displayName: true, avatarUrl: true } },
                    },
                    orderBy: { version: 'desc' },
                    take: 5,
                  },
                },
                orderBy: { sortOrder: 'asc' },
              },
            },
            orderBy: { sortOrder: 'asc' },
          },
          subtasks: {
            where: { deletedAt: null },
            include: {
              status: true,
              assignments: {
                include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
              },
            },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          },
          labels: {
            include: { label: true },
          },
          customValues: {
            include: { customField: true },
          },
          predecessors: {
            include: {
              predecessor: {
                select: {
                  id: true,
                  taskKey: true,
                  title: true,
                  dueDate: true,
                  completedAt: true,
                  status: true,
                  assignments: { include: { user: { select: { id: true, displayName: true } } } },
                  project: { select: { id: true, name: true } },
                },
              },
            },
          },
          successors: {
            include: {
              successor: {
                select: {
                  id: true,
                  taskKey: true,
                  title: true,
                  dueDate: true,
                  completedAt: true,
                  status: true,
                  assignments: { include: { user: { select: { id: true, displayName: true } } } },
                  project: { select: { id: true, name: true } },
                },
              },
            },
          },
          relationshipsA: {
            include: {
              targetTask: {
                select: {
                  id: true,
                  taskKey: true,
                  title: true,
                  dueDate: true,
                  completedAt: true,
                  status: true,
                  assignments: { include: { user: { select: { id: true, displayName: true } } } },
                  project: { select: { id: true, name: true } },
                },
              },
            },
          },
          relationshipsB: {
            include: {
              sourceTask: {
                select: {
                  id: true,
                  taskKey: true,
                  title: true,
                  dueDate: true,
                  completedAt: true,
                  status: true,
                  assignments: { include: { user: { select: { id: true, displayName: true } } } },
                  project: { select: { id: true, name: true } },
                },
              },
            },
          },
          recurrenceRule: true,
          reminders: {
            orderBy: { scheduledAt: 'asc' },
          },
          attachments: {
            where: { deletedAt: null },
            include: {
              uploader: { select: { id: true, displayName: true, avatarUrl: true } },
            },
            orderBy: { createdAt: 'desc' },
          },
          approvalRequests: {
            include: {
              decisions: true,
            },
            orderBy: { requestedAt: 'desc' },
            take: 10,
          },
        },
      });

      if (!task || task.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }

      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        task,
      );

      // Filter linked tasks/subtasks to projects accessible to this caller so links do not reveal hidden projects.
      if (this.projectAccess && typeof this.projectAccess.getAccessibleProjectIds === 'function') {
        const accessibleIds = await this.projectAccess.getAccessibleProjectIds(
          userId,
          task.workspaceId,
          { includeArchived: true },
        );
        const accessibleSet = new Set(accessibleIds);
        const hasLinks = [
          task.subtasks,
          task.predecessors,
          task.successors,
          task.relationshipsA,
          task.relationshipsB,
        ].some((l) => l?.length);
        const hiddenBelow = new Set(
          hasLinks
            ? await resolveInheritedHiddenTaskIds(
              { prisma: this.prisma, devStore: this.devStore },
              task.workspaceId,
              accessibleIds,
            )
            : [],
        );
        // Links select the project as a relation, subtasks as a column
        const allowLinked = (
          linked:
            | { id?: string; projectId?: string | null; project?: { id?: string } | null }
            | null
            | undefined,
        ) => {
          const projectId = linked?.projectId ?? linked?.project?.id ?? null;
          return (!projectId || accessibleSet.has(projectId)) && (!linked?.id || !hiddenBelow.has(linked.id));
        };
        if (Array.isArray(task.subtasks)) task.subtasks = task.subtasks.filter(allowLinked);
        if (Array.isArray(task.predecessors)) task.predecessors = task.predecessors.filter((r: any) => allowLinked(r?.predecessor));
        if (Array.isArray(task.successors)) task.successors = task.successors.filter((r: any) => allowLinked(r?.successor));
        if (Array.isArray(task.relationshipsA)) task.relationshipsA = task.relationshipsA.filter((r: any) => allowLinked(r?.targetTask));
        if (Array.isArray(task.relationshipsB)) task.relationshipsB = task.relationshipsB.filter((r: any) => allowLinked(r?.sourceTask));
      }

      if (this.customFieldsService && task.customValues?.length) {
        const visible = new Set(
          (await this.customFieldsService.visibleFields(userId, task.workspaceId, true)).map((f) => f.id),
        );
        task.customValues = task.customValues.filter((v: any) => visible.has(v.customFieldId));
      }

      // PHX-009: reading a task does not include reading everybody's time on it
      task.timeEntries = await this.visibleTimeEntries(userId, task);

      let clientApprovals: any[] = [];
      if (typeof (this.prisma as any).clientApproval?.findMany === 'function') {
        clientApprovals = await (this.prisma as any).clientApproval
          .findMany({
            where: { entityType: 'TASK', entityId: taskId },
            orderBy: { createdAt: 'desc' },
            take: 5,
          })
          .catch(() => []);
      }

      if (Array.isArray(task.checklists)) {
        task.checklists = task.checklists.map((cl: any) => ({
          ...cl,
          items: (cl.items || []).map((it: any) => {
            let parsedProofTypes: string[] = [];
            if (typeof it.proofTypes === 'string') {
              try {
                parsedProofTypes = JSON.parse(it.proofTypes);
              } catch {
                parsedProofTypes = it.proofType ? [it.proofType] : [];
              }
            } else if (Array.isArray(it.proofTypes)) {
              parsedProofTypes = it.proofTypes;
            } else if (it.proofType) {
              parsedProofTypes = [it.proofType];
            }
            return { ...it, proofTypes: parsedProofTypes };
          }),
        }));
      }

      let proofSubmissions: any[] = [];
      if (typeof (this.prisma as any).taskCompletionProof?.findMany === 'function') {
        proofSubmissions = await (this.prisma as any).taskCompletionProof
          .findMany({
            where: { taskId },
            include: {
              submittedBy: { select: { id: true, displayName: true, avatarUrl: true } },
              reviewedBy: { select: { id: true, displayName: true, avatarUrl: true } },
            },
            orderBy: { version: 'desc' },
            take: 10,
          })
          .catch(() => []);
      }

      let locationVerifications: any[] = [];
      if (typeof (this.prisma as any).taskLocationVerification?.findMany === 'function') {
        locationVerifications = await (this.prisma as any).taskLocationVerification
          .findMany({
            where: { taskId },
            include: {
              user: { select: { id: true, displayName: true, avatarUrl: true } },
              exceptionReviewer: { select: { id: true, displayName: true, avatarUrl: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          })
          .catch(() => []);
      }

      const actionCapabilities = await resolveTaskActionCapabilities(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        task,
      );

      return this.enrichTaskPart08BFields({
        ...task,
        clientApprovals,
        proofSubmissions,
        locationVerifications,
        actionCapabilities,
      });
    } catch (err: any) {
      if (err instanceof NotFoundException) throw err;
      if (err?.status === 403 || err?.name === 'ForbiddenException') throw err;
      if (this.devStore?.isDevModeActive()) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      throw err;
    }
  }

  /** The latest time entries on a task by the people whose time the caller may see; always their own. */
  private async visibleTimeEntries(userId: string, task: { id: string; workspaceId: string }): Promise<any[]> {
    if (typeof this.prisma.timeEntry?.findMany !== 'function') return [];
    const visible = this.timeTrackingService ? await this.timeTrackingService.resolveVisibleTimeUserIds(userId, task.workspaceId) : new Set([userId]);
    return this.prisma.timeEntry.findMany({
      where: { taskId: task.id, deletedAt: null, ...(visible === null ? {} : { userId: { in: [...visible] } }) },
      include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
      orderBy: { startedAt: 'desc' },
      take: 20,
    });
  }

  private async syncChecklistsForTask(
    userId: string,
    existingTask: any,
    incomingChecklists: NonNullable<UpdateTaskDto['checklists']>,
    db?: Prisma.TransactionClient,
  ) {
    if (!this.checklistsService) return;
    const existingList: any[] = existingTask.checklists || [];
    const existingMap = new Map(existingList.map((cl) => [cl.id, cl]));
    const keepChecklistIds = new Set(incomingChecklists.map((c) => c.id).filter(Boolean) as string[]);

    for (const oldCl of existingList) {
      if (!keepChecklistIds.has(oldCl.id)) {
        await this.checklistsService.deleteChecklist(userId, oldCl.id, db);
      }
    }

    for (let clIdx = 0; clIdx < incomingChecklists.length; clIdx++) {
      const cl = incomingChecklists[clIdx];
      const sortOrder = (clIdx + 1) * 100;
      const existingCl = cl.id ? existingMap.get(cl.id) : undefined;

      if (existingCl) {
        if (cl.title.trim() !== existingCl.title || sortOrder !== existingCl.sortOrder) {
          await this.checklistsService.updateChecklist(
            userId,
            existingCl.id,
            {
              title: cl.title.trim(),
              sortOrder,
            },
            db,
          );
        }
        if (Array.isArray(cl.items)) {
          const existingItems: any[] = existingCl.items || [];
          const existingItemMap = new Map(existingItems.map((it) => [it.id, it]));
          const keepItemIds = new Set(cl.items.map((it) => it.id).filter(Boolean) as string[]);

          for (const oldIt of existingItems) {
            if (!oldIt.isArchived && !keepItemIds.has(oldIt.id)) {
              await this.checklistsService.deleteItem(userId, oldIt.id, db);
            }
          }

          for (let itIdx = 0; itIdx < cl.items.length; itIdx++) {
            const it = cl.items[itIdx];
            const itemSort = it.sortOrder ?? (itIdx + 1) * 10;
            const existingIt = it.id ? existingItemMap.get(it.id) : undefined;
            if (existingIt) {
              const oldProofTypes = Array.isArray(existingIt.proofTypes)
                ? existingIt.proofTypes
                : typeof existingIt.proofTypes === 'string'
                  ? (() => {
                    try {
                      return JSON.parse(existingIt.proofTypes);
                    } catch {
                      return [];
                    }
                  })()
                  : [];
              const nextProofTypes = it.proofTypes ?? oldProofTypes;
              const existingDueIso = existingIt.dueDate ? new Date(existingIt.dueDate).toISOString().slice(0, 10) : null;
              const nextDueIso = it.dueDate ? new Date(it.dueDate).toISOString().slice(0, 10) : null;

              const changed =
                it.title.trim() !== existingIt.title ||
                (it.instructions ?? null) !== (existingIt.instructions ?? null) ||
                (it.isRequired !== undefined && it.isRequired !== (existingIt.isRequired ?? true)) ||
                (it.assignedUserId ?? null) !== (existingIt.assignedUserId ?? null) ||
                nextDueIso !== existingDueIso ||
                itemSort !== existingIt.sortOrder ||
                (it.approvalRequired !== undefined && Boolean(it.approvalRequired) !== Boolean(existingIt.approvalRequired)) ||
                (it.proofRequired !== undefined && Boolean(it.proofRequired) !== Boolean(existingIt.proofRequired)) ||
                (it.proofType !== undefined && (it.proofType || null) !== (existingIt.proofType || null)) ||
                (it.proofPrompt !== undefined && (it.proofPrompt || null) !== (existingIt.proofPrompt || null)) ||
                JSON.stringify(nextProofTypes) !== JSON.stringify(oldProofTypes) ||
                (it.isArchived !== undefined && Boolean(it.isArchived) !== Boolean(existingIt.isArchived));

              if (changed) {
                await this.checklistsService.updateItem(
                  userId,
                  existingIt.id,
                  {
                    title: it.title.trim(),
                    instructions: it.instructions ?? undefined,
                    isRequired: it.isRequired,
                    assignedUserId: it.assignedUserId ?? null,
                    dueDate: it.dueDate ?? null,
                    sortOrder: itemSort,
                    approvalRequired: it.approvalRequired ?? undefined,
                    proofRequired: it.proofRequired ?? undefined,
                    proofType: it.proofType ?? undefined,
                    proofTypes: it.proofTypes ?? undefined,
                    proofPrompt: it.proofPrompt ?? undefined,
                    attachments: it.attachments ?? undefined,
                    isArchived: it.isArchived,
                  },
                  db,
                );
              }
            } else {
              await this.checklistsService.addItem(
                userId,
                existingCl.id,
                {
                  title: it.title.trim(),
                  instructions: it.instructions ?? undefined,
                  isRequired: it.isRequired ?? true,
                  assignedUserId: it.assignedUserId || undefined,
                  dueDate: it.dueDate || undefined,
                  sortOrder: itemSort,
                  approvalRequired: it.approvalRequired ?? undefined,
                  proofRequired: it.proofRequired ?? undefined,
                  proofType: it.proofType ?? undefined,
                  proofTypes: it.proofTypes ?? undefined,
                  proofPrompt: it.proofPrompt ?? undefined,
                  attachments: it.attachments ?? undefined,
                },
                db,
              );
            }
          }
        }
      } else {
        await this.checklistsService.createChecklist(
          userId,
          existingTask.id,
          {
            title: cl.title.trim(),
            sortOrder,
            items: (cl.items || []).map((it, itIdx) => ({
              title: it.title.trim(),
              instructions: it.instructions ?? undefined,
              isRequired: it.isRequired ?? true,
              assignedUserId: it.assignedUserId || undefined,
              dueDate: it.dueDate || undefined,
              sortOrder: it.sortOrder ?? (itIdx + 1) * 10,
              approvalRequired: it.approvalRequired ?? undefined,
              proofRequired: it.proofRequired ?? undefined,
              proofType: it.proofType ?? undefined,
              proofTypes: it.proofTypes ?? undefined,
              proofPrompt: it.proofPrompt ?? undefined,
              attachments: it.attachments ?? undefined,
            })),
          },
          db,
        );
      }
    }
  }

  private async syncDependenciesForTask(
    userId: string,
    existingTask: any,
    incomingDeps: NonNullable<UpdateTaskDto['dependencies']>,
    db?: Prisma.TransactionClient,
  ) {
    if (!this.relationsService) return;
    const existingPreds: any[] = existingTask.predecessors || [];
    const existingSuccs: any[] = existingTask.successors || [];

    const existingEdges = [
      ...existingPreds.map((d) => ({ id: d.id, pred: d.predecessorTaskId, succ: existingTask.id })),
      ...existingSuccs.map((d) => ({ id: d.id, pred: existingTask.id, succ: d.successorTaskId })),
    ];

    const desiredPairs = incomingDeps
      .filter((d) => d.taskId && d.taskId !== existingTask.id)
      .map((d) => ({
        pred: d.direction === 'BLOCKING' ? existingTask.id : d.taskId,
        succ: d.direction === 'BLOCKING' ? d.taskId : existingTask.id,
      }));
    const desiredKeySet = new Set(desiredPairs.map((p) => `${p.pred}->${p.succ}`));
    const existingKeySet = new Set(existingEdges.map((e) => `${e.pred}->${e.succ}`));

    if (!db) {
      for (const edge of existingEdges) {
        if (!desiredKeySet.has(`${edge.pred}->${edge.succ}`)) {
          await this.relationsService.removeDependency(userId, edge.id);
        }
      }
      for (const pair of desiredPairs) {
        if (!existingKeySet.has(`${pair.pred}->${pair.succ}`)) {
          await this.relationsService.addDependency(userId, pair.pred, {
            successorTaskId: pair.succ,
            dependencyType: 'FINISH_TO_START',
          });
        }
      }
      return;
    }

    const removedIds = existingEdges
      .filter((edge) => !desiredKeySet.has(`${edge.pred}->${edge.succ}`))
      .map((e) => e.id);
    const addedPairs = desiredPairs.filter((pair) => !existingKeySet.has(`${pair.pred}->${pair.succ}`));
    if (removedIds.length === 0 && addedPairs.length === 0) return;

    await this.authz.assertPermission(userId, PermissionKey.DEPENDENCY_MANAGE, {
      workspaceId: existingTask.workspaceId,
    });

    if (removedIds.length > 0) {
      await db.taskDependency.deleteMany({
        where: { id: { in: removedIds }, workspaceId: existingTask.workspaceId },
      });
    }

    if (addedPairs.length > 0) {
      const targetIds = Array.from(
        new Set(addedPairs.flatMap((p) => [p.pred, p.succ]).filter((id) => id !== existingTask.id)),
      );
      const targets = targetIds.length
        ? await db.task.findMany({
            where: { id: { in: targetIds }, workspaceId: existingTask.workspaceId, deletedAt: null },
            select: {
              id: true,
              workspaceId: true,
              projectId: true,
              parentTaskId: true,
              createdBy: true,
              ownerId: true,
              departmentId: true,
              assignments: { select: { userId: true } },
              watchers: { select: { userId: true } },
              departments: { select: { departmentId: true } },
            },
          })
        : [];
      const targetById = new Map(targets.map((t: any) => [t.id, t]));
      for (const tid of targetIds) {
        const targetTask = targetById.get(tid);
        if (!targetTask) {
          throw invalidDependencyTaskError(tid);
        }
        await assertTaskReadable(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          userId,
          targetTask,
        );
      }

      const workspaceEdges = await db.taskDependency.findMany({
        where: { workspaceId: existingTask.workspaceId },
        select: { predecessorTaskId: true, successorTaskId: true },
      });
      const graph: DependencyEdge[] = workspaceEdges.map((e) => ({
        predecessorTaskId: e.predecessorTaskId,
        successorTaskId: e.successorTaskId,
      }));
      const hasPath = (from: string, target: string): boolean => {
        if (from === target) return true;
        const visited = new Set<string>();
        const queue: string[] = [from];
        while (queue.length > 0) {
          const cur = queue.shift()!;
          if (cur === target) return true;
          if (visited.has(cur)) continue;
          visited.add(cur);
          for (const e of graph) {
            if (e.predecessorTaskId === cur && !visited.has(e.successorTaskId)) {
              queue.push(e.successorTaskId);
            }
          }
        }
        return false;
      };
      for (const pair of addedPairs) {
        if (hasPath(pair.succ, pair.pred)) {
          throw dependencyCycleError();
        }
        await db.taskDependency.create({
          data: {
            workspaceId: existingTask.workspaceId,
            predecessorTaskId: pair.pred,
            successorTaskId: pair.succ,
            dependencyType: 'FINISH_TO_START',
            lagMinutes: 0,
            createdBy: userId,
          },
        });
        graph.push({ predecessorTaskId: pair.pred, successorTaskId: pair.succ });
      }
    }
  }

  private async syncSubtasksForTask(
    userId: string,
    parentTask: any,
    incomingSubtasks: NonNullable<UpdateTaskDto['subtasks']>,
    db?: Prisma.TransactionClient,
  ) {
    const existingSubtasks: any[] = parentTask.subtasks || [];
    const existingMap = new Map(existingSubtasks.map((s) => [s.id, s]));
    const keepIds = new Set(incomingSubtasks.map((s) => s.id).filter(Boolean) as string[]);

    if (!db) {
      for (const oldSub of existingSubtasks) {
        if (!keepIds.has(oldSub.id)) {
          await this.moveToTrash(userId, oldSub.id);
        }
      }
      for (let i = 0; i < incomingSubtasks.length; i++) {
        const sub = incomingSubtasks[i];
        if (!sub.title?.trim()) continue;
        if (sub.id && existingMap.has(sub.id)) {
          await this.updateTask(userId, sub.id, {
            title: sub.title.trim(),
            priority: sub.priority,
            dueDate: sub.dueDate !== undefined ? sub.dueDate : undefined,
            statusId: sub.statusId,
            ...(sub.assigneeId ? { assigneeIds: [sub.assigneeId] } : {}),
          });
        } else {
          await this.createSubtask(userId, parentTask.id, {
            title: sub.title.trim(),
            priority: sub.priority || parentTask.priority || 'MEDIUM',
            dueDate: sub.dueDate || undefined,
            statusId: sub.statusId || undefined,
            assigneeIds: sub.assigneeId ? [sub.assigneeId] : undefined,
            sortOrder: (i + 1) * 100,
          } as any);
        }
      }
      return;
    }

    const removed = existingSubtasks.filter((oldSub) => !keepIds.has(oldSub.id));
    if (removed.length > 0) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_DELETE, {
        workspaceId: parentTask.workspaceId,
      });
      await db.task.updateMany({
        where: {
          id: { in: removed.map((r) => r.id) },
          parentTaskId: parentTask.id,
          deletedAt: null,
        },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
    }

    const defaultStatus = await db.taskStatus.findFirst({
      where: { workspaceId: parentTask.workspaceId, isDefault: true },
    });

    for (let i = 0; i < incomingSubtasks.length; i++) {
      const sub = incomingSubtasks[i];
      if (!sub.title?.trim()) continue;

      let validatedAssignees: string[] | undefined;
      if (sub.assigneeId) {
        const checked = await assertCanAssignTaskTargets(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          {
            actorId: userId,
            workspaceId: parentTask.workspaceId,
            projectId: parentTask.projectId,
            candidateAssigneeIds: [sub.assigneeId],
            requireAssignPermissionForSelf: false,
          },
        );
        validatedAssignees = checked;
      }

      if (sub.statusId) {
        const st = await db.taskStatus.findFirst({
          where: { id: sub.statusId, workspaceId: parentTask.workspaceId },
          select: { id: true },
        });
        if (!st) {
          throw new BadRequestException({ code: 'INVALID_STATUS', message: 'Subtask status not found in this workspace.' });
        }
      }

      if (sub.id && existingMap.has(sub.id)) {
        await db.task.update({
          where: { id: sub.id },
          data: {
            title: sub.title.trim(),
            ...(sub.priority !== undefined ? { priority: sub.priority } : {}),
            ...(sub.dueDate !== undefined ? { dueDate: sub.dueDate ? new Date(sub.dueDate) : null } : {}),
            ...(sub.statusId !== undefined ? { statusId: sub.statusId } : {}),
            ...(validatedAssignees ? { primaryAssigneeId: validatedAssignees[0] || null } : {}),
            version: { increment: 1 },
          },
        });
        if (validatedAssignees) {
          await db.taskAssignment.deleteMany({ where: { taskId: sub.id } });
          if (validatedAssignees.length > 0) {
            await db.taskAssignment.createMany({
              data: validatedAssignees.map((uid) => ({
                workspaceId: parentTask.workspaceId,
                taskId: sub.id!,
                userId: uid,
                assignedBy: userId,
              })),
            });
          }
        }
      } else {
        await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, {
          workspaceId: parentTask.workspaceId,
        });
        const { taskNumber, taskKey } = await this.generateTaskKey(
          parentTask.workspaceId,
          parentTask.projectId || null,
          db,
        );
        const created = await db.task.create({
          data: {
            workspaceId: parentTask.workspaceId,
            projectId: parentTask.projectId || null,
            taskListId: parentTask.taskListId,
            parentTaskId: parentTask.id,
            taskNumber,
            taskKey,
            title: sub.title.trim(),
            priority: sub.priority || parentTask.priority || 'MEDIUM',
            statusId: sub.statusId || defaultStatus?.id || parentTask.statusId,
            dueDate: sub.dueDate ? new Date(sub.dueDate) : null,
            primaryAssigneeId: validatedAssignees?.[0] || null,
            createdBy: userId,
            ownerId: userId,
            sortOrder: (i + 1) * 100,
          },
        });
        if (validatedAssignees && validatedAssignees.length > 0) {
          await db.taskAssignment.createMany({
            data: validatedAssignees.map((uid) => ({
              workspaceId: parentTask.workspaceId,
              taskId: created.id,
              userId: uid,
              assignedBy: userId,
            })),
          });
        }
        await db.taskActivity.create({
          data: {
            workspaceId: parentTask.workspaceId,
            taskId: parentTask.id,
            actorId: userId,
            activityType: 'task.subtask.created',
            newValue: created.title,
            metadata: JSON.stringify({ subtaskKey: created.taskKey }),
          },
        });
      }
    }
  }

  private buildRecurrenceRuleData(
    dto: Partial<UpsertTaskRecurrenceDto>,
    opts?: { fallbackTimezone?: string; fallbackStartsAt?: Date; taskSnapshot?: any },
  ) {
    const startsAt = dto.startsAt
      ? new Date(dto.startsAt)
      : opts?.fallbackStartsAt || new Date();
    const ruleConfiguration =
      dto.ruleConfiguration !== undefined
        ? this.serializeJsonOrNull(dto.ruleConfiguration)
        : null;
    const ruleFields = {
      recurrenceType: dto.recurrenceType || 'WEEKLY',
      frequency: dto.frequency ?? 1,
      intervalDays: dto.intervalDays ?? null,
      daysOfWeek: dto.daysOfWeek ?? null,
      dayOfMonth: dto.dayOfMonth ?? null,
      monthDayPolicy: dto.monthDayPolicy || 'CLAMP',
      endMode: dto.endMode || 'NEVER',
      behavior: dto.behavior || 'SCHEDULE_BASED',
      timezone: dto.timezone || opts?.fallbackTimezone || 'UTC',
      startsAt,
      endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
      maxOccurrences: dto.maxOccurrences ?? null,
      skipMissedOccurrences: dto.skipMissedOccurrences ?? true,
      ruleConfiguration,
      status: dto.status || 'ACTIVE',
      ...(opts?.taskSnapshot
        ? {
          templateSnapshot: JSON.stringify({
            title: opts.taskSnapshot.title,
            description: opts.taskSnapshot.description || null,
            priority: opts.taskSnapshot.priority || 'MEDIUM',
            taskType: opts.taskSnapshot.taskType || 'TASK',
            estimatedMinutes: opts.taskSnapshot.estimatedMinutes ?? null,
            untilDone: Boolean(opts.taskSnapshot.untilDone),
            requiresApproval: Boolean(opts.taskSnapshot.requiresApproval),
            approvalWorkflowId: opts.taskSnapshot.approvalWorkflowId || null,
            requiresClientApproval: Boolean(opts.taskSnapshot.requiresClientApproval),
            requiresCompletionProof: Boolean(opts.taskSnapshot.requiresCompletionProof),
            completionProofMode: opts.taskSnapshot.completionProofMode || 'ANY_ONE',
            completionProofType: opts.taskSnapshot.completionProofType || null,
            completionProofTypes: opts.taskSnapshot.completionProofTypes || null,
            completionProofPrompt: opts.taskSnapshot.completionProofPrompt || null,
            completionProofMinAttachments: opts.taskSnapshot.completionProofMinAttachments ?? 1,
            completionEvidenceRules: copyEvidenceRules(opts.taskSnapshot.completionEvidenceRules),
            requiresLocationVerification: Boolean(opts.taskSnapshot.requiresLocationVerification),
            locationVerificationConfig: opts.taskSnapshot.locationVerificationConfig || null,
          }),
        }
        : {}),
    };
    const nextOccurrenceAt = this.computeNextRecurrenceAt(ruleFields);
    return { ...ruleFields, nextOccurrenceAt };
  }

  private computeNextRecurrenceAt(rule: {
    recurrenceType?: string;
    frequency?: number;
    intervalDays?: number | null;
    daysOfWeek?: string | null;
    dayOfMonth?: number | null;
    monthDayPolicy?: string | null;
    ruleConfiguration?: string | null;
    timezone?: string | null;
    startsAt?: Date;
  }): Date {
    const base = rule.startsAt ? new Date(rule.startsAt) : new Date();
    const calculated = computeNextOccurrenceDate(base, {
      recurrenceType: rule.recurrenceType || 'WEEKLY',
      frequency: rule.frequency ?? 1,
      intervalDays: rule.intervalDays ?? null,
      daysOfWeek: rule.daysOfWeek ?? null,
      dayOfMonth: rule.dayOfMonth ?? null,
      monthDayPolicy: rule.monthDayPolicy || 'CLAMP',
      ruleConfiguration: rule.ruleConfiguration ?? null,
      timezone: rule.timezone || 'UTC',
    });
    if (calculated) return calculated;
    const msDay = 86_400_000;
    return new Date(base.getTime() + Math.max(1, rule.intervalDays || rule.frequency || 7) * msDay);
  }

  async getTaskRecurrence(userId: string, taskId: string) {
    const task: any = await this.getTask(userId, taskId);
    const targetId = task.recurrenceSeriesId || taskId;
    if (this.devStore?.isDevModeActive() && this.devStore.tasks.has(taskId)) {
      return this.devStore.recurrenceRules.get(taskId) || this.devStore.recurrenceRules.get(targetId) || null;
    }
    if (typeof (this.prisma as any).recurrenceRule?.findUnique !== 'function') return null;
    return (
      (await (this.prisma as any).recurrenceRule.findUnique({ where: { sourceTaskId: taskId } })) ||
      (await (this.prisma as any).recurrenceRule.findUnique({ where: { sourceTaskId: targetId } }))
    );
  }

  async upsertTaskRecurrence(
    userId: string,
    taskId: string,
    dto: UpsertTaskRecurrenceDto,
    db?: Prisma.TransactionClient,
  ) {
    const task: any = await this.getTask(userId, taskId);
    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: task.workspaceId,
    });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const rawScope = (dto.editScope || 'ENTIRE_SERIES').toUpperCase();
    const editScope =
      rawScope === 'THIS_ONLY' || rawScope === 'THIS_TASK'
        ? 'THIS_ONLY'
        : rawScope === 'THIS_AND_FOLLOWING' || rawScope === 'FUTURE_OCCURRENCES'
          ? 'THIS_AND_FOLLOWING'
          : 'ENTIRE_SERIES';

    const seriesRootId = task.recurrenceSeriesId || taskId;
    let targetTaskId = seriesRootId;

    const isDev = Boolean(this.devStore?.isDevModeActive() && this.devStore.tasks.has(taskId));

    // Handle scope splits cleanly
    if (editScope === 'THIS_ONLY') {
      targetTaskId = taskId;
      if (isDev && this.devStore) {
        const dt = this.devStore.tasks.get(taskId);
        if (dt) {
          dt.isRecurrenceOccurrence = false;
          dt.recurrenceSeriesId = null;
          dt.recurrenceOccurrenceIndex = null;
        }
      }
    } else if (editScope === 'THIS_AND_FOLLOWING' && task.recurrenceSeriesId && task.recurrenceSeriesId !== taskId) {
      targetTaskId = taskId;
      if (isDev && this.devStore) {
        const cutoffIndex = Math.max(0, Number(task.recurrenceOccurrenceIndex || 1) - 1);
        const cutoffDate = task.dueDate ? new Date(task.dueDate) : new Date();
        const prevRule = this.devStore.recurrenceRules.get(task.recurrenceSeriesId);
        if (prevRule) {
          prevRule.seriesCutoffIndex = cutoffIndex;
          prevRule.seriesCutoffDate = cutoffDate;
          prevRule.status = 'COMPLETED';
          prevRule.updatedAt = new Date();
        }
        const dt = this.devStore.tasks.get(taskId);
        if (dt) {
          dt.isRecurrenceOccurrence = false;
          dt.recurrenceSeriesId = null;
          dt.recurrenceOccurrenceIndex = 1;
        }
      }
    }

    const existingRule = isDev
      ? this.devStore!.recurrenceRules.get(targetTaskId) || task.recurrenceRule
      : typeof (db || this.prisma as any).recurrenceRule?.findUnique === 'function'
        ? (await ((db || this.prisma) as any).recurrenceRule.findUnique({ where: { sourceTaskId: targetTaskId } })) ||
          task.recurrenceRule
        : task.recurrenceRule;

    const startsAt = dto.startsAt
      ? new Date(dto.startsAt)
      : existingRule?.startsAt
        ? new Date(existingRule.startsAt)
        : task.dueDate
          ? new Date(task.dueDate)
          : new Date();
    const mergedRule = this.buildRecurrenceRuleData(
      {
        recurrenceType: dto.recurrenceType || existingRule?.recurrenceType || 'WEEKLY',
        frequency: dto.frequency ?? existingRule?.frequency ?? 1,
        intervalDays: dto.intervalDays !== undefined ? dto.intervalDays : existingRule?.intervalDays ?? null,
        daysOfWeek: dto.daysOfWeek !== undefined ? dto.daysOfWeek : existingRule?.daysOfWeek ?? null,
        dayOfMonth: dto.dayOfMonth !== undefined ? dto.dayOfMonth : existingRule?.dayOfMonth ?? null,
        monthDayPolicy: dto.monthDayPolicy || existingRule?.monthDayPolicy || 'CLAMP',
        endMode: dto.endMode || existingRule?.endMode || 'NEVER',
        behavior: dto.behavior || existingRule?.behavior || 'SCHEDULE_BASED',
        timezone: dto.timezone || task.dueTimezone || existingRule?.timezone || 'UTC',
        startsAt: startsAt.toISOString(),
        endsAt:
          dto.endsAt !== undefined
            ? dto.endsAt
            : existingRule?.endsAt
              ? new Date(existingRule.endsAt).toISOString()
              : null,
        maxOccurrences:
          dto.maxOccurrences !== undefined ? dto.maxOccurrences : existingRule?.maxOccurrences ?? null,
        skipMissedOccurrences:
          dto.skipMissedOccurrences !== undefined
            ? dto.skipMissedOccurrences
            : existingRule?.skipMissedOccurrences ?? true,
        ruleConfiguration:
          dto.ruleConfiguration !== undefined
            ? dto.ruleConfiguration
            : existingRule?.ruleConfiguration ?? null,
        status: dto.status || existingRule?.status || 'ACTIVE',
      },
      {
        fallbackTimezone: task.dueTimezone || 'UTC',
        fallbackStartsAt: startsAt,
        taskSnapshot: task,
      },
    );

    if (isDev && this.devStore) {
      const targetDevTask = this.devStore.tasks.get(targetTaskId);
      const existing = this.devStore.recurrenceRules.get(targetTaskId);
      const saved = {
        id: existing?.id || this.devStore.nextId('rrule'),
        workspaceId: task.workspaceId,
        sourceTaskId: targetTaskId,
        occurrenceCount: existing?.occurrenceCount || 0,
        lastOccurrenceAt: existing?.lastOccurrenceAt || null,
        seriesCutoffIndex: existing?.seriesCutoffIndex || null,
        seriesCutoffDate: existing?.seriesCutoffDate || null,
        createdAt: existing?.createdAt || new Date(),
        updatedAt: new Date(),
        ...mergedRule,
      };
      this.devStore.recurrenceRules.set(targetTaskId, saved);
      if (targetDevTask) {
        targetDevTask.recurrenceRule = saved;
        targetDevTask.version = (targetDevTask.version || 1) + 1;
        targetDevTask.updatedAt = new Date();
      }
      this.recordDevActivity(task.workspaceId, taskId, userId, 'task.recurrence.updated', {
        changedField: 'recurrenceRule',
        newValue: `${saved.recurrenceType} (every ${saved.frequency}, ${editScope})`,
      });
      await this.emitTaskEvent('task.updated', task.workspaceId, userId, taskId, (targetDevTask?.version || 1), {
        changedFields: ['recurrenceRule'],
      });
      return saved;
    }

    if (typeof (this.prisma as any).recurrenceRule?.upsert !== 'function') {
      return null;
    }

    const writeRecurrenceInTx = async (tx: any) => {
      if (editScope === 'THIS_ONLY') {
        await tx.task.update({
          where: { id: taskId },
          data: { isRecurrenceOccurrence: false, recurrenceSeriesId: null, recurrenceOccurrenceIndex: null },
        });
      } else if (editScope === 'THIS_AND_FOLLOWING' && task.recurrenceSeriesId && task.recurrenceSeriesId !== taskId) {
        const cutoffIndex = Math.max(0, Number(task.recurrenceOccurrenceIndex || 1) - 1);
        const cutoffDate = task.dueDate ? new Date(task.dueDate) : new Date();
        await tx.recurrenceRule.updateMany({
          where: { sourceTaskId: task.recurrenceSeriesId },
          data: {
            seriesCutoffIndex: cutoffIndex,
            seriesCutoffDate: cutoffDate,
            status: 'COMPLETED',
          },
        });
        await tx.task.update({
          where: { id: taskId },
          data: { isRecurrenceOccurrence: false, recurrenceSeriesId: null, recurrenceOccurrenceIndex: 1 },
        });
      }

      const upserted = await tx.recurrenceRule.upsert({
        where: { sourceTaskId: targetTaskId },
        create: {
          workspaceId: task.workspaceId,
          sourceTaskId: targetTaskId,
          ...mergedRule,
        },
        update: {
          ...mergedRule,
        },
      });

      if (!db) {
        await tx.task.update({
          where: { id: taskId },
          data: { version: { increment: 1 } },
        });
      }
      await tx.taskActivity.create({
        data: {
          workspaceId: task.workspaceId,
          taskId,
          actorId: userId,
          activityType: 'task.recurrence.updated',
          changedField: 'recurrenceRule',
          newValue: `${mergedRule.recurrenceType} (every ${mergedRule.frequency}, ${editScope})`,
        },
      });
      if (!db) {
        await this.emitTaskEvent(
          'task.updated',
          task.workspaceId,
          userId,
          taskId,
          (task.version || 1) + 1,
          { changedFields: ['recurrenceRule'] },
          tx,
        );
      }
      return upserted;
    };

    if (db) {
      return writeRecurrenceInTx(db);
    }
    const result =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => writeRecurrenceInTx(tx))
        : await writeRecurrenceInTx(this.prisma);
    await this.outboxService?.processPendingEvents?.().catch(() => null);
    return result;
  }

  async deleteTaskRecurrence(userId: string, taskId: string, db?: Prisma.TransactionClient) {
    const task: any = await this.getTask(userId, taskId);
    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: task.workspaceId,
    });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      this.devStore.recurrenceRules.delete(taskId);
      devTask.recurrenceRule = null;
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.recurrence.removed', {
        changedField: 'recurrenceRule',
      });
      await this.emitTaskEvent('task.updated', devTask.workspaceId, userId, taskId, devTask.version, {
        changedFields: ['recurrenceRule'],
      });
      return { success: true };
    }

    const deleteInTx = async (tx: any) => {
      if (typeof tx.recurrenceRule?.deleteMany === 'function') {
        await tx.recurrenceRule.deleteMany({
          where: { sourceTaskId: taskId },
        });
      }
      if (!db) {
        await tx.task.update({
          where: { id: taskId },
          data: { version: { increment: 1 } },
        });
      }
      await tx.taskActivity.create({
        data: {
          workspaceId: task.workspaceId,
          taskId,
          actorId: userId,
          activityType: 'task.recurrence.removed',
          changedField: 'recurrenceRule',
        },
      });
      if (!db) {
        await this.emitTaskEvent(
          'task.updated',
          task.workspaceId,
          userId,
          taskId,
          (task.version || 1) + 1,
          { changedFields: ['recurrenceRule'] },
          tx,
        );
      }
    };

    if (db) {
      await deleteInTx(db);
      return { success: true };
    }
    if (typeof this.prisma.$transaction === 'function') {
      await this.prisma.$transaction((tx) => deleteInTx(tx));
    } else {
      await deleteInTx(this.prisma);
    }
    await this.outboxService?.processPendingEvents?.().catch(() => null);
    return { success: true };
  }

  /**
   * Updates task with optimistic locking, full nested relation synchronization, and activity history tracking.
   */
  async updateTask(userId: string, taskId: string, dto: UpdateTaskDto) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_UPDATE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      if (dto.expectedVersion !== undefined && devTask.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'TASK_VERSION_CONFLICT',
          message: `Task version conflict: expected version ${dto.expectedVersion}, but current version is ${devTask.version}. Refresh and try again.`,
          currentVersion: devTask.version,
        });
      }

    const hydratedBefore = this.hydrateDevTask(devTask);
      const changedFields: string[] = [];
      await this.assertCompletionRulesKept(userId, hydratedBefore, dto);

      if (dto.requiresApproval === false && devTask.requiresApproval) await this.assertMayDropApproval(userId, devTask);
      if (dto.approvalWorkflowId !== undefined && dto.approvalWorkflowId !== devTask.approvalWorkflowId && devTask.requiresApproval) {
        await this.assertMayDropApproval(userId, devTask);
      }
      if (dto.isArchived !== undefined && dto.isArchived !== Boolean(devTask.isArchived)) {
        await assertTaskReadable(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          userId,
          hydratedBefore,
          { permission: dto.isArchived ? PermissionKey.TASK_ARCHIVE : PermissionKey.TASK_RESTORE },
        );
      }

      if (dto.projectId !== undefined || dto.taskListId !== undefined) {
        const nextProjectId = dto.projectId !== undefined ? dto.projectId || null : devTask.projectId;
        if (nextProjectId !== devTask.projectId || (dto.taskListId !== undefined && dto.taskListId !== devTask.taskListId)) {
          await this.moveTask(userId, taskId, {
            targetProjectId: nextProjectId,
            targetTaskListId: dto.taskListId ?? undefined,
            targetTaskGroupId: dto.taskGroupId !== undefined ? dto.taskGroupId : undefined,
            targetMilestoneId: dto.milestoneId !== undefined ? dto.milestoneId : undefined,
            detachFromProject: nextProjectId === null,
            assigneeConflictResolution: 'UNASSIGN_INELIGIBLE',
          });
          changedFields.push('projectId');
        }
      }

      if (dto.statusId && dto.statusId !== devTask.statusId) {
        const statuses = this.devStore.ensureStatuses(devTask.workspaceId);
        const st = statuses.find((s) => s.id === dto.statusId);
        if (!st) {
          throw new BadRequestException({ code: 'INVALID_STATUS', message: 'Status not found in this workspace.' });
        }
        const prevCat = devTask.status?.category || 'NOT_STARTED';
        if (st.category === 'DONE' && prevCat !== 'DONE') {
          if (this.completionEngine) {
            const nonStatusKeys = Object.keys(dto).filter(
              (k) => !['statusId', 'expectedVersion'].includes(k) && (dto as any)[k] !== undefined,
            );
            if (nonStatusKeys.length === 0) {
              return this.completionEngine.completeTaskAuthoritatively(userId, taskId, {
                targetDoneStatusId: st.id,
                source: 'MANUAL',
              });
            }
            // Apply non-status field updates first, then run authoritative gates before transitioning to DONE
            (devTask as any)._pendingDoneStatus = st;
          } else {
            if (this.checklistsService) {
              await this.checklistsService.assertNoBlockingOpenChecklists(taskId);
            }
            if (devTask.requiresClientApproval && devTask.clientApprovalStatus !== 'APPROVED') {
              throw new BadRequestException({
                code: 'CLIENT_APPROVAL_REQUIRED',
                message: 'This task requires client approval before marking it as completed.',
              });
            }
            if (devTask.requiresApproval && devTask.approvalStatus !== 'APPROVED') {
              throw new BadRequestException({
                code: 'INTERNAL_APPROVAL_REQUIRED',
                message: 'This task requires internal approval before marking it as completed.',
              });
            }
            if (devTask.requiresCompletionProof && !devTask.completionProofSubmittedAt) {
              throw new BadRequestException({
                code: 'COMPLETION_PROOF_REQUIRED',
                message:
                  devTask.completionProofPrompt ||
                  'Task completion proof is required before marking this task complete.',
              });
            }
            devTask.completedAt = new Date();
            devTask.statusId = st.id;
            devTask.status = st;
            changedFields.push('statusId');
          }
        } else {
          if (prevCat === 'DONE' && st.category !== 'DONE') {
            await assertTaskReadable(
              { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
              userId,
              hydratedBefore,
              { permission: PermissionKey.TASK_REOPEN },
            );
          }
          if (st.category === 'CANCELLED') {
            devTask.completedAt = new Date();
          } else if (st.category !== 'DONE') {
            devTask.completedAt = null;
          }
          this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.status.changed', {
            changedField: 'statusId',
            previousValue: devTask.status?.name || devTask.statusId,
            newValue: st.name,
          });
          devTask.statusId = st.id;
          devTask.status = st;
          changedFields.push('statusId');
          if (prevCat === 'DONE' && st.category !== 'DONE') {
            await this.completionEngine
              ?.handlePrerequisiteStatusChange(taskId, 'DONE', st.category, userId)
              .catch(() => null);
          }
        }
      }

      const wsMembers = this.devStore.getWorkspaceMembers(devTask.workspaceId);
      if (dto.assigneeIds !== undefined) {
        const effectiveDevProjectId = dto.projectId !== undefined ? dto.projectId || null : devTask.projectId;
        const existingDevIds = new Set<string>((devTask.assignments || []).map((a: any) => a.userId));
        const uniqueAssignees = await this.validateActiveInternalAssignees(devTask.workspaceId, dto.assigneeIds);
        const addedDevTargets = uniqueAssignees.filter((id) => !existingDevIds.has(id));
        const removedDevOtherTargets = Array.from(existingDevIds).filter(
          (id) => id !== userId && !uniqueAssignees.includes(id),
        );
        await assertCanAssignTaskTargets(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          {
            actorId: userId,
            workspaceId: devTask.workspaceId,
            projectId: effectiveDevProjectId,
            candidateAssigneeIds: Array.from(new Set([...addedDevTargets, ...removedDevOtherTargets])),
            requireAssignPermissionForSelf: false,
            skipProjectPolicyCheck: true,
          },
        );
        if (effectiveDevProjectId && uniqueAssignees.length > 0 && this.projectAccess?.validateAssigneesForProject) {
          await this.projectAccess.validateAssigneesForProject(effectiveDevProjectId, uniqueAssignees);
        }
        devTask.assignments = uniqueAssignees.map((uid) => ({
          id: this.devStore!.nextId('assign'),
          workspaceId: devTask.workspaceId,
          userId: uid,
          assignedBy: userId,
          user: wsMembers.find((w) => w.userId === uid)?.user || { id: uid, displayName: 'Member' },
        }));
        devTask.assignedById = uniqueAssignees.length > 0 ? userId : null;
        devTask.assignedAt = uniqueAssignees.length > 0 ? new Date() : null;
        devTask.primaryAssigneeId =
          dto.primaryAssigneeId && uniqueAssignees.includes(dto.primaryAssigneeId)
            ? dto.primaryAssigneeId
            : devTask.primaryAssigneeId && uniqueAssignees.includes(devTask.primaryAssigneeId)
              ? devTask.primaryAssigneeId
              : uniqueAssignees[0] || null;
        this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.assignees.updated', {
          changedField: 'assignees',
          newValue: `${uniqueAssignees.length} assignee(s)`,
        });
        changedFields.push('assignees');
      }

      if (dto.departmentId !== undefined || dto.departmentIds !== undefined) {
        const uniqueDeptIds = Array.from(
          new Set([
            ...(dto.departmentId ? [dto.departmentId] : []),
            ...(dto.departmentIds || []),
          ].filter(Boolean)),
        );
        const primaryDeptId =
          dto.departmentId !== undefined ? (dto.departmentId || null) : uniqueDeptIds[0] || null;
        const dept = primaryDeptId ? this.devStore.departments.get(primaryDeptId) || null : null;
        devTask.departmentId = primaryDeptId;
        devTask.department = dept
          ? { id: dept.id, name: dept.name, code: dept.code, icon: dept.icon, color: dept.color }
          : null;
        devTask.departments = uniqueDeptIds.map((dId) => {
          const d = this.devStore!.departments.get(dId);
          return { departmentId: dId, department: d ? { id: d.id, name: d.name, code: d.code, color: d.color } : null };
        });
        changedFields.push('departments');
      }

      if (dto.ownerId !== undefined) {
        const ownerMember = wsMembers.find((w) => w.userId === dto.ownerId);
        devTask.ownerId = dto.ownerId;
        if (ownerMember?.user) devTask.owner = ownerMember.user;
        changedFields.push('ownerId');
      }

      if (dto.dueDate !== undefined) {
        if (!dto.dueDate) {
          devTask.dueDate = null;
          devTask.defaultDueTimeApplied = false;
          if (dto.untilDone === undefined && devTask.untilDone) {
            devTask.originalDueDate = null;
            devTask.carriedForwardCount = 0;
          }
          if (dto.dueTimezone === undefined) devTask.dueTimezone = null;
        } else {
          const resolvedDue = await this.resolveDueDateForCreationOrUpdate(
            devTask.workspaceId,
            userId,
            dto.dueDate,
            dto.dueTimezone ?? devTask.dueTimezone,
            {
              projectId: dto.projectId !== undefined ? dto.projectId || null : devTask.projectId,
              departmentId: dto.departmentId ?? devTask.departmentId,
              hasExplicitTime: dto.applyDefaultDueTime === false ? true : dto.hasExplicitTime,
              isAllDay: dto.isAllDay ?? devTask.isAllDay,
            },
          );
          devTask.dueDate = resolvedDue.dueDate;
          devTask.defaultDueTimeApplied = resolvedDue.defaultApplied;
          if (resolvedDue.dueTimezone && dto.dueTimezone === undefined) {
            devTask.dueTimezone = resolvedDue.dueTimezone;
          }
          if (dto.untilDone ?? devTask.untilDone) {
            devTask.originalDueDate = resolvedDue.dueDate;
            devTask.carriedForwardCount = 0;
          }
        }
        changedFields.push('dueDate');
      }

      const effStartDev = dto.startDate !== undefined ? (dto.startDate ? new Date(dto.startDate) : null) : devTask.startDate ? new Date(devTask.startDate) : null;
      const effDueDev = devTask.dueDate ? new Date(devTask.dueDate) : null;
      if (effStartDev && effDueDev && effStartDev.getTime() > effDueDev.getTime()) {
        throw new BadRequestException({
          code: 'INVALID_DATE_RANGE',
          message: 'Start date cannot be after due date.',
        });
      }

      if (dto.untilDone === true && !devTask.originalDueDate && effDueDev) {
        devTask.originalDueDate = effDueDev;
        devTask.carriedForwardCount = 0;
      }

      if (dto.title !== undefined && dto.title.trim() !== devTask.title) {
        this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.title.updated', {
          changedField: 'title',
          previousValue: devTask.title,
          newValue: dto.title.trim(),
        });
        devTask.title = dto.title.trim();
        changedFields.push('title');
      }

      Object.assign(devTask, {
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.descriptionFormat !== undefined ? { descriptionFormat: dto.descriptionFormat } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.taskType !== undefined ? { taskType: dto.taskType } : {}),
        ...(dto.startDate !== undefined ? { startDate: dto.startDate ? new Date(dto.startDate) : null } : {}),
        ...(dto.isAllDay !== undefined ? { isAllDay: dto.isAllDay } : {}),
        ...(dto.dueTimezone !== undefined ? { dueTimezone: dto.dueTimezone } : {}),
        ...(dto.estimatedMinutes !== undefined ? { estimatedMinutes: dto.estimatedMinutes } : {}),
        ...(dto.progress !== undefined ? { progress: dto.progress } : {}),
        ...(dto.progressStrategy !== undefined ? { progressStrategy: dto.progressStrategy } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.taskGroupId !== undefined ? { taskGroupId: dto.taskGroupId || null } : {}),
        ...(dto.milestoneId !== undefined ? { milestoneId: dto.milestoneId || null } : {}),
        ...(dto.weight !== undefined ? { weight: dto.weight } : {}),
        ...(dto.untilDone !== undefined ? { untilDone: dto.untilDone } : {}),
        ...(dto.assignmentMode !== undefined ? { assignmentMode: dto.assignmentMode } : {}),
        ...(dto.primaryAssigneeId !== undefined && dto.assigneeIds === undefined ? { primaryAssigneeId: dto.primaryAssigneeId } : {}),
        ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
        ...(dto.visibleClientIds !== undefined
          ? { visibleClientIds: dto.visibleClientIds.length ? JSON.stringify(dto.visibleClientIds) : null }
          : {}),
        ...(dto.requiresClientApproval !== undefined ? { requiresClientApproval: dto.requiresClientApproval } : {}),
        ...(dto.requiresClientApproval === false && devTask.clientApprovalStatus === 'AWAITING_CLIENT_APPROVAL'
          ? { clientApprovalStatus: 'NOT_REQUESTED' }
          : {}),
        ...(dto.requiresApproval !== undefined ? { requiresApproval: dto.requiresApproval } : {}),
        ...(dto.requiresApproval === false && devTask.approvalStatus !== 'APPROVED' ? { approvalStatus: 'NONE' } : {}),
        ...(dto.approvalWorkflowId !== undefined ? { approvalWorkflowId: dto.approvalWorkflowId || null } : {}),
        ...(dto.requiresCompletionProof !== undefined ? { requiresCompletionProof: dto.requiresCompletionProof } : {}),
        ...(dto.completionProofType !== undefined ? { completionProofType: dto.completionProofType || null } : {}),
        ...(dto.completionProofMode !== undefined ? { completionProofMode: dto.completionProofMode || 'ANY_ONE' } : {}),
        ...(dto.completionProofTypes !== undefined
          ? { completionProofTypes: dto.completionProofTypes?.length ? JSON.stringify(dto.completionProofTypes) : null }
          : {}),
        ...(dto.completionProofMinAttachments !== undefined
          ? { completionProofMinAttachments: dto.completionProofMinAttachments ?? 1 }
          : {}),
        ...(dto.completionEvidenceRules !== undefined
          ? { completionEvidenceRules: serializeEvidenceRules(dto.completionEvidenceRules) }
          : {}),
        ...(dto.completionProofPrompt !== undefined ? { completionProofPrompt: dto.completionProofPrompt || null } : {}),
        ...(dto.instructions !== undefined ? { instructions: dto.instructions ?? null } : {}),
        ...(dto.links !== undefined ? { links: this.serializeJsonOrNull(dto.links) } : {}),
        ...(dto.requiresLocationVerification !== undefined
          ? { requiresLocationVerification: dto.requiresLocationVerification }
          : {}),
        ...(dto.locationVerificationConfig !== undefined
          ? { locationVerificationConfig: this.serializeJsonOrNull(dto.locationVerificationConfig) }
          : {}),
        ...(dto.remindersDisabled !== undefined ? { remindersDisabled: dto.remindersDisabled } : {}),
        ...(dto.reminders !== undefined ? { customReminderConfig: JSON.stringify(dto.reminders) } : {}),
        ...(dto.isArchived !== undefined
          ? { isArchived: dto.isArchived, archivedAt: dto.isArchived ? new Date() : null }
          : {}),
      });

      if (dto.labelIds !== undefined || dto.inlineTags !== undefined) {
        const nextLabels = new Set<string>(
          dto.labelIds !== undefined
            ? dto.labelIds
            : (devTask.labels || []).map((l: any) => l.labelId || l.label?.id).filter(Boolean),
        );
        if (dto.inlineTags?.length && this.labelsService) {
          const wsLabels = await this.labelsService.listLabels(userId, devTask.workspaceId).catch(() => []);
          for (const tag of dto.inlineTags) {
            const cleanName = tag.name?.trim();
            if (!cleanName) continue;
            let found = wsLabels.find((l: any) => l.name?.toLowerCase() === cleanName.toLowerCase());
            if (!found) {
              found = await this.labelsService
                .createLabel(userId, devTask.workspaceId, { name: cleanName, color: tag.color || '#4f46e5' })
                .catch(() => null);
            }
            if (found?.id) nextLabels.add(found.id);
          }
        }
        await this.labelsService?.setTaskLabels(userId, taskId, Array.from(nextLabels));
        changedFields.push('labels');
      }

      if (dto.watcherIds !== undefined && this.relationsService) {
        await this.relationsService.setWatchers(userId, taskId, dto.watcherIds);
        changedFields.push('watchers');
      }

      if (dto.customFieldValues !== undefined && this.customFieldsService) {
        for (const cf of dto.customFieldValues) {
          await this.customFieldsService.setTaskFieldValue(userId, taskId, cf.customFieldId, { value: cf.value });
        }
        changedFields.push('customValues');
      }

      if (dto.checklists !== undefined) {
        await this.syncChecklistsForTask(userId, hydratedBefore, dto.checklists);
        changedFields.push('checklists');
      }

      if (dto.subtasks !== undefined) {
        await this.syncSubtasksForTask(userId, hydratedBefore, dto.subtasks);
        changedFields.push('subtasks');
      }

      if (dto.dependencies !== undefined) {
        await this.syncDependenciesForTask(userId, hydratedBefore, dto.dependencies);
        changedFields.push('dependencies');
      }

      if (dto.recurrenceRule !== undefined) {
        if (dto.recurrenceRule === null) {
          await this.deleteTaskRecurrence(userId, taskId);
        } else {
          await this.upsertTaskRecurrence(userId, taskId, {
            ...(dto.recurrenceRule as any),
            editScope:
              dto.editScope === 'THIS_ONLY'
                ? 'THIS_TASK'
                : dto.editScope === 'THIS_AND_FOLLOWING'
                  ? 'FUTURE_OCCURRENCES'
                  : 'ENTIRE_SERIES',
          });
        }
        changedFields.push('recurrenceRule');
      }

      if (dto.attachments?.length) {
        const preparedDevUpdateAtts = await this.resolveAndPrepareTaskAttachments({
          userId,
          workspaceId: devTask.workspaceId,
          projectId: devTask.projectId,
          taskId,
          attachments: dto.attachments,
          devMode: true,
        });
        if (preparedDevUpdateAtts.preparedRows.length > 0) {
          const list = this.devStore.taskAttachments.get(taskId) || [];
          for (const row of preparedDevUpdateAtts.preparedRows) {
            const attId = this.devStore.nextId('tatt');
            list.push({
              id: attId,
              workspaceId: devTask.workspaceId,
              taskId,
              uploadedBy: userId,
              originalFileName: row.originalFileName,
              mimeType: row.mimeType,
              sizeBytes: row.sizeBytes,
              storageKey: row.storageKey,
              storageProvider: row.storageProvider,
              storageBucket: row.storageBucket,
              checksum: row.checksum,
              downloadUrl: `/api/v1/attachments/${attId}/download`,
              visibility: row.visibility,
              visibleClientIds: row.visibleClientIds,
              status: row.status,
              deletedAt: null,
              createdAt: new Date(),
            });
          }
          this.devStore.taskAttachments.set(taskId, list);
          changedFields.push('attachments');
        }
      }

      if (
        this.taskRemindersService &&
        (dto.reminders !== undefined ||
          dto.dueDate !== undefined ||
          dto.dueTimezone !== undefined ||
          dto.remindersDisabled !== undefined ||
          dto.assigneeIds !== undefined ||
          dto.departmentId !== undefined ||
          dto.departmentIds !== undefined)
      ) {
        if (dto.reminders !== undefined) {
          await this.taskRemindersService
            .syncRemindersForTask(taskId, dto.reminders, userId, { remindersDisabled: dto.remindersDisabled })
            .catch(() => null);
        } else {
          await this.taskRemindersService.rescheduleForTask(taskId).catch(() => null);
        }
        changedFields.push('reminders');
      }

      if (dto.editScope && ['THIS_AND_FOLLOWING', 'ENTIRE_SERIES'].includes(dto.editScope) && !dto.recurrenceRule) {
        await this.propagateRecurringSeriesUpdates(userId, devTask, dto, dto.editScope).catch(() => null);
      }

      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      if (changedFields.length > 0) {
        this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.updated', {
          metadata: { changedFields },
        });
      }
      await this.emitTaskEvent('task.updated', devTask.workspaceId, userId, taskId, devTask.version, {
        changedFields,
      });

      const pendingDone = (devTask as any)._pendingDoneStatus;
      if (pendingDone) {
        delete (devTask as any)._pendingDoneStatus;
        if (this.completionEngine) {
          return this.completionEngine.completeTaskAuthoritatively(userId, taskId, {
            targetDoneStatusId: pendingDone.id,
            source: 'MANUAL',
          });
        }
      }

      return this.getTask(userId, taskId);
    }

    const task: any = await this.getTask(userId, taskId);

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_UPDATE },
    );
    // Compared as it was sent: preparing the location below may look a saved place up again
    await this.assertCompletionRulesKept(userId, task, dto);
    await this.assertPlanOptions(task.workspaceId, dto, task);

    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    // Optimistic Concurrency Control Check
    if (dto.expectedVersion !== undefined && task.version !== dto.expectedVersion) {
      throw new ConflictException({
        code: 'TASK_VERSION_CONFLICT',
        message: `Task version conflict: expected version ${dto.expectedVersion}, but current version is ${task.version}. Refresh and try again.`,
        currentVersion: task.version,
      });
    }

    const currentAssigneeIds: string[] = (task.assignments || []).map((a: any) => a.userId);
    if (dto.primaryAssigneeId && !(dto.assigneeIds ?? currentAssigneeIds).includes(dto.primaryAssigneeId)) {
      throw new BadRequestException({ code: 'INVALID_TASK_REFERENCE', message: 'The main assignee must be one of the people assigned to the task.', field: 'primaryAssigneeId' });
    }
    if ((dto.ownerId && dto.ownerId !== task.ownerId) || dto.checklists) {
      const known = new Set((task.checklists || []).flatMap((cl: any) => (cl.items || []).map((i: any) => i.assignedUserId)).filter(Boolean));
      await assertTaskReferencesInWorkspace(this.prisma, {
        workspaceId: task.workspaceId,
        ownerId: dto.ownerId !== task.ownerId ? dto.ownerId : undefined,
        checklistAssigneeIds: (dto.checklists || []).flatMap((cl) => (cl.items || []).map((i) => i.assignedUserId)).filter((id): id is string => Boolean(id) && !known.has(id)),
      });
    }

    // Validate assignees & departments before starting mutation transaction
    let validatedAssigneeIds: string[] | undefined;
    if (dto.assigneeIds !== undefined) {
      const effectiveProjectId = dto.projectId !== undefined ? dto.projectId || null : task.projectId;
      await assertProjectInWorkspace(
        { prisma: this.prisma, devStore: this.devStore },
        task.workspaceId,
        effectiveProjectId,
      );
      validatedAssigneeIds = await this.validateActiveInternalAssignees(task.workspaceId, dto.assigneeIds);
      const existingTargetIds = new Set<string>((task.assignments || []).map((a: any) => a.userId));
      const addedTargetIds = validatedAssigneeIds.filter((id) => !existingTargetIds.has(id));
      const removedOtherIds = Array.from(existingTargetIds).filter(
        (id) => id !== userId && !validatedAssigneeIds!.includes(id),
      );
      await assertCanAssignTaskTargets(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        {
          actorId: userId,
          workspaceId: task.workspaceId,
          projectId: effectiveProjectId,
          candidateAssigneeIds: Array.from(new Set([...addedTargetIds, ...removedOtherIds])),
          requireAssignPermissionForSelf: false,
          skipProjectPolicyCheck: true,
        },
      );
      if (effectiveProjectId && validatedAssigneeIds.length > 0 && this.projectAccess?.validateAssigneesForProject) {
        await this.projectAccess.validateAssigneesForProject(effectiveProjectId, validatedAssigneeIds);
      }
      if (validatedAssigneeIds.length > 0) {
        await this.assertWorkloadAllowedForAssignees(userId, task.workspaceId, validatedAssigneeIds, {
          projectId: effectiveProjectId,
          departmentId: dto.departmentId ?? task.departmentId,
          estimatedMinutes: dto.estimatedMinutes ?? task.estimatedMinutes,
          priority: dto.priority ?? task.priority,
          // Was hard-coded true (no confirmation on reassignment). Clients that send an explicit
          // `false` now get WORKLOAD_CONFIRMATION_REQUIRED; omitted keeps older clients working.
          // BLOCK policies are enforced either way.
          overrideOverloadWarning: dto.overrideOverloadWarning !== false,
        });
      }
    }

    // Custom field answers are checked against where the task will be, before it is moved
    let fieldChanges: FieldChange[] = [];
    if (dto.customFieldValues !== undefined && this.customFieldsService) {
      const before = await this.customFieldsService.contextOfTask(task);
      fieldChanges = await this.customFieldsService.prepareForUpdate(
        userId,
        task,
        before,
        {
          projectId: dto.projectId !== undefined ? dto.projectId || null : task.projectId,
          departmentIds:
            dto.departmentIds !== undefined || dto.departmentId !== undefined
              ? [...new Set([...(dto.departmentId ? [dto.departmentId] : []), ...(dto.departmentIds || [])].filter(Boolean))]
              : before.departmentIds,
          taskType: dto.taskType ?? task.taskType,
        },
        dto.customFieldValues,
      );
    }

    // An edit that also completes the task is saved in one transaction with the completion. A move and label changes
    // are written by their own services outside it, so they cannot be undone if the completion is refused: those
    // are saved first, in their own request.
    if (dto.statusId && dto.statusId !== task.statusId && this.completionEngine) {
      const target = await this.prisma.taskStatus.findUnique({ where: { id: dto.statusId }, select: { category: true } });
      if (target?.category === 'DONE') {
        const targetProj = dto.projectId !== undefined ? dto.projectId || null : task.projectId;
        const moving = targetProj !== task.projectId || Boolean(dto.taskListId && dto.taskListId !== task.taskListId);
        const currentLabels = new Set<string>((task.labels || []).map((l: any) => l.labelId || l.label?.id).filter(Boolean));
        const relabeling =
          Boolean(dto.inlineTags?.length) ||
          (dto.labelIds !== undefined &&
            (dto.labelIds.length !== currentLabels.size || dto.labelIds.some((id) => !currentLabels.has(id))));
        if (moving || relabeling) {
          throw new BadRequestException({
            code: 'COMPLETE_SEPARATELY',
            message: moving
              ? 'Save the move first, then complete the task.'
              : 'Save the label changes first, then complete the task.',
          });
        }
      }
    }

    // Plan explicit Project / TaskList move so it executes atomically inside the update transaction below
    const targetProjId = dto.projectId !== undefined ? dto.projectId || null : task.projectId;
    const needsTaskMove =
      (dto.projectId !== undefined || dto.taskListId !== undefined) &&
      (targetProjId !== task.projectId ||
        (dto.taskListId !== undefined && Boolean(dto.taskListId) && dto.taskListId !== task.taskListId));
    const nextTaskListIdForMove =
      targetProjId !== task.projectId && dto.taskListId === task.taskListId
        ? undefined
        : (dto.taskListId ?? undefined);

    if (dto.requiresApproval === false && task.requiresApproval) await this.assertMayDropApproval(userId, task);
    if (dto.approvalWorkflowId !== undefined && dto.approvalWorkflowId !== task.approvalWorkflowId && task.requiresApproval) await this.assertMayDropApproval(userId, task);
    if (dto.isArchived !== undefined && dto.isArchived !== Boolean(task.isArchived)) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        task,
        { permission: dto.isArchived ? PermissionKey.TASK_ARCHIVE : PermissionKey.TASK_RESTORE },
      );
    }
    if (this.approvalGate && validatedAssigneeIds !== undefined) {
      const there = new Set((task.assignments || []).map((a: any) => a.userId));
      await this.approvalGate.assign(userId, taskId, validatedAssigneeIds.filter((id) => !there.has(id) && id !== userId));
    }

    let completedAt = task.completedAt;
    let newStatusCategory: string | null = null;
    let pendingDoneStatusId: string | null = null;
    if (dto.statusId && dto.statusId !== task.statusId) {
      const newStatus = await this.prisma.taskStatus.findUnique({
        where: { id: dto.statusId },
      });
      if (!newStatus || newStatus.workspaceId !== task.workspaceId) {
        throw new BadRequestException({ code: 'INVALID_STATUS', message: 'Status not found in this workspace.' });
      }
      newStatusCategory = newStatus.category;
      if (task.status?.category === 'DONE' && newStatus.category !== 'DONE') {
        await assertTaskReadable(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          userId,
          task,
          { permission: PermissionKey.TASK_REOPEN },
        );
      }
      await this.approvalGate?.status(userId, task, newStatus);
      await this.taskLocation?.assertStartGate(task, newStatus.category);

      if (['DONE', 'CANCELLED'].includes(newStatus.category)) {
        if (newStatus.category === 'DONE') {
          if (this.completionEngine) {
            const nonStatusKeys = Object.keys(dto).filter(
              (k) => !['statusId', 'expectedVersion'].includes(k) && (dto as any)[k] !== undefined,
            );
            if (nonStatusKeys.length === 0) {
              return this.completionEngine.completeTaskAuthoritatively(userId, taskId, {
                targetDoneStatusId: dto.statusId,
                source: 'MANUAL',
              });
            }
            // Other fields ride along: refuse the whole edit before anything is saved when completing would fail
            await this.completionEngine.assertCompletionAllowed(userId, taskId, dto.statusId);
            pendingDoneStatusId = dto.statusId;
          } else {
            if (this.checklistsService) {
              await this.checklistsService.assertNoBlockingOpenChecklists(taskId);
            }
            if (task.requiresClientApproval && task.clientApprovalStatus !== 'APPROVED') {
              throw new BadRequestException({
                code: 'CLIENT_APPROVAL_REQUIRED',
                message: 'This task requires client approval before marking it as completed.',
              });
            }
            if (typeof (this.prisma as any).approvalRequest?.count === 'function') {
              const pendingInternalApprovals = await (this.prisma as any).approvalRequest.count({
                where: { taskId, status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] } },
              });
              if (pendingInternalApprovals > 0) {
                throw new BadRequestException({
                  code: 'INTERNAL_APPROVAL_REQUIRED',
                  message: 'Task cannot be marked completed while internal approval is pending.',
                });
              }
            }
            if (task.requiresApproval && task.approvalStatus !== 'APPROVED') {
              throw new BadRequestException({
                code: 'INTERNAL_APPROVAL_REQUIRED',
                message: 'This task requires internal approval before marking it as completed.',
              });
            }
            if (task.requiresCompletionProof && !task.completionProofSubmittedAt) {
              throw new BadRequestException({
                code: 'COMPLETION_PROOF_REQUIRED',
                message:
                  task.completionProofPrompt ||
                  'Task completion proof is required before marking this task complete.',
              });
            }
            completedAt = new Date();
          }
        } else {
          completedAt = new Date();
        }
      } else {
        completedAt = null;
      }
    }

    let updatedDueDate: Date | null | undefined = undefined;
    let updatedDueTimezone: string | null | undefined = dto.dueTimezone;
    let updatedDefaultDueTimeApplied: boolean | undefined = undefined;

    if (dto.dueDate !== undefined) {
      if (!dto.dueDate) {
        updatedDueDate = null;
        updatedDefaultDueTimeApplied = false;
        if (dto.dueTimezone === undefined) {
          updatedDueTimezone = null;
        }
      } else {
        // A new date on its own keeps the time the task already has, unless the default is asked for
        const keepTime =
          /^\d{4}-\d{2}-\d{2}$/.test(dto.dueDate) &&
          task.dueDate &&
          !(dto.isAllDay ?? task.isAllDay) &&
          !task.isAllDay &&
          dto.hasExplicitTime === undefined &&
          dto.applyDefaultDueTime !== true;
        const zone =
          dto.dueTimezone ?? task.dueTimezone ?? (await this.deadlines.defaultTime(task.workspaceId, null)).timezone;
        const resolvedDue = await this.resolveDueDateForCreationOrUpdate(
          task.workspaceId,
          userId,
          keepTime ? `${dto.dueDate}T${this.deadlines.clock(new Date(task.dueDate), zone)}` : dto.dueDate,
          zone,
          {
            projectId: dto.projectId !== undefined ? dto.projectId || null : task.projectId,
            departmentId: dto.departmentId ?? task.departmentId,
            hasExplicitTime:
              dto.applyDefaultDueTime === false ? true : (dto.hasExplicitTime ?? (dto.applyDefaultDueTime ? false : undefined)),
            isAllDay: dto.isAllDay ?? task.isAllDay,
          },
        );
        updatedDueDate = resolvedDue.dueDate;
        updatedDefaultDueTimeApplied = resolvedDue.defaultApplied;
        const tz = resolvedDue.dueTimezone || 'UTC';
        const sameDay =
          task.dueDate &&
          resolvedDue.dueDate &&
          this.deadlines.dayOf(new Date(task.dueDate), tz) === this.deadlines.dayOf(resolvedDue.dueDate, tz);
        if (keepTime) {
          updatedDefaultDueTimeApplied = undefined;
        } else if (task.isAllDay && (dto.isAllDay ?? true) && sameDay) {
          // An all-day task saved again on the same day keeps the deadline it has
          updatedDueDate = new Date(task.dueDate);
          updatedDefaultDueTimeApplied = undefined;
        } else if (task.dueDate && resolvedDue.dueDate?.getTime() === new Date(task.dueDate).getTime()) {
          // Nothing moved: whether the time was picked or filled in stays as it was
          updatedDefaultDueTimeApplied = undefined;
        }
        if (resolvedDue.dueTimezone && dto.dueTimezone === undefined) {
          updatedDueTimezone = resolvedDue.dueTimezone;
        }
      }
    }

    const uniqueDeptIds =
      dto.departmentIds !== undefined || dto.departmentId !== undefined
        ? Array.from(
          new Set([
            ...(dto.departmentId ? [dto.departmentId] : []),
            ...(dto.departmentIds || []),
          ].filter(Boolean)),
        )
        : undefined;
    const primaryDepartmentId =
      dto.departmentId !== undefined
        ? dto.departmentId || null
        : uniqueDeptIds !== undefined
          ? uniqueDeptIds[0] || null
          : undefined;

    const existingAssigneeIds = new Set<string>((task.assignments || []).map((a: any) => a.userId));
    const nextPrimaryAssigneeId =
      dto.primaryAssigneeId !== undefined
        ? dto.primaryAssigneeId
        : validatedAssigneeIds !== undefined
          ? task.primaryAssigneeId && validatedAssigneeIds.includes(task.primaryAssigneeId)
            ? task.primaryAssigneeId
            : validatedAssigneeIds[0] || null
          : undefined;

    const nextStart =
      dto.startDate !== undefined
        ? await this.resolveStart(task.workspaceId, dto.startDate, updatedDueTimezone || task.dueTimezone)
        : undefined;
    const effStartPrisma =
      nextStart !== undefined
        ? nextStart
        : task.startDate
          ? new Date(task.startDate)
          : null;
    const effDuePrisma =
      updatedDueDate !== undefined
        ? updatedDueDate
        : task.dueDate
          ? new Date(task.dueDate)
          : null;
    if (effStartPrisma && effDuePrisma && effStartPrisma.getTime() > effDuePrisma.getTime()) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'Start date cannot be after due date.',
      });
    }

    const effectiveUntilDonePrisma = dto.untilDone !== undefined ? dto.untilDone : task.untilDone;
    let updatedOriginalDueDate: Date | null | undefined = undefined;
    let updatedCarriedForwardCount: number | undefined = undefined;
    if (updatedDueDate !== undefined && effectiveUntilDonePrisma) {
      updatedOriginalDueDate = updatedDueDate;
      updatedCarriedForwardCount = 0;
    } else if (dto.untilDone === true && !task.originalDueDate && effDuePrisma) {
      updatedOriginalDueDate = effDuePrisma;
      updatedCarriedForwardCount = 0;
    }

    const changedFields: string[] = [];
    // Moving a completed task back to an open status is a reopen: it starts the next completion cycle
    const leavingDone = Boolean(newStatusCategory && task.status?.category === 'DONE' && newStatusCategory !== 'DONE');

    // Set when this edit also completed the task inside the transaction below
    let completedInEdit: { completedTask: any; previousCategory: string } | null = null;
    // PHX-006: relation IDs in this update are validated against the workspace and the resulting project before the write.
    await assertTaskReferencesInWorkspace(this.prisma, {
      workspaceId: task.workspaceId,
      projectId: dto.projectId !== undefined ? dto.projectId : task.projectId,
      taskGroupId: dto.taskGroupId,
      milestoneId: dto.milestoneId,
      approvalWorkflowId: dto.approvalWorkflowId,
      labelIds: dto.labelIds,
      watcherIds: dto.watcherIds,
      visibleClientIds: dto.visibleClientIds,
    });

    const preparedUpdateAttachments = await this.resolveAndPrepareTaskAttachments({
      userId,
      workspaceId: task.workspaceId,
      projectId: dto.projectId !== undefined ? dto.projectId : task.projectId,
      taskId,
      attachments: dto.attachments,
      devMode: false,
    });

    const preparedMove = needsTaskMove
      ? await this.prepareTaskMove(userId, task, {
          targetProjectId: targetProjId,
          targetTaskListId: nextTaskListIdForMove,
          targetTaskGroupId: dto.taskGroupId !== undefined ? dto.taskGroupId : undefined,
          targetMilestoneId: dto.milestoneId !== undefined ? dto.milestoneId : undefined,
          detachFromProject: targetProjId === null,
          assigneeConflictResolution: 'UNASSIGN_INELIGIBLE',
        })
      : null;

    // PHX-021 (phase 04): a save that carries completion rules was checked against the task as read above. It is
    // written only if nobody changed the task since, so an old form cannot put back rules an administrator tightened.
    const carriesRules = COMPLETION_RULE_FIELDS.some(
      (k) => (dto as Record<string, unknown>)[k] !== undefined,
    );
    const reopenSignOff = leavingDone ? this.signOffOf(task) : null;
    const signOffLockTarget =
      reopenSignOff ||
      (dto.requiresClientApproval === false ? this.signOffOf(task) : null);
    let updated: any;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        // PHX-022: as in reopenTask, the lock comes first and the sign-off is worked out again after the write below
        if (signOffLockTarget && typeof (tx as any).$executeRaw === 'function') {
          await lockSignOff(tx, signOffLockTarget);
        }

        const moveApplied = preparedMove
          ? await this.applyTaskMoveInTx(tx, userId, task, preparedMove, {
              skipMainTaskUpdate: true,
              skipUnassign: validatedAssigneeIds !== undefined,
              emitOutbox: false,
            })
          : null;
        if (moveApplied) {
          if (preparedMove?.projectChanged) changedFields.push('projectId');
          changedFields.push('taskListId');
        }

        let effectivePrimaryAssigneeId = nextPrimaryAssigneeId;
        if (
          effectivePrimaryAssigneeId === undefined &&
          validatedAssigneeIds === undefined &&
          preparedMove?.unassignUserIds.length &&
          task.primaryAssigneeId &&
          preparedMove.unassignUserIds.includes(task.primaryAssigneeId)
        ) {
          const remaining = await tx.taskAssignment.findFirst({
            where: { taskId },
            orderBy: { assignedAt: 'asc' },
            select: { userId: true },
          });
          effectivePrimaryAssigneeId = remaining?.userId || null;
        }

        const res = await tx.task.update({
          where: {
            id: taskId,
            ...(carriesRules && typeof task.version === 'number'
              ? { version: task.version }
              : {}),
          },
          data: {
          ...(leavingDone ? nextCompletionCycleData(task) : {}),
          title: dto.title !== undefined ? dto.title.trim() : undefined,
          description: dto.description,
          descriptionFormat: dto.descriptionFormat,
          instructions: dto.instructions !== undefined ? dto.instructions : undefined,
          links: dto.links !== undefined ? this.serializeJsonOrNull(dto.links) : undefined,
          statusId: pendingDoneStatusId ? undefined : dto.statusId,
          priority: dto.priority,
          taskType: dto.taskType,
          category: dto.category !== undefined ? dto.category?.trim() || null : undefined,
          ownerId: dto.ownerId,
          startDate: nextStart,
          dueDate: updatedDueDate,
          ...(updatedOriginalDueDate !== undefined ? { originalDueDate: updatedOriginalDueDate } : {}),
          ...(updatedCarriedForwardCount !== undefined ? { carriedForwardCount: updatedCarriedForwardCount } : {}),
          estimatedMinutes: dto.estimatedMinutes !== undefined ? dto.estimatedMinutes : undefined,
          progress: dto.progress !== undefined ? dto.progress : undefined,
          progressStrategy: dto.progressStrategy !== undefined ? dto.progressStrategy : undefined,
          completedAt,
          departmentId: primaryDepartmentId,
          ...(moveApplied
            ? {
                taskListId: moveApplied.targetListId,
                projectId: preparedMove!.resolvedProjectId,
                taskGroupId:
                  dto.taskGroupId !== undefined
                    ? dto.taskGroupId || null
                    : preparedMove!.projectChanged
                      ? null
                      : undefined,
                milestoneId:
                  dto.milestoneId !== undefined
                    ? dto.milestoneId || null
                    : preparedMove!.projectChanged
                      ? null
                      : undefined,
              }
            : {
                taskGroupId: dto.taskGroupId !== undefined ? (dto.taskGroupId ? dto.taskGroupId : null) : undefined,
                milestoneId: dto.milestoneId !== undefined ? (dto.milestoneId ? dto.milestoneId : null) : undefined,
              }),
          weight: dto.weight !== undefined ? dto.weight : undefined,
          untilDone: dto.untilDone !== undefined ? dto.untilDone : undefined,
          isAllDay: dto.isAllDay !== undefined ? dto.isAllDay : undefined,
          dueTimezone: updatedDueTimezone,
          defaultDueTimeApplied: updatedDefaultDueTimeApplied,
          sortOrder: dto.sortOrder !== undefined ? dto.sortOrder : undefined,
          ...(dto.remindersDisabled !== undefined ? { remindersDisabled: dto.remindersDisabled } : {}),
          ...(dto.reminders !== undefined ? { customReminderConfig: JSON.stringify(dto.reminders) } : {}),
          visibility:
            dto.visibility !== undefined
              ? dto.visibility
              : moveApplied && preparedMove!.resolvedProjectId === null
                ? 'INTERNAL_ONLY'
                : undefined,
          visibleClientIds:
            dto.visibleClientIds !== undefined
              ? dto.visibleClientIds.length > 0
                ? JSON.stringify(dto.visibleClientIds)
                : null
              : moveApplied && preparedMove!.resolvedProjectId === null
                ? null
                : undefined,
          requiresClientApproval: dto.requiresClientApproval,
          ...(dto.requiresClientApproval === false && task.clientApprovalStatus === 'AWAITING_CLIENT_APPROVAL'
            ? { clientApprovalStatus: 'NOT_REQUESTED' }
            : {}),
          ...(dto.assignmentMode !== undefined ? { assignmentMode: dto.assignmentMode } : {}),
          ...(effectivePrimaryAssigneeId !== undefined ? { primaryAssigneeId: effectivePrimaryAssigneeId } : {}),
          ...(validatedAssigneeIds !== undefined
            ? {
              assignedById: validatedAssigneeIds.length > 0 ? userId : null,
              assignedAt: validatedAssigneeIds.length > 0 ? new Date() : null,
            }
            : {}),
          ...(dto.requiresApproval !== undefined ? { requiresApproval: dto.requiresApproval } : {}),
          ...(dto.requiresApproval === false && task.approvalStatus !== 'APPROVED' ? { approvalStatus: 'NONE' } : {}),
          ...(dto.approvalWorkflowId !== undefined ? { approvalWorkflowId: dto.approvalWorkflowId || null } : {}),
          ...(dto.requiresCompletionProof !== undefined ? { requiresCompletionProof: dto.requiresCompletionProof } : {}),
          ...(dto.completionProofType !== undefined ? { completionProofType: dto.completionProofType || null } : {}),
          ...(dto.completionProofMode !== undefined ? { completionProofMode: dto.completionProofMode || 'ANY_ONE' } : {}),
          ...(dto.completionProofTypes !== undefined
            ? {
              completionProofTypes: dto.completionProofTypes?.length
                ? JSON.stringify(dto.completionProofTypes)
                : null,
            }
            : {}),
          ...(dto.completionProofMinAttachments !== undefined
            ? { completionProofMinAttachments: dto.completionProofMinAttachments ?? 1 }
            : {}),
          ...(dto.completionEvidenceRules !== undefined
            ? { completionEvidenceRules: serializeEvidenceRules(dto.completionEvidenceRules) }
            : {}),
          ...(dto.completionProofPrompt !== undefined ? { completionProofPrompt: dto.completionProofPrompt || null } : {}),
          ...(dto.requiresLocationVerification !== undefined
            ? { requiresLocationVerification: dto.requiresLocationVerification }
            : {}),
          ...(dto.locationVerificationConfig !== undefined
            ? { locationVerificationConfig: this.serializeJsonOrNull(dto.locationVerificationConfig) }
            : {}),
          ...(dto.isArchived !== undefined
            ? { isArchived: dto.isArchived, archivedAt: dto.isArchived ? new Date() : null }
            : {}),
          version: { increment: 1 },
        },
        include: { status: true },
      }).catch((err: { code?: string }) => {
        if (carriesRules && err?.code === 'P2025') {
          throw new ConflictException({
            code: 'TASK_VERSION_CONFLICT',
            message: 'This task was changed while you were editing it. Refresh and try again.',
          });
        }
        throw err;
      });

      if (validatedAssigneeIds !== undefined) {
        await tx.taskAssignment.deleteMany({ where: { taskId } });
        if (validatedAssigneeIds.length > 0) {
          await tx.taskAssignment.createMany({
            data: validatedAssigneeIds.map((assigneeId) => ({
              workspaceId: task.workspaceId,
              taskId,
              userId: assigneeId,
              assignedBy: userId,
            })),
          });
        }
        changedFields.push('assignees');
        await tx.taskActivity.create({
          data: {
            workspaceId: task.workspaceId,
            taskId,
            actorId: userId,
            activityType: 'task.assignees.updated',
            changedField: 'assignees',
            newValue: `${validatedAssigneeIds.length} assignee(s)`,
          },
        });
      }

      if (uniqueDeptIds !== undefined && (tx as any).taskDepartment?.deleteMany) {
        await (tx as any).taskDepartment.deleteMany({ where: { taskId } });
        if (uniqueDeptIds.length > 0) {
          await (tx as any).taskDepartment.createMany({
            data: uniqueDeptIds.map((departmentId) => ({
              workspaceId: task.workspaceId,
              taskId,
              departmentId,
              assignedBy: userId,
            })),
            skipDuplicates: true,
          });
        }
        changedFields.push('departments');
      }

      if (preparedUpdateAttachments.preparedRows.length && typeof (tx as any).taskAttachment?.createMany === 'function') {
        await (tx as any).taskAttachment.createMany({
          data: preparedUpdateAttachments.preparedRows.map((row) => ({
            ...row,
            taskId,
          })),
        });
        changedFields.push('attachments');
      }

      if (fieldChanges.length > 0) {
        await this.customFieldsService!.writeChanges(
          tx,
          { workspaceId: task.workspaceId, taskId, userId, history: true },
          fieldChanges,
        );
        changedFields.push('customValues');
      }

      const logScalarDiff = async (field: string, activityType: string, prev: any, next: any) => {
        if (next === undefined || String(prev ?? '') === String(next ?? '')) return;
        changedFields.push(field);
        await tx.taskActivity.create({
          data: {
            workspaceId: task.workspaceId,
            taskId,
            actorId: userId,
            activityType,
            changedField: field,
            previousValue: prev !== null && prev !== undefined ? String(prev).slice(0, 200) : null,
            newValue: next !== null && next !== undefined ? String(next).slice(0, 200) : null,
          },
        });
      };

      await logScalarDiff('statusId', 'task.status.changed', task.statusId, dto.statusId);
      await logScalarDiff('title', 'task.title.updated', task.title, dto.title?.trim());
      await logScalarDiff('priority', 'task.priority.updated', task.priority, dto.priority);
      await logScalarDiff(
        'dueDate',
        'task.due_date.updated',
        task.dueDate ? new Date(task.dueDate).toISOString() : null,
        updatedDueDate !== undefined ? (updatedDueDate ? updatedDueDate.toISOString() : null) : undefined,
      );
      await logScalarDiff('untilDone', 'task.updated', task.untilDone, dto.untilDone);
      await logScalarDiff('requiresApproval', 'task.updated', task.requiresApproval, dto.requiresApproval);
      await logScalarDiff('requiresCompletionProof', 'task.updated', task.requiresCompletionProof, dto.requiresCompletionProof);

      // Synchronize related entities atomically inside the same transaction so partial updates roll back cleanly
      if ((dto.labelIds !== undefined || dto.inlineTags !== undefined) && this.labelsService) {
        const resolvedLabelIds = new Set<string>(
          dto.labelIds !== undefined
            ? dto.labelIds
            : (task.labels || []).map((l: any) => l.labelId || l.label?.id).filter(Boolean),
        );
        if (dto.inlineTags?.length) {
          for (const tag of dto.inlineTags) {
            const cleanName = tag.name?.trim();
            if (!cleanName) continue;
            let found = await (tx as any).label.findFirst({
              where: {
                workspaceId: task.workspaceId,
                name: { equals: cleanName, mode: 'insensitive' },
              },
            });
            if (!found) {
              found = await this.labelsService.createLabel(
                userId,
                task.workspaceId,
                { name: cleanName, color: tag.color || '#4f46e5' },
                { db: tx, skipAudit: true, returnExisting: true },
              );
            }
            if (found?.id) resolvedLabelIds.add(found.id);
          }
        }
        await this.labelsService.setTaskLabels(userId, taskId, Array.from(resolvedLabelIds), {
          db: tx,
          skipVersionBump: true,
          skipOutbox: true,
        });
        changedFields.push('labels');
      }

      if (dto.watcherIds !== undefined && this.relationsService) {
        await this.relationsService.setWatchers(userId, taskId, dto.watcherIds, {
          db: tx,
          skipVersionBump: true,
          skipOutbox: true,
        });
        changedFields.push('watchers');
      }

      if (dto.checklists !== undefined) {
        await this.syncChecklistsForTask(userId, task, dto.checklists, tx);
        changedFields.push('checklists');
      }

      if (dto.subtasks !== undefined) {
        await this.syncSubtasksForTask(userId, task, dto.subtasks, tx);
        changedFields.push('subtasks');
      }

      if (dto.dependencies !== undefined) {
        await this.syncDependenciesForTask(userId, task, dto.dependencies, tx);
        changedFields.push('dependencies');
      }

      if (dto.recurrenceRule !== undefined) {
        if (dto.recurrenceRule === null) {
          await this.deleteTaskRecurrence(userId, taskId, tx);
        } else {
          await this.upsertTaskRecurrence(
            userId,
            taskId,
            {
              ...(dto.recurrenceRule as any),
              editScope:
                dto.editScope === 'THIS_ONLY'
                  ? 'THIS_TASK'
                  : dto.editScope === 'THIS_AND_FOLLOWING'
                    ? 'FUTURE_OCCURRENCES'
                    : 'ENTIRE_SERIES',
            },
            tx,
          );
        }
        changedFields.push('recurrenceRule');
      }

      // Cancel stale client approval request if client approval requirement turned off cleanly
      if (
        dto.requiresClientApproval === false &&
        typeof (tx as any).clientApproval?.updateMany === 'function'
      ) {
        await (tx as any).clientApproval.updateMany({
          where: { entityType: 'TASK', entityId: taskId, status: 'AWAITING_CLIENT_APPROVAL' },
          data: { status: 'NOT_REQUESTED' },
        });
      }

      if (dto.editScope && ['THIS_AND_FOLLOWING', 'ENTIRE_SERIES'].includes(dto.editScope) && !dto.recurrenceRule) {
        await this.propagateRecurringSeriesUpdates(userId, res, dto, dto.editScope, tx);
      }

      // Completing as part of this edit: checked against the edited task (including checklist/dependency updates)
      // and written in the same commit. A refused completion throws here, which rolls the whole edit back.
      if (pendingDoneStatusId && this.completionEngine) {
        const done = await this.completionEngine.completeInTransaction(tx, userId, taskId, pendingDoneStatusId);
        if (!done.deferred) completedInEdit = { completedTask: done.completedTask, previousCategory: done.previousCategory };
      }

      if (reopenSignOff) await refreshSignOff(tx, reopenSignOff);

      const finalVersion = completedInEdit?.completedTask?.version ?? res.version;
      if (validatedAssigneeIds && !(await this.hearsOnRelease(taskId, tx))) {
        const addedIds = validatedAssigneeIds.filter((id) => !existingAssigneeIds.has(id));
        const removedIds = Array.from(existingAssigneeIds).filter((id) => !validatedAssigneeIds.includes(id));
        if (removedIds.length > 0 && addedIds.length > 0) {
          await this.emitTaskEvent(
            'task.reassigned',
            task.workspaceId,
            userId,
            taskId,
            finalVersion,
            {
              assignedUserId: addedIds[0],
              assigneeIds: addedIds,
              previousAssigneeIds: removedIds,
              taskKey: task.taskKey,
              taskTitle: res.title,
              projectId: res.projectId || null,
              departmentId: res.departmentId || null,
            },
            tx,
          );
        } else {
          for (const assigneeId of addedIds) {
            await this.emitTaskEvent(
              'task.assignee.added',
              task.workspaceId,
              userId,
              taskId,
              finalVersion,
              {
                assignedUserId: assigneeId,
                taskKey: task.taskKey,
                taskTitle: res.title,
                projectId: res.projectId || null,
                departmentId: res.departmentId || null,
              },
              tx,
            );
          }
        }
      }

      const statusOnlyChange = changedFields.length === 1 && changedFields[0] === 'statusId';
      await this.emitTaskEvent(
        'task.updated',
        task.workspaceId,
        userId,
        taskId,
        finalVersion,
        {
          changedFields,
          statusId: completedInEdit?.completedTask?.statusId ?? res.statusId,
          taskKey: task.taskKey,
          taskTitle: res.title,
          projectId: res.projectId || null,
          departmentId: res.departmentId || null,
          priority: res.priority,
          dueDate: res.dueDate ? new Date(res.dueDate).toISOString() : null,
          priorityChanged: changedFields.includes('priority'),
          dueDateChanged: changedFields.includes('dueDate'),
          suppressNotification: statusOnlyChange,
        },
        tx,
      );
      if (!pendingDoneStatusId && newStatusCategory && dto.statusId !== task.statusId) {
        await this.emitTaskEvent(
          'task.status.changed',
          task.workspaceId,
          userId,
          taskId,
          finalVersion,
          {
            previousStatusId: task.statusId,
            newStatusId: res.statusId,
            newStatusCategory,
            taskKey: task.taskKey,
            taskTitle: res.title,
            oldStatus: task.status?.name || '',
            newStatus: (res as any).status?.name || newStatusCategory,
            projectId: res.projectId || null,
            departmentId: res.departmentId || null,
          },
          tx,
        );
      }

      return res;
    }, pendingDoneStatusId ? { timeout: 30_000, maxWait: 15_000 } : undefined);
    } catch (err) {
      await this.rollbackUploadedAttachments(preparedUpdateAttachments.newlyUploadedObjects);
      throw err;
    }
    await this.consumePendingAssetsForTask(
      task.workspaceId,
      taskId,
      preparedUpdateAttachments.consumedAssetIds,
    );

    if (preparedMove) {
      await this.afterTaskMoveCommit(userId, task, preparedMove, true);
    }

    if (task.parentTaskId) {
      await this.updateParentProgressIfSubtaskBased(task.parentTaskId);
    }

    const latestProjectId = dto.projectId !== undefined ? dto.projectId || null : task.projectId;
    if (latestProjectId) {
      await this.projectProgress?.recalculateProjectProgress(latestProjectId);
      if (dto.taskGroupId !== undefined && dto.taskGroupId !== task.taskGroupId) {
        await this.projectCollaboration?.logProjectActivity({
          workspaceId: task.workspaceId,
          projectId: latestProjectId,
          actorId: userId,
          activityType: 'project.task.moved_group',
          entityType: 'task',
          entityId: taskId,
          fieldChanged: 'taskGroupId',
          previousValue: task.taskGroupId || 'ungrouped',
          newValue: dto.taskGroupId || 'ungrouped',
        });
      }
    }

    if (this.timeTrackingService && newStatusCategory && newStatusCategory !== task.status?.category) {
      await this.timeTrackingService
        .handleTaskStatusTransition(taskId, userId, task.status?.category, newStatusCategory)
        .catch(() => null);
    }

    if (this.taskRemindersService) {
      if (newStatusCategory === 'DONE' || newStatusCategory === 'CANCELLED') {
        await this.taskRemindersService.cancelTaskReminders(taskId, `Task moved to ${newStatusCategory}`).catch(() => null);
      } else if (
        dto.reminders !== undefined ||
        dto.dueDate !== undefined ||
        dto.dueTimezone !== undefined ||
        dto.remindersDisabled !== undefined ||
        validatedAssigneeIds !== undefined ||
        uniqueDeptIds !== undefined ||
        (preparedMove?.unassignUserIds.length ?? 0) > 0 ||
        Boolean(preparedMove?.projectChanged)
      ) {
        if (dto.reminders !== undefined) {
          await this.taskRemindersService
            .syncRemindersForTask(taskId, dto.reminders, userId, {
              remindersDisabled: dto.remindersDisabled,
            })
            .catch(() => null);
        } else {
          await this.taskRemindersService.rescheduleForTask(taskId).catch(() => null);
        }
      }
    }

    if (newStatusCategory && task.status?.category === 'DONE' && newStatusCategory !== 'DONE') {
      await this.approvalGate?.reopened(taskId);
      await this.completionEngine
        ?.handlePrerequisiteStatusChange(taskId, 'DONE', newStatusCategory, userId)
        .catch(() => null);
    }

    await this.audit.logEvent({
      userId,
      workspaceId: task.workspaceId,
      action: 'task.updated',
      resourceType: 'task',
      resourceId: taskId,
      metadata: { newVersion: updated.version, changedFields },
    });
    await this.outboxService?.processPendingEvents?.().catch(() => null);

    if (completedInEdit && this.completionEngine) {
      const { completedTask, previousCategory } = completedInEdit;
      return this.completionEngine.finishTransactionalCompletion(userId, completedTask, previousCategory);
    }
    if (pendingDoneStatusId && this.completionEngine) {
      // Only an automatically granted approval was missing: the engine records it and completes after the commit
      return this.completionEngine.completeTaskAuthoritatively(userId, taskId, {
        targetDoneStatusId: pendingDoneStatusId,
        source: 'MANUAL',
      });
    }

    return this.hydrateMutationResult(userId, taskId, updated);
  }

  /**
   * Marks a task as completed.
   */
  async completeTask(userId: string, taskId: string) {
    if (this.completionEngine) {
      return this.completionEngine.completeTaskAuthoritatively(userId, taskId, {
        source: 'MANUAL',
      });
    }
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_COMPLETE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      if (this.checklistsService) {
        await this.checklistsService.assertNoBlockingOpenChecklists(taskId);
      }
      if (devTask.requiresCompletionProof && !devTask.completionProofSubmittedAt) {
        throw new BadRequestException({
          code: 'COMPLETION_PROOF_REQUIRED',
          message:
            devTask.completionProofPrompt ||
            'Task completion proof must be submitted before marking this task as done.',
        });
      }
      if (devTask.requiresClientApproval && devTask.clientApprovalStatus !== 'APPROVED') {
        throw new BadRequestException({
          code: 'CLIENT_APPROVAL_REQUIRED',
          message: 'This task requires client approval before it can be completed.',
        });
      }
      if (devTask.requiresApproval && devTask.approvalStatus !== 'APPROVED') {
        throw new BadRequestException({
          code: 'INTERNAL_APPROVAL_REQUIRED',
          message: 'This task requires internal approval before it can be completed.',
        });
      }
      const statuses = this.devStore.ensureStatuses(devTask.workspaceId);
      const doneStatus = statuses.find((s) => s.category === 'DONE') || statuses[statuses.length - 1];
      devTask.statusId = doneStatus.id;
      devTask.status = doneStatus;
      devTask.completedAt = new Date();
      devTask.progress = 100;
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.completed', {
        newValue: doneStatus.name,
      });
      await this.taskRemindersService?.cancelTaskReminders(taskId, 'Task completed').catch(() => null);
      await this.emitTaskEvent('task.status.changed', devTask.workspaceId, userId, taskId, devTask.version, {
        newStatusId: doneStatus.id,
        newStatusCategory: 'DONE',
      });
      await this.emitTaskEvent('task.updated', devTask.workspaceId, userId, taskId, devTask.version, {
        changedFields: ['statusId', 'completedAt', 'progress'],
      });
      return this.getTask(userId, taskId);
    }

    const task: any = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        status: true,
        assignments: { select: { userId: true } },
        watchers: { select: { userId: true } },
        departments: { select: { departmentId: true } },
        parentTask: {
          select: {
            id: true,
            projectId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        },
        labels: { select: { labelId: true } },
        customValues: { select: { customFieldId: true, value: true } },
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_COMPLETE },
    );

    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    if (this.checklistsService) {
      await this.checklistsService.assertNoBlockingOpenChecklists(taskId);
    }

    if (task.requiresCompletionProof && !task.completionProofSubmittedAt) {
      throw new BadRequestException({
        code: 'COMPLETION_PROOF_REQUIRED',
        message:
          task.completionProofPrompt ||
          'Task completion proof must be submitted before marking this task as done.',
      });
    }

    if (task.requiresClientApproval && task.clientApprovalStatus !== 'APPROVED') {
      throw new BadRequestException({
        code: 'CLIENT_APPROVAL_REQUIRED',
        message: 'This task requires client approval before it can be completed.',
      });
    }

    if (typeof (this.prisma as any).approvalRequest?.count === 'function') {
      const pendingInternal = await (this.prisma as any).approvalRequest.count({
        where: { taskId, status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] } },
      });
      if (pendingInternal > 0) {
        throw new BadRequestException({
          code: 'INTERNAL_APPROVAL_REQUIRED',
          message: 'Task cannot be marked completed while internal approval is pending.',
        });
      }
    }

    if (task.approvalStatus !== 'APPROVED' && this.taskConfigService && this.taskSettingsService) {
      const cfg = await this.taskConfigService
        .resolveEffectiveConfiguration({
          workspaceId: task.workspaceId,
          projectId: task.projectId,
          departmentId: task.departmentId,
        })
        .catch(() => null);
      const matchedRule = await this.taskSettingsService
        .findMatchingApprovalRuleForTask(task.workspaceId, {
          projectId: task.projectId,
          departmentId: task.departmentId,
          departmentIds: task.departments?.map((d: any) => d.departmentId),
          assigneeIds: task.assignments?.map((a: any) => a.userId),
          priority: task.priority,
          taskType: task.taskType,
          labelIds: task.labels?.map((l: any) => l.labelId),
          isRecurring: Boolean(task.isRecurrenceOccurrence || task.recurrenceSeriesId),
          parentTaskId: task.parentTaskId,
          customValues: task.customValues,
        })
        .catch(() => null);

      const approvalRequired = Boolean(
        task.requiresApproval || matchedRule || cfg?.effective.approvalMasterEnabled,
      );

      if (approvalRequired) {
        let createdRequest: any = null;
        if (this.approvalsService) {
          createdRequest = await this.approvalsService
            .createApprovalRequest(userId, task.workspaceId, {
              taskId: task.id,
              projectId: task.projectId || undefined,
              departmentId: task.departmentId || undefined,
              workflowId: matchedRule?.workflowId || task.approvalWorkflowId || cfg?.effective.defaultApprovalWorkflowId || undefined,
              title: `Task Completion Approval: ${task.taskKey} - ${task.title}`,
              priority: task.priority,
              notes: matchedRule ? `Triggered automatically by approval rule: ${matchedRule.name}` : undefined,
            })
            .catch(() => null);
        }
        throw new BadRequestException({
          code: 'INTERNAL_APPROVAL_REQUIRED',
          message: createdRequest
            ? `Approval request created (${matchedRule?.name || 'Workspace Policy'}). Task awaits approval before completion.`
            : 'Task requires internal approval before completion.',
          approvalRequestId: createdRequest?.id || null,
        });
      }
    }

    await this.taskStatusesService.ensureDefaultStatuses(task.workspaceId);

    const doneStatus = await this.prisma.taskStatus.findFirst({
      where: { workspaceId: task.workspaceId, category: 'DONE' },
      orderBy: { sortOrder: 'asc' },
    });

    if (!doneStatus) {
      throw new BadRequestException({ code: 'NO_DONE_STATUS', message: 'No DONE category status found.' });
    }

    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        statusId: doneStatus.id,
        completedAt: new Date(),
        progress: 100,
        version: { increment: 1 },
      },
      include: { status: true },
    });

    await this.prisma.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: 'task.completed',
        newValue: doneStatus.name,
      },
    });

    if (this.timeTrackingService) {
      await this.timeTrackingService
        .handleTaskStatusTransition(taskId, userId, task.status?.category, 'DONE')
        .catch(() => null);
    }
    if (this.taskRemindersService) {
      await this.taskRemindersService.cancelTaskReminders(taskId, 'Task completed').catch(() => null);
    }

    if (task.parentTaskId) {
      await this.updateParentProgressIfSubtaskBased(task.parentTaskId);
    }

    if (task.projectId) {
      await this.projectProgress?.recalculateProjectProgress(task.projectId);
      await this.projectCollaboration?.logProjectActivity({
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        actorId: userId,
        activityType: 'project.task.completed',
        entityType: 'task',
        entityId: taskId,
        newValue: `${task.taskKey}: ${task.title}`,
      });
    }

    await this.emitTaskEvent('task.status.changed', task.workspaceId, userId, taskId, updated.version, {
      newStatusId: doneStatus.id,
      newStatusCategory: 'DONE',
    });
    await this.emitTaskEvent('task.updated', task.workspaceId, userId, taskId, updated.version, {
      changedFields: ['statusId', 'completedAt', 'progress'],
    });

    return this.hydrateMutationResult(userId, taskId, updated);
  }

  /**
   * Reopens a completed task.
   */
  private signOffOf(task: { id: string; projectId?: string | null }) {
    return task.projectId
      ? { projectId: task.projectId, entityType: 'TASK', entityId: task.id }
      : null;
  }

  async reopenTask(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_REOPEN },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      const devCategory =
        devTask.status?.category ??
        this.devStore.ensureStatuses(devTask.workspaceId).find((st: any) => st.id === devTask.statusId)?.category;
      if (devCategory !== 'DONE') {
        throw new ConflictException({ code: 'TASK_NOT_COMPLETED', message: 'This task is not completed, so there is nothing to reopen.' });
      }
      devTask.completionCycle = (devTask.completionCycle ?? 1) + 1;
      devTask.completionProofStatus = 'NONE';
      devTask.completionProofSubmittedAt = null;
      const statuses = this.devStore.ensureStatuses(devTask.workspaceId);
      const activeStatus =
        statuses.find((s) => s.category === 'ACTIVE' || s.category === 'NOT_STARTED') ||
        statuses[0];
      devTask.statusId = activeStatus.id;
      devTask.status = activeStatus;
      devTask.completedAt = null;
      devTask.checklistAutoCompleted = false;
      devTask.progress = 0;
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.reopened', {
        newValue: activeStatus.name,
      });
      if (devTask.projectId) {
        await this.projectProgress?.recalculateProjectProgress(devTask.projectId).catch(() => null);
      }
      if (devTask.parentTaskId) {
        await this.updateParentProgressIfSubtaskBased(devTask.parentTaskId).catch(() => null);
      }
      await this.completionEngine
        ?.handlePrerequisiteStatusChange(taskId, 'DONE', activeStatus.category, userId)
        .catch(() => null);
      await this.taskRemindersService?.rescheduleForTask(taskId).catch(() => null);
      await this.emitTaskEvent('task.status.changed', devTask.workspaceId, userId, taskId, devTask.version, {
        newStatusId: activeStatus.id,
        newStatusCategory: activeStatus.category,
      });
      await this.emitTaskEvent('task.updated', devTask.workspaceId, userId, taskId, devTask.version, {
        changedFields: ['statusId', 'completedAt', 'progress'],
      });
      return this.getTask(userId, taskId);
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
        isArchived: true,
        completionCycle: true,
        requiresClientApproval: true,
        clientApprovalStatus: true,
        status: { select: { category: true } },
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_REOPEN },
    );
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }
    // Only a completed task can be reopened; reopening an open one would reset its status and progress
    if (task.status?.category !== 'DONE') {
      throw new ConflictException({ code: 'TASK_NOT_COMPLETED', message: 'This task is not completed, so there is nothing to reopen.' });
    }
    await this.approvalGate?.reopen(userId, taskId);

    await this.taskStatusesService.ensureDefaultStatuses(task.workspaceId);

    const activeStatus = await this.prisma.taskStatus.findFirst({
      where: { workspaceId: task.workspaceId, category: { in: ['NOT_STARTED', 'ACTIVE'] }, isDefault: true },
    });

    const targetStatus =
      activeStatus ||
      (await this.prisma.taskStatus.findFirst({
        where: { workspaceId: task.workspaceId, category: { in: ['NOT_STARTED', 'ACTIVE'] } },
        orderBy: { sortOrder: 'asc' },
      }));

    if (!targetStatus) {
      throw new BadRequestException({ code: 'NO_ACTIVE_STATUS', message: 'No active status found.' });
    }

    const target = this.signOffOf(task);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (target) await lockSignOff(tx, target);
      // One conditional write: of two reopens at once only one starts the next completion cycle
      const won = await tx.task.updateMany({
        where: { id: taskId, completionCycle: task.completionCycle ?? 1, status: { category: 'DONE' } },
        data: {
          ...nextCompletionCycleData(task),
          statusId: targetStatus.id,
          completedAt: null,
          checklistAutoCompleted: false,
          progress: 0,
          version: { increment: 1 },
        },
      });
      if (!won.count) {
        throw new ConflictException({ code: 'TASK_NOT_COMPLETED', message: 'This task was reopened or changed a moment ago. Refresh to see it.' });
      }
      const res = await tx.task.findUniqueOrThrow({ where: { id: taskId }, include: { status: true } });
      if (target) await refreshSignOff(tx, target);
      return res;
    });
    await this.approvalGate?.reopened(taskId);
    await this.taskRemindersService?.rescheduleForTask(taskId).catch(() => null);

    await this.prisma.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: 'task.reopened',
        newValue: targetStatus.name,
      },
    });

    if (task.parentTaskId) {
      await this.updateParentProgressIfSubtaskBased(task.parentTaskId);
    }

    await this.completionEngine
      ?.handlePrerequisiteStatusChange(taskId, 'DONE', targetStatus.category, userId)
      .catch(() => null);

    if (task.projectId) {
      await this.projectProgress?.recalculateProjectProgress(task.projectId);
      await this.projectCollaboration?.logProjectActivity({
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        actorId: userId,
        activityType: 'project.task.reopened',
        entityType: 'task',
        entityId: taskId,
        newValue: `${task.taskKey}: ${task.title}`,
      });
    }

    await this.emitTaskEvent('task.status.changed', task.workspaceId, userId, taskId, updated.version, {
      newStatusId: targetStatus.id,
      newStatusCategory: targetStatus.category,
    });
    await this.emitTaskEvent('task.updated', task.workspaceId, userId, taskId, updated.version, {
      changedFields: ['statusId', 'completedAt', 'progress'],
    });

    return this.hydrateMutationResult(userId, taskId, updated);
  }

  /**
   * Creates a nested subtask under a parent task.
   */
  async createSubtask(userId: string, parentTaskId: string, dto: CreateSubtaskDto) {
    const devParent = this.devStore?.tasks.get(parentTaskId);
    if (devParent && this.devStore?.isDevModeActive()) {
      if (devParent.deletedAt) {
        throw new NotFoundException({ code: 'PARENT_TASK_NOT_FOUND', message: 'Parent task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devParent),
      );
      await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, {
        workspaceId: devParent.workspaceId,
      });
      if (devParent.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devParent.projectId, 'create_edit_tasks');
      }
      const uniqueDevAssignees = await assertCanAssignTaskTargets(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        {
          actorId: userId,
          workspaceId: devParent.workspaceId,
          projectId: devParent.projectId,
          candidateAssigneeIds: dto.assigneeIds || [],
          requireAssignPermissionForSelf: false,
        },
      );
      await this.assertWorkloadAllowedForAssignees(userId, devParent.workspaceId, uniqueDevAssignees, {
        projectId: devParent.projectId,
        departmentId: devParent.departmentId,
        estimatedMinutes: dto.estimatedMinutes,
        priority: dto.priority,
      });
      const statuses = this.devStore.ensureStatuses(devParent.workspaceId);
      const status =
        (dto.statusId ? statuses.find((s) => s.id === dto.statusId) : null) ||
        statuses.find((s) => s.isDefault) ||
        statuses[0];
      const existingSubs = Array.from(this.devStore.tasks.values()).filter(
        (t) => t.parentTaskId === parentTaskId && !t.deletedAt,
      );
      const wsMembers = this.devStore.getWorkspaceMembers(devParent.workspaceId);
      const assignments = uniqueDevAssignees.map((uid) => ({
        id: this.devStore!.nextId('assign'),
        workspaceId: devParent.workspaceId,
        userId: uid,
        assignedBy: userId,
        user: wsMembers.find((w) => w.userId === uid)?.user || { id: uid, displayName: 'Member' },
      }));
      const id = this.devStore.nextId('sub');
      const now = new Date();
      const created = {
        id,
        workspaceId: devParent.workspaceId,
        projectId: devParent.projectId,
        taskListId: devParent.taskListId,
        parentTaskId,
        taskNumber: (devParent.taskNumber || 1) * 100 + existingSubs.length + 1,
        taskKey: `${devParent.taskKey}.${existingSubs.length + 1}`,
        title: dto.title.trim(),
        description: dto.description || null,
        descriptionFormat: dto.descriptionFormat || 'MARKDOWN',
        statusId: status.id,
        status,
        priority: dto.priority || 'MEDIUM',
        taskType: dto.taskType || 'TASK',
        createdBy: userId,
        ownerId: dto.ownerId || userId,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        completedAt: null,
        estimatedMinutes: dto.estimatedMinutes ?? null,
        progress: dto.progress ?? 0,
        progressStrategy: dto.progressStrategy || 'MANUAL',
        sortOrder: dto.sortOrder ?? (existingSubs.length + 1) * 100,
        assignments,
        checklists: [],
        subtasks: [],
        labels: [],
        customValues: [],
        predecessors: [],
        successors: [],
        attachments: [],
        isArchived: false,
        deletedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
        _devFallback: true,
      };
      this.devStore.tasks.set(id, created);
      this.recordDevActivity(devParent.workspaceId, parentTaskId, userId, 'task.subtask.created', {
        newValue: created.title,
        metadata: { subtaskKey: created.taskKey },
      });
      await this.emitTaskEvent('task.updated', devParent.workspaceId, userId, parentTaskId, devParent.version || 1, {
        changedFields: ['subtasks'],
      });
      return created;
    }

    const parent = await this.prisma.task.findUnique({
      where: { id: parentTaskId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        taskListId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
        assignments: { select: { userId: true } },
        watchers: { select: { userId: true } },
        departments: { select: { departmentId: true } },
        parentTask: {
          select: {
            id: true,
            projectId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        },
      },
    });

    if (!parent || parent.deletedAt) {
      throw new NotFoundException({ code: 'PARENT_TASK_NOT_FOUND', message: 'Parent task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      parent,
    );

    await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, {
      workspaceId: parent.workspaceId,
    });

    if (parent.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, parent.projectId, 'create_edit_tasks');
    }

    const uniqueSubAssigneeIds = await assertCanAssignTaskTargets(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      {
        actorId: userId,
        workspaceId: parent.workspaceId,
        projectId: parent.projectId,
        candidateAssigneeIds: dto.assigneeIds || [],
        requireAssignPermissionForSelf: false,
      },
    );

    await this.assertWorkloadAllowedForAssignees(userId, parent.workspaceId, uniqueSubAssigneeIds, {
      projectId: parent.projectId,
      departmentId: parent.departmentId,
      estimatedMinutes: dto.estimatedMinutes,
      priority: dto.priority,
    });

    await assertTaskReferencesInWorkspace(this.prisma, {
      workspaceId: parent.workspaceId,
      projectId: parent.projectId,
      taskGroupId: dto.taskGroupId,
      milestoneId: dto.milestoneId,
      approvalWorkflowId: dto.approvalWorkflowId,
      labelIds: dto.labelIds,
      watcherIds: dto.watcherIds,
      visibleClientIds: dto.visibleClientIds,
      ownerId: dto.ownerId,
      requestedByClientId: dto.requestedByClientId,
    });

    await this.calculateDepthAndVerifyNoCycle(null, parentTaskId);

    const due = await this.resolveDueDateForCreationOrUpdate(parent.workspaceId, userId, dto.dueDate, undefined, {
      projectId: parent.projectId,
    });
    const start = await this.resolveStart(parent.workspaceId, dto.startDate, due.dueTimezone);
    const statusId = await this.resolveStatus(parent.workspaceId, dto.statusId);
    const { taskNumber, taskKey } = await this.generateTaskKey(parent.workspaceId, parent.projectId);

    const { task: subtask } = await this.writeNewWork(parent.workspaceId, async (tx) => {
      const created = await tx.task.create({
        data: {
          workspaceId: parent.workspaceId,
          projectId: parent.projectId,
          taskListId: parent.taskListId,
          parentTaskId,
          taskNumber,
          taskKey,
          title: dto.title.trim(),
          description: dto.description,
          descriptionFormat: dto.descriptionFormat || 'MARKDOWN',
          statusId,
          priority: dto.priority || 'MEDIUM',
          taskType: dto.taskType || 'TASK',
          category: dto.category?.trim() || null,
          createdBy: userId,
          ownerId: dto.ownerId || userId,
          startDate: start,
          dueDate: due.dueDate,
          dueTimezone: due.dueTimezone,
          defaultDueTimeApplied: due.defaultApplied,
          estimatedMinutes: dto.estimatedMinutes || null,
          progress: dto.progress || 0,
          progressStrategy: dto.progressStrategy || 'MANUAL',
          sortOrder: dto.sortOrder || 0,
          version: 1,
        },
        include: {
          status: true,
          owner: { select: { id: true, displayName: true } },
          assignments: { include: { user: { select: { id: true, displayName: true } } } },
        },
      });

      if (uniqueSubAssigneeIds.length > 0) {
        await tx.taskAssignment.createMany({
          data: uniqueSubAssigneeIds.map((assigneeId) => ({
            workspaceId: parent.workspaceId,
            taskId: created.id,
            userId: assigneeId,
            assignedBy: userId,
          })),
        });
      }

      await tx.taskActivity.create({
        data: {
          workspaceId: parent.workspaceId,
          taskId: parentTaskId,
          actorId: userId,
          activityType: 'task.subtask.created',
          newValue: created.title,
          metadata: JSON.stringify({ subtaskKey: created.taskKey }),
        },
      });

      if (!this.approvalGate) return { task: created, outcomes: [] as CreationOutcome[] };
      const outcome = await this.approvalGate.created(userId, created.id, tx);
      const gated = await tx.task.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          status: true,
          owner: { select: { id: true, displayName: true } },
          assignments: { include: { user: { select: { id: true, displayName: true } } } },
        },
      });
      return { task: gated, outcomes: [outcome] };
    });

    await this.updateParentProgressIfSubtaskBased(parentTaskId);
    await this.emitTaskEvent('task.updated', parent.workspaceId, userId, parentTaskId, 1, {
      changedFields: ['subtasks'],
    });

    return subtask;
  }

  /**
   * Reparents a task (moves under another task or promotes to root).
   */
  async reparentTask(userId: string, taskId: string, dto: ReparentTaskDto) {
    const targetParentId = dto.parentTaskId !== undefined ? dto.parentTaskId : dto.newParentTaskId;

    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_UPDATE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      if (targetParentId) {
        if (targetParentId === taskId) {
          throw new BadRequestException({ code: 'INVALID_PARENT_TASK', message: 'Task cannot be its own parent.' });
        }
        const targetParent = this.devStore.tasks.get(targetParentId);
        if (!targetParent || targetParent.deletedAt || targetParent.workspaceId !== devTask.workspaceId) {
          throw new BadRequestException({ code: 'INVALID_PARENT_TASK', message: 'Target parent task not found.' });
        }
        await assertTaskReadable(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          userId,
          this.hydrateDevTask(targetParent),
        );
      }
      devTask.parentTaskId = targetParentId || null;
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.reparented', {
        changedField: 'parentTaskId',
        newValue: targetParentId || 'root',
      });
      return this.getTask(userId, taskId);
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_UPDATE },
    );

    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    if (targetParentId) {
      const targetParent = await this.prisma.task.findUnique({
        where: { id: targetParentId },
        select: { id: true, workspaceId: true, projectId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true },
      });

      if (!targetParent || targetParent.deletedAt || targetParent.workspaceId !== task.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_PARENT_TASK',
          message: 'Target parent task not found in this workspace.',
        });
      }

      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        targetParent,
      );

      await this.calculateDepthAndVerifyNoCycle(taskId, targetParentId);
    }

    const previousParent = task.parentTaskId;

    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        parentTaskId: targetParentId || null,
        version: { increment: 1 },
      },
    });

    if (previousParent) {
      await this.updateParentProgressIfSubtaskBased(previousParent);
    }
    if (targetParentId) {
      await this.updateParentProgressIfSubtaskBased(targetParentId);
    }
    await this.emitTaskEvent('task.updated', task.workspaceId, userId, taskId, updated.version, {
      changedFields: ['parentTaskId'],
    });

    return updated;
  }

  /**
   * Assigns users to task.
   */
  async assignUsers(userId: string, taskId: string, dto: AssignTaskDto) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_ASSIGN },
      );
      const uniqueUserIds = await assertCanAssignTaskTargets(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        {
          actorId: userId,
          workspaceId: devTask.workspaceId,
          projectId: devTask.projectId,
          candidateAssigneeIds: dto.userIds || [],
          requireAssignPermissionForSelf: true,
        },
      );
      const existingIds = new Set((devTask.assignments || []).map((a: any) => a.userId));
      const wsMembers = this.devStore.getWorkspaceMembers(devTask.workspaceId);
      devTask.assignments = devTask.assignments || [];
      for (const uid of uniqueUserIds) {
        if (!existingIds.has(uid)) {
          devTask.assignments.push({
            id: this.devStore.nextId('assign'),
            workspaceId: devTask.workspaceId,
            userId: uid,
            assignedBy: userId,
            user: wsMembers.find((w) => w.userId === uid)?.user || { id: uid, displayName: 'Member' },
          });
        }
      }
      devTask.updatedAt = new Date();
      await this.taskRemindersService?.rescheduleForTask(taskId).catch(() => null);
      return devTask.assignments;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_ASSIGN },
    );

    const uniqueUserIds = await assertCanAssignTaskTargets(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      {
        actorId: userId,
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        candidateAssigneeIds: dto.userIds || [],
        requireAssignPermissionForSelf: true,
      },
    );

    await this.assertWorkloadAllowedForAssignees(userId, task.workspaceId, uniqueUserIds, {
      projectId: task.projectId,
      overrideOverloadWarning: dto.overrideOverloadWarning === true,
    });

    const there = new Set(
      ((await this.prisma.taskAssignment.findMany?.({ where: { taskId }, select: { userId: true } })) || []).map((a) => a.userId),
    );
    await this.approvalGate?.assign(userId, taskId, uniqueUserIds.filter((id) => !there.has(id) && id !== userId));

    // Insert assignments avoiding duplicates
    for (const assigneeId of uniqueUserIds) {
      await this.prisma.taskAssignment.upsert({
        where: {
          taskId_userId: { taskId, userId: assigneeId },
        },
        update: {},
        create: {
          workspaceId: task.workspaceId,
          taskId,
          userId: assigneeId,
          assignedBy: userId,
        },
      });
    }

    await this.prisma.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: 'task.assignees.updated',
        metadata: JSON.stringify({ assignedCount: uniqueUserIds.length }),
      },
    });

    const announce = (await this.hearsOnRelease(taskId)) ? [] : uniqueUserIds.filter((id) => !there.has(id));
    for (const assigneeId of announce) {
      await this.outboxService?.recordEvent({
        eventType: 'task.assignee.added',
        workspaceId: task.workspaceId,
        actorId: userId,
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: 1,
        data: {
          assignedUserId: assigneeId,
          taskId,
          taskKey: task.taskKey,
          taskTitle: task.title,
        },
      });
    }

    if (task.projectId) {
      await this.projectCollaboration?.logProjectActivity({
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        actorId: userId,
        activityType: 'project.task.reassigned',
        entityType: 'task',
        entityId: taskId,
        metadata: { assignedUserIds: uniqueUserIds },
      });
    }

    await this.taskRemindersService?.rescheduleForTask(taskId).catch(() => null);

    return this.prisma.taskAssignment.findMany({
      where: { taskId },
      include: { user: { select: { id: true, displayName: true, phoneNumber: true } } },
    });
  }

  /**
   * Removes assignee from task.
   */
  async removeAssignee(userId: string, taskId: string, targetUserId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_ASSIGN },
      );
      await assertCanAssignTaskTargets(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        {
          actorId: userId,
          workspaceId: devTask.workspaceId,
          projectId: devTask.projectId,
          candidateAssigneeIds: [targetUserId],
          requireAssignPermissionForSelf: true,
          skipProjectPolicyCheck: true,
        },
      );
      devTask.assignments = (devTask.assignments || []).filter((a: any) => a.userId !== targetUserId);
      devTask.updatedAt = new Date();
      await this.taskRemindersService?.rescheduleForTask(taskId).catch(() => null);
      return { success: true, message: 'Assignee removed.' };
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_ASSIGN },
    );

    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'assign_tasks');
    }

    if (targetUserId !== userId) {
      await assertCanAssignTaskTargets(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        {
          actorId: userId,
          workspaceId: task.workspaceId,
          projectId: task.projectId,
          candidateAssigneeIds: [targetUserId],
          requireAssignPermissionForSelf: true,
          skipProjectPolicyCheck: true,
        },
      );
    }

    await this.prisma.taskAssignment.deleteMany({
      where: { taskId, userId: targetUserId },
    });
    await this.taskRemindersService?.rescheduleForTask(taskId).catch(() => null);

    await this.prisma.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: 'task.assignee.removed',
        changedField: 'assignee',
        previousValue: targetUserId,
      },
    });
    // Consumers such as calendar sync remove what they mirrored for this person
    await this.emitTaskEvent('task.assignee.removed', task.workspaceId, userId, taskId, 1, {
      taskKey: task.taskKey,
      title: task.title,
      removedUserId: targetUserId,
    });

    return { success: true, message: 'Assignee removed.' };
  }

  /**
   * Moves a task to another task list / project.
   */
  /**
   * Submits task-level completion proof before marking task completed.
   */
  async submitCompletionProof(userId: string, taskId: string, dto: SubmitTaskCompletionProofDto) {
    if (this.completionEngine) {
      return this.completionEngine.submitCompletionProof(userId, taskId, {
        proofType: dto.proofType,
        notes: dto.notes,
        externalUrl: dto.externalUrl,
        proofData: dto.proofData,
        attachments: dto.attachments,
        // Evidence v2 (location, signature, form values) is validated by the engine against the task's rules
        evidence: dto.evidence,
        expectedProofVersion: dto.expectedProofVersion,
        completionCycle: dto.completionCycle,
        idempotencyKey: dto.idempotencyKey,
      });
    }
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
        workspaceId: devTask.workspaceId,
      });
      devTask.completionProofType = dto.proofType || devTask.completionProofType || 'COMMENT';
      devTask.completionProofNotes = dto.notes || null;
      devTask.completionProofData = dto.proofData ? JSON.stringify(dto.proofData) : null;
      devTask.completionProofSubmittedAt = new Date();
      devTask.updatedAt = new Date();
      return devTask;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, completionProofType: true, deletedAt: true },
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: task.workspaceId,
    });

    const proofType = dto.proofType || task.completionProofType || 'COMMENT';
    if (!dto.notes?.trim() && !dto.proofData) {
      throw new BadRequestException({
        code: 'PROOF_CONTENT_REQUIRED',
        message: 'Provide completion proof notes or attachment evidence.',
      });
    }

    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        completionProofType: proofType,
        completionProofNotes: dto.notes?.trim() || null,
        completionProofData: dto.proofData
          ? typeof dto.proofData === 'string'
            ? dto.proofData
            : JSON.stringify(dto.proofData)
          : null,
        completionProofSubmittedAt: new Date(),
        version: { increment: 1 },
      },
      include: { status: true },
    });

    await this.prisma.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: 'task.completion_proof.submitted',
        newValue: proofType,
        metadata: JSON.stringify({ notes: dto.notes || null }),
      },
    });

    return updated;
  }

  /**
   * Moves a task cleanly between task lists / projects (or detaches to Inbox),
   * verifying permissions, target project assignment policy & assignee compatibility,
   * cleaning incompatible project-scoped fields, cascading subtasks, and recalculating project progress.
   */
  private async requireMoveTargetList(taskListId: string, workspaceId: string) {
    const targetList = await this.prisma.taskList.findUnique({
      where: { id: taskListId },
      select: { id: true, workspaceId: true, projectId: true, status: true, deletedAt: true },
    });
    if (!targetList || targetList.deletedAt || targetList.status === 'ARCHIVED' || targetList.workspaceId !== workspaceId) {
      throw new BadRequestException({
        code: 'INVALID_TARGET_LIST',
        message: 'Target task list not found or belongs to another workspace.',
      });
    }
    return targetList;
  }

  async moveTask(userId: string, taskId: string, dto: MoveTaskDto) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_MOVE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      const sourceProjId = devTask.projectId;
      const targetProjId = dto.detachFromProject ? null : dto.targetProjectId !== undefined ? dto.targetProjectId : devTask.projectId;
      const targetProj = targetProjId ? this.devStore.projects.get(targetProjId) : null;
      if (targetProjId && (!targetProj || targetProj.deletedAt || targetProj.workspaceId !== devTask.workspaceId)) {
        throw new BadRequestException({ code: 'INVALID_TARGET_PROJECT', message: 'Target project not found.' });
      }
      if (targetProjId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, targetProjId, 'create_edit_tasks');
        if (targetProjId !== sourceProjId && (devTask.assignments || []).length > 0) {
          const eligibleInfo = await this.projectAccess.getEligibleAssignees(targetProjId);
          const eligibleSet = new Set((eligibleInfo.members || []).map((m: any) => m.userId));
          const ineligible = (devTask.assignments || []).filter((a: any) => !eligibleSet.has(a.userId));
          if (ineligible.length > 0 && eligibleInfo.policy !== 'ANY_WORKSPACE_MEMBER') {
            const strategy = dto.assigneeConflictResolution || 'ABORT';
            if (strategy === 'ABORT') {
              throw new ConflictException({
                code: 'MOVE_ASSIGNEE_CONFLICT',
                message: `${ineligible.length} assigned member(s) are ineligible under target project policy (${eligibleInfo.policy}).`,
                policy: eligibleInfo.policy,
                ineligibleAssignees: ineligible.map((a: any) => ({
                  userId: a.userId,
                  displayName: a.user?.displayName || a.userId,
                })),
              });
            } else if (strategy === 'UNASSIGN_INELIGIBLE') {
              const dropIds = new Set(ineligible.map((a: any) => a.userId));
              devTask.assignments = (devTask.assignments || []).filter((a: any) => !dropIds.has(a.userId));
            } else if (strategy === 'ADD_TO_PROJECT') {
              await this.projectAccess.assertProjectAction(userId, targetProjId, 'manage_members');
              if (this.projectCollaboration) {
                await this.projectCollaboration.addMembers(userId, targetProjId, {
                  members: ineligible.map((a: any) => ({ userId: a.userId, role: 'MEMBER' })),
                });
              }
            }
          }
        }
      }

      let targetList = dto.targetTaskListId ? this.devStore.taskLists.get(dto.targetTaskListId) : null;
      if (!targetList) {
        if (targetProjId) {
          targetList = Array.from(this.devStore.taskLists.values()).find(
            (tl) => tl.projectId === targetProjId && !tl.deletedAt,
          );
          if (!targetList) {
            targetList = {
              id: this.devStore.nextId('tlist'),
              workspaceId: devTask.workspaceId,
              projectId: targetProjId,
              name: 'General Tasks',
              icon: '📋',
              color: targetProj?.color || '#4f46e5',
              isInbox: false,
              sortOrder: 0,
              createdBy: userId,
              deletedAt: null,
            };
            this.devStore.taskLists.set(targetList.id, targetList);
          }
        } else {
          targetList = this.devStore.ensureInbox(devTask.workspaceId, userId);
        }
      }
      const projectChanged = targetProjId !== sourceProjId;
      devTask.projectId = targetProjId;
      devTask.taskListId = targetList?.id || devTask.taskListId;
      devTask.project = targetProj ? { id: targetProj.id, name: targetProj.name, identifierPrefix: targetProj.identifierPrefix, color: targetProj.color } : null;
      devTask.taskList = targetList ? { id: targetList.id, name: targetList.name } : devTask.taskList;
      devTask.taskGroupId = dto.targetTaskGroupId !== undefined ? dto.targetTaskGroupId : projectChanged ? null : devTask.taskGroupId;
      devTask.milestoneId = dto.targetMilestoneId !== undefined ? dto.targetMilestoneId : projectChanged ? null : devTask.milestoneId;
      if (!targetProjId) {
        devTask.visibility = 'INTERNAL_ONLY';
        devTask.visibleClientIds = null;
      }
      devTask.updatedAt = new Date();
      devTask.version = (devTask.version || 1) + 1;
      for (const candidate of this.devStore.tasks.values()) {
        if (candidate.parentTaskId === taskId && !candidate.deletedAt) {
          candidate.projectId = targetProjId;
          candidate.taskListId = devTask.taskListId;
        }
      }
      await this.taskRemindersService?.rescheduleForTask(taskId).catch(() => null);
      return devTask;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        assignments: {
          include: { user: { select: { id: true, displayName: true } } },
        },
        watchers: { select: { userId: true } },
        departments: { select: { departmentId: true } },
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_MOVE },
    );
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const prepared = await this.prepareTaskMove(userId, task, dto);

    const updated = await this.prisma.$transaction(async (tx) => {
      return this.applyTaskMoveInTx(tx, userId, task, prepared, { emitOutbox: true });
    });

    await this.afterTaskMoveCommit(userId, task, prepared);

    return updated;
  }

  private async prepareTaskMove(userId: string, task: any, dto: MoveTaskDto) {
    let targetList: any = null;
    let createDefaultList: null | { kind: 'INBOX' | 'PROJECT_GENERAL'; projectColor?: string | null } = null;
    let resolvedProjectId: string | null = task.projectId;

    if (dto.detachFromProject || dto.targetProjectId === null) {
      resolvedProjectId = null;
      if (dto.targetTaskListId)
        targetList = await this.requireMoveTargetList(dto.targetTaskListId, task.workspaceId);
      if (!targetList || targetList.projectId) {
        const inbox = await this.prisma.taskList.findFirst({
          where: { workspaceId: task.workspaceId, createdBy: userId, isInbox: true, deletedAt: null },
        });
        if (inbox) targetList = inbox;
        else createDefaultList = { kind: 'INBOX' };
      }
    } else if (dto.targetTaskListId) {
      targetList = await this.requireMoveTargetList(dto.targetTaskListId, task.workspaceId);
      // The list decides the project. Naming another project with it would split the task between the two.
      if (
        dto.targetProjectId &&
        targetList.projectId &&
        dto.targetProjectId !== targetList.projectId
      ) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_LIST',
          message: 'Target task list does not belong to the target project.',
        });
      }
      resolvedProjectId = dto.targetProjectId ?? targetList.projectId ?? null;
      await assertProjectInWorkspace(
        { prisma: this.prisma, devStore: this.devStore },
        task.workspaceId,
        resolvedProjectId,
      );
    } else if (dto.targetProjectId) {
      const targetProj = await this.prisma.project.findUnique({
        where: { id: dto.targetProjectId },
        select: { id: true, workspaceId: true, color: true, deletedAt: true },
      });
      if (!targetProj || targetProj.deletedAt || targetProj.workspaceId !== task.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_PROJECT',
          message: 'Target project not found or belongs to another workspace.',
        });
      }
      resolvedProjectId = targetProj.id;
      const projList = await this.prisma.taskList.findFirst({
        where: { projectId: targetProj.id, deletedAt: null },
        orderBy: { sortOrder: 'asc' },
      });
      if (projList) targetList = projList;
      else createDefaultList = { kind: 'PROJECT_GENERAL', projectColor: targetProj.color || '#4f46e5' };
    } else {
      throw new BadRequestException({
        code: 'MOVE_DESTINATION_REQUIRED',
        message: 'Specify targetProjectId, targetTaskListId, or detachFromProject.',
      });
    }

    const sourceProjectId: string | null = task.projectId || null;
    await assertTaskReferencesInWorkspace(this.prisma, {
      workspaceId: task.workspaceId,
      projectId: resolvedProjectId,
      taskGroupId: dto.targetTaskGroupId,
      milestoneId: dto.targetMilestoneId,
    });
    let unassignUserIds: string[] = [];

    if (resolvedProjectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, resolvedProjectId, 'create_edit_tasks');

      if (resolvedProjectId !== sourceProjectId && (task as any).assignments?.length > 0) {
        const eligibleInfo = await this.projectAccess.getEligibleAssignees(resolvedProjectId);
        const eligibleSet = new Set(eligibleInfo.members.map((m: any) => m.userId));
        const ineligible = (task as any).assignments.filter((a: any) => !eligibleSet.has(a.userId));

        if (ineligible.length > 0 && eligibleInfo.policy !== 'ANY_WORKSPACE_MEMBER') {
          const strategy = dto.assigneeConflictResolution || 'ABORT';
          if (strategy === 'ABORT') {
            throw new ConflictException({
              code: 'MOVE_ASSIGNEE_CONFLICT',
              message: `${ineligible.length} assigned member(s) are ineligible under target project policy (${eligibleInfo.policy}).`,
              policy: eligibleInfo.policy,
              ineligibleAssignees: ineligible.map((a: any) => ({
                userId: a.userId,
                displayName: a.user?.displayName || a.userId,
              })),
            });
          } else if (strategy === 'UNASSIGN_INELIGIBLE') {
            unassignUserIds = ineligible.map((a: any) => a.userId);
          } else if (strategy === 'ADD_TO_PROJECT') {
            await this.projectAccess.assertProjectAction(userId, resolvedProjectId, 'manage_members');
            if (this.projectCollaboration) {
              await this.projectCollaboration.addMembers(userId, resolvedProjectId, {
                members: ineligible.map((a: any) => ({ userId: a.userId, role: 'MEMBER' })),
              });
            }
          }
        }
      }
    }

    return {
      dto,
      targetList,
      createDefaultList,
      sourceProjectId,
      resolvedProjectId,
      projectChanged: resolvedProjectId !== sourceProjectId,
      unassignUserIds,
    };
  }

  private async applyTaskMoveInTx(
    tx: Prisma.TransactionClient,
    userId: string,
    task: any,
    prepared: Awaited<ReturnType<TasksService['prepareTaskMove']>>,
    opts?: { skipMainTaskUpdate?: boolean; skipUnassign?: boolean; emitOutbox?: boolean },
  ) {
    let targetListId: string = prepared.targetList?.id;
    if (!targetListId && prepared.createDefaultList) {
      if (prepared.createDefaultList.kind === 'INBOX') {
        const inbox = await tx.taskList.create({
          data: {
            workspaceId: task.workspaceId,
            projectId: null,
            name: 'Inbox',
            icon: '📥',
            color: '#8b5cf6',
            isInbox: true,
            createdBy: userId,
            status: 'ACTIVE',
          },
        });
        targetListId = inbox.id;
      } else {
        const projList = await tx.taskList.create({
          data: {
            workspaceId: task.workspaceId,
            projectId: prepared.resolvedProjectId!,
            name: 'General Tasks',
            icon: '📋',
            color: prepared.createDefaultList.projectColor || '#4f46e5',
            createdBy: userId,
          },
        });
        targetListId = projList.id;
      }
    }

    if (!opts?.skipUnassign && prepared.unassignUserIds.length > 0) {
      await tx.taskAssignment.deleteMany({
        where: { taskId: task.id, userId: { in: prepared.unassignUserIds } },
      });
    }

    let moved: any = null;
    if (!opts?.skipMainTaskUpdate) {
      moved = await tx.task.update({
        where: { id: task.id },
        data: {
          taskListId: targetListId,
          projectId: prepared.resolvedProjectId,
          taskGroupId:
            prepared.dto.targetTaskGroupId !== undefined
              ? prepared.dto.targetTaskGroupId
              : prepared.projectChanged
                ? null
                : task.taskGroupId,
          milestoneId:
            prepared.dto.targetMilestoneId !== undefined
              ? prepared.dto.targetMilestoneId
              : prepared.projectChanged
                ? null
                : task.milestoneId,
          ...(prepared.resolvedProjectId === null ? { visibility: 'INTERNAL_ONLY', visibleClientIds: null } : {}),
          version: { increment: 1 },
        },
        include: {
          status: true,
          project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
          taskList: { select: { id: true, name: true } },
        },
      });
    }

    // PHX-002: propagate container change across subtasks in the same source project
    const seen = new Set([task.id]);
    let level = [task.id];
    while (level.length) {
      const children = (
        await tx.task.findMany({
          where: {
            parentTaskId: { in: level },
            OR: [{ projectId: null }, { projectId: prepared.sourceProjectId }],
          },
          select: { id: true },
        })
      )
        .map((c) => c.id)
        .filter((id) => !seen.has(id));
      children.forEach((id) => seen.add(id));
      if (children.length) {
        await tx.task.updateMany({
          where: { id: { in: children } },
          data: {
            taskListId: targetListId,
            projectId: prepared.resolvedProjectId,
            ...(prepared.projectChanged ? { taskGroupId: null, milestoneId: null } : {}),
            ...(prepared.resolvedProjectId === null
              ? { visibility: 'INTERNAL_ONLY', visibleClientIds: null }
              : {}),
          },
        });
      }
      level = children;
    }

    await tx.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId: task.id,
        actorId: userId,
        activityType: 'task.moved',
        changedField: 'projectId',
        previousValue: prepared.sourceProjectId || 'inbox',
        newValue: prepared.resolvedProjectId || 'inbox',
        metadata: JSON.stringify({
          targetTaskListId: targetListId,
          unassignedUserIds: opts?.skipUnassign ? [] : prepared.unassignUserIds,
        }),
      },
    });

    if (opts?.emitOutbox && moved) {
      await this.emitTaskEvent(
        'task.updated',
        task.workspaceId,
        userId,
        task.id,
        moved.version,
        {
          changedFields: ['projectId', 'taskListId'],
          projectId: moved.projectId || null,
          taskListId: moved.taskListId,
        },
        tx,
      );
    }

    return { moved, targetListId };
  }

  private async afterTaskMoveCommit(
    userId: string,
    task: any,
    prepared: Awaited<ReturnType<TasksService['prepareTaskMove']>>,
    skipReminders = false,
  ) {
    if (prepared.sourceProjectId) {
      await this.projectProgress?.recalculateProjectProgress(prepared.sourceProjectId);
    }
    if (prepared.resolvedProjectId && prepared.resolvedProjectId !== prepared.sourceProjectId) {
      await this.projectProgress?.recalculateProjectProgress(prepared.resolvedProjectId);
      await this.projectCollaboration?.logProjectActivity({
        workspaceId: task.workspaceId,
        projectId: prepared.resolvedProjectId,
        actorId: userId,
        activityType: 'project.task.moved_in',
        entityType: 'task',
        entityId: task.id,
        newValue: `${task.taskKey}: ${task.title}`,
      });
    }
    if (!skipReminders && (prepared.unassignUserIds.length > 0 || prepared.resolvedProjectId !== prepared.sourceProjectId)) {
      await this.taskRemindersService?.rescheduleForTask(task.id).catch(() => null);
    }
    await this.outboxService?.processPendingEvents?.().catch(() => null);
  }

  /**
   * Bulk moves multiple tasks into a target project or Inbox cleanly, aggregating conflicts and successes.
   */
  async bulkMoveTasksToProject(userId: string, dto: BulkMoveTasksProjectDto) {
    const movedIds: string[] = [];
    const conflicts: Array<{ taskId: string; code: string; message: string; details?: any }> = [];

    for (const tid of dto.taskIds) {
      try {
        await this.moveTask(userId, tid, {
          targetProjectId: dto.targetProjectId,
          targetTaskListId: dto.targetTaskListId,
          targetTaskGroupId: dto.targetTaskGroupId,
          targetMilestoneId: dto.targetMilestoneId,
          assigneeConflictResolution: dto.assigneeConflictResolution || 'ABORT',
          detachFromProject: dto.detachFromProject,
        });
        movedIds.push(tid);
      } catch (err: any) {
        const resp = err?.getResponse?.() || {};
        conflicts.push({
          taskId: tid,
          code: resp?.code || 'MOVE_FAILED',
          message: resp?.message || err?.message || 'Failed to move task.',
          details: resp?.ineligibleAssignees ? { ineligibleAssignees: resp.ineligibleAssignees } : undefined,
        });
      }
    }

    return {
      movedCount: movedIds.length,
      movedIds,
      conflictCount: conflicts.length,
      conflicts,
    };
  }

  /**
   * Reorder task.
   */
  async reorderTask(userId: string, taskId: string, dto: ReorderTaskDto) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_UPDATE },
    );

    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    return this.prisma.task.update({
      where: { id: taskId },
      data: { sortOrder: dto.sortOrder },
    });
  }

  /**
   * Duplicates a task with its subcomponents.
   */
  /**
   * PHX-001: loads a task list only inside the given workspace. Deleted or foreign lists are
   * indistinguishable (null) so no cross-workspace existence signal leaks.
   */
  private async findTaskListForDuplicate(
    listId: string,
    workspaceId: string,
  ): Promise<{ id: string; projectId: string | null; status: string; archivedAt: Date | null } | null> {
    const devList: any = this.devStore?.isDevModeActive() ? this.devStore.taskLists.get(listId) : undefined;
    if (devList) {
      if (devList.workspaceId !== workspaceId || devList.deletedAt) return null;
      return {
        id: listId,
        projectId: devList.projectId ?? null,
        status: devList.status ?? 'ACTIVE',
        archivedAt: devList.archivedAt ?? null,
      };
    }
    return this.prisma.taskList.findFirst({
      where: { id: listId, workspaceId, deletedAt: null },
      select: { id: true, projectId: true, status: true, archivedAt: true },
    });
  }

  /**
   * PHX-001: resolves the active destination of a duplicate under the source task's workspace.
   * An omitted destination reuses the source list under the same rules. The copy's project is
   * derived from the list (workspace-level lists are projectless) and must pass the same checks
   * as createTask: project membership in the workspace and `create_edit_tasks`.
   */
  private async resolveDuplicateDestination(
    userId: string,
    original: { workspaceId: string; taskListId?: string | null },
    targetTaskListId?: string,
  ): Promise<{ listId: string; projectId: string | null }> {
    const listId = targetTaskListId || original.taskListId || null;
    const list = listId ? await this.findTaskListForDuplicate(listId, original.workspaceId) : null;
    if (!list) {
      throw new BadRequestException({
        code: 'INVALID_TARGET_LIST',
        message: 'Target task list not found or belongs to another workspace.',
      });
    }
    if (list.status !== 'ACTIVE' || list.archivedAt) {
      throw new ConflictException({
        code: 'TASK_LIST_ARCHIVED',
        message: 'The target task list is archived. Choose an active task list for the copy.',
      });
    }

    const projectId = list.projectId || null;
    if (projectId) {
      await assertProjectInWorkspace(
        { prisma: this.prisma, devStore: this.devStore },
        original.workspaceId,
        projectId,
      );
      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, projectId, 'create_edit_tasks');
      }
    }
    return { listId: list.id, projectId };
  }

  /** The open tree below a task, level by level, as far as the caller may see it. */
  private async loadSubtasksToCopy(userId: string, root: { id: string; workspaceId: string; projectId: string | null }): Promise<any[]> {
    if (typeof this.prisma.task?.findMany !== 'function') return [];
    const all: any[] = [];
    let readable: Set<string> | null = null;
    let parents = [root.id];
    while (parents.length) {
      const level: any[] = await this.prisma.task.findMany({
        where: { workspaceId: root.workspaceId, parentTaskId: { in: parents }, deletedAt: null, isArchived: false },
        include: {
          status: { select: { category: true } },
          assignments: { select: { userId: true } },
          labels: { select: { labelId: true } },
          departments: { select: { departmentId: true } },
          checklists: { include: { items: { where: { isArchived: false }, orderBy: { sortOrder: 'asc' } } }, orderBy: { sortOrder: 'asc' } },
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      if (this.projectAccess && level.some((t) => t.projectId && t.projectId !== root.projectId)) {
        readable = readable || new Set(await this.projectAccess.getAccessibleProjectIds(userId, root.workspaceId, { includeArchived: true }));
      }
      const visible = level.filter((t) => !t.projectId || t.projectId === root.projectId || readable!.has(t.projectId));
      all.push(...visible);
      if (all.length > MAX_COPIED_SUBTASKS) {
        throw new BadRequestException({
          code: 'DUPLICATE_TOO_LARGE',
          message: `A task with more than ${MAX_COPIED_SUBTASKS} subtasks cannot be copied at once. Copy it without its subtasks.`,
        });
      }
      parents = visible.map((t) => t.id);
    }
    return all;
  }

  /**
   * Who of the people on the subtasks the caller may put on the copy. A subtask whose person left, or whom the caller
   * may not assign, is copied without that person instead of failing the whole copy.
   */
  private async assignableForCopy(userId: string, workspaceId: string, projectId: string | null, candidates: string[]): Promise<Set<string>> {
    const ok = new Set<string>();
    for (const id of new Set(candidates)) {
      try {
        await assertCanAssignTaskTargets(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          { actorId: userId, workspaceId, projectId, candidateAssigneeIds: [id], requireAssignPermissionForSelf: false },
        );
        ok.add(id);
      } catch (err: any) {
        if (!(err instanceof ForbiddenException || err instanceof BadRequestException)) throw err;
      }
    }
    return ok;
  }

  /** Checklists start over: the items and what they ask for, without ticks, proof or reviews. */
  private async copyChecklists(tx: Prisma.TransactionClient, workspaceId: string, taskId: string, checklists: any[], mayHold: (userId: string) => boolean) {
    for (const cl of checklists) {
      const copy = await tx.checklist.create({ data: { workspaceId, taskId, title: cl.title, sortOrder: cl.sortOrder } });
      if (!cl.items?.length) continue;
      await tx.checklistItem.createMany({
        data: cl.items.map((item: any) => ({
          checklistId: copy.id,
          ...checklistItemOf(item, item.assignedUserId && mayHold(item.assignedUserId) ? item.assignedUserId : null),
        })),
      });
    }
  }

  async duplicateTask(userId: string, taskId: string, dto: DuplicateTaskDto) {
    const original: any = await this.getTask(userId, taskId);

    await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, {
      workspaceId: original.workspaceId,
    });
    if (original.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, original.projectId, 'create_edit_tasks');
    }

    // One logical copy per key and source: a repeated delivery returns the copy it already made
    const idempotencyKey = dto.idempotencyKey ? `duplicate:${taskId}:${dto.idempotencyKey}` : null;
    const replay = async (copy: any) => ({ ...(await this.getTask(userId, copy.id)), deduplicated: true });
    if (idempotencyKey && !this.devStore?.isDevModeActive()) {
      const existing = await this.findCreatedWithKey(userId, original.workspaceId, idempotencyKey);
      if (existing) return replay(existing);
    }

    // PHX-001: the destination decides the copy's list and project; it is validated before any
    // assignee check or write. Project-bound fields only carry over into the same project.
    const destination = await this.resolveDuplicateDestination(userId, original, dto.targetTaskListId);
    const sameProject = destination.projectId === (original.projectId || null);

    const copiedAssigneeIds =
      dto.includeAssignees !== false
        ? ((original.assignments || []).map((a: any) => a.userId).filter(Boolean) as string[])
        : [];
    const validatedCopiedAssignees = await assertCanAssignTaskTargets(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      {
        actorId: userId,
        workspaceId: original.workspaceId,
        projectId: destination.projectId,
        candidateAssigneeIds: copiedAssigneeIds,
        requireAssignPermissionForSelf: false,
      },
    );

    const devOrig = this.devStore?.tasks.get(taskId);
    if (devOrig && this.devStore?.isDevModeActive()) {
      const targetList = this.devStore.taskLists.get(destination.listId);
      if (!targetList) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_LIST',
          message: 'Target task list not found or belongs to another workspace.',
        });
      }

      const copy = await this.createTaskInDevStore(userId, targetList, {
        projectId: destination.projectId || undefined,
        taskGroupId: sameProject ? original.taskGroupId || undefined : undefined,
        milestoneId: sameProject ? original.milestoneId || undefined : undefined,
        departmentId: original.departmentId || undefined,
        departmentIds: (original.departments || []).map((d: any) => d.departmentId).filter(Boolean),
        title: dto.title || `${original.title} (Copy)`,
        description: original.description || undefined,
        descriptionFormat: original.descriptionFormat || 'MARKDOWN',
        instructions: original.instructions || undefined,
        links: original.links
          ? (() => {
            try {
              return JSON.parse(original.links);
            } catch {
              return undefined;
            }
          })()
          : undefined,
        statusId: original.statusId,
        priority: original.priority,
        taskType: original.taskType,
        startDate: original.startDate ? new Date(original.startDate).toISOString() : undefined,
        dueDate: original.dueDate ? new Date(original.dueDate).toISOString() : undefined,
        dueTimezone: original.dueTimezone || undefined,
        isAllDay: original.isAllDay,
        untilDone: original.untilDone,
        estimatedMinutes: original.estimatedMinutes || undefined,
        progressStrategy: original.progressStrategy,
        visibility: destination.projectId ? original.visibility : 'INTERNAL_ONLY',
        requiresApproval: original.requiresApproval,
        approvalWorkflowId: original.approvalWorkflowId || undefined,
        requiresClientApproval: Boolean(destination.projectId && original.requiresClientApproval),
        requiresCompletionProof: original.requiresCompletionProof,
        completionProofMode: original.completionProofMode || undefined,
        completionProofType: original.completionProofType || undefined,
        completionProofTypes: Array.isArray(original.completionProofTypes) && original.completionProofTypes.length ? original.completionProofTypes : undefined,
        completionProofMinAttachments: original.completionProofMinAttachments ?? undefined,
        completionProofPrompt: original.completionProofPrompt || undefined,
        completionEvidenceRules: readEvidenceRules(original.completionEvidenceRules) as Record<string, unknown> | null,
        requiresLocationVerification: original.requiresLocationVerification,
        locationVerificationConfig: original.locationVerificationConfig
          ? (() => {
            try {
              return JSON.parse(original.locationVerificationConfig);
            } catch {
              return undefined;
            }
          })()
          : undefined,
        assigneeIds:
          dto.includeAssignees !== false
            ? (original.assignments || []).map((a: any) => a.userId).filter(Boolean)
            : [],
        labelIds: (original.labels || []).map((l: any) => l.labelId || l.label?.id).filter(Boolean),
        checklists:
          dto.includeChecklists !== false
            ? (original.checklists || []).map((cl: any) => ({
              title: cl.title,
              items: (cl.items || []).map((it: any) => ({
                title: it.title,
                instructions: it.instructions ?? undefined,
                isRequired: it.isRequired ?? true,
                assignedUserId: it.assignedUserId ?? undefined,
                dueDate: it.dueDate ? new Date(it.dueDate).toISOString() : undefined,
                sortOrder: it.sortOrder,
                approvalRequired: it.approvalRequired ?? undefined,
                proofRequired: it.proofRequired ?? undefined,
                proofType: it.proofType ?? undefined,
                proofTypes: it.proofTypes ?? undefined,
                proofPrompt: it.proofPrompt ?? undefined,
              })),
            }))
            : undefined,
        subtasks:
          dto.includeSubtasks !== false
            ? (original.subtasks || []).map((sub: any) => ({
              title: sub.title,
              priority: sub.priority,
              dueDate: sub.dueDate ? new Date(sub.dueDate).toISOString() : undefined,
              assigneeId: sub.assignments?.[0]?.userId || undefined,
            }))
            : undefined,
      } as any);
      return copy;
    }

    const { taskNumber, taskKey } = await this.generateTaskKey(original.workspaceId, destination.projectId);
    const targetListId = destination.listId;
    const copiedDepartments: string[] = Array.from(
      new Set([original.departmentId, ...(original.departments || []).map((d: any) => d.departmentId)].filter(Boolean)),
    );
    const copyContext: TaskFieldContext = {
      projectId: destination.projectId,
      departmentIds: copiedDepartments,
      taskType: original.taskType,
    };

    const includeAssignees = dto.includeAssignees !== false;
    const primaryAssigneeId: string | null = validatedCopiedAssignees.includes(original.primaryAssigneeId)
      ? original.primaryAssigneeId
      : validatedCopiedAssignees[0] || null;
    const subtasks = dto.includeSubtasks !== false ? await this.loadSubtasksToCopy(userId, original) : [];
    const itemAssignees = dto.includeChecklists !== false
      ? [original, ...subtasks].flatMap((t: any) => (t.checklists || []).flatMap((cl: any) => (cl.items || []).map((i: any) => i.assignedUserId)))
      : [];
    const assignable = includeAssignees
      ? await this.assignableForCopy(
          userId,
          original.workspaceId,
          destination.projectId,
          [...subtasks.flatMap((t: any) => t.assignments.map((a: any) => a.userId)), ...itemAssignees].filter(Boolean),
        )
      : new Set<string>();
    const mayHold = (id: string) => assignable.has(id) || validatedCopiedAssignees.includes(id);
    const statusIds = new Map<string, string>();
    for (const t of [original, ...subtasks]) if (!statusIds.has(t.statusId)) statusIds.set(t.statusId, await this.openStatusFor({ workspaceId: original.workspaceId, statusId: t.statusId }));
    // A client can only sign off work of a project
    const clientRules = (t: any) => ({ requiresClientApproval: Boolean(destination.projectId && t.requiresClientApproval), clientApprovalStatus: 'NOT_REQUESTED' });

    const writeCopy = async (tx: Prisma.TransactionClient) => {
      // Consistency boundary: the destination is re-read under a shared row lock inside the same
      // transaction as the insert, so a concurrent archive or delete cannot land between them.
      const [lockedList] = await tx.$queryRaw<Array<{ id: string; project_id: string | null }>>(
        Prisma.sql`SELECT id, project_id FROM task_lists
          WHERE id = ${targetListId} AND workspace_id = ${original.workspaceId}
            AND deleted_at IS NULL AND status = 'ACTIVE'
          FOR SHARE`,
      );
      if (!lockedList || (lockedList.project_id || null) !== destination.projectId) {
        throw new ConflictException({
          code: 'TASK_LIST_CHANGED',
          message: 'The target task list changed while the copy was being created. Please try again.',
        });
      }

      const copy = await tx.task.create({
        data: {
          workspaceId: original.workspaceId,
          projectId: destination.projectId,
          taskListId: targetListId,
          taskGroupId: sameProject ? original.taskGroupId || null : null,
          milestoneId: sameProject ? original.milestoneId || null : null,
          departmentId: original.departmentId || null,
          parentTaskId: null,
          taskNumber,
          taskKey,
          title: dto.title || `${original.title} (Copy)`,
          description: original.description,
          descriptionFormat: original.descriptionFormat,
          instructions: original.instructions ?? null,
          links: original.links ?? null,
          statusId: statusIds.get(original.statusId)!,
          priority: original.priority,
          taskType: original.taskType,
          category: original.category,
          createdBy: userId,
          // As for a new task: it belongs to the person it is assigned to first, or else to whoever made it
          ownerId: primaryAssigneeId || userId,
          assignmentMode: original.assignmentMode || 'COLLABORATIVE',
          primaryAssigneeId,
          assignedById: validatedCopiedAssignees.length ? userId : null,
          assignedAt: validatedCopiedAssignees.length ? new Date() : null,
          startDate: original.startDate,
          dueDate: original.dueDate,
          dueTimezone: original.dueTimezone,
          defaultDueTimeApplied: original.defaultDueTimeApplied,
          isAllDay: original.isAllDay,
          untilDone: original.untilDone,
          estimatedMinutes: original.estimatedMinutes,
          progress: 0,
          progressStrategy: original.progressStrategy,
          // Product rule (same as detaching a task to a workspace-level list): projectless tasks are internal only.
          visibility: destination.projectId ? original.visibility : 'INTERNAL_ONLY',
          visibleClientIds: destination.projectId ? asJsonText(original.visibleClientIds) : null,
          ...completionRulesOf(original),
          ...clientRules(original),
          weight: original.weight ?? 1,
          sortOrder: (original.sortOrder || 0) + 10,
          idempotencyKey,
          version: 1,
        },
      });

      if (validatedCopiedAssignees.length > 0) {
        await tx.taskAssignment.createMany({
          data: validatedCopiedAssignees.map((uid: string) => ({
            workspaceId: original.workspaceId,
            taskId: copy.id,
            userId: uid,
            assignedBy: userId,
          })),
        });
      }

      if (original.labels?.length && typeof (tx as any).taskLabel?.createMany === 'function') {
        await (tx as any).taskLabel.createMany({
          data: original.labels.map((l: any) => ({
            taskId: copy.id,
            labelId: l.labelId || l.label?.id,
          })),
          skipDuplicates: true,
        });
      }

      if (dto.includeChecklists !== false) await this.copyChecklists(tx, original.workspaceId, copy.id, original.checklists || [], mayHold);

      if (copiedDepartments.length > 0 && (tx as any).taskDepartment?.createMany) {
        await tx.taskDepartment.createMany({
          data: copiedDepartments.map((departmentId) => ({
            workspaceId: original.workspaceId,
            taskId: copy.id,
            departmentId,
            assignedBy: userId,
          })),
          skipDuplicates: true,
        });
      }
      if (this.customFieldsService) {
        await this.customFieldsService.copyValues(tx, original.workspaceId, taskId, copy.id, copyContext, userId);
      }

      // The tree below, parents first. Every copy keeps its place, its definitions and its people, and starts over.
      const copies = new Map<string, { id: string; taskKey: string; children: number }>([[taskId, { id: copy.id, taskKey, children: 0 }]]);
      for (const sub of subtasks) {
        const parent = copies.get(sub.parentTaskId)!;
        const position = ++parent.children;
        const departmentIds: string[] = Array.from(new Set([sub.departmentId, ...sub.departments.map((d: any) => d.departmentId)].filter(Boolean)));
        const people: string[] = includeAssignees ? sub.assignments.map((a: any) => a.userId).filter(mayHold) : [];
        const lead: string | null = people.includes(sub.primaryAssigneeId) ? sub.primaryAssigneeId : people[0] || null;
        const row = await tx.task.create({
          data: {
            workspaceId: original.workspaceId,
            projectId: destination.projectId,
            taskListId: targetListId,
            parentTaskId: parent.id,
            departmentId: sub.departmentId || null,
            taskNumber: taskNumber * 100 + position,
            taskKey: `${parent.taskKey}.${position}`,
            title: sub.title,
            description: sub.description,
            descriptionFormat: sub.descriptionFormat,
            instructions: sub.instructions ?? null,
            links: sub.links ?? null,
            statusId: statusIds.get(sub.statusId)!,
            priority: sub.priority,
            taskType: sub.taskType,
            category: sub.category,
            createdBy: userId,
            ownerId: lead || userId,
            assignmentMode: sub.assignmentMode || 'COLLABORATIVE',
            primaryAssigneeId: lead,
            assignedById: people.length ? userId : null,
            assignedAt: people.length ? new Date() : null,
            startDate: sub.startDate,
            dueDate: sub.dueDate,
            dueTimezone: sub.dueTimezone,
            defaultDueTimeApplied: sub.defaultDueTimeApplied,
            isAllDay: sub.isAllDay,
            untilDone: sub.untilDone,
            estimatedMinutes: sub.estimatedMinutes,
            weight: sub.weight ?? 1,
            progress: 0,
            progressStrategy: sub.progressStrategy,
            visibility: destination.projectId ? sub.visibility : 'INTERNAL_ONLY',
            visibleClientIds: destination.projectId ? sub.visibleClientIds : null,
            ...completionRulesOf(sub),
            ...clientRules(sub),
            sortOrder: sub.sortOrder,
            version: 1,
          },
        });
        copies.set(sub.id, { id: row.id, taskKey: row.taskKey, children: 0 });
        if (people.length) {
          await tx.taskAssignment.createMany({
            data: people.map((uid) => ({ workspaceId: original.workspaceId, taskId: row.id, userId: uid, assignedBy: userId })),
          });
        }
        if (sub.labels.length) {
          await tx.taskLabel.createMany({ data: sub.labels.map((l: any) => ({ taskId: row.id, labelId: l.labelId })), skipDuplicates: true });
        }
        if (departmentIds.length) {
          await tx.taskDepartment.createMany({
            data: departmentIds.map((departmentId) => ({ workspaceId: original.workspaceId, taskId: row.id, departmentId, assignedBy: userId })),
            skipDuplicates: true,
          });
        }
        if (dto.includeChecklists !== false) await this.copyChecklists(tx, original.workspaceId, row.id, sub.checklists, mayHold);
        await this.customFieldsService?.copyValues(
          tx,
          original.workspaceId,
          sub.id,
          row.id,
          { projectId: destination.projectId, departmentIds, taskType: sub.taskType },
          userId,
        );
      }

      await tx.taskActivity.create({
        data: {
          workspaceId: original.workspaceId,
          taskId: copy.id,
          actorId: userId,
          activityType: 'task.created',
          newValue: copy.title,
          metadata: JSON.stringify({ taskKey: copy.taskKey, duplicatedFromTaskId: taskId, subtasks: subtasks.length }),
        },
      });

      // PHX-020: a copy is a new creation. The same rules as for createTask hold it, in the same commit.
      if (!this.approvalGate) return { copy, outcomes: [] as CreationOutcome[], kept: validatedCopiedAssignees };
      const outcomes = [await this.approvalGate.created(userId, copy.id, tx)];
      for (const [from, to] of copies) if (from !== taskId) outcomes.push(await this.approvalGate.created(userId, to.id, tx));
      const kept = (await tx.taskAssignment.findMany({ where: { taskId: copy.id }, select: { userId: true } })).map((a) => a.userId);
      return { copy, outcomes, kept };
    };

    let written: { copy: { id: string; taskKey: string; title: string }; outcomes: CreationOutcome[]; kept: string[] };
    try {
      written = await this.writeNewWork(original.workspaceId, writeCopy);
    } catch (err) {
      const existing = await this.resolveKeyRace(err, userId, original.workspaceId, idempotencyKey);
      if (existing) return replay(existing);
      throw err;
    }
    const { copy: duplicated, kept } = written;
    const outcome = written.outcomes[0];

    for (const assigneeId of outcome?.announced ? [] : kept) {
      await this.emitTaskEvent('task.assignee.added', original.workspaceId, userId, duplicated.id, 1, {
        assignedUserId: assigneeId,
        taskKey: duplicated.taskKey,
        taskTitle: duplicated.title,
      });
    }
    await this.audit?.logEvent({
      userId,
      workspaceId: original.workspaceId,
      action: 'task.created',
      resourceType: 'task',
      resourceId: duplicated.id,
      metadata: { taskKey: duplicated.taskKey, title: duplicated.title, duplicatedFromTaskId: taskId, subtasks: subtasks.length },
    });
    if (destination.projectId) {
      await this.projectProgress?.recalculateProjectProgress(destination.projectId);
      await this.projectCollaboration?.logProjectActivity({
        workspaceId: original.workspaceId,
        projectId: destination.projectId,
        actorId: userId,
        activityType: 'project.task.created',
        entityType: 'task',
        entityId: duplicated.id,
        newValue: `${duplicated.taskKey}: ${duplicated.title}`,
      });
    }

    await this.emitTaskEvent('task.created', original.workspaceId, userId, duplicated.id, 1, {
      taskId: duplicated.id,
      taskKey: duplicated.taskKey,
      title: duplicated.title,
      projectId: destination.projectId,
      assigneeIds: kept,
      duplicatedFromTaskId: taskId,
      ...(outcome?.held ? { approvalRequestId: outcome.held.id, approvalCheckpoint: outcome.held.checkpoint } : {}),
    });

    return this.getTask(userId, duplicated.id);
  }

  /**
   * Generates the next occurrence of a recurring task:
   * resets checklist completion & approval state, keeps proof/checklist definitions,
   * clears completedAt, and recomputes dueDate & reminders independently.
   */
  /**
   * Propagates template field updates across open occurrences in a recurring series according to editScope.
   */
  private async propagateRecurringSeriesUpdates(
    userId: string,
    updatedTask: any,
    dto: UpdateTaskDto,
    editScope: string,
    db?: Prisma.TransactionClient,
  ) {
    const seriesId = updatedTask.recurrenceSeriesId || updatedTask.id;
    const isThisAndFollowing = editScope === 'THIS_AND_FOLLOWING' || editScope === 'FUTURE_OCCURRENCES';
    const currentIndex = Number(updatedTask.recurrenceOccurrenceIndex || 0);
    const cutoffDate = updatedTask.dueDate ? new Date(updatedTask.dueDate).getTime() : 0;

    if (this.devStore?.isDevModeActive()) {
      const rule = this.devStore.recurrenceRules.get(seriesId) || this.devStore.recurrenceRules.get(updatedTask.id);
      if (rule) {
        rule.templateSnapshot = JSON.stringify({
          title: updatedTask.title,
          description: updatedTask.description || null,
          priority: updatedTask.priority,
          taskType: updatedTask.taskType,
          estimatedMinutes: updatedTask.estimatedMinutes ?? null,
          untilDone: Boolean(updatedTask.untilDone),
          requiresApproval: Boolean(updatedTask.requiresApproval),
          approvalWorkflowId: updatedTask.approvalWorkflowId || null,
          requiresClientApproval: Boolean(updatedTask.requiresClientApproval),
          requiresCompletionProof: Boolean(updatedTask.requiresCompletionProof),
          completionProofMode: updatedTask.completionProofMode || 'ANY_ONE',
          completionProofType: updatedTask.completionProofType || null,
          completionProofTypes: updatedTask.completionProofTypes || null,
          completionProofPrompt: updatedTask.completionProofPrompt || null,
          completionProofMinAttachments: updatedTask.completionProofMinAttachments ?? 1,
          completionEvidenceRules: copyEvidenceRules(updatedTask.completionEvidenceRules),
          requiresLocationVerification: Boolean(updatedTask.requiresLocationVerification),
          locationVerificationConfig: updatedTask.locationVerificationConfig || null,
        });
      }
      for (const candidate of this.devStore.tasks.values()) {
        if (candidate.deletedAt || candidate.id === updatedTask.id) continue;
        if (candidate.workspaceId !== updatedTask.workspaceId) continue;
        if (candidate.recurrenceSeriesId !== seriesId && candidate.id !== seriesId) continue;
        if (candidate.status?.category === 'DONE' || candidate.status?.category === 'CANCELLED') continue;
        if (isThisAndFollowing) {
          const candIdx = Number(candidate.recurrenceOccurrenceIndex || 0);
          const candDue = candidate.dueDate ? new Date(candidate.dueDate).getTime() : 0;
          if (currentIndex > 0 && candIdx > 0 && candIdx < currentIndex) continue;
          if (cutoffDate > 0 && candDue > 0 && candDue < cutoffDate) continue;
        }
        if (dto.title !== undefined) candidate.title = dto.title.trim();
        if (dto.description !== undefined) candidate.description = dto.description;
        if (dto.priority !== undefined) candidate.priority = dto.priority;
        if (dto.estimatedMinutes !== undefined) candidate.estimatedMinutes = dto.estimatedMinutes;
        if (dto.untilDone !== undefined) candidate.untilDone = dto.untilDone;
        if (dto.requiresCompletionProof !== undefined) candidate.requiresCompletionProof = dto.requiresCompletionProof;
        if (dto.completionProofMode !== undefined) candidate.completionProofMode = dto.completionProofMode;
        if (dto.completionProofTypes !== undefined) {
          candidate.completionProofTypes = dto.completionProofTypes ? JSON.stringify(dto.completionProofTypes) : null;
        }
        if (dto.completionProofPrompt !== undefined) candidate.completionProofPrompt = dto.completionProofPrompt;
        if (dto.requiresLocationVerification !== undefined) {
          candidate.requiresLocationVerification = dto.requiresLocationVerification;
        }
        if (dto.locationVerificationConfig !== undefined) {
          candidate.locationVerificationConfig = this.serializeJsonOrNull(dto.locationVerificationConfig);
        }
        candidate.version = (candidate.version || 1) + 1;
        candidate.updatedAt = new Date();
      }
      return;
    }

    const patchData: any = {};
    if (dto.title !== undefined) patchData.title = dto.title.trim();
    if (dto.description !== undefined) patchData.description = dto.description;
    if (dto.priority !== undefined) patchData.priority = dto.priority;
    if (dto.estimatedMinutes !== undefined) patchData.estimatedMinutes = dto.estimatedMinutes;
    if (dto.untilDone !== undefined) patchData.untilDone = dto.untilDone;
    if (dto.requiresCompletionProof !== undefined) patchData.requiresCompletionProof = dto.requiresCompletionProof;
    if (dto.completionProofMode !== undefined) patchData.completionProofMode = dto.completionProofMode;
    if (dto.completionProofTypes !== undefined) {
      patchData.completionProofTypes = dto.completionProofTypes ? JSON.stringify(dto.completionProofTypes) : null;
    }
    if (dto.completionProofPrompt !== undefined) patchData.completionProofPrompt = dto.completionProofPrompt;
    if (dto.requiresLocationVerification !== undefined) {
      patchData.requiresLocationVerification = dto.requiresLocationVerification;
    }
    if (dto.locationVerificationConfig !== undefined) {
      patchData.locationVerificationConfig = this.serializeJsonOrNull(dto.locationVerificationConfig);
    }

    if (Object.keys(patchData).length === 0) return;

    const client = (db || this.prisma) as any;
    await client.task.updateMany({
      where: {
        workspaceId: updatedTask.workspaceId,
        id: { not: updatedTask.id },
        deletedAt: null,
        status: { category: { notIn: ['DONE', 'CANCELLED'] } },
        OR: [{ recurrenceSeriesId: seriesId }, { id: seriesId }],
        ...(isThisAndFollowing && currentIndex > 0
          ? { recurrenceOccurrenceIndex: { gte: currentIndex } }
          : {}),
      },
      data: patchData,
    });
  }

  /**
   * Scans due SCHEDULE_BASED active recurrence rules across PostgreSQL and DevFallbackStore
   * to generate upcoming occurrences automatically while preventing duplicates.
   */
  async processDueRecurrences() {
    const now = new Date();
    const startedMs = Date.now();
    const executionId = randomUUID();
    let processedCount = 0;
    let failedCount = 0;
    let lastError: string | null = null;

    if (this.devStore?.isDevModeActive()) {
      for (const rule of this.devStore.recurrenceRules.values()) {
        if (
          rule.status === 'ACTIVE' &&
          rule.behavior !== 'COMPLETION_BASED' &&
          rule.nextOccurrenceAt &&
          new Date(rule.nextOccurrenceAt).getTime() <= now.getTime()
        ) {
          if (this.processingRecurrenceRules.has(rule.id)) continue;
          this.processingRecurrenceRules.add(rule.id);
          try {
            const source = this.devStore.tasks.get(rule.sourceTaskId);
            if (source && !source.deletedAt && !source.isArchived) {
              await this.generateNextRecurrenceOccurrence(source.createdBy || source.ownerId, rule.sourceTaskId, {
                skipPermissionCheck: true,
                dueBefore: now,
              });
              processedCount++;
            }
          } finally {
            this.processingRecurrenceRules.delete(rule.id);
          }
        }
      }
      return;
    }

    if (typeof (this.prisma as any).recurrenceRule?.findMany !== 'function') return;
    const attemptedRuleIds: string[] = [];
    const batchSize = 40;
    const maxPasses = 10;

    try {
      for (let pass = 0; pass < maxPasses; pass++) {
        const dueRules = await (this.prisma as any).recurrenceRule.findMany({
          where: {
            status: 'ACTIVE',
            behavior: 'SCHEDULE_BASED',
            nextOccurrenceAt: { lte: now },
            ...(attemptedRuleIds.length > 0 ? { id: { notIn: attemptedRuleIds } } : {}),
          },
          orderBy: [{ nextOccurrenceAt: 'asc' }, { id: 'asc' }],
          take: batchSize,
        });
        if (!dueRules || dueRules.length === 0) break;

        for (const rule of dueRules) {
          attemptedRuleIds.push(rule.id);
          try {
            const source = await this.prisma.task.findUnique({
              where: { id: rule.sourceTaskId },
              select: { id: true, createdBy: true, ownerId: true, deletedAt: true, isArchived: true },
            });
            if (!source || source.deletedAt || source.isArchived) {
              await (this.prisma as any).recurrenceRule.updateMany({
                where: { id: rule.id, status: 'ACTIVE' },
                data: { status: 'PAUSED' },
              });
              continue;
            }
            const created = await this.generateNextRecurrenceOccurrence(
              source.createdBy || source.ownerId,
              rule.sourceTaskId,
              {
                skipPermissionCheck: true,
                skipLocked: true,
                ruleId: rule.id,
                dueBefore: now,
              },
            );
            if (created) processedCount++;
          } catch (ruleErr: any) {
            failedCount++;
            lastError = sanitizeWorkerError(ruleErr);
            this.logger.warn(`Recurrence rule ${rule.id} processing failed: ${lastError}`);
          }
        }

        if (dueRules.length < batchSize) break;
      }
    } catch (err: any) {
      lastError = sanitizeWorkerError(err);
      if (!this.devStore?.isDatabaseConnectionError(err)) {
        this.logger.warn(`processDueRecurrences failed: ${lastError}`);
      }
    } finally {
      if (attemptedRuleIds.length > 0 || lastError) {
        await recordWorkerTelemetry(this.prisma, {
          workerKey: 'recurrences',
          instanceId: this.instanceId,
          executionId,
          lastRunAt: now.toISOString(),
          lastDurationMs: Date.now() - startedMs,
          lastSuccessAt: lastError ? undefined : now.toISOString(),
          lastError,
          claimedCount: attemptedRuleIds.length,
          processedCount,
          failedCount,
          recoveredStaleCount: 0,
        });
      }
    }
  }

  /**
   * Generates the next occurrence in a recurring task series using calendar/timezone rules,
   * duplicate prevention, assignee/department validation, clean state reset, and reminder scheduling.
   */
  async generateNextRecurrenceOccurrence(
    userId: string,
    sourceTaskId: string,
    options?: { skipPermissionCheck?: boolean; skipLocked?: boolean; ruleId?: string; dueBefore?: Date },
  ) {
    const devSourceRaw = this.devStore?.tasks.get(sourceTaskId);
    const isDev = Boolean(devSourceRaw && this.devStore?.isDevModeActive());

    if (isDev && this.devStore) {
      if (!devSourceRaw || devSourceRaw.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Source task not found.' });
      }
      if (!options?.skipPermissionCheck) {
        await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, {
          workspaceId: devSourceRaw.workspaceId,
        });
      }
      const source = this.hydrateDevTask(devSourceRaw);
      const seriesRootId = source.recurrenceSeriesId || sourceTaskId;
      const rule =
        this.devStore.recurrenceRules.get(sourceTaskId) ||
        this.devStore.recurrenceRules.get(seriesRootId) ||
        source.recurrenceRule;

      if (!rule || rule.status !== 'ACTIVE') return null;
      if (
        options?.dueBefore &&
        rule.behavior === 'SCHEDULE_BASED' &&
        rule.nextOccurrenceAt &&
        new Date(rule.nextOccurrenceAt).getTime() > options.dueBefore.getTime()
      ) {
        return null;
      }

      const nextIndex = (rule.occurrenceCount ?? source.recurrenceOccurrenceIndex ?? 0) + 1;
      if (
        (rule.endMode === 'COUNT' && rule.maxOccurrences && nextIndex > rule.maxOccurrences) ||
        (rule.seriesCutoffIndex && nextIndex > rule.seriesCutoffIndex)
      ) {
        rule.status = 'COMPLETED';
        rule.updatedAt = new Date();
        return null;
      }

      const zone = rule.timezone || source.dueTimezone || 'UTC';
      const completedAt = new Date(source.completedAt || Date.now());
      const anchorDate =
        rule.behavior === 'COMPLETION_BASED'
          ? source.dueDate
            ? this.deadlines.at(
                this.deadlines.dayOf(completedAt, zone),
                this.deadlines.clock(new Date(source.dueDate), zone),
                zone,
              )
            : completedAt
          : source.dueDate
            ? new Date(source.dueDate)
            : rule.nextOccurrenceAt
              ? new Date(rule.nextOccurrenceAt)
              : rule.startsAt
                ? new Date(rule.startsAt)
                : new Date();

      let nextDue =
        computeNextOccurrenceDate(anchorDate, rule) ||
        this.computeNextRecurrenceAt({ ...rule, startsAt: anchorDate });

      if (rule.skipMissedOccurrences && rule.behavior !== 'COMPLETION_BASED') {
        let guard = 0;
        const nowBoundary = Date.now() - 60_000;
        while (nextDue.getTime() < nowBoundary && guard < 120) {
          guard++;
          const stepped = computeNextOccurrenceDate(nextDue, rule);
          if (!stepped || stepped.getTime() <= nextDue.getTime()) break;
          if (rule.endsAt && stepped.getTime() > new Date(rule.endsAt).getTime()) {
            nextDue = stepped;
            break;
          }
          nextDue = stepped;
        }
      }

      let defaultApplied = false;
      if (source.defaultDueTimeApplied && source.dueDate && !source.isAllDay) {
        const next = await this.deadlines.defaultTime(source.workspaceId, source.createdBy || null, {
          projectId: source.projectId,
          departmentId: source.departmentId,
        });
        nextDue = this.deadlines.at(this.deadlines.dayOf(nextDue, zone), next.time, zone);
        defaultApplied = true;
      }

      if (
        (rule.endMode === 'UNTIL_DATE' && rule.endsAt && nextDue.getTime() > new Date(rule.endsAt).getTime()) ||
        (rule.seriesCutoffDate && nextDue.getTime() > new Date(rule.seriesCutoffDate).getTime())
      ) {
        rule.status = 'COMPLETED';
        rule.updatedAt = new Date();
        return null;
      }

      const occs = this.devStore.taskOccurrences.get(rule.id) || [];
      const dup = occs.find(
        (o) =>
          o.occurrenceIndex === nextIndex ||
          Math.abs(new Date(o.scheduledFor).getTime() - nextDue.getTime()) < 60_000,
      );
      if (dup && this.devStore.tasks.has(dup.taskId)) {
        return this.hydrateDevTask(this.devStore.tasks.get(dup.taskId));
      }

      const durationMs =
        source.startDate && source.dueDate
          ? new Date(source.dueDate).getTime() - new Date(source.startDate).getTime()
          : null;
      const nextStart = durationMs !== null ? new Date(nextDue.getTime() - durationMs) : null;
      const validAssigneeIds = await this.validateActiveInternalAssignees(
        source.workspaceId,
        (source.assignments || []).map((a: any) => a.userId).filter(Boolean),
      ).catch(() => [] as string[]);
      const watcherIds = (source.watchers || []).map((w: any) => w.userId).filter(Boolean);
      const labelIds = (source.labels || []).map((l: any) => l.labelId || l.label?.id).filter(Boolean);
      const followingDue = computeNextOccurrenceDate(nextDue, rule) || null;
      const isExhaustedAfterThis = Boolean(
        (rule.endMode === 'COUNT' && rule.maxOccurrences && nextIndex >= rule.maxOccurrences) ||
        (rule.seriesCutoffIndex && nextIndex >= rule.seriesCutoffIndex) ||
        (rule.endMode === 'UNTIL_DATE' && rule.endsAt && followingDue && followingDue.getTime() > new Date(rule.endsAt).getTime()),
      );

      const statuses = this.devStore.ensureStatuses(source.workspaceId);
      const openStatus = statuses.find((s) => s.category === 'NOT_STARTED') || statuses[0];
      const { taskNumber, taskKey } = await this.generateTaskKey(source.workspaceId, source.projectId);
      const nextId = this.devStore.nextId('task');
      const wsMembers = this.devStore.getWorkspaceMembers(source.workspaceId);
      const now = new Date();

      const nextDevTask: any = {
        ...source,
        id: nextId,
        taskNumber,
        taskKey,
        statusId: openStatus.id,
        status: openStatus,
        startDate: nextStart,
        dueDate: nextDue,
        originalDueDate: source.untilDone ? nextDue : null,
        carriedForwardCount: 0,
        dueTimezone: rule.timezone || source.dueTimezone,
        completedAt: null,
        progress: 0,
        approvalStatus: 'NONE',
        clientApprovalStatus: 'NOT_REQUESTED',
        completionProofSubmittedAt: null,
        completionProofNotes: null,
        completionProofData: null,
        completionProofStatus: 'NONE',
        completionProofReviewedById: null,
        completionProofReviewedAt: null,
        completionProofReviewComment: null,
        locationVerificationStatus: 'NONE',
        checklistAutoCompleted: false,
        isRecurrenceOccurrence: true,
        recurrenceSeriesId: seriesRootId,
        recurrenceOccurrenceIndex: nextIndex,
        recurrenceRule: null,
        assignments: validAssigneeIds.map((uid) => ({
          id: this.devStore!.nextId('assign'),
          workspaceId: source.workspaceId,
          userId: uid,
          assignedBy: userId,
          user: wsMembers.find((w) => w.userId === uid)?.user || { id: uid, displayName: 'Member' },
        })),
        primaryAssigneeId:
          source.primaryAssigneeId && validAssigneeIds.includes(source.primaryAssigneeId)
            ? source.primaryAssigneeId
            : validAssigneeIds[0] || null,
        checklists: [],
        subtasks: [],
        predecessors: [],
        successors: [],
        attachments: [],
        proofSubmissions: [],
        locationVerifications: [],
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      this.devStore.tasks.set(nextId, nextDevTask);

      if (watcherIds.length > 0 && this.relationsService) {
        await this.relationsService.setWatchers(userId, nextId, watcherIds);
      }
      if (labelIds.length > 0 && this.labelsService) {
        await this.labelsService.setTaskLabels(userId, nextId, labelIds);
      }
      if (source.customValues?.length && this.customFieldsService) {
        for (const cv of source.customValues) {
          await this.customFieldsService.setTaskFieldValue(userId, nextId, cv.customFieldId, { value: cv.value });
        }
      }
      if (this.checklistsService) {
        await this.checklistsService.cloneChecklistsResetForOccurrence(sourceTaskId, nextId);
      }

      occs.push({
        id: this.devStore.nextId('tocc'),
        workspaceId: source.workspaceId,
        recurrenceRuleId: rule.id,
        taskId: nextId,
        occurrenceIndex: nextIndex,
        scheduledFor: nextDue,
        createdAt: now,
      });
      this.devStore.taskOccurrences.set(rule.id, occs);

      rule.occurrenceCount = nextIndex;
      rule.lastOccurrenceAt = now;
      rule.nextOccurrenceAt = followingDue;
      rule.status = isExhaustedAfterThis ? 'COMPLETED' : 'ACTIVE';
      rule.updatedAt = now;

      if (this.taskRemindersService && !nextDevTask.remindersDisabled) {
        await this.taskRemindersService.rescheduleForTask(nextId).catch(() => null);
      }

      this.recordDevActivity(source.workspaceId, nextId, userId, 'task.created', {
        newValue: nextDevTask.title,
        metadata: { recurrenceOccurrenceIndex: nextIndex, seriesRootId },
      });

      return this.hydrateDevTask(nextDevTask);
    }

    const initialSource = await this.prisma.task.findUnique({
      where: { id: sourceTaskId },
      include: {
        status: true,
        assignments: { select: { userId: true } },
        departments: { select: { departmentId: true } },
        watchers: { select: { userId: true } },
        labels: { select: { labelId: true } },
        customValues: { select: { customFieldId: true, value: true } },
        recurrenceRule: true,
      },
    });
    if (!initialSource || initialSource.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Source task not found.' });
    }
    if (!options?.skipPermissionCheck) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, {
        workspaceId: initialSource.workspaceId,
      });
    }

    const seriesRootId = initialSource.recurrenceSeriesId || sourceTaskId;
    const rawAssigneeIds = (initialSource.assignments || []).map((a: any) => a.userId).filter(Boolean);
    const validAssigneeIds = await this.validateActiveInternalAssignees(
      initialSource.workspaceId,
      rawAssigneeIds,
    ).catch(() => [] as string[]);

    await this.taskStatusesService.ensureDefaultStatuses(initialSource.workspaceId);

    const runGeneration = async (tx: any): Promise<{ task: any; created: boolean }> => {
      if (typeof tx.$queryRaw === 'function') {
        const lockQuery = options?.ruleId
          ? options.skipLocked
            ? tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "recurrence_rules" WHERE "id" = ${options.ruleId} FOR UPDATE SKIP LOCKED`
            : tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "recurrence_rules" WHERE "id" = ${options.ruleId} FOR UPDATE`
          : options?.skipLocked
            ? tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "recurrence_rules" WHERE "source_task_id" = ${seriesRootId} OR "source_task_id" = ${sourceTaskId} FOR UPDATE SKIP LOCKED`
            : tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "recurrence_rules" WHERE "source_task_id" = ${seriesRootId} OR "source_task_id" = ${sourceTaskId} FOR UPDATE`;
        const locked = await lockQuery;
        if (options?.skipLocked && (!locked || locked.length === 0)) {
          return { task: null, created: false };
        }
      }

      const source = await tx.task.findUnique({
        where: { id: sourceTaskId },
        include: {
          status: true,
          assignments: { select: { userId: true } },
          departments: { select: { departmentId: true } },
          watchers: { select: { userId: true } },
          labels: { select: { labelId: true } },
          customValues: { select: { customFieldId: true, value: true } },
          recurrenceRule: true,
        },
      });
      if (!source || source.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Source task not found.' });
      }

      let rule: any = source.recurrenceRule;
      if (!rule && typeof tx.recurrenceRule?.findUnique === 'function') {
        rule =
          (options?.ruleId
            ? await tx.recurrenceRule.findUnique({ where: { id: options.ruleId } })
            : null) ||
          (await tx.recurrenceRule.findUnique({ where: { sourceTaskId } })) ||
          (await tx.recurrenceRule.findUnique({ where: { sourceTaskId: seriesRootId } }));
      }
      if (!rule || rule.status !== 'ACTIVE') {
        return { task: null, created: false };
      }

      if (
        options?.dueBefore &&
        rule.behavior === 'SCHEDULE_BASED' &&
        (!rule.nextOccurrenceAt || new Date(rule.nextOccurrenceAt).getTime() > options.dueBefore.getTime())
      ) {
        return { task: null, created: false };
      }

      const nextIndex = (rule.occurrenceCount ?? source.recurrenceOccurrenceIndex ?? 0) + 1;
      if (
        (rule.endMode === 'COUNT' && rule.maxOccurrences && nextIndex > rule.maxOccurrences) ||
        (rule.seriesCutoffIndex && nextIndex > rule.seriesCutoffIndex)
      ) {
        await tx.recurrenceRule.update({
          where: { id: rule.id },
          data: { status: 'COMPLETED' },
        });
        return { task: null, created: false };
      }

      const zone = rule.timezone || source.dueTimezone || 'UTC';
      const completedAt = new Date(source.completedAt || Date.now());
      const anchorDate =
        rule.behavior === 'COMPLETION_BASED'
          ? source.dueDate
            ? this.deadlines.at(
                this.deadlines.dayOf(completedAt, zone),
                this.deadlines.clock(new Date(source.dueDate), zone),
                zone,
              )
            : completedAt
          : source.dueDate
            ? new Date(source.dueDate)
            : rule.nextOccurrenceAt
              ? new Date(rule.nextOccurrenceAt)
              : rule.startsAt
                ? new Date(rule.startsAt)
                : new Date();

      let nextDue =
        computeNextOccurrenceDate(anchorDate, rule) ||
        this.computeNextRecurrenceAt({ ...rule, startsAt: anchorDate });

      if (rule.skipMissedOccurrences && rule.behavior !== 'COMPLETION_BASED') {
        let guard = 0;
        const nowBoundary = Date.now() - 60_000;
        while (nextDue.getTime() < nowBoundary && guard < 120) {
          guard++;
          const stepped = computeNextOccurrenceDate(nextDue, rule);
          if (!stepped || stepped.getTime() <= nextDue.getTime()) break;
          if (rule.endsAt && stepped.getTime() > new Date(rule.endsAt).getTime()) {
            nextDue = stepped;
            break;
          }
          nextDue = stepped;
        }
      }

      let defaultApplied = false;
      if (source.defaultDueTimeApplied && source.dueDate && !source.isAllDay) {
        const next = await this.deadlines.defaultTime(source.workspaceId, source.createdBy || null, {
          projectId: source.projectId,
          departmentId: source.departmentId,
        });
        nextDue = this.deadlines.at(this.deadlines.dayOf(nextDue, zone), next.time, zone);
        defaultApplied = true;
      }

      if (
        (rule.endMode === 'UNTIL_DATE' && rule.endsAt && nextDue.getTime() > new Date(rule.endsAt).getTime()) ||
        (rule.seriesCutoffDate && nextDue.getTime() > new Date(rule.seriesCutoffDate).getTime())
      ) {
        await tx.recurrenceRule.update({
          where: { id: rule.id },
          data: { status: 'COMPLETED' },
        });
        return { task: null, created: false };
      }

      if (typeof tx.taskOccurrence?.findFirst === 'function') {
        const dup = await tx.taskOccurrence.findFirst({
          where: {
            recurrenceRuleId: rule.id,
            OR: [
              { occurrenceIndex: nextIndex },
              {
                scheduledFor: {
                  gte: new Date(nextDue.getTime() - 60_000),
                  lte: new Date(nextDue.getTime() + 60_000),
                },
              },
            ],
          },
        });
        if (dup?.taskId) {
          const existingTask = await tx.task.findUnique({
            where: { id: dup.taskId },
            include: { status: true },
          });
          if (existingTask && !existingTask.deletedAt) {
            return { task: existingTask, created: false };
          }
        }
      }

      const rawDeptIds = Array.from(
        new Set([
          ...(source.departmentId ? [source.departmentId] : []),
          ...((source.departments || []).map((d: any) => d.departmentId).filter(Boolean)),
        ]),
      );
      const watcherIds = (source.watchers || []).map((w: any) => w.userId).filter(Boolean);
      const labelIds = (source.labels || []).map((l: any) => l.labelId || l.label?.id).filter(Boolean);
      const followingDue = computeNextOccurrenceDate(nextDue, rule) || null;
      const isExhaustedAfterThis = Boolean(
        (rule.endMode === 'COUNT' && rule.maxOccurrences && nextIndex >= rule.maxOccurrences) ||
        (rule.seriesCutoffIndex && nextIndex >= rule.seriesCutoffIndex) ||
        (rule.endMode === 'UNTIL_DATE' && rule.endsAt && followingDue && followingDue.getTime() > new Date(rule.endsAt).getTime()),
      );

      const claimedFromCount: number = rule.occurrenceCount ?? 0;
      const adv = await tx.recurrenceRule.updateMany({
        where: { id: rule.id, status: 'ACTIVE', occurrenceCount: claimedFromCount },
        data: {
          occurrenceCount: nextIndex,
          lastOccurrenceAt: new Date(),
          nextOccurrenceAt: followingDue,
          status: isExhaustedAfterThis ? 'COMPLETED' : 'ACTIVE',
        },
      });
      if (!adv || adv.count === 0) {
        const winner = await tx.taskOccurrence
          ?.findFirst?.({ where: { recurrenceRuleId: rule.id, occurrenceIndex: nextIndex } })
          .catch(() => null);
        if (winner?.taskId) {
          const existing = await tx.task.findUnique({ where: { id: winner.taskId }, include: { status: true } });
          if (existing && !existing.deletedAt) return { task: existing, created: false };
        }
        return { task: null, created: false };
      }

      const openStatus = await tx.taskStatus.findFirst({
        where: { workspaceId: source.workspaceId, category: 'NOT_STARTED' },
        orderBy: { sortOrder: 'asc' },
      });
      const { taskNumber, taskKey } = await this.generateTaskKey(source.workspaceId, source.projectId, tx);

      const durationMs =
        source.startDate && source.dueDate
          ? new Date(source.dueDate).getTime() - new Date(source.startDate).getTime()
          : null;
      const nextStart = durationMs !== null ? new Date(nextDue.getTime() - durationMs) : null;

      const nextTask = await tx.task.create({
        data: {
          workspaceId: source.workspaceId,
          projectId: source.projectId,
          taskListId: source.taskListId,
          taskGroupId: source.taskGroupId,
          milestoneId: source.milestoneId,
          departmentId: source.departmentId,
          taskNumber,
          taskKey,
          title: source.title,
          description: source.description,
          descriptionFormat: source.descriptionFormat || 'MARKDOWN',
          instructions: source.instructions ?? null,
          links: source.links ?? null,
          statusId: openStatus?.id || source.statusId,
          priority: source.priority,
          taskType: source.taskType,
          category: source.category,
          createdBy: userId || source.createdBy,
          ownerId: source.ownerId,
          assignmentMode: source.assignmentMode || 'COLLABORATIVE',
          primaryAssigneeId:
            source.primaryAssigneeId && validAssigneeIds.includes(source.primaryAssigneeId)
              ? source.primaryAssigneeId
              : validAssigneeIds[0] || null,
          startDate: nextStart,
          dueDate: nextDue,
          originalDueDate: source.untilDone ? nextDue : null,
          carriedForwardCount: 0,
          untilDone: Boolean(source.untilDone),
          dueTimezone: rule.timezone || source.dueTimezone,
          defaultDueTimeApplied: defaultApplied,
          isAllDay: source.isAllDay,
          estimatedMinutes: source.estimatedMinutes,
          weight: source.weight ?? 1,
          progress: 0,
          progressStrategy: source.progressStrategy,
          visibility: source.visibility || 'INTERNAL_ONLY',
          visibleClientIds: source.visibleClientIds ?? null,
          isRecurrenceOccurrence: true,
          recurrenceSeriesId: seriesRootId,
          recurrenceOccurrenceIndex: nextIndex,
          requiresApproval: source.requiresApproval,
          approvalWorkflowId: source.approvalWorkflowId,
          approvalStatus: 'NONE',
          requiresClientApproval: source.requiresClientApproval,
          clientApprovalStatus: 'NOT_REQUESTED',
          requiresCompletionProof: source.requiresCompletionProof,
          completionProofType: source.completionProofType,
          completionProofMode: source.completionProofMode || 'ANY_ONE',
          completionProofTypes:
            typeof source.completionProofTypes === 'string'
              ? source.completionProofTypes
              : Array.isArray(source.completionProofTypes)
                ? JSON.stringify(source.completionProofTypes)
                : null,
          completionProofMinAttachments: source.completionProofMinAttachments ?? 1,
          completionEvidenceRules: copyEvidenceRules(source.completionEvidenceRules),
          completionProofPrompt: source.completionProofPrompt,
          completionProofStatus: 'NONE',
          requiresLocationVerification: Boolean(source.requiresLocationVerification),
          locationVerificationConfig:
            typeof source.locationVerificationConfig === 'string'
              ? source.locationVerificationConfig
              : this.serializeJsonOrNull(source.locationVerificationConfig),
          locationVerificationStatus: 'NONE',
          customReminderConfig: source.customReminderConfig,
          remindersDisabled: source.remindersDisabled,
          version: 1,
        },
        include: { status: true },
      });

      if (validAssigneeIds.length > 0) {
        await tx.taskAssignment.createMany({
          data: validAssigneeIds.map((uid: string) => ({
            workspaceId: source.workspaceId,
            taskId: nextTask.id,
            userId: uid,
            assignedBy: userId || source.createdBy,
          })),
          skipDuplicates: true,
        });
      }

      if (rawDeptIds.length > 0 && typeof tx.taskDepartment?.createMany === 'function') {
        await tx.taskDepartment.createMany({
          data: rawDeptIds.map((departmentId: string) => ({
            workspaceId: source.workspaceId,
            taskId: nextTask.id,
            departmentId,
            assignedBy: userId || source.createdBy,
          })),
          skipDuplicates: true,
        });
      }

      if (watcherIds.length > 0 && typeof tx.taskWatcher?.createMany === 'function') {
        await tx.taskWatcher.createMany({
          data: watcherIds.map((uid: string) => ({
            workspaceId: source.workspaceId,
            taskId: nextTask.id,
            userId: uid,
          })),
          skipDuplicates: true,
        });
      }

      if (labelIds.length > 0 && typeof tx.taskLabel?.createMany === 'function') {
        await tx.taskLabel.createMany({
          data: labelIds.map((labelId: string) => ({
            taskId: nextTask.id,
            labelId,
          })),
          skipDuplicates: true,
        });
      }

      if (source.customValues?.length > 0 && this.customFieldsService) {
        await this.customFieldsService.copyValues(
          tx,
          source.workspaceId,
          source.id,
          nextTask.id,
          { projectId: source.projectId, departmentIds: rawDeptIds as string[], taskType: source.taskType },
          null,
        );
      }

      if (this.checklistsService) {
        await this.checklistsService.cloneChecklistsResetForOccurrence(sourceTaskId, nextTask.id, tx);
      }

      if (typeof tx.taskOccurrence?.create === 'function') {
        await tx.taskOccurrence.create({
          data: {
            workspaceId: source.workspaceId,
            recurrenceRuleId: rule.id,
            taskId: nextTask.id,
            occurrenceIndex: nextIndex,
            scheduledFor: nextDue,
          },
        });
      }

      if (typeof tx.taskActivity?.create === 'function') {
        await tx.taskActivity.create({
          data: {
            workspaceId: source.workspaceId,
            taskId: nextTask.id,
            actorId: userId || source.createdBy,
            activityType: 'task.created',
            newValue: nextTask.title,
            metadata: JSON.stringify({ recurrenceOccurrenceIndex: nextIndex, seriesRootId }),
          },
        });
      }

      await this.emitTaskEvent(
        'task.created',
        source.workspaceId,
        userId || source.createdBy,
        nextTask.id,
        1,
        {
          taskKey: nextTask.taskKey,
          taskTitle: nextTask.title,
          projectId: nextTask.projectId || null,
          recurrenceOccurrenceIndex: nextIndex,
          seriesRootId,
        },
        tx,
      );

      return { task: nextTask, created: true };
    };

    const res =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((tx) => runGeneration(tx), { timeout: 20_000 })
        : await runGeneration(this.prisma);

    if (res.created && res.task) {
      if (this.taskRemindersService && !res.task.remindersDisabled) {
        await this.taskRemindersService.rescheduleForTask(res.task.id).catch(() => null);
      }
      await this.outboxService?.processPendingEvents?.().catch(() => null);
    }

    return res.task;
  }

  /**
   * Archives a task.
   */
  async archiveTask(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_ARCHIVE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      devTask.isArchived = true;
      devTask.archivedAt = new Date();
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.archived');
      await this.taskRemindersService?.cancelTaskReminders(taskId, 'Task archived').catch(() => null);
      await this.emitTaskEvent('task.updated', devTask.workspaceId, userId, taskId, devTask.version, {
        changedFields: ['isArchived'],
      });
      return this.getTask(userId, taskId);
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_ARCHIVE },
    );
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: { isArchived: true, archivedAt: new Date(), version: { increment: 1 } },
    });
    await this.taskRemindersService?.cancelTaskReminders(taskId, 'Task archived').catch(() => null);
    if (task.projectId) await this.projectProgress?.recalculateProjectProgress(task.projectId);
    await this.emitTaskEvent('task.updated', task.workspaceId, userId, taskId, updated.version, {
      changedFields: ['isArchived'],
    });
    return updated;
  }

  /**
   * Restores an archived task.
   */
  async restoreTask(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_RESTORE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      devTask.isArchived = false;
      devTask.archivedAt = null;
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.restored');
      await this.emitTaskEvent('task.updated', devTask.workspaceId, userId, taskId, devTask.version, {
        changedFields: ['isArchived'],
      });
      return this.getTask(userId, taskId);
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_RESTORE },
    );
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: { isArchived: false, archivedAt: null, version: { increment: 1 } },
    });
    if (task.projectId) await this.projectProgress?.recalculateProjectProgress(task.projectId);
    await this.emitTaskEvent('task.updated', task.workspaceId, userId, taskId, updated.version, {
      changedFields: ['isArchived'],
    });
    return updated;
  }

  /**
   * Soft-deletes a task (moves to trash).
   */
  async moveToTrash(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_DELETE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      devTask.deletedAt = new Date();
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      await this.taskRemindersService?.cancelTaskReminders(taskId, 'Task moved to trash').catch(() => null);
      await this.emitTaskEvent('task.deleted', devTask.workspaceId, userId, taskId, devTask.version, {
        taskKey: devTask.taskKey,
      });
      return { id: devTask.id, deletedAt: devTask.deletedAt };
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_DELETE },
    );
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    await this.taskRemindersService?.cancelTaskReminders(taskId, 'Task moved to trash').catch(() => null);
    if (task.projectId) await this.projectProgress?.recalculateProjectProgress(task.projectId);
    await this.emitTaskEvent('task.deleted', task.workspaceId, userId, taskId, updated.version, {
      taskKey: task.taskKey,
    });
    return updated;
  }

  /**
   * Restores a task from trash.
   */
  async restoreFromTrash(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.TASK_RESTORE, allowDeleted: true },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      devTask.deletedAt = null;
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.restored_from_trash');
      await this.emitTaskEvent('task.updated', devTask.workspaceId, userId, taskId, devTask.version, {
        changedFields: ['deletedAt'],
      });
      return this.getTask(userId, taskId);
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });

    if (!task) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_RESTORE, allowDeleted: true },
    );
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: { deletedAt: null, version: { increment: 1 } },
    });
    if (task.projectId) await this.projectProgress?.recalculateProjectProgress(task.projectId);
    await this.emitTaskEvent('task.updated', task.workspaceId, userId, taskId, updated.version, {
      changedFields: ['deletedAt'],
    });
    return updated;
  }

  /** Archived or deleted tasks, limited to the projects and work the reader may see. */
  async listRemovedTasks(userId: string, workspaceId: string, kind: 'archived' | 'trash') {
    await this.authz.assertPermission(
      userId,
      kind === 'trash' ? PermissionKey.TRASH_VIEW : PermissionKey.ARCHIVE_VIEW,
      { workspaceId },
    );
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    const ctx = await resolveTaskReadContext(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      workspaceId,
    );
    if (ctx.readScope === PermissionScope.NO_ACCESS) return [];

    if (this.devStore?.isDevModeActive() && this.devStore.workspaces.has(workspaceId)) {
      return Array.from(this.devStore.tasks.values())
        .filter((t) =>
          t.workspaceId === workspaceId &&
          (kind === 'trash' ? Boolean(t.deletedAt) : !t.deletedAt && Boolean(t.isArchived)),
        )
        .map((t) => this.hydrateDevTask(t))
        .filter((t) =>
          isTaskEligibleForReadScope({
            task: t,
            userId,
            readScope: ctx.readScope,
            myDeptSet: ctx.myDeptSet,
            teamReportUserSet: ctx.teamReportUserSet,
            accessibleProjectSet: ctx.accessibleProjectSet,
            inheritedHiddenTaskSet: ctx.inheritedHiddenTaskSet,
            allowDeleted: kind === 'trash',
          }),
        );
    }

    const and: Prisma.TaskWhereInput[] = [readableTaskWhere(ctx, userId)];
    const rows = await this.prisma.task.findMany({
      where: {
        workspaceId,
        ...(kind === 'trash' ? { deletedAt: { not: null } } : { deletedAt: null, isArchived: true }),
        AND: and,
      },
      include: {
        status: true,
        project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
        departments: { select: { departmentId: true } },
        watchers: { select: { userId: true } },
        parentTask: {
          select: {
            id: true,
            projectId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        },
        assignments: {
          include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
    return rows
      .filter((t) =>
        isTaskEligibleForReadScope({
          task: t,
          userId,
          readScope: ctx.readScope,
          myDeptSet: ctx.myDeptSet,
          teamReportUserSet: ctx.teamReportUserSet,
          accessibleProjectSet: ctx.accessibleProjectSet,
          inheritedHiddenTaskSet: ctx.inheritedHiddenTaskSet,
          allowDeleted: kind === 'trash',
        }),
      )
      .slice(0, 200);
  }

  /**
   * Lists activity timeline for task.
   */
  async getTaskActivity(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
      );
      return this.devStore.taskActivities.get(taskId) || [];
    }

    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        select: {
          id: true,
          taskKey: true,
          title: true,
          workspaceId: true,
          projectId: true,
          parentTaskId: true,
          createdBy: true,
          ownerId: true,
          departmentId: true,
          deletedAt: true,
          assignments: { select: { userId: true } },
          watchers: { select: { userId: true } },
          departments: { select: { departmentId: true } },
          parentTask: {
            select: {
              id: true,
              projectId: true,
              createdBy: true,
              ownerId: true,
              departmentId: true,
              assignments: { select: { userId: true } },
              watchers: { select: { userId: true } },
              departments: { select: { departmentId: true } },
            },
          },
        },
      });

      if (!task || task.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }

      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        task,
      );

      const rows = await this.prisma.taskActivity.findMany({
        where: { taskId },
        include: {
          actor: { select: { id: true, displayName: true, phoneNumber: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
      return await maskFieldActivity(this.prisma, userId, task.workspaceId, rows);
    } catch (err: any) {
      if (err instanceof NotFoundException || err instanceof ForbiddenException) throw err;
      if (this.devStore?.isDatabaseConnectionError(err) && this.devStore?.isDevModeActive()) {
        return this.devStore.taskActivities.get(taskId) || [];
      }
      throw err;
    }
  }

  private async resolveUserDepartmentIds(userId: string, workspaceId: string): Promise<string[]> {
    return resolveActorDepartmentIds({ prisma: this.prisma, devStore: this.devStore }, userId, workspaceId);
  }

  private getTaskDepartmentIdSet(t: any): Set<string> {
    const ids = new Set<string>();
    if (t.departmentId) ids.add(t.departmentId);
    for (const d of t.departments || []) {
      if (d.departmentId) ids.add(d.departmentId);
      else if (d.department?.id) ids.add(d.department.id);
    }
    return ids;
  }

  private isTaskOverdue(t: any, nowMs: number): boolean {
    if (!t.dueDate || t.isArchived) return false;
    const cat = t.status?.category;
    if (cat === 'DONE' || cat === 'CANCELLED') return false;
    return new Date(t.dueDate).getTime() < nowMs;
  }

  private isTaskAwaitingApproval(t: any): boolean {
    if (['PENDING', 'IN_REVIEW', 'SUBMITTED'].includes(t.approvalStatus || '')) return true;
    if (t.clientApprovalStatus === 'AWAITING_CLIENT_APPROVAL') return true;
    for (const cl of t.checklists || []) {
      for (const it of cl.items || []) {
        if (!it.isArchived && it.approvalRequired && ['SUBMITTED_FOR_REVIEW', 'PENDING'].includes(it.approvalStatus || '')) {
          if (it.isCompleted || it.approvalStatus === 'SUBMITTED_FOR_REVIEW') return true;
        }
      }
    }
    return false;
  }

  private isTaskBlocked(t: any): boolean {
    const statusName = (t.status?.name || t.status?.key || '').toLowerCase();
    if (statusName.includes('block')) return true;
    return (t.predecessors || []).some((p: any) => {
      const cat = p.predecessor?.status?.category;
      return cat && cat !== 'DONE' && cat !== 'CANCELLED';
    });
  }

  private isTaskOnHold(t: any): boolean {
    const statusName = (t.status?.name || t.status?.key || '').toLowerCase();
    return statusName.includes('hold') || statusName.includes('pause') || statusName.includes('wait');
  }

  private isTaskRepeating(t: any): boolean {
    return Boolean(t.recurrenceRule || t.isRecurrenceOccurrence || t.recurrenceSeriesId);
  }

  private getTaskChecklistState(t: any): 'NONE' | 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' {
    const items = (t.checklists || []).flatMap((cl: any) => (cl.items || []).filter((i: any) => !i.isArchived));
    if (items.length === 0) return 'NONE';
    const doneCount = items.filter((i: any) => i.isCompleted).length;
    if (doneCount === 0) return 'NOT_STARTED';
    if (doneCount >= items.length) return 'COMPLETED';
    return 'IN_PROGRESS';
  }

  private matchesScopeCondition(
    t: any,
    scope: 'ALL' | 'MINE' | 'DEPT',
    mineMode: string | undefined,
    userId: string,
    myDeptIds: Set<string>,
    explicitDeptFilter: boolean,
  ): boolean {
    if (scope === 'ALL') return true;
    if (scope === 'MINE') {
      const isAssigned = (t.assignments || []).some((a: any) => a.userId === userId) || t.primaryAssigneeId === userId;
      const isAssignedByMe =
        (t.assignedById === userId || t.createdBy === userId) && (t.assignments || []).length > 0;
      const isCreatedByMe = t.createdBy === userId;
      const isFollowing = (t.watchers || []).some((w: any) => w.userId === userId);
      const isOwner = t.ownerId === userId;
      switch (mineMode) {
        case 'MY_WORK':
          // The MY_WORK dashboard's definition, so its cards open matching lists (P2-2)
          return isMyWorkTask(t, userId);
        case 'ASSIGNED_TO_ME':
          return isAssigned;
        case 'ASSIGNED_BY_ME':
          return isAssignedByMe;
        case 'CREATED_BY_ME':
          return isCreatedByMe;
        case 'FOLLOWING':
          return isFollowing;
        default:
          return isAssigned || isOwner || isCreatedByMe || isFollowing;
      }
    }
    if (scope === 'DEPT') {
      const deptSet = this.getTaskDepartmentIdSet(t);
      if (deptSet.size === 0) return false;
      if (explicitDeptFilter || myDeptIds.size === 0) return true;
      return Array.from(deptSet).some((d) => myDeptIds.has(d));
    }
    return true;
  }

  private matchesStatusFilterChip(t: any, statusFilter: string | undefined, nowMs: number): boolean {
    if (!statusFilter || statusFilter === 'ALL') return !t.isArchived;
    if (statusFilter === 'ARCHIVED') return Boolean(t.isArchived);
    if (t.isArchived) return false;
    const cat = t.status?.category;
    switch (statusFilter) {
      case 'PENDING':
        return cat === 'NOT_STARTED';
      case 'IN_PROGRESS':
        return cat === 'ACTIVE';
      case 'COMPLETED':
        return cat === 'DONE';
      case 'OVERDUE':
        return this.isTaskOverdue(t, nowMs);
      case 'AWAITING_APPROVAL':
        return this.isTaskAwaitingApproval(t);
      case 'REPEATING':
        return this.isTaskRepeating(t);
      case 'BLOCKED':
        return this.isTaskBlocked(t);
      case 'ON_HOLD':
        return this.isTaskOnHold(t);
      case 'CHANGES_REQUESTED':
        return t.approvalStatus === 'CHANGES_REQUESTED' || t.clientApprovalStatus === 'CHANGES_REQUESTED';
      case 'CANCELLED':
        return cat === 'CANCELLED';
      default:
        return true;
    }
  }

  private applyFacetFiltersSortCountsAndPaginate(
    rawTasks: any[],
    userId: string,
    myDeptIds: string[],
    workspaceTz: string,
    workspaceType: string | undefined,
    readScope: PermissionScope,
    accessibleProjectIds: Set<string> | null,
    dto: TaskQueryDto,
    fields: Map<string, FieldShape & { look: DisplayLookups }> = new Map(),
    teamReportUserSet: Set<string> = new Set(),
    inheritedHiddenTaskSet: Set<string> = new Set(),
  ) {
    const now = new Date();
    const nowMs = now.getTime();
    const myDeptSet = new Set(myDeptIds);
    const { startUtc, endUtc } = getTimezoneDayBoundsUtc(now, workspaceTz || 'UTC');

    // 1. Enforce RBAC Scope & Project Isolation consistently across Prisma & DevFallbackStore
    let authorized = rawTasks.filter((t) =>
      isTaskEligibleForReadScope({
        task: t,
        userId,
        readScope,
        myDeptSet,
        teamReportUserSet,
        accessibleProjectSet: accessibleProjectIds,
        inheritedHiddenTaskSet,
      }),
    );

    // Subtasks hidden by default unless explicitly requested
    if (!dto.includeSubtasks) {
      authorized = authorized.filter((t) => !t.parentTaskId);
    }

    // 2. Apply non-scope, non-statusFilter base attribute & search filters (so facet counts reflect active filters!)
    const assigneeIdFilter = new Set([...(dto.assigneeId ? [dto.assigneeId] : []), ...(dto.assigneeIds || [])]);
    const assignedByFilter = new Set(dto.assignedByIds || []);
    const deptFilter = new Set([...(dto.departmentId ? [dto.departmentId] : []), ...(dto.departmentIds || [])]);
    const projFilter = new Set([...(dto.projectId ? [dto.projectId] : []), ...(dto.projectIds || [])]);
    const labelFilter = new Set(dto.labelIds || []);

    const baseFiltered = authorized.filter((t) => {
      if (dto.taskListId && t.taskListId !== dto.taskListId) return false;
      if (dto.taskGroupId && t.taskGroupId !== dto.taskGroupId) return false;
      if (dto.milestoneId && t.milestoneId !== dto.milestoneId) return false;
      if (projFilter.size > 0 && (!t.projectId || !projFilter.has(t.projectId))) return false;
      if (dto.statusIds?.length && !dto.statusIds.includes(t.statusId)) return false;
      if (dto.statusCategory && t.status?.category !== dto.statusCategory) return false;
      if (dto.priorities?.length && !dto.priorities.includes(t.priority)) return false;
      if (dto.taskTypes?.length && !dto.taskTypes.includes(t.taskType)) return false;
      if (dto.ownerId && t.ownerId !== dto.ownerId) return false;

      if (assigneeIdFilter.size > 0) {
        const matchesAssignee = (t.assignments || []).some((a: any) => assigneeIdFilter.has(a.userId));
        if (!matchesAssignee) return false;
      }
      if (assignedByFilter.size > 0) {
        const assigner = t.assignedById || t.createdBy;
        if (!assigner || !assignedByFilter.has(assigner)) return false;
      }
      if (deptFilter.size > 0) {
        const dSet = this.getTaskDepartmentIdSet(t);
        if (!Array.from(dSet).some((d) => deptFilter.has(d))) return false;
      }
      if (labelFilter.size > 0) {
        const taskLabels = (t.labels || []).map((l: any) => l.labelId || l.label?.id).filter(Boolean);
        if (!taskLabels.some((lid: string) => labelFilter.has(lid))) return false;
      }
      if (dto.untilDone !== undefined && Boolean(t.untilDone) !== dto.untilDone) return false;
      if (dto.approvalStatuses?.length && !dto.approvalStatuses.includes(t.approvalStatus || 'NONE')) return false;
      if (dto.checklistProgress && this.getTaskChecklistState(t) !== dto.checklistProgress) return false;
      if (dto.isRecurring !== undefined && this.isTaskRepeating(t) !== dto.isRecurring) return false;
      if (dto.requiresCompletionProof !== undefined && Boolean(t.requiresCompletionProof) !== dto.requiresCompletionProof) {
        return false;
      }
      if (dto.proofStatus && dto.proofStatus !== 'ANY') {
        if (dto.proofStatus === 'REQUIRED' && !t.requiresCompletionProof) return false;
        if (dto.proofStatus === 'SUBMITTED' && !t.completionProofSubmittedAt) return false;
        if (dto.proofStatus === 'MISSING' && (!t.requiresCompletionProof || t.completionProofSubmittedAt)) return false;
      }
      if (
        dto.requiresLocationVerification !== undefined &&
        Boolean(t.requiresLocationVerification) !== dto.requiresLocationVerification
      ) {
        return false;
      }

      if (dto.dueBefore || dto.dueAfter) {
        const isOpenUntilDone = Boolean(
          dto.includeUntilDoneCarryForward && t.untilDone && t.status?.category !== 'DONE' && t.status?.category !== 'CANCELLED',
        );
        if (!t.dueDate) {
          if (!isOpenUntilDone) return false;
        } else {
          const dMs = new Date(t.dueDate).getTime();
          if (dto.dueBefore && dMs > new Date(dto.dueBefore).getTime() && !isOpenUntilDone) return false;
          if (dto.dueAfter && dMs < new Date(dto.dueAfter).getTime() && !isOpenUntilDone) return false;
        }
      }
      if (dto.startAfter && (!t.startDate || new Date(t.startDate).getTime() < new Date(dto.startAfter).getTime())) return false;
      if (dto.startBefore && (!t.startDate || new Date(t.startDate).getTime() > new Date(dto.startBefore).getTime())) return false;
      if (dto.createdAfter && new Date(t.createdAt).getTime() < new Date(dto.createdAfter).getTime()) return false;
      if (dto.createdBefore && new Date(t.createdAt).getTime() > new Date(dto.createdBefore).getTime()) return false;
      if (dto.completedAfter && (!t.completedAt || new Date(t.completedAt).getTime() < new Date(dto.completedAfter).getTime())) return false;
      if (dto.completedBefore && (!t.completedAt || new Date(t.completedAt).getTime() > new Date(dto.completedBefore).getTime())) return false;

      if (dto.presetKey) {
        const key = dto.presetKey.toUpperCase();
        const cat = t.status?.category;
        const isClosed = cat === 'DONE' || cat === 'CANCELLED';
        if (key === 'DUE_TODAY') {
          if (isClosed || t.isArchived) return false;
          const dMs = t.dueDate ? new Date(t.dueDate).getTime() : 0;
          const isDueTodayWindow = Boolean(t.dueDate && dMs >= startUtc.getTime() && dMs <= endUtc.getTime());
          const isCarriedUntilDone = Boolean(
            t.untilDone && (!t.dueDate || dMs <= endUtc.getTime()),
          );
          if (!isDueTodayWindow && !isCarriedUntilDone) return false;
        } else if (key === 'OVERDUE') {
          if (!this.isTaskOverdue(t, nowMs)) return false;
        } else if (key === 'MY_OPEN') {
          const mine = (t.assignments || []).some((a: any) => a.userId === userId) || t.ownerId === userId;
          if (!mine || isClosed) return false;
        } else if (key === 'PENDING_WORK') {
          if (isClosed) return false;
        } else if (key === 'URGENT_OPEN') {
          if (isClosed || !['URGENT', 'HIGH'].includes(t.priority)) return false;
        } else if (key === 'UNASSIGNED_TASKS') {
          if (isClosed || (t.assignments || []).length > 0 || t.departmentId) return false;
        } else if (key === 'COMPLETED_TODAY') {
          const cMs = t.completedAt ? new Date(t.completedAt).getTime() : 0;
          if (cat !== 'DONE' || !t.completedAt || cMs < startUtc.getTime() || cMs > endUtc.getTime()) return false;
        } else if (key === 'AWAITING_APPROVAL') {
          if (!this.isTaskAwaitingApproval(t)) return false;
        } else if (key === 'CHANGES_REQUESTED') {
          if (t.approvalStatus !== 'CHANGES_REQUESTED' && t.clientApprovalStatus !== 'CHANGES_REQUESTED') return false;
        }
      }

      if (dto.customFieldFilters?.length) {
        const cfValues: any[] = t.customValues || [];
        for (const cf of dto.customFieldFilters) {
          const stored = cfValues.find((v) => v.customFieldId === cf.customFieldId);
          const shape: FieldShape & { look?: DisplayLookups } = fields.get(cf.customFieldId) || {
            name: '',
            fieldType: stored?.customField?.fieldType || 'TEXT',
            config: {},
            options: [],
          };
          if (!matchesFilter(shape, stored?.value, cf.operator, cf.value, shape.look)) return false;
        }
      }

      if (dto.search?.trim()) {
        const q = dto.search.trim().toLowerCase();
        const labelNames = (t.labels || []).map((l: any) => l.label?.name || l.name || '').join(' ').toLowerCase();
        const haystack = `${t.title || ''} ${t.taskKey || ''} ${t.description || ''} ${labelNames}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    // Archive gate on default non-archived queries (while still counting ARCHIVED cleanly in facet counts!)
    const activeScope: 'ALL' | 'MINE' | 'DEPT' =
      workspaceType === 'PERSONAL' && dto.scope === 'DEPT' ? 'ALL' : dto.scope || 'ALL';
    const explicitDept = deptFilter.size > 0;

    // 3. Compute Live Scope Counts (respecting statusFilter on non-archive items)
    const scopeCandidate = baseFiltered.filter((t) => this.matchesStatusFilterChip(t, dto.statusFilter, nowMs));
    const scopeCounts =
      dto.includeCounts !== false
        ? {
          ALL: scopeCandidate.filter((t) =>
            dto.isArchived !== undefined ? Boolean(t.isArchived) === dto.isArchived : true,
          ).length,
          MINE: scopeCandidate.filter((t) =>
            this.matchesScopeCondition(t, 'MINE', undefined, userId, myDeptSet, false),
          ).length,
          MY_WORK: scopeCandidate.filter((t) =>
            this.matchesScopeCondition(t, 'MINE', 'MY_WORK', userId, myDeptSet, false),
          ).length,
          ASSIGNED_TO_ME: scopeCandidate.filter((t) =>
            this.matchesScopeCondition(t, 'MINE', 'ASSIGNED_TO_ME', userId, myDeptSet, false),
          ).length,
          ASSIGNED_BY_ME: scopeCandidate.filter((t) =>
            this.matchesScopeCondition(t, 'MINE', 'ASSIGNED_BY_ME', userId, myDeptSet, false),
          ).length,
          CREATED_BY_ME: scopeCandidate.filter((t) =>
            this.matchesScopeCondition(t, 'MINE', 'CREATED_BY_ME', userId, myDeptSet, false),
          ).length,
          FOLLOWING: scopeCandidate.filter((t) =>
            this.matchesScopeCondition(t, 'MINE', 'FOLLOWING', userId, myDeptSet, false),
          ).length,
          DEPT:
            workspaceType === 'PERSONAL'
              ? 0
              : scopeCandidate.filter((t) =>
                this.matchesScopeCondition(t, 'DEPT', undefined, userId, myDeptSet, explicitDept),
              ).length,
        }
        : undefined;

    // 4. Filter by active scope tab
    const scopedTasks = baseFiltered.filter((t) =>
      this.matchesScopeCondition(t, activeScope, dto.mineMode, userId, myDeptSet, explicitDept),
    );

    // 5. Compute Live Horizontal Status Chip Counts within active scope!
    const statusFilterKeys = [
      'ALL',
      'PENDING',
      'IN_PROGRESS',
      'COMPLETED',
      'OVERDUE',
      'AWAITING_APPROVAL',
      'REPEATING',
      'BLOCKED',
      'ON_HOLD',
      'CHANGES_REQUESTED',
      'CANCELLED',
      'ARCHIVED',
    ] as const;

    const statusCounts =
      dto.includeCounts !== false
        ? statusFilterKeys.reduce((acc, key) => {
          acc[key] = scopedTasks.filter((t) => this.matchesStatusFilterChip(t, key, nowMs)).length;
          return acc;
        }, {} as Record<string, number>)
        : undefined;

    // 6. Apply active statusFilter & explicit isArchived flag
    let finalList = scopedTasks.filter((t) => {
      if (dto.statusFilter) return this.matchesStatusFilterChip(t, dto.statusFilter, nowMs);
      if (dto.isArchived !== undefined) return Boolean(t.isArchived) === dto.isArchived;
      return !t.isArchived;
    });

    // 7. Sort across all 8 canonical sorts + backward-compatible aliases
    const priorityRank: Record<string, number> = { URGENT: 4, HIGH: 3, MEDIUM: 2, LOW: 1, NONE: 0 };
    const sortBy =
      dto.sortBy?.startsWith('cf_') && !fields.has(dto.sortBy.slice(3)) ? 'NEWEST' : dto.sortBy || 'NEWEST';
    const sortDir = dto.sortDirection;
    const dirMult = sortDir === 'asc' ? 1 : -1;
    const sortField = sortBy.startsWith('cf_') ? fields.get(sortBy.slice(3)) : undefined;

    finalList = finalList.slice().sort((a, b) => {
      if (sortField) {
        const of = (t: any) => (t.customValues || []).find((v: any) => v.customFieldId === sortField.id)?.value;
        return (
          compareValues(sortField, of(a), of(b), dirMult, sortField.look) ||
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      }
      switch (sortBy) {
        case 'NEWEST':
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        case 'OLDEST':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'createdAt':
          return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dirMult;
        case 'DUE_DATE':
        case 'dueDate': {
          const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          if (da === db) return 0;
          if (a.dueDate && !b.dueDate) return -1;
          if (!a.dueDate && b.dueDate) return 1;
          return (sortBy === 'DUE_DATE' ? da - db : (da - db) * dirMult);
        }
        case 'PRIORITY':
        case 'priority': {
          const pa = priorityRank[a.priority] ?? 0;
          const pb = priorityRank[b.priority] ?? 0;
          if (pa !== pb) return sortBy === 'PRIORITY' ? pb - pa : (pa - pb) * dirMult;
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
        case 'RECENTLY_UPDATED':
        case 'updatedAt':
          return (
            sortBy === 'RECENTLY_UPDATED'
              ? new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
              : (new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()) * dirMult
          );
        case 'RECENTLY_COMPLETED':
        case 'completedAt': {
          const ca = a.completedAt ? new Date(a.completedAt).getTime() : 0;
          const cb = b.completedAt ? new Date(b.completedAt).getTime() : 0;
          return sortBy === 'RECENTLY_COMPLETED' ? cb - ca : (ca - cb) * dirMult;
        }
        case 'ALPHABETICAL':
        case 'title': {
          const cmp = String(a.title || '').localeCompare(String(b.title || ''));
          return sortBy === 'ALPHABETICAL' ? cmp : cmp * dirMult;
        }
        case 'OVERDUE_FIRST':
        case 'overdueFirst': {
          const oa = this.isTaskOverdue(a, nowMs) ? 1 : 0;
          const ob = this.isTaskOverdue(b, nowMs) ? 1 : 0;
          if (oa !== ob) return ob - oa;
          const closedA = a.status?.category === 'DONE' || a.status?.category === 'CANCELLED' ? 1 : 0;
          const closedB = b.status?.category === 'DONE' || b.status?.category === 'CANCELLED' ? 1 : 0;
          if (closedA !== closedB) return closedA - closedB;
          const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          return da - db;
        }
        case 'sortOrder':
        default:
          return ((a.sortOrder || 0) - (b.sortOrder || 0)) * (sortDir ? dirMult : 1);
      }
    });

    const total = finalList.length;
    const offset = dto.offset || 0;
    const limit = dto.limit || 50;
    const pageData = finalList
      .slice(offset, offset + limit)
      .map((t) => this.enrichTaskPart08BFields(t, workspaceTz || 'UTC'));

    // 8. Optional Server-Assisted Grouping
    let groups: Array<{ key: string; label: string; count: number; tasks: any[] }> | undefined;
    if (dto.groupBy && dto.groupBy !== 'NONE') {
      const groupMap = new Map<string, { label: string; tasks: any[] }>();
      const pushGroup = (key: string, label: string, task: any) => {
        const entry = groupMap.get(key) || { label, tasks: [] };
        entry.tasks.push(task);
        groupMap.set(key, entry);
      };
      for (const t of pageData) {
        switch (dto.groupBy) {
          case 'STATUS':
            pushGroup(t.statusId || 'none', t.status?.name || 'No Status', t);
            break;
          case 'PRIORITY':
            pushGroup(t.priority || 'NONE', t.priority || 'NONE', t);
            break;
          case 'PROJECT':
            pushGroup(t.projectId || 'no_project', t.project?.name || 'Personal / Unassigned Project', t);
            break;
          case 'DEPARTMENT':
            pushGroup(t.departmentId || 'no_dept', t.department?.name || 'Unassigned Department', t);
            break;
          case 'ASSIGNEE': {
            const first = t.assignments?.[0]?.user;
            pushGroup(first?.id || 'unassigned', first?.displayName || 'Unassigned', t);
            break;
          }
          case 'DUE_DATE': {
            if (!t.dueDate) pushGroup('no_due', 'No Due Date', t);
            else if (this.isTaskOverdue(t, nowMs)) pushGroup('overdue', 'Overdue', t);
            else {
              const dMs = new Date(t.dueDate).getTime();
              if (dMs >= startUtc.getTime() && dMs <= endUtc.getTime()) pushGroup('today', 'Due Today', t);
              else pushGroup('upcoming', 'Upcoming', t);
            }
            break;
          }
        }
      }
      groups = Array.from(groupMap.entries()).map(([key, v]) => ({
        key,
        label: v.label,
        count: v.tasks.length,
        tasks: v.tasks,
      }));
    }

    return {
      data: pageData,
      ...(groups ? { groups } : {}),
      meta: {
        total,
        limit,
        offset,
        workspaceType: workspaceType || 'ORGANIZATION',
        ...(scopeCounts ? { scopeCounts } : {}),
        ...(statusCounts ? { statusCounts } : {}),
      },
    };
  }

  /**
   * Advanced query engine for tasks across /tasks & /my-tasks hubs, supporting scopes, filters, facets, sorts, and grouping.
   */
  async queryTasks(userId: string, dto: TaskQueryDto) {
    let workspaceId = dto.workspaceId;

    if (!workspaceId && dto.projectId && this.devStore?.projects.has(dto.projectId)) {
      workspaceId = this.devStore.projects.get(dto.projectId)?.workspaceId;
    }
    if (!workspaceId && dto.taskListId && this.devStore?.taskLists.has(dto.taskListId)) {
      workspaceId = this.devStore.taskLists.get(dto.taskListId)?.workspaceId;
    }

    try {
      if (!workspaceId && dto.projectId) {
        const proj = await this.prisma.project.findUnique({
          where: { id: dto.projectId },
          select: { workspaceId: true },
        });
        workspaceId = proj?.workspaceId;
      }

      if (!workspaceId && dto.taskListId) {
        const list = await this.prisma.taskList.findUnique({
          where: { id: dto.taskListId },
          select: { workspaceId: true },
        });
        workspaceId = list?.workspaceId;
      }
    } catch (err: any) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
    }

    if (!workspaceId) {
      throw new BadRequestException({
        code: 'WORKSPACE_ID_REQUIRED',
        message: 'Must provide workspaceId, projectId, or taskListId to query tasks.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    const readScope = await this.authz.getEffectiveScope(userId, PermissionKey.TASK_READ, { workspaceId });
    if (readScope === PermissionScope.NO_ACCESS) {
      throw new ForbiddenException({ code: 'TASK_READ_FORBIDDEN', message: 'You do not have permission to view tasks.' });
    }

    if (
      this.devStore?.isDevModeActive() &&
      ((dto.projectId && this.devStore.projects.has(dto.projectId)) || this.devStore.workspaces.has(workspaceId))
    ) {
      // Check if Postgres is reachable; in pure DevFallbackStore workspaces, dev query takes precedence when DB is offline
      let dbHasWorkspace = false;
      try {
        const wsCheck = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
        dbHasWorkspace = Boolean(wsCheck);
      } catch (err: any) {
        if (this.devStore.isDatabaseConnectionError(err)) {
          return this.queryTasksInDevStore(userId, workspaceId, dto);
        }
        throw err;
      }
      if (!dbHasWorkspace) {
        return this.queryTasksInDevStore(userId, workspaceId, dto);
      }
    }

    try {
      if (dto.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, dto.projectId, 'view');
      }

      const [ws, myDeptIds, accessibleList] = await Promise.all([
        this.prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { timezone: true, type: true },
        }),
        this.resolveUserDepartmentIds(userId, workspaceId),
        dto.projectId
          ? Promise.resolve([dto.projectId])
          : this.projectAccess
            ? this.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived: true })
            : Promise.resolve(null),
      ]);

      const accessibleProjectSet = accessibleList ? new Set(accessibleList) : null;
      const inheritedHiddenTaskIds = await resolveInheritedHiddenTaskIds(
        { prisma: this.prisma, devStore: this.devStore },
        workspaceId,
        accessibleList,
      );
      const inheritedHiddenTaskSet = new Set(inheritedHiddenTaskIds);

      const where: Prisma.TaskWhereInput = {
        workspaceId,
        deletedAt: null,
      };
      if (dto.projectId) {
        where.projectId = dto.projectId;
        if (inheritedHiddenTaskIds.length) {
          where.id = { notIn: inheritedHiddenTaskIds };
        }
      } else if (accessibleList) {
        Object.assign(where, taskProjectBoundaryWhere(accessibleList, inheritedHiddenTaskIds));
      }

      const rawTasks = await this.prisma.task.findMany({
        where,
        include: {
          status: true,
          project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
          taskList: { select: { id: true, name: true } },
          taskGroup: { select: { id: true, name: true, color: true } },
          milestone: { select: { id: true, title: true, targetDate: true } },
          department: { select: { id: true, name: true, code: true, icon: true, color: true } },
          departments: {
            include: { department: { select: { id: true, name: true, code: true, icon: true, color: true } } },
          },
          owner: { select: { id: true, displayName: true, avatarUrl: true } },
          assignments: {
            include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
          },
          watchers: { select: { userId: true } },
          labels: { include: { label: true } },
          customValues: { select: { customFieldId: true, value: true } },
          recurrenceRule: { select: { id: true, recurrenceType: true, frequency: true, status: true, nextOccurrenceAt: true } },
          predecessors: {
            include: { predecessor: { select: { id: true, status: { select: { category: true } } } } },
          },
          checklists: {
            include: {
              items: {
                where: { isArchived: false },
                select: { id: true, isCompleted: true, isArchived: true, approvalRequired: true, approvalStatus: true },
              },
            },
          },
          _count: {
            select: { subtasks: true, comments: true, attachments: true },
          },
        },
      });

      const fields = await this.loadFieldLookup(userId, workspaceId, ws?.timezone || 'UTC', rawTasks, dto);
      const teamReportUserSet =
        readScope === PermissionScope.TEAM
          ? await (async () => {
              const [subtree, ledTeam] = await Promise.all([
                resolvePrimaryReportSubtreeUserIds(this.prisma, workspaceId, userId, this.devStore),
                resolveLedWorkspaceTeamMemberIds(this.prisma, workspaceId, userId, this.devStore),
              ]);
              return new Set([...subtree.allSubtreeUserIds, ...ledTeam.memberUserIds]);
            })()
          : new Set<string>();

      return this.applyFacetFiltersSortCountsAndPaginate(
        rawTasks,
        userId,
        myDeptIds,
        ws?.timezone || 'UTC',
        ws?.type,
        readScope,
        accessibleProjectSet,
        dto,
        fields,
        teamReportUserSet,
        inheritedHiddenTaskSet,
      );
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        return this.queryTasksInDevStore(userId, workspaceId, dto);
      }
      throw err;
    }
  }

  /** Fields this person may see, with the names needed to sort by them. Other fields leave the rows entirely. */
  private async loadFieldLookup(userId: string, workspaceId: string, timezone: string, tasks: any[], dto: TaskQueryDto) {
    const out = new Map<string, FieldShape & { look: DisplayLookups }>();
    if (!this.customFieldsService) return out;
    const visible = await this.customFieldsService.visibleFields(userId, workspaceId, true);
    const byId = new Map(visible.map((f) => [f.id, f]));
    const asked = [...(dto.customFieldFilters || []).map((c) => c.customFieldId), ...(dto.sortBy?.startsWith('cf_') ? [dto.sortBy.slice(3)] : [])];
    // A saved sort by a field that is gone falls back to newest first; a filter on it must not widen the list
    if ((dto.customFieldFilters || []).some((c) => !byId.has(c.customFieldId))) {
      throw new BadRequestException({ code: 'INVALID_CUSTOM_FIELD', message: 'This custom field does not exist.' });
    }
    for (const t of tasks) {
      if (t.customValues?.length) t.customValues = t.customValues.filter((v: any) => byId.has(v.customFieldId));
    }
    const people = asked.some((id) => byId.get(id)?.fieldType === 'USER')
      ? await this.prisma.workspaceMembership.findMany({
          where: { workspaceId },
          select: { user: { select: { id: true, displayName: true } } },
        })
      : [];
    const members = new Map(people.map((p) => [p.user.id, p.user.displayName || 'Member']));
    for (const f of visible) out.set(f.id, { ...this.customFieldsService.shape(f), look: { timezone, members } });
    return out;
  }

  private async queryTasksInDevStore(userId: string, workspaceId: string, dto: TaskQueryDto) {
    const store = this.devStore!;
    const ws = store.workspaces.get(workspaceId);
    const readScope = await this.authz.getEffectiveScope(userId, PermissionKey.TASK_READ, { workspaceId });
    const myDeptIds = await this.resolveUserDepartmentIds(userId, workspaceId);
    const accessibleList = dto.projectId
      ? [dto.projectId]
      : this.projectAccess
        ? await this.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived: true })
        : null;
    const accessibleSet = accessibleList ? new Set(accessibleList) : null;

    const raw = Array.from(store.tasks.values())
      .filter((t) => t.workspaceId === workspaceId && !t.deletedAt)
      .map((t) => this.hydrateDevTask(t));

    const teamReportUserSet =
      readScope === PermissionScope.TEAM
        ? await (async () => {
            const [subtree, ledTeam] = await Promise.all([
              resolvePrimaryReportSubtreeUserIds(this.prisma, workspaceId, userId, this.devStore),
              resolveLedWorkspaceTeamMemberIds(this.prisma, workspaceId, userId, this.devStore),
            ]);
            return new Set([...subtree.allSubtreeUserIds, ...ledTeam.memberUserIds]);
          })()
        : new Set<string>();

    return this.applyFacetFiltersSortCountsAndPaginate(
      raw,
      userId,
      myDeptIds,
      ws?.timezone || 'Asia/Kolkata',
      ws?.workspaceType || 'ORGANIZATION',
      readScope,
      accessibleSet,
      dto,
      new Map(),
      teamReportUserSet,
    );
  }

  private resolveBulkRequiredPermissions(dto: BulkTaskOperationDto): PermissionKey[] {
    const required = new Set<PermissionKey>([PermissionKey.TASK_READ]);
    if (dto.moveToTrash) required.add(PermissionKey.TASK_DELETE);
    if (dto.duplicate) required.add(PermissionKey.TASK_CREATE);
    if (dto.complete) required.add(PermissionKey.TASK_COMPLETE);
    if (dto.reopen) required.add(PermissionKey.TASK_REOPEN);
    if (dto.isArchived === true) required.add(PermissionKey.TASK_ARCHIVE);
    if (dto.isArchived === false) required.add(PermissionKey.TASK_RESTORE);
    if (dto.addAssigneeId || dto.removeAssigneeId) required.add(PermissionKey.TASK_ASSIGN);

    const hasFieldUpdates =
      Boolean(dto.statusId) ||
      Boolean(dto.priority) ||
      dto.departmentId !== undefined ||
      dto.departmentIds !== undefined ||
      dto.dueDate !== undefined ||
      dto.untilDone !== undefined ||
      Boolean(dto.addLabelIds?.length) ||
      Boolean(dto.removeLabelIds?.length) ||
      Boolean(dto.addWatcherId) ||
      (!dto.moveToTrash &&
        !dto.duplicate &&
        !dto.complete &&
        !dto.reopen &&
        dto.isArchived === undefined &&
        !dto.addAssigneeId &&
        !dto.removeAssigneeId);
    if (hasFieldUpdates) required.add(PermissionKey.TASK_UPDATE);
    return Array.from(required);
  }

  private async assertBulkVerbPermissions(
    userId: string,
    workspaceId: string,
    dto: BulkTaskOperationDto,
  ): Promise<PermissionKey[]> {
    const perms = this.resolveBulkRequiredPermissions(dto);
    for (const perm of perms) {
      if (perm !== PermissionKey.TASK_READ) {
        await this.authz.assertPermission(userId, perm, { workspaceId });
      }
    }
    return perms;
  }

  /**
   * Bulk operations on multiple tasks across PostgreSQL & DevFallbackStore.
   */
  async bulkOperations(userId: string, dto: BulkTaskOperationDto) {
    if (!dto.taskIds || dto.taskIds.length === 0) {
      throw new BadRequestException({ code: 'EMPTY_TASK_IDS', message: 'No taskIds provided.' });
    }

    const firstDevTask = this.devStore?.tasks.get(dto.taskIds[0]);
    if (firstDevTask && this.devStore?.isDevModeActive()) {
      const workspaceId = firstDevTask.workspaceId;
      const requiredPerms = await this.assertBulkVerbPermissions(userId, workspaceId, dto);
      const devTasks = dto.taskIds
        .map((tid) => this.devStore!.tasks.get(tid))
        .filter((t): t is any => Boolean(t && !t.deletedAt && t.workspaceId === workspaceId));
      for (const t of devTasks) {
        const hydrated = this.hydrateDevTask(t);
        for (const perm of requiredPerms) {
          await assertTaskReadable(
            { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
            userId,
            hydrated,
            { permission: perm },
          );
        }
      }
      const distinctDevProjects = Array.from(
        new Set(devTasks.map((t) => t.projectId).filter(Boolean) as string[]),
      );
      if (this.projectAccess) {
        for (const pid of distinctDevProjects) {
          await this.projectAccess.assertProjectAction(userId, pid, 'create_edit_tasks');
          if (dto.addAssigneeId || dto.removeAssigneeId) {
            await this.projectAccess.assertProjectAction(userId, pid, 'assign_tasks');
          }
        }
      }
      if (dto.addAssigneeId) {
        const targetProjects: Array<string | null> =
          distinctDevProjects.length > 0 ? distinctDevProjects : [null];
        if (devTasks.some((t) => !t.projectId) && distinctDevProjects.length > 0) {
          targetProjects.push(null);
        }
        for (const pid of targetProjects) {
          await assertCanAssignTaskTargets(
            { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
            {
              actorId: userId,
              workspaceId,
              projectId: pid,
              candidateAssigneeIds: [dto.addAssigneeId],
              requireAssignPermissionForSelf: true,
            },
          );
        }
      }
      if (dto.removeAssigneeId && dto.removeAssigneeId !== userId) {
        await assertCanAssignTaskTargets(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          {
            actorId: userId,
            workspaceId,
            projectId: distinctDevProjects[0] || null,
            candidateAssigneeIds: [dto.removeAssigneeId],
            requireAssignPermissionForSelf: true,
            skipProjectPolicyCheck: true,
          },
        );
      }

      let count = 0;
      const errors: Array<{ taskId: string; code?: string; message: string }> = [];

      for (const tid of dto.taskIds) {
        const t = this.devStore.tasks.get(tid);
        if (!t || t.deletedAt || t.workspaceId !== workspaceId) continue;
        try {
          if (dto.duplicate) {
            await this.duplicateTask(userId, tid, {});
            count++;
            continue;
          }
          if (dto.complete) {
            await this.completeTask(userId, tid);
            count++;
            continue;
          }
          if (dto.reopen) {
            await this.reopenTask(userId, tid);
            count++;
            continue;
          }
          if (dto.moveToTrash) {
            await this.moveToTrash(userId, tid);
            count++;
            continue;
          }
          const patch: UpdateTaskDto = {};
          if (dto.statusId) patch.statusId = dto.statusId;
          if (dto.priority) patch.priority = dto.priority;
          if (dto.departmentId !== undefined) patch.departmentId = dto.departmentId;
          if (dto.departmentIds !== undefined) patch.departmentIds = dto.departmentIds;
          if (dto.dueDate !== undefined) patch.dueDate = dto.dueDate;
          if (dto.dueTimezone !== undefined) patch.dueTimezone = dto.dueTimezone;
          if (dto.hasExplicitTime !== undefined) patch.hasExplicitTime = dto.hasExplicitTime;
          if (dto.untilDone !== undefined) patch.untilDone = dto.untilDone;
          if (dto.isArchived !== undefined) patch.isArchived = dto.isArchived;
          if (Object.keys(patch).length > 0) {
            await this.updateTask(userId, tid, patch);
          }
          if (dto.addAssigneeId) {
            await this.assignUsers(userId, tid, { userIds: [dto.addAssigneeId] });
          }
          if (dto.removeAssigneeId) {
            await this.removeAssignee(userId, tid, dto.removeAssigneeId);
          }
          if (dto.addLabelIds?.length && this.labelsService) {
            await this.labelsService.attachLabels(userId, tid, { labelIds: dto.addLabelIds });
          }
          if (dto.removeLabelIds?.length && this.labelsService) {
            for (const lid of dto.removeLabelIds) {
              await this.labelsService.detachLabel(userId, tid, lid).catch(() => null);
            }
          }
          if (dto.addWatcherId && this.relationsService) {
            await this.relationsService.addWatcher(userId, tid, dto.addWatcherId);
          }
          count++;
        } catch (err: any) {
          errors.push({ taskId: tid, code: err?.response?.code, message: err?.message || 'Operation failed' });
        }
      }
      return { success: errors.length === 0, count, errors };
    }

    const tasks = await this.prisma.task.findMany({
      where: { id: { in: dto.taskIds } },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
        assignments: { select: { userId: true } },
        watchers: { select: { userId: true } },
        departments: { select: { departmentId: true } },
        parentTask: {
          select: {
            id: true,
            projectId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        },
      },
    });

    if (tasks.length === 0) {
      return { success: true, count: 0, errors: [] };
    }

    const workspaceId = tasks[0].workspaceId;
    if (tasks.some((t) => t.workspaceId !== workspaceId) || tasks.length !== dto.taskIds.length) {
      throw new BadRequestException({
        code: 'CROSS_WORKSPACE_BULK_FORBIDDEN',
        message: 'Bulk operations can only target valid tasks within a single workspace.',
      });
    }
    const requiredPerms = await this.assertBulkVerbPermissions(userId, workspaceId, dto);
    for (const t of tasks) {
      for (const perm of requiredPerms) {
        await assertTaskReadable(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          userId,
          t,
          { permission: perm },
        );
      }
    }

    const distinctProjectIds = Array.from(
      new Set(tasks.map((t) => t.projectId).filter(Boolean) as string[]),
    );
    if (this.projectAccess) {
      for (const pid of distinctProjectIds) {
        await this.projectAccess.assertProjectAction(userId, pid, 'create_edit_tasks');
        if (dto.addAssigneeId || dto.removeAssigneeId) {
          await this.projectAccess.assertProjectAction(userId, pid, 'assign_tasks');
        }
      }
    }

    if (dto.addAssigneeId) {
      const targetProjects: Array<string | null> =
        distinctProjectIds.length > 0 ? distinctProjectIds : [null];
      if (tasks.some((t) => !t.projectId) && distinctProjectIds.length > 0) {
        targetProjects.push(null);
      }
      for (const pid of targetProjects) {
        await assertCanAssignTaskTargets(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          {
            actorId: userId,
            workspaceId,
            projectId: pid,
            candidateAssigneeIds: [dto.addAssigneeId],
            requireAssignPermissionForSelf: true,
          },
        );
      }
    }
    if (dto.removeAssigneeId && dto.removeAssigneeId !== userId) {
      await assertCanAssignTaskTargets(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        {
          actorId: userId,
          workspaceId,
          projectId: distinctProjectIds[0] || null,
          candidateAssigneeIds: [dto.removeAssigneeId],
          requireAssignPermissionForSelf: true,
          skipProjectPolicyCheck: true,
        },
      );
    }

    if (
      dto.duplicate ||
      dto.complete ||
      dto.reopen ||
      dto.moveToTrash ||
      dto.statusId ||
      dto.departmentIds ||
      // Whatever may need an approval, or change submitted work, goes through the single-task path
      dto.addAssigneeId ||
      dto.removeAssigneeId ||
      dto.departmentId !== undefined ||
      dto.addLabelIds ||
      dto.removeLabelIds ||
      dto.addWatcherId ||
      dto.dueDate !== undefined ||
      dto.untilDone !== undefined ||
      dto.isArchived !== undefined
    ) {
      let count = 0;
      const errors: Array<{ taskId: string; code?: string; message: string }> = [];
      for (const t of tasks) {
        try {
          if (dto.duplicate) {
            await this.duplicateTask(userId, t.id, {});
          } else if (dto.complete) {
            await this.completeTask(userId, t.id);
          } else if (dto.reopen) {
            await this.reopenTask(userId, t.id);
          } else if (dto.moveToTrash) {
            await this.moveToTrash(userId, t.id);
          } else {
            const patch: UpdateTaskDto = {};
            if (dto.statusId) patch.statusId = dto.statusId;
            if (dto.priority) patch.priority = dto.priority;
            if (dto.departmentId !== undefined) patch.departmentId = dto.departmentId;
            if (dto.departmentIds !== undefined) patch.departmentIds = dto.departmentIds;
            if (dto.dueDate !== undefined) patch.dueDate = dto.dueDate;
            if (dto.dueTimezone !== undefined) patch.dueTimezone = dto.dueTimezone;
            if (dto.hasExplicitTime !== undefined) patch.hasExplicitTime = dto.hasExplicitTime;
            if (dto.untilDone !== undefined) patch.untilDone = dto.untilDone;
            if (dto.isArchived !== undefined) patch.isArchived = dto.isArchived;
            if (Object.keys(patch).length > 0) await this.updateTask(userId, t.id, patch);
            if (dto.addAssigneeId) await this.assignUsers(userId, t.id, { userIds: [dto.addAssigneeId] });
            if (dto.removeAssigneeId) await this.removeAssignee(userId, t.id, dto.removeAssigneeId);
            if (dto.addLabelIds?.length && this.labelsService) {
              await this.labelsService.attachLabels(userId, t.id, { labelIds: dto.addLabelIds });
            }
            if (dto.removeLabelIds?.length && this.labelsService) {
              for (const lid of dto.removeLabelIds) {
                await this.labelsService.detachLabel(userId, t.id, lid).catch(() => null);
              }
            }
            if (dto.addWatcherId && this.relationsService) {
              await this.relationsService.addWatcher(userId, t.id, dto.addWatcherId);
            }
          }
          count++;
        } catch (err: any) {
          errors.push({ taskId: t.id, code: err?.response?.code, message: err?.message || 'Bulk action failed' });
        }
      }
      return { success: errors.length === 0, count, errors };
    }

    const updateData: Prisma.TaskUncheckedUpdateManyInput = {
      version: { increment: 1 },
    };

    if (dto.priority) updateData.priority = dto.priority;
    if (dto.departmentId !== undefined) updateData.departmentId = dto.departmentId ? dto.departmentId : null;
    if (dto.isArchived !== undefined) {
      updateData.isArchived = dto.isArchived;
      updateData.archivedAt = dto.isArchived ? new Date() : null;
    }

    const result = await this.prisma.task.updateMany({
      where: { id: { in: dto.taskIds }, workspaceId },
      data: updateData,
    });

    for (const pid of distinctProjectIds) {
      await this.projectProgress?.recalculateProjectProgress(pid);
    }

    for (const tid of dto.taskIds) {
      await this.emitTaskEvent('task.updated', workspaceId, userId, tid, 1, { bulk: true });
    }

    return { success: true, count: result.count, errors: [] };
  }

  /**
   * Comments for a task.
   */
  async getTaskComments(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.COMMENT_READ },
      );
      return (this.devStore.taskComments.get(taskId) || []).filter((c) => !c.deletedAt);
    }

    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        select: {
          id: true,
          taskKey: true,
          title: true,
          workspaceId: true,
          projectId: true,
          parentTaskId: true,
          createdBy: true,
          ownerId: true,
          departmentId: true,
          deletedAt: true,
          assignments: { select: { userId: true } },
          watchers: { select: { userId: true } },
          departments: { select: { departmentId: true } },
          parentTask: {
            select: {
              id: true,
              projectId: true,
              createdBy: true,
              ownerId: true,
              departmentId: true,
              assignments: { select: { userId: true } },
              watchers: { select: { userId: true } },
              departments: { select: { departmentId: true } },
            },
          },
        },
      });
      if (!task || task.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        task,
        { permission: PermissionKey.COMMENT_READ },
      );

      return await this.prisma.taskComment.findMany({
        where: { taskId, deletedAt: null },
        include: {
          author: { select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true } },
          mentions: {
            include: {
              user: { select: { id: true, displayName: true, avatarUrl: true } },
            },
          },
          reactions: {
            include: {
              user: { select: { id: true, displayName: true } },
            },
          },
          replies: {
            where: { deletedAt: null },
            include: {
              author: { select: { id: true, displayName: true, avatarUrl: true } },
              mentions: {
                include: {
                  user: { select: { id: true, displayName: true } },
                },
              },
              reactions: {
                include: {
                  user: { select: { id: true, displayName: true } },
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
    } catch (err: any) {
      if (err instanceof NotFoundException) throw err;
      if (this.devStore?.isDevModeActive()) return (this.devStore.taskComments.get(taskId) || []).filter((c) => !c.deletedAt);
      throw err;
    }
  }

  async createTaskComment(userId: string, taskId: string, dto: CreateTaskCommentDto) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.COMMENT_CREATE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      const member = this.devStore.getWorkspaceMembers(devTask.workspaceId).find((m) => m.userId === userId);
      const comment = {
        id: this.devStore.nextId('tcmt'),
        workspaceId: devTask.workspaceId,
        taskId,
        authorId: userId,
        author: member?.user || { id: userId, displayName: 'Member', avatarUrl: null },
        content: dto.content,
        parentCommentId: dto.parentCommentId || null,
        visibility: dto.visibility || 'INTERNAL_ONLY',
        visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
        mentions: [],
        reactions: [],
        replies: [],
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const existing = this.devStore.taskComments.get(taskId) || [];
      this.devStore.taskComments.set(taskId, [...existing, comment]);
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'comment.created', {
        newValue: dto.content.slice(0, 120),
      });
      await this.emitTaskEvent('comment.created', devTask.workspaceId, userId, taskId, devTask.version || 1, {
        commentId: comment.id,
        taskKey: devTask.taskKey,
        taskTitle: devTask.title,
      });
      return comment;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.COMMENT_CREATE },
    );

    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const comment = await this.prisma.taskComment.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        authorId: userId,
        content: dto.content,
        parentCommentId: dto.parentCommentId || null,
        visibility: dto.visibility || 'INTERNAL_ONLY',
        visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
      },
      include: {
        author: { select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true } },
      },
    });

    // Parse and handle @mentions
    const mentionRegex = /@([a-f0-9\-]{36})/gi;
    const matches = Array.from(dto.content.matchAll(mentionRegex));
    const mentionedUserIds = Array.from(new Set(matches.map((m) => m[1])));

    for (const mentionedId of mentionedUserIds) {
      try {
        await this.prisma.commentMention.create({
          data: {
            commentId: comment.id,
            mentionedUserId: mentionedId,
          },
        });

        await this.outboxService?.recordEvent({
          eventType: 'comment.mention.created',
          workspaceId: task.workspaceId,
          actorId: userId,
          resourceType: 'comment',
          resourceId: comment.id,
          resourceVersion: 1,
          data: {
            mentionedUserId: mentionedId,
            taskId: task.id,
            taskKey: task.taskKey,
            authorName: comment.author.displayName,
            content: dto.content,
          },
        });
      } catch {
        // Ignore invalid mentioned user
      }
    }

    await this.outboxService?.recordEvent({
      eventType: 'comment.created',
      workspaceId: task.workspaceId,
      actorId: userId,
      resourceType: 'task',
      resourceId: task.id,
      resourceVersion: 1,
      data: {
        commentId: comment.id,
        taskId: task.id,
        taskKey: task.taskKey,
        taskTitle: task.title,
        commentContent: dto.content,
        authorName: comment.author.displayName,
        isVoiceComment: Boolean(dto.voiceAttachmentId),
      },
    });

    return comment;
  }

  async toggleCommentReaction(userId: string, taskId: string, commentId: string, emoji: string) {
    if (this.devStore?.isDevModeActive() && this.devStore.tasks.has(taskId)) {
      const devTask = this.devStore.tasks.get(taskId);
      if (!devTask || devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.COMMENT_READ },
      );
      const comments = this.devStore.taskComments.get(taskId) || [];
      const target = comments.find((c) => c.id === commentId && !c.deletedAt);
      if (!target) throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Comment not found.' });
      const idx = (target.reactions || []).findIndex((r: any) => r.userId === userId && r.emoji === emoji);
      if (idx >= 0) {
        target.reactions.splice(idx, 1);
        return { action: 'REMOVED', emoji };
      }
      const member = this.devStore.getWorkspaceMembers(target.workspaceId).find((m) => m.userId === userId);
      const reaction = { id: this.devStore.nextId('creact'), commentId, userId, emoji, user: member?.user || { id: userId, displayName: 'Member' } };
      target.reactions = [...(target.reactions || []), reaction];
      return { action: 'ADDED', emoji, reaction };
    }

    const comment = await this.prisma.taskComment.findUnique({
      where: { id: commentId },
      include: {
        task: {
          select: {
            id: true,
            workspaceId: true,
            projectId: true,
            parentTaskId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            deletedAt: true,
          },
        },
      },
    });
    if (!comment || comment.deletedAt || !comment.task || comment.task.deletedAt || comment.taskId !== taskId) {
      throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Comment not found.' });
    }
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      comment.task,
      { permission: PermissionKey.COMMENT_READ },
    );

    const existing = await this.prisma.commentReaction.findUnique({
      where: {
        commentId_userId_emoji: {
          commentId,
          userId,
          emoji,
        },
      },
    });

    if (existing) {
      await this.prisma.commentReaction.delete({
        where: { id: existing.id },
      });
      return { action: 'REMOVED', emoji };
    } else {
      const created = await this.prisma.commentReaction.create({
        data: {
          commentId,
          userId,
          emoji,
        },
        include: {
          user: { select: { id: true, displayName: true } },
        },
      });

      await this.outboxService?.recordEvent({
        eventType: 'comment.reaction.added',
        workspaceId: comment.workspaceId,
        actorId: userId,
        resourceType: 'comment',
        resourceId: commentId,
        resourceVersion: 1,
        data: {
          taskId,
          commentId,
          emoji,
          userName: created.user.displayName,
        },
      });

      return { action: 'ADDED', emoji, reaction: created };
    }
  }

  private async assertCanDeleteComment(userId: string, workspaceId: string, comment: any, task: any) {
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
    );
    if (task?.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const canModerate = await this.authz
      .can(userId, PermissionKey.COMMENT_DELETE, { workspaceId })
      .catch(() => false);
    if (canModerate) return;

    if (comment.authorId === userId) {
      const canCreate = await this.authz
        .can(userId, PermissionKey.COMMENT_CREATE, { workspaceId })
        .catch(() => false);
      if (canCreate) return;
    }

    throw new ForbiddenException({
      code: 'COMMENT_DELETE_DENIED',
      message: 'You do not have permission to delete this comment.',
    });
  }

  private async assertCanDeleteAttachment(userId: string, workspaceId: string, attachment: any, task: any) {
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
    );
    if (task?.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'manage_files');
    }

    const canModerate = await this.authz
      .can(userId, PermissionKey.ATTACHMENT_DELETE, { workspaceId })
      .catch(() => false);
    if (canModerate) return;

    if (attachment.uploadedBy === userId) {
      const canCreate = await this.authz
        .can(userId, PermissionKey.ATTACHMENT_CREATE, { workspaceId })
        .catch(() => false);
      if (canCreate) return;
    }

    throw new ForbiddenException({
      code: 'ATTACHMENT_DELETE_DENIED',
      message: 'You do not have permission to delete this attachment.',
    });
  }

  async deleteTaskComment(userId: string, commentId: string) {
    if (this.devStore?.isDevModeActive()) {
      for (const [tid, list] of this.devStore.taskComments.entries()) {
        const c = list.find((item) => item.id === commentId && !item.deletedAt);
        if (c) {
          const devTask = this.devStore.tasks.get(tid);
          if (!devTask || devTask.deletedAt) {
            throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Comment not found.' });
          }
          await this.assertCanDeleteComment(userId, c.workspaceId, c, this.hydrateDevTask(devTask));
          c.deletedAt = new Date();
          return { success: true };
        }
      }
    }

    const comment = await this.prisma.taskComment.findUnique({
      where: { id: commentId },
      include: {
        task: {
          select: {
            id: true,
            workspaceId: true,
            projectId: true,
            parentTaskId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            deletedAt: true,
          },
        },
      },
    });
    if (!comment || comment.deletedAt || !comment.task || comment.task.deletedAt) {
      throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Comment not found.' });
    }
    await this.assertCanDeleteComment(userId, comment.workspaceId, comment, comment.task);

    await this.prisma.taskComment.update({
      where: { id: commentId },
      data: { deletedAt: new Date() },
    });
    return { success: true };
  }

  /**
   * Attachments for a task.
   */
  async getTaskAttachments(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.ATTACHMENT_READ },
      );
      return (this.devStore.taskAttachments.get(taskId) || []).filter((a) => !a.deletedAt);
    }

    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        select: {
          id: true,
          taskKey: true,
          title: true,
          workspaceId: true,
          projectId: true,
          parentTaskId: true,
          createdBy: true,
          ownerId: true,
          departmentId: true,
          deletedAt: true,
          assignments: { select: { userId: true } },
          watchers: { select: { userId: true } },
          departments: { select: { departmentId: true } },
          parentTask: {
            select: {
              id: true,
              projectId: true,
              createdBy: true,
              ownerId: true,
              departmentId: true,
              assignments: { select: { userId: true } },
              watchers: { select: { userId: true } },
              departments: { select: { departmentId: true } },
            },
          },
        },
      });
      if (!task || task.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        task,
        { permission: PermissionKey.ATTACHMENT_READ },
      );

      return await this.prisma.taskAttachment.findMany({
        where: { taskId, deletedAt: null },
        include: {
          uploader: { select: { id: true, displayName: true, avatarUrl: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
    } catch (err: any) {
      if (err instanceof NotFoundException) throw err;
      if (err?.status === 403 || err?.name === 'ForbiddenException') throw err;
      if (this.devStore?.isDevModeActive()) return (this.devStore.taskAttachments.get(taskId) || []).filter((a) => !a.deletedAt);
      throw err;
    }
  }

  private readonly uploadsRoot = path.resolve(process.cwd(), 'uploads');
  private readonly maxAttachmentBytes = DEFAULT_MAX_UPLOAD_BYTES;

  private async rollbackUploadedAttachments(
    objects: Array<{ providerKey: string; storageKey: string; bucketName: string | null; assetId: string }>,
  ): Promise<void> {
    if (!objects.length || !this.platformStorage) return;
    for (const obj of objects) {
      await this.platformStorage
        .deleteObject({
          providerKey: obj.providerKey,
          storageKey: obj.storageKey,
          bucketName: obj.bucketName,
          assetId: obj.assetId,
        })
        .catch(() => undefined);
    }
  }

  private async consumePendingAssetsForTask(
    workspaceId: string,
    taskId: string,
    assetIds: string[],
  ): Promise<void> {
    if (!assetIds.length) return;
    if (this.devStore?.isDevModeActive()) {
      for (const aid of assetIds) {
        const devAsset = this.devStore.storedFileAssets.get(aid);
        if (devAsset && devAsset.workspaceId === workspaceId && devAsset.entityType === 'GENERAL') {
          devAsset.entityType = 'TASK_ATTACHMENT';
          devAsset.entityId = taskId;
        }
      }
      return;
    }
    if (typeof (this.prisma as any).storedFileAsset?.updateMany === 'function') {
      await (this.prisma as any).storedFileAsset
        .updateMany({
          where: { id: { in: assetIds }, workspaceId, entityType: 'GENERAL', deletedAt: null },
          data: { entityType: 'TASK_ATTACHMENT', entityId: taskId },
        })
        .catch(() => undefined);
    }
  }

  private async resolveExistingTaskAttachmentAuthorization(
    userId: string,
    workspaceId: string,
    sourceTaskId: string | null | undefined,
    currentTaskId?: string | null,
  ): Promise<void> {
    if (currentTaskId && sourceTaskId === currentTaskId) return;
    if (!sourceTaskId) {
      throw new ForbiddenException({
        code: 'STORAGE_KEY_FORBIDDEN',
        message: 'Referenced attachment does not belong to an accessible task.',
      });
    }
    let sourceTask: any = null;
    if (this.devStore?.isDevModeActive()) {
      const devTask = this.devStore.tasks.get(sourceTaskId);
      if (devTask && !devTask.deletedAt && devTask.workspaceId === workspaceId) {
        sourceTask = this.hydrateDevTask(devTask);
      }
    }
    if (!sourceTask && typeof (this.prisma as any).task?.findFirst === 'function') {
      sourceTask = await this.prisma.task
        .findFirst({
          where: { id: sourceTaskId, workspaceId, deletedAt: null },
          select: {
            id: true,
            workspaceId: true,
            projectId: true,
            parentTaskId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        })
        .catch(() => null);
    }
    if (!sourceTask) {
      throw new ForbiddenException({
        code: 'STORAGE_KEY_FORBIDDEN',
        message: 'Referenced task attachment is inaccessible or deleted.',
      });
    }
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      sourceTask,
      { permission: PermissionKey.ATTACHMENT_READ },
    );
  }

  private async resolveAndPrepareTaskAttachments(params: {
    userId: string;
    workspaceId: string;
    projectId?: string | null;
    taskId?: string | null;
    attachments?: CreateTaskAttachmentDto[];
    attachmentIds?: string[];
    devMode: boolean;
  }) {
    const { userId, workspaceId, projectId, taskId, attachments, attachmentIds, devMode } = params;
    const preparedRows: Array<{
      workspaceId: string;
      uploadedBy: string;
      originalFileName: string;
      mimeType: string;
      sizeBytes: number;
      storageKey: string;
      storageProvider: string;
      storageBucket: string | null;
      checksum: string | null;
      visibility: string;
      visibleClientIds: string | null;
      status: string;
    }> = [];
    const validatedDraftIds: string[] = [];
    const consumedAssetIds: string[] = [];
    const newlyUploadedObjects: Array<{
      providerKey: string;
      storageKey: string;
      bucketName: string | null;
      assetId: string;
    }> = [];

    if (!attachments?.length && !attachmentIds?.length) {
      return { preparedRows, validatedDraftIds, consumedAssetIds, newlyUploadedObjects };
    }

    await this.authz.assertPermission(userId, PermissionKey.ATTACHMENT_CREATE, { workspaceId });
    if (projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, projectId, 'manage_files');
    }

    if (attachmentIds?.length) {
      const uniqueIds = Array.from(new Set(attachmentIds.filter(Boolean)));
      if (!devMode && typeof (this.prisma as any).taskAttachment?.findMany === 'function') {
        const drafts = await (this.prisma as any).taskAttachment.findMany({
          where: { id: { in: uniqueIds } },
          select: {
            id: true,
            workspaceId: true,
            taskId: true,
            uploadedBy: true,
            originalFileName: true,
            mimeType: true,
            deletedAt: true,
          },
        });
        if (drafts.length !== uniqueIds.length) {
          throw new ForbiddenException({
            code: 'STORAGE_KEY_FORBIDDEN',
            message: 'One or more staged attachment IDs do not exist.',
          });
        }
        for (const draft of drafts) {
          if (
            draft.deletedAt ||
            draft.workspaceId !== workspaceId ||
            draft.taskId !== null ||
            draft.uploadedBy !== userId
          ) {
            throw new ForbiddenException({
              code: 'STORAGE_KEY_FORBIDDEN',
              message: 'Staged attachment cannot be bound outside your own unattached workspace drafts.',
            });
          }
          if (isBlockedFilename(draft.originalFileName) || isDangerousMimeType(draft.mimeType)) {
            throw new BadRequestException({
              code: 'DISALLOWED_FILE_TYPE',
              message: 'Attachment file type is blocked for security reasons.',
            });
          }
        }
      }
      validatedDraftIds.push(...uniqueIds);
    }

    if (!attachments?.length) {
      return { preparedRows, validatedDraftIds, consumedAssetIds, newlyUploadedObjects };
    }

    // Load current task attachment IDs / keys when editing so existing attachments aren't duplicated
    const existingOnTaskIds = new Set<string>();
    const existingOnTaskKeys = new Set<string>();
    if (taskId) {
      if (devMode && this.devStore) {
        for (const a of this.devStore.taskAttachments.get(taskId) || []) {
          if (!a.deletedAt) {
            if (a.id) existingOnTaskIds.add(a.id);
            if (a.storageKey) existingOnTaskKeys.add(a.storageKey);
          }
        }
      } else if (typeof (this.prisma as any).taskAttachment?.findMany === 'function') {
        const existing = await this.prisma.taskAttachment
          .findMany({ where: { taskId, workspaceId, deletedAt: null }, select: { id: true, storageKey: true } })
          .catch(() => []);
        for (const a of existing) {
          if (a.id) existingOnTaskIds.add(a.id);
          if (a.storageKey) existingOnTaskKeys.add(a.storageKey);
        }
      }
    }

    try {
      for (const att of attachments) {
        if (taskId && att.id) {
          if (existingOnTaskIds.has(att.id)) {
            continue;
          }
          throw new ForbiddenException({
            code: 'STORAGE_KEY_FORBIDDEN',
            message: 'Referenced attachment ID does not belong to this task.',
          });
        }
        if (taskId && att.storageKey && !att.contentBase64 && existingOnTaskKeys.has(att.storageKey)) {
          continue;
        }

        const cleanName = sanitizeOriginalFilename(att.originalFileName || 'attachment.bin', 'attachment.bin');
        if (isBlockedFilename(cleanName) || isDangerousMimeType(att.mimeType)) {
          throw new BadRequestException({
            code: 'DISALLOWED_FILE_TYPE',
            message: `File "${cleanName}" is blocked by security policy.`,
          });
        }

        if (att.contentBase64) {
          if (!this.platformStorage) {
            throw storageProviderUnavailable();
          }
          const uploaded = await this.platformStorage.uploadFile({
            workspaceId,
            ownerUserId: userId,
            entityType: 'TASK_ATTACHMENT',
            entityId: taskId || null,
            originalFileName: cleanName,
            mimeType: att.mimeType,
            contentBase64: att.contentBase64,
            visibility: att.visibility || 'INTERNAL_ONLY',
            isPrivate: true,
          });
          newlyUploadedObjects.push({
            providerKey: uploaded.providerKey,
            storageKey: uploaded.storageKey,
            bucketName: uploaded.bucketName,
            assetId: uploaded.assetId,
          });
          preparedRows.push({
            workspaceId,
            uploadedBy: userId,
            originalFileName: uploaded.originalFileName,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
            storageKey: uploaded.storageKey,
            storageProvider: uploaded.providerKey,
            storageBucket: uploaded.bucketName,
            checksum: uploaded.checksumSha256,
            visibility: att.visibility || 'INTERNAL_ONLY',
            visibleClientIds: att.visibleClientIds?.length ? JSON.stringify(att.visibleClientIds) : null,
            status: 'ATTACHED',
          });
          continue;
        }

        if (!att.assetId && !att.storageKey) {
          throw new BadRequestException({
            code: 'ATTACHMENT_CONTENT_OR_ASSET_REQUIRED',
            message: 'Attach file bytes or reference a valid uploaded workspace asset.',
          });
        }

        let normalizedKey: string | undefined;
        if (att.storageKey) {
          try {
            normalizedKey = normalizeAndValidateStorageKey(att.storageKey);
          } catch {
            throw new ForbiddenException({
              code: 'STORAGE_KEY_FORBIDDEN',
              message: 'Invalid storage key reference.',
            });
          }
        }

        const verified = await this.verifyExistingAssetOrAttachmentReference({
          userId,
          workspaceId,
          currentTaskId: taskId || null,
          assetId: att.assetId,
          storageKey: normalizedKey,
          devMode,
        });

        if (verified.consumeGeneralAssetId) {
          consumedAssetIds.push(verified.consumeGeneralAssetId);
        }

        preparedRows.push({
          workspaceId,
          uploadedBy: userId,
          originalFileName: verified.originalFileName,
          mimeType: verified.mimeType,
          sizeBytes: verified.sizeBytes,
          storageKey: verified.storageKey,
          storageProvider: verified.providerKey,
          storageBucket: verified.bucketName,
          checksum: verified.checksum,
          visibility: att.visibility || 'INTERNAL_ONLY',
          visibleClientIds: att.visibleClientIds?.length ? JSON.stringify(att.visibleClientIds) : null,
          status: 'ATTACHED',
        });
      }
    } catch (err) {
      await this.rollbackUploadedAttachments(newlyUploadedObjects);
      throw err;
    }

    return { preparedRows, validatedDraftIds, consumedAssetIds, newlyUploadedObjects };
  }

  private async verifyExistingAssetOrAttachmentReference(params: {
    userId: string;
    workspaceId: string;
    currentTaskId?: string | null;
    assetId?: string;
    storageKey?: string;
    devMode: boolean;
  }): Promise<{
    originalFileName: string;
    mimeType: string;
    sizeBytes: number;
    storageKey: string;
    providerKey: string;
    bucketName: string | null;
    checksum: string | null;
    consumeGeneralAssetId?: string;
  }> {
    const { userId, workspaceId, currentTaskId, assetId, storageKey, devMode } = params;

    let asset: any = null;
    if (devMode && this.devStore) {
      if (assetId) {
        const hit = this.devStore.storedFileAssets.get(assetId);
        if (hit && !hit.deletedAt) asset = hit;
      } else if (storageKey) {
        for (const a of this.devStore.storedFileAssets.values()) {
          if (!a.deletedAt && a.storageKey === storageKey && a.workspaceId === workspaceId) {
            asset = a;
            break;
          }
        }
      }
    }

    if (!asset && !devMode && typeof (this.prisma as any).storedFileAsset?.findFirst === 'function') {
      asset = await (this.prisma as any).storedFileAsset
        .findFirst({
          where: assetId
            ? { id: assetId, deletedAt: null }
            : { workspaceId, storageKey, deletedAt: null },
        })
        .catch(() => null);
    }

    if (asset) {
      if (asset.workspaceId !== workspaceId) {
        throw new ForbiddenException({
          code: 'STORAGE_KEY_FORBIDDEN',
          message: 'Storage object belongs to a different workspace.',
        });
      }
      if (asset.expiresAt && new Date(asset.expiresAt).getTime() <= Date.now()) {
        throw new ForbiddenException({
          code: 'FILE_ASSET_EXPIRED',
          message: 'Referenced file upload has expired.',
        });
      }
      if (isBlockedFilename(asset.originalFileName) || isDangerousMimeType(asset.mimeType)) {
        throw new BadRequestException({
          code: 'DISALLOWED_FILE_TYPE',
          message: 'Referenced file type is blocked by security policy.',
        });
      }

      const kind = String(asset.entityType || '').toUpperCase();
      if (FORBIDDEN_TASK_LINK_ENTITY_TYPES.has(kind)) {
        throw new ForbiddenException({
          code: 'STORAGE_KEY_FORBIDDEN',
          message: 'Protected HR, payroll, attendance, billing, or export files cannot be linked to tasks.',
        });
      }

      let consumeGeneralAssetId: string | undefined;
      if (kind === 'GENERAL' || kind === 'ATTENDANCE_CORRECTION_PROOF') {
        if (asset.ownerUserId !== userId) {
          throw new ForbiddenException({
            code: 'STORAGE_KEY_FORBIDDEN',
            message: 'You cannot link another user’s private uploaded draft.',
          });
        }
        // Check if this draft was already attached to an existing task
        if (!devMode && typeof (this.prisma as any).taskAttachment?.findFirst === 'function') {
          const existingLink = await this.prisma.taskAttachment
            .findFirst({ where: { workspaceId, storageKey: asset.storageKey, deletedAt: null }, select: { taskId: true } })
            .catch(() => null);
          if (existingLink && existingLink.taskId !== currentTaskId) {
            await this.resolveExistingTaskAttachmentAuthorization(userId, workspaceId, existingLink.taskId, currentTaskId);
          }
        }
        if (kind === 'GENERAL') {
          consumeGeneralAssetId = asset.id;
        }
      } else if (kind === 'TASK_ATTACHMENT' || kind === 'TASK_PROOF' || kind === 'COMMENT_ATTACHMENT') {
        let linkedTaskId = asset.entityId || null;
        if (!devMode && typeof (this.prisma as any).taskAttachment?.findFirst === 'function') {
          const attRow = await this.prisma.taskAttachment
            .findFirst({ where: { workspaceId, storageKey: asset.storageKey, deletedAt: null }, select: { taskId: true } })
            .catch(() => null);
          if (attRow?.taskId) linkedTaskId = attRow.taskId;
        }
        await this.resolveExistingTaskAttachmentAuthorization(userId, workspaceId, linkedTaskId, currentTaskId);
      } else if (kind === 'PROJECT_ATTACHMENT') {
        let projectId = asset.entityId || null;
        if (!projectId && !devMode && typeof (this.prisma as any).projectAttachment?.findFirst === 'function') {
          const pRow = await this.prisma.projectAttachment
            .findFirst({ where: { workspaceId, storageKey: asset.storageKey, deletedAt: null }, select: { projectId: true } })
            .catch(() => null);
          projectId = pRow?.projectId || null;
        }
        if (!projectId || !this.projectAccess) {
          throw new ForbiddenException({ code: 'STORAGE_KEY_FORBIDDEN', message: 'Project attachment access denied.' });
        }
        await this.projectAccess.assertProjectAction(userId, projectId, 'view');
      } else {
        throw new ForbiddenException({
          code: 'STORAGE_KEY_FORBIDDEN',
          message: 'Referenced file asset cannot be linked to tasks.',
        });
      }

      const verifiedSize = Number(asset.sizeBytes || 0);
      if (!consumeGeneralAssetId && verifiedSize > 0) {
        await this.entitlements?.assertStorage(workspaceId, verifiedSize);
      }

      return {
        originalFileName: sanitizeOriginalFilename(asset.originalFileName, 'attachment.bin'),
        mimeType: asset.mimeType || 'application/octet-stream',
        sizeBytes: verifiedSize,
        storageKey: asset.storageKey,
        providerKey: asset.providerKey || 'LOCAL_STORAGE',
        bucketName: asset.bucketName || null,
        checksum: asset.checksum || null,
        consumeGeneralAssetId,
      };
    }

    // Fallback check against already-authorized TaskAttachment in this workspace (e.g. legacy historical attachment copy)
    if (storageKey) {
      let existingAtt: any = null;
      if (devMode && this.devStore) {
        for (const list of this.devStore.taskAttachments.values()) {
          const found = list.find((a) => !a.deletedAt && a.workspaceId === workspaceId && a.storageKey === storageKey);
          if (found) {
            existingAtt = found;
            break;
          }
        }
      } else if (typeof (this.prisma as any).taskAttachment?.findFirst === 'function') {
        existingAtt = await this.prisma.taskAttachment
          .findFirst({ where: { workspaceId, storageKey, deletedAt: null } })
          .catch(() => null);
      }

      if (existingAtt) {
        await this.resolveExistingTaskAttachmentAuthorization(userId, workspaceId, existingAtt.taskId, currentTaskId);
        const verifiedSize = Number(existingAtt.sizeBytes || 0);
        if (verifiedSize > 0) {
          await this.entitlements?.assertStorage(workspaceId, verifiedSize);
        }
        return {
          originalFileName: sanitizeOriginalFilename(existingAtt.originalFileName, 'attachment.bin'),
          mimeType: existingAtt.mimeType || 'application/octet-stream',
          sizeBytes: verifiedSize,
          storageKey: existingAtt.storageKey,
          providerKey: existingAtt.storageProvider || 'LOCAL_STORAGE',
          bucketName: existingAtt.storageBucket || null,
          checksum: existingAtt.checksum || null,
        };
      }
    }

    throw new ForbiddenException({
      code: 'STORAGE_KEY_FORBIDDEN',
      message: 'Storage object does not exist or does not belong to an accessible resource in this workspace.',
    });
  }

  async uploadTaskAttachmentBinary(
    userId: string,
    taskId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
    opts?: { visibility?: string; visibleClientIds?: string[]; status?: 'ATTACHED' | 'REVIEW' },
  ) {
    if (!file || !file.buffer || file.buffer.byteLength === 0) {
      throw new BadRequestException({
        code: 'EMPTY_UPLOAD_FILE',
        message: 'Uploaded file is empty.',
      });
    }
    const inspected = inspectAndValidateUpload({
      originalFileName: file.originalname || 'attachment.bin',
      mimeType: file.mimetype || 'application/octet-stream',
      buffer: file.buffer,
      maxBytes: this.maxAttachmentBytes,
    });
    return this.createTaskAttachment(
      userId,
      taskId,
      {
        originalFileName: inspected.cleanFileName,
        mimeType: inspected.verifiedMimeType,
        sizeBytes: inspected.sizeBytes,
        visibility: opts?.visibility || 'INTERNAL_ONLY',
        visibleClientIds: opts?.visibleClientIds,
      },
      inspected.buffer,
      opts?.status,
    );
  }

  async createTaskAttachment(
    userId: string,
    taskId: string,
    dto: CreateTaskAttachmentDto,
    binaryBuffer?: Buffer,
    status: 'ATTACHED' | 'REVIEW' = 'ATTACHED',
  ) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        this.hydrateDevTask(devTask),
        { permission: PermissionKey.ATTACHMENT_CREATE },
      );
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'manage_files');
      }

      let resolvedMeta: {
        originalFileName: string;
        mimeType: string;
        sizeBytes: number;
        storageKey: string;
        providerKey: string;
        bucketName: string | null;
        checksum: string | null;
        consumeGeneralAssetId?: string;
        assetId?: string;
      };

      if (binaryBuffer?.byteLength || dto.contentBase64) {
        if (!this.platformStorage) {
          throw storageProviderUnavailable();
        }
        const inspected = inspectAndValidateUpload({
          originalFileName: dto.originalFileName,
          mimeType: dto.mimeType,
          buffer: binaryBuffer,
          contentBase64: dto.contentBase64,
          maxBytes: this.maxAttachmentBytes,
        });
        const uploaded = await this.platformStorage.uploadFile({
          workspaceId: devTask.workspaceId,
          ownerUserId: userId,
          entityType: 'TASK_ATTACHMENT',
          entityId: taskId,
          originalFileName: inspected.cleanFileName,
          mimeType: inspected.verifiedMimeType,
          buffer: inspected.buffer,
          visibility: dto.visibility || 'INTERNAL_ONLY',
          isPrivate: true,
        });
        resolvedMeta = {
          originalFileName: uploaded.originalFileName,
          mimeType: uploaded.mimeType,
          sizeBytes: uploaded.sizeBytes,
          storageKey: uploaded.storageKey,
          providerKey: uploaded.providerKey,
          bucketName: uploaded.bucketName,
          checksum: uploaded.checksumSha256,
          assetId: uploaded.assetId,
        };
      } else {
        if (!dto.assetId && !dto.storageKey) {
          throw storageProviderUnavailable();
        }
        let normalizedKey: string | undefined;
        if (dto.storageKey) {
          try {
            normalizedKey = normalizeAndValidateStorageKey(dto.storageKey);
          } catch {
            throw new ForbiddenException({ code: 'STORAGE_KEY_FORBIDDEN', message: 'Invalid storage key reference.' });
          }
        }
        resolvedMeta = await this.verifyExistingAssetOrAttachmentReference({
          userId,
          workspaceId: devTask.workspaceId,
          currentTaskId: taskId,
          assetId: dto.assetId,
          storageKey: normalizedKey,
          devMode: true,
        });
      }

      if (resolvedMeta.consumeGeneralAssetId) {
        await this.consumePendingAssetsForTask(devTask.workspaceId, taskId, [resolvedMeta.consumeGeneralAssetId]);
      }

      const member = this.devStore.getWorkspaceMembers(devTask.workspaceId).find((m) => m.userId === userId);
      const attId = this.devStore.nextId('tatt');
      const attachment = {
        id: attId,
        workspaceId: devTask.workspaceId,
        taskId,
        uploadedBy: userId,
        uploader: member?.user || { id: userId, displayName: 'Member', avatarUrl: null },
        originalFileName: resolvedMeta.originalFileName,
        mimeType: resolvedMeta.mimeType,
        sizeBytes: resolvedMeta.sizeBytes,
        storageKey: resolvedMeta.storageKey,
        storageProvider: resolvedMeta.providerKey,
        storageBucket: resolvedMeta.bucketName,
        checksum: resolvedMeta.checksum,
        downloadUrl: `/api/v1/attachments/${attId}/download`,
        visibility: dto.visibility || 'INTERNAL_ONLY',
        visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
        status,
        deletedAt: null,
        createdAt: new Date(),
      };
      const existing = this.devStore.taskAttachments.get(taskId) || [];
      this.devStore.taskAttachments.set(taskId, [attachment, ...existing]);
      devTask.version = (devTask.version || 1) + 1;
      this.recordDevActivity(devTask.workspaceId, taskId, userId, 'task.attachment.added', {
        newValue: resolvedMeta.originalFileName,
      });
      await this.emitTaskEvent('task.updated', devTask.workspaceId, userId, taskId, devTask.version, {
        changedFields: ['attachments'],
      });
      return attachment;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        taskKey: true,
        title: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        deletedAt: true,
      },
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.ATTACHMENT_CREATE },
    );

    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'manage_files');
    }

    let resolvedMeta: {
      originalFileName: string;
      mimeType: string;
      sizeBytes: number;
      storageKey: string;
      providerKey: string;
      bucketName: string | null;
      checksum: string | null;
      consumeGeneralAssetId?: string;
      assetId?: string;
    };

    if (binaryBuffer?.byteLength || dto.contentBase64) {
      if (!this.platformStorage) {
        throw storageProviderUnavailable();
      }
      const inspected = inspectAndValidateUpload({
        originalFileName: dto.originalFileName,
        mimeType: dto.mimeType,
        buffer: binaryBuffer,
        contentBase64: dto.contentBase64,
        maxBytes: this.maxAttachmentBytes,
      });
      const uploaded = await this.platformStorage.uploadFile({
        workspaceId: task.workspaceId,
        ownerUserId: userId,
        entityType: 'TASK_ATTACHMENT',
        entityId: taskId,
        originalFileName: inspected.cleanFileName,
        mimeType: inspected.verifiedMimeType,
        buffer: inspected.buffer,
        visibility: dto.visibility || 'INTERNAL_ONLY',
        isPrivate: true,
      });
      resolvedMeta = {
        originalFileName: uploaded.originalFileName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        storageKey: uploaded.storageKey,
        providerKey: uploaded.providerKey,
        bucketName: uploaded.bucketName,
        checksum: uploaded.checksumSha256,
        assetId: uploaded.assetId,
      };
    } else {
      if (!dto.assetId && !dto.storageKey) {
        throw new BadRequestException({
          code: 'ATTACHMENT_CONTENT_OR_ASSET_REQUIRED',
          message: 'Attach file bytes or reference a valid uploaded workspace asset.',
        });
      }
      let normalizedKey: string | undefined;
      if (dto.storageKey) {
        try {
          normalizedKey = normalizeAndValidateStorageKey(dto.storageKey);
        } catch {
          throw new ForbiddenException({ code: 'STORAGE_KEY_FORBIDDEN', message: 'Invalid storage key reference.' });
        }
      }
      resolvedMeta = await this.verifyExistingAssetOrAttachmentReference({
        userId,
        workspaceId: task.workspaceId,
        currentTaskId: taskId,
        assetId: dto.assetId,
        storageKey: normalizedKey,
        devMode: false,
      });
    }

    let created: any;
    try {
      created = await this.prisma.taskAttachment.create({
        data: {
          status,
          workspaceId: task.workspaceId,
          taskId,
          uploadedBy: userId,
          originalFileName: resolvedMeta.originalFileName,
          mimeType: resolvedMeta.mimeType,
          sizeBytes: resolvedMeta.sizeBytes,
          storageKey: resolvedMeta.storageKey,
          storageProvider: resolvedMeta.providerKey,
          storageBucket: resolvedMeta.bucketName,
          checksum: resolvedMeta.checksum,
          visibility: dto.visibility || 'INTERNAL_ONLY',
          visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
        },
        include: {
          uploader: { select: { id: true, displayName: true, avatarUrl: true } },
        },
      });
    } catch (err) {
      if (resolvedMeta.assetId) {
        await this.rollbackUploadedAttachments([
          {
            providerKey: resolvedMeta.providerKey,
            storageKey: resolvedMeta.storageKey,
            bucketName: resolvedMeta.bucketName,
            assetId: resolvedMeta.assetId,
          },
        ]);
      }
      throw err;
    }

    if (resolvedMeta.consumeGeneralAssetId) {
      await this.consumePendingAssetsForTask(task.workspaceId, taskId, [resolvedMeta.consumeGeneralAssetId]);
    }

    await this.emitTaskEvent('task.updated', task.workspaceId, userId, taskId, 1, {
      changedFields: ['attachments'],
    });
    return {
      ...created,
      downloadUrl: `/api/v1/attachments/${created.id}/download`,
    };
  }

  async getTaskAttachmentForDownload(userId: string, attachmentId: string) {
    let attachment: any = null;
    let owningTask: any = null;

    if (this.devStore?.isDevModeActive()) {
      for (const [tid, list] of this.devStore.taskAttachments.entries()) {
        const hit = list.find((a) => a.id === attachmentId && !a.deletedAt);
        if (hit) {
          attachment = hit;
          const devTask = this.devStore.tasks.get(tid);
          owningTask = devTask ? this.hydrateDevTask(devTask) : null;
          break;
        }
      }
    }

    if (!attachment) {
      attachment = await this.prisma.taskAttachment
        .findUnique({
          where: { id: attachmentId },
          include: {
            task: {
              select: {
                id: true,
                workspaceId: true,
                projectId: true,
                parentTaskId: true,
                createdBy: true,
                ownerId: true,
                departmentId: true,
                deletedAt: true,
                assignments: { select: { userId: true } },
                watchers: { select: { userId: true } },
                departments: { select: { departmentId: true } },
                parentTask: {
                  select: {
                    id: true,
                    projectId: true,
                    createdBy: true,
                    ownerId: true,
                    departmentId: true,
                    assignments: { select: { userId: true } },
                    watchers: { select: { userId: true } },
                    departments: { select: { departmentId: true } },
                  },
                },
              },
            },
          },
        })
        .catch(() => null);
      if (attachment?.task?.deletedAt) attachment = null;
      owningTask = attachment?.task || null;
    }

    if (!attachment || attachment.deletedAt || !owningTask || owningTask.deletedAt) {
      throw new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      owningTask,
      { permission: PermissionKey.ATTACHMENT_READ },
    );

    const storageKey = String(attachment.storageKey || '');
    let buffer: Buffer | null = null;
    if (this.platformStorage && storageKey) {
      buffer = await this.platformStorage
        .downloadObject({
          providerKey: attachment.storageProvider || 'LOCAL_STORAGE',
          storageKey,
          bucketName: attachment.storageBucket || null,
        })
        .catch(() => null);
    }
    if (!buffer && storageKey) {
      try {
        const cleanedKey = normalizeAndValidateStorageKey(storageKey).replace(/^uploads\//, '');
        const candidatePath = resolveContainedStoragePath(this.uploadsRoot, cleanedKey);
        if (fs.existsSync(candidatePath)) {
          buffer = fs.readFileSync(candidatePath);
        }
      } catch {
        buffer = null;
      }
    }

    if (!buffer) {
      throw new NotFoundException({
        code: 'ATTACHMENT_BINARY_MISSING',
        message: 'Attachment file bytes were not found on storage.',
      });
    }

    return { attachment, buffer };
  }

  async deleteTaskAttachment(userId: string, attachmentId: string) {
    if (this.devStore?.isDevModeActive()) {
      for (const [tid, list] of this.devStore.taskAttachments.entries()) {
        const att = list.find((a) => a.id === attachmentId && !a.deletedAt);
        if (att) {
          const devTask = this.devStore.tasks.get(tid);
          if (!devTask || devTask.deletedAt) {
            throw new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment not found.' });
          }
          await this.assertCanDeleteAttachment(userId, att.workspaceId, att, this.hydrateDevTask(devTask));
          att.deletedAt = new Date();
          return { success: true };
        }
      }
    }

    const attachment = await this.prisma.taskAttachment.findUnique({
      where: { id: attachmentId },
      include: {
        task: {
          select: {
            id: true,
            workspaceId: true,
            projectId: true,
            parentTaskId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            deletedAt: true,
          },
        },
      },
    });
    if (!attachment || attachment.deletedAt || !attachment.task || attachment.task.deletedAt) {
      throw new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment not found.' });
    }
    await this.assertCanDeleteAttachment(userId, attachment.workspaceId, attachment, attachment.task);

    await this.prisma.taskAttachment.update({
      where: { id: attachmentId },
      data: { deletedAt: new Date() },
    });
    if (
      attachment.storageKey &&
      typeof (this.prisma as any).taskAttachment?.count === 'function' &&
      typeof (this.prisma as any).storedFileAsset?.updateMany === 'function'
    ) {
      const remainingRefs = await this.prisma.taskAttachment
        .count({
          where: {
            workspaceId: attachment.workspaceId,
            storageKey: attachment.storageKey,
            deletedAt: null,
          },
        })
        .catch(() => 1);
      if (remainingRefs === 0) {
        await (this.prisma as any).storedFileAsset
          .updateMany({
            where: {
              workspaceId: attachment.workspaceId,
              storageKey: attachment.storageKey,
              entityType: 'TASK_ATTACHMENT',
              deletedAt: null,
            },
            data: { deletedAt: new Date() },
          })
          .catch(() => undefined);
      }
    }
    return { success: true };
  }
}
