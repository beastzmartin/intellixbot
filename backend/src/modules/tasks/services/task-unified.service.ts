import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { TasksService } from './tasks.service';
import {
  assertCanAssignTaskTargets,
  assertDepartmentsInWorkspace,
  assertProjectInWorkspace,
} from './task-write-policy.helper';
import { ProjectsService } from '../../projects/services/projects.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { ProjectCollaborationService } from '../../projects/services/project-collaboration.service';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import { DepartmentsService } from '../../departments/services/departments.service';
import { TaskListsService } from '../../task-lists/services/task-lists.service';
import { TaskStatusesService } from '../../task-statuses/services/task-statuses.service';
import { LabelsService } from '../../labels/services/labels.service';
import { DUE_TIME_PATTERN } from '../../task-settings/services/task-deadline.service';
import { readEvidenceRules, validateEvidenceRules } from '../domain/evidence-rules';
import { CustomFieldsService } from '../../custom-fields/services/custom-fields.service';
import { ClientsService } from '../../clients/services/clients.service';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { TaskSettingsService } from '../../task-settings/services/task-settings.service';
import { ApprovalsService } from '../../approvals/services/approvals.service';
import { PLATFORM_DEFAULT_TASK_POLICY } from '../../task-settings/task-settings.constants';
import {
  CreateTaskTemplateDto,
  CreateUnifiedTaskDto,
  SaveTaskDraftDto,
  UpdateTaskTemplateDto,
} from '../dto/task.dto';

@Injectable()
export class TaskUnifiedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly tasksService: TasksService,
    @Optional() @Inject(forwardRef(() => ProjectsService)) private readonly projectsService?: ProjectsService,
    @Optional() @Inject(forwardRef(() => ProjectAccessService)) private readonly projectAccess?: ProjectAccessService,
    @Optional() @Inject(forwardRef(() => ProjectCollaborationService)) private readonly projectCollab?: ProjectCollaborationService,
    @Optional() private readonly workspacesService?: WorkspacesService,
    @Optional() private readonly departmentsService?: DepartmentsService,
    @Optional() private readonly taskListsService?: TaskListsService,
    @Optional() private readonly taskStatusesService?: TaskStatusesService,
    @Optional() private readonly labelsService?: LabelsService,
    @Optional() private readonly customFieldsService?: CustomFieldsService,
    @Optional() private readonly clientsService?: ClientsService,
    @Optional() private readonly taskConfigService?: TaskConfigurationService,
    @Optional() private readonly taskSettingsService?: TaskSettingsService,
    @Optional() private readonly approvalsService?: ApprovalsService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  private computeWorkloadBadge(activeCount: number, policy?: any): 'FREE' | 'BALANCED' | 'BUSY' | 'OVERLOADED' {
    const freeMax = policy?.workloadFreeMax ?? PLATFORM_DEFAULT_TASK_POLICY.workloadFreeMax;
    const balancedMax = policy?.workloadBalancedMax ?? PLATFORM_DEFAULT_TASK_POLICY.workloadBalancedMax;
    const busyMax = policy?.workloadBusyMax ?? PLATFORM_DEFAULT_TASK_POLICY.workloadBusyMax;
    if (activeCount <= freeMax) return 'FREE';
    if (activeCount <= balancedMax) return 'BALANCED';
    if (activeCount <= busyMax) return 'BUSY';
    return 'OVERLOADED';
  }

  /**
   * Authoritative bootstrap context endpoint for Unified Add Task modal.
   * Dynamically resolves projects, grouped project buckets, eligible active employees with live workload,
   * departments, clients, statuses, tags, scoped custom fields, workflows, policy defaults, drafts, and templates.
   */
  async getCreateContext(
    userId: string,
    workspaceId: string,
    query?: {
      projectId?: string;
      departmentId?: string;
      employeeId?: string;
      clientId?: string;
      templateId?: string;
      taskType?: string;
      contextKey?: string;
    },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });

    let workspaceMeta: any = null;
    try {
      workspaceMeta = await this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { id: true, name: true, timezone: true, timeFormat: true },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        workspaceMeta = this.devStore.workspaces.get(workspaceId) || {
          id: workspaceId,
          name: 'Workspace',
          timezone: 'Asia/Kolkata',
          timeFormat: '12H',
        };
      }
    }
    if (!workspaceMeta && this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId)) {
      workspaceMeta = this.devStore.workspaces.get(workspaceId);
    }

    const [
      projectsRaw,
      wsMembersRaw,
      wsDeptsRaw,
      statuses,
      labels,
      customFields,
      clientsRaw,
      workflowsRaw,
      resolvedConfig,
      permMatrix,
      templates,
      draft,
    ] = await Promise.all([
      this.projectsService
        ? this.projectsService.listProjects(userId, workspaceId, { forTaskCreation: true }).catch(() => [])
        : Promise.resolve([]),
      this.workspacesService
        ? this.workspacesService
            .getMembers(userId, workspaceId, { status: 'ACTIVE', excludeExternalClients: true })
            .catch(() => [])
        : Promise.resolve([]),
      this.departmentsService
        ? this.departmentsService.listDepartments(userId, workspaceId, { status: 'ACTIVE', limit: 100 }).catch(() => ({ data: [] }))
        : Promise.resolve({ data: [] }),
      this.taskStatusesService ? this.taskStatusesService.listStatuses(userId, workspaceId, query?.projectId).catch(() => []) : Promise.resolve([]),
      this.labelsService ? this.labelsService.listLabels(userId, workspaceId).catch(() => []) : Promise.resolve([]),
      this.customFieldsService
        ? this.customFieldsService
            .listCustomFields(userId, workspaceId, {
              projectId: query?.projectId,
              departmentId: query?.departmentId,
              taskType: query?.taskType,
              includeArchived: false,
            })
            .catch(() => [])
        : Promise.resolve([]),
      this.clientsService
        ? this.clientsService.listWorkspaceClients(userId, workspaceId, { status: 'ACTIVE' }).catch(() => [])
        : Promise.resolve([]),
      this.approvalsService
        ? this.approvalsService.listWorkflows(userId, workspaceId, { module: 'TASK', status: 'ACTIVE' }).catch(() => [])
        : Promise.resolve([]),
      this.taskConfigService
        ? this.taskConfigService
            .resolveEffectiveConfiguration({
              workspaceId,
              projectId: query?.projectId,
              departmentId: query?.departmentId,
              templateId: query?.templateId,
              userId,
            })
            .catch(() => null)
        : Promise.resolve(null),
      this.authz.resolveEffectivePermissionMatrix(userId, workspaceId).catch(() => null),
      this.listTaskTemplates(userId, workspaceId, {
        projectId: query?.projectId,
        departmentId: query?.departmentId,
      }).catch(() => []),
      query?.contextKey ? this.getTaskDraft(userId, workspaceId, query.contextKey).catch(() => null) : Promise.resolve(null),
    ]);

    const projects = (Array.isArray(projectsRaw) ? projectsRaw : []).filter(
      (p: any) => !['ARCHIVED', 'CANCELLED'].includes(p.status),
    );

    // Group projects clearly without dropping items
    const recentProjects = projects.filter((p: any) => Boolean(p.lastViewedAt) || Boolean(p.isBookmarked));
    const myProjects = projects.filter(
      (p: any) => p.ownerId === userId || (p.members || []).some((m: any) => m.userId === userId),
    );
    const activeProjects = projects.filter((p: any) =>
      ['ACTIVE', 'IN_PROGRESS', 'UNDER_REVIEW', 'PLANNING', 'NOT_STARTED'].includes(p.status),
    );
    const knownIds = new Set([...recentProjects, ...myProjects, ...activeProjects].map((p: any) => p.id));
    const otherAccessible = projects.filter((p: any) => !knownIds.has(p.id));

    const effectivePolicy = resolvedConfig?.effective || PLATFORM_DEFAULT_TASK_POLICY;

    // Enrich workspace members cleanly with workload levels
    const enrichedWsMembers = (Array.isArray(wsMembersRaw) ? wsMembersRaw : []).map((m: any) => {
      const count = m.assignedTaskCount ?? 0;
      return {
        ...m,
        activeTaskCount: count,
        workloadLevel: m.workloadLevel || this.computeWorkloadBadge(count, effectivePolicy),
        employeeCode: m.employee?.employeeCode || m.employeeCode || null,
        designation: m.employee?.designation || m.designation || null,
      };
    });

    const departmentsList = Array.isArray((wsDeptsRaw as any)?.data)
      ? (wsDeptsRaw as any).data
      : Array.isArray(wsDeptsRaw)
      ? wsDeptsRaw
      : [];

    // Resolve project-specific context if projectId selected
    let selectedProjectContext: any = null;
    let eligibleMembers = enrichedWsMembers;
    let eligibleDepartments = departmentsList;
    let assignmentPolicy = 'ANY_WORKSPACE_MEMBER';
    let emptyAssigneesReason: string | null = enrichedWsMembers.length === 0 ? 'NO_ACTIVE_WORKSPACE_MEMBERS' : null;

    if (query?.projectId && this.projectAccess) {
      const [eligible, taskGroups, milestones, taskLists] = await Promise.all([
        this.projectsService?.getEligibleAssignees
          ? (this.projectsService.getEligibleAssignees(userId, query.projectId) as Promise<any>).catch(() => null)
          : this.projectAccess.getEligibleAssignees(query.projectId).catch(() => null),
        this.projectCollab ? this.projectCollab.listTaskGroups(userId, query.projectId).catch(() => []) : Promise.resolve([]),
        this.projectCollab ? this.projectCollab.listMilestones(userId, query.projectId).catch(() => []) : Promise.resolve([]),
        this.taskListsService ? this.taskListsService.listTaskLists(userId, query.projectId).catch(() => []) : Promise.resolve([]),
      ]);

      if (eligible) {
        assignmentPolicy = eligible.policy || 'ANY_WORKSPACE_MEMBER';
        eligibleMembers = eligible.members || [];
        eligibleDepartments = eligible.departments || departmentsList;
        emptyAssigneesReason = (eligible as any).emptyReason || null;
      }

      const projRecord = projects.find((p: any) => p.id === query.projectId) || eligible?.project || null;
      selectedProjectContext = {
        project: projRecord,
        taskAssignmentPolicy: assignmentPolicy,
        taskGroups,
        milestones,
        taskLists,
      };
    }

    // Resolve matched approval rule hint based on active context
    const matchedApprovalRule =
      this.taskSettingsService
        ? await this.taskSettingsService
            .findMatchingApprovalRuleForTask(workspaceId, {
              projectId: query?.projectId || null,
              departmentId: query?.departmentId || null,
              priority: 'MEDIUM',
              taskType: query?.taskType || 'TASK',
            })
            .catch(() => null)
        : null;

    const perms = permMatrix?.permissions || {};
    const isOwner = Boolean(permMatrix?.isOwner);

    return {
      workspace: workspaceMeta || { id: workspaceId, name: 'Workspace', timezone: 'UTC', timeFormat: '12H' },
      projects,
      groupedProjects: {
        recent: recentProjects,
        myProjects,
        active: activeProjects,
        otherAccessible,
      },
      selectedProjectContext,
      eligibleMembers,
      assignmentPolicy,
      emptyAssigneesReason,
      departments: eligibleDepartments,
      allWorkspaceDepartments: departmentsList,
      allWorkspaceMembers: enrichedWsMembers,
      clients: Array.isArray(clientsRaw) ? clientsRaw : [],
      statuses,
      labels,
      customFields: (Array.isArray(customFields) ? customFields : []).filter(
        (cf: any) => cf.showInQuickCreate !== false,
      ),
      approvalWorkflows: Array.isArray(workflowsRaw) ? workflowsRaw : [],
      matchedApprovalRule,
      effectiveSettings: effectivePolicy,
      settingSources: resolvedConfig?.sources || {},
      workspaceTimezone: resolvedConfig?.workspaceTimezone || workspaceMeta?.timezone || 'UTC',
      templates,
      draft,
      capabilities: {
        canCreateTask: isOwner || Boolean(perms[PermissionKey.TASK_CREATE]?.granted),
        canAssignTasks: isOwner || Boolean(perms[PermissionKey.TASK_ASSIGN]?.granted),
        canCreateProject: isOwner || Boolean(perms[PermissionKey.PROJECT_CREATE]?.granted),
        canManageProjectMembers: isOwner || Boolean(perms[PermissionKey.PROJECT_UPDATE]?.granted),
        canManageDepartments: isOwner || Boolean(perms[PermissionKey.DEPARTMENT_UPDATE]?.granted),
        canConfigureApproval: isOwner || Boolean(perms[PermissionKey.APPROVAL_MANAGE]?.granted),
        canManageCustomFields:
          isOwner ||
          Boolean(
            perms[PermissionKey.CUSTOM_FIELD_MANAGE]?.granted || perms[PermissionKey.CUSTOM_FIELD_CREATE]?.granted,
          ),
        canCreateLabels: isOwner || Boolean(perms[PermissionKey.LABEL_CREATE]?.granted),
      },
    };
  }

  /** Shared target-assignment preflight reused by manual UI, AI Task Creator validation, Voice, and MCP. */
  async assertDraftAssignmentsAllowed(
    userId: string,
    workspaceId: string,
    projectId: string | null | undefined,
    candidateAssigneeIds: string[],
  ): Promise<string[]> {
    return assertCanAssignTaskTargets(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      {
        actorId: userId,
        workspaceId,
        projectId: projectId || null,
        candidateAssigneeIds,
        requireAssignPermissionForSelf: false,
      },
    );
  }

  /**
   * Unified entry point creating 1 collaborative task OR N individual tasks cleanly without duplication.
   */
  async createUnifiedTasks(userId: string, workspaceId: string, dto: CreateUnifiedTaskDto) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, { workspaceId });

    // Resolve all assignee IDs (merging department members when assignToDepartmentMembers is requested)
    const assigneeSet = new Set<string>((dto.assigneeIds || []).filter(Boolean));
    const deptIds = Array.from(
      new Set([...(dto.departmentId ? [dto.departmentId] : []), ...(dto.departmentIds || [])].filter(Boolean)),
    );

    if (dto.assignToDepartmentMembers && deptIds.length > 0 && this.departmentsService) {
      for (const dId of deptIds) {
        const deptMembers = await this.departmentsService.listMembers(userId, dId).catch(() => []);
        for (const dm of deptMembers) {
          if (dm?.userId) assigneeSet.add(dm.userId);
        }
      }
    }

    const resolvedAssignees = Array.from(assigneeSet);

    if (dto.projectId) {
      await assertProjectInWorkspace({ prisma: this.prisma, devStore: this.devStore }, workspaceId, dto.projectId);
      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, dto.projectId, 'create_edit_tasks');
      }
    }
    if (deptIds.length > 0) {
      await assertDepartmentsInWorkspace({ prisma: this.prisma, devStore: this.devStore }, workspaceId, deptIds);
    }
    const inlineSubAssignees = (dto.subtasks || [])
      .map((s) => s.assigneeId)
      .filter((id): id is string => Boolean(id));
    await assertCanAssignTaskTargets(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      {
        actorId: userId,
        workspaceId,
        projectId: dto.projectId || null,
        candidateAssigneeIds: Array.from(new Set([...resolvedAssignees, ...inlineSubAssignees])),
        requireAssignPermissionForSelf: false,
      },
    );

    // Resolve target Task List (Project default/specified OR Personal Inbox)
    let targetTaskListId = dto.taskListId || null;
    if (!targetTaskListId) {
      if (dto.projectId) {
        const created = await this.createTasksBatchForTarget(userId, workspaceId, null, resolvedAssignees, dto);
        return created;
      }
      if (!this.taskListsService) {
        throw new BadRequestException({
          code: 'TASK_LIST_UNAVAILABLE',
          message: 'Task list resolver unavailable.',
        });
      }
      const inbox = await this.taskListsService.getOrCreateInbox(userId, workspaceId);
      targetTaskListId = inbox.id;
    }

    return this.createTasksBatchForTarget(userId, workspaceId, targetTaskListId, resolvedAssignees, dto);
  }

  private async createTasksBatchForTarget(
    userId: string,
    workspaceId: string,
    taskListId: string | null,
    resolvedAssignees: string[],
    dto: CreateUnifiedTaskDto,
  ) {
    const mode = dto.assignmentMode === 'INDIVIDUAL' && resolvedAssignees.length > 1 ? 'INDIVIDUAL' : 'COLLABORATIVE';

    if (mode === 'INDIVIDUAL') {
      const tasks: any[] = [];
      let deduplicatedAny = false;
      for (let i = 0; i < resolvedAssignees.length; i++) {
        const assigneeId = resolvedAssignees[i];
        const perTaskPayload: CreateUnifiedTaskDto = {
          ...dto,
          assigneeIds: [assigneeId],
          primaryAssigneeId: assigneeId,
          assignmentMode: 'INDIVIDUAL',
          idempotencyKey: dto.idempotencyKey ? `${dto.idempotencyKey}:ind:${assigneeId}` : undefined,
          // Clean up shared draft only on last iteration
          draftId: i === resolvedAssignees.length - 1 ? dto.draftId : undefined,
          contextKey: i === resolvedAssignees.length - 1 ? dto.contextKey : undefined,
        };
        const created = dto.projectId && !taskListId
          ? await this.tasksService.createProjectTask(userId, dto.projectId, perTaskPayload)
          : await this.tasksService.createTask(userId, taskListId!, perTaskPayload);
        if ((created as any)?.deduplicated) deduplicatedAny = true;
        tasks.push(created);
      }

      return {
        mode: 'INDIVIDUAL',
        createdCount: tasks.length,
        deduplicated: deduplicatedAny,
        primaryTask: tasks[0] || null,
        tasks,
      };
    }

    const collaborativePayload: CreateUnifiedTaskDto = {
      ...dto,
      assigneeIds: resolvedAssignees,
      assignmentMode: 'COLLABORATIVE',
    };

    const singleTask =
      dto.projectId && !taskListId
        ? await this.tasksService.createProjectTask(userId, dto.projectId, collaborativePayload)
        : await this.tasksService.createTask(userId, taskListId!, collaborativePayload);

    return {
      mode: 'COLLABORATIVE',
      createdCount: 1,
      deduplicated: Boolean((singleTask as any)?.deduplicated),
      primaryTask: singleTask,
      tasks: [singleTask],
    };
  }

  // =====================================================
  // PERSISTENT TASK DRAFTS
  // =====================================================

  async getTaskDraft(userId: string, workspaceId: string, contextKey = 'global') {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    const cacheKey = `${workspaceId}:${userId}:${contextKey}`;

    try {
      const draft = await this.prisma.taskDraft.findUnique({
        where: { workspaceId_userId_contextKey: { workspaceId, userId, contextKey } },
      });
      if (!draft) return null;
      return {
        ...draft,
        parsedDraft: this.safeParseJson(draft.draftData, {}),
      };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const d = this.devStore.taskDrafts.get(cacheKey);
        return d ? { ...d, parsedDraft: this.safeParseJson(d.draftData, {}) } : null;
      }
      throw err;
    }
  }

  async saveTaskDraft(userId: string, workspaceId: string, dto: SaveTaskDraftDto) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, { workspaceId });
    const contextKey = dto.contextKey || 'global';
    const serialized = typeof dto.draftData === 'string' ? dto.draftData : JSON.stringify(dto.draftData || {});

    try {
      const draft = await this.prisma.taskDraft.upsert({
        where: { workspaceId_userId_contextKey: { workspaceId, userId, contextKey } },
        create: {
          workspaceId,
          userId,
          contextKey,
          title: dto.title || null,
          draftData: serialized,
        },
        update: {
          title: dto.title ?? null,
          draftData: serialized,
        },
      });
      return {
        ...draft,
        parsedDraft: this.safeParseJson(draft.draftData, {}),
      };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const key = `${workspaceId}:${userId}:${contextKey}`;
        const now = new Date();
        const saved = {
          id: this.devStore.taskDrafts.get(key)?.id || this.devStore.nextId('draft'),
          workspaceId,
          userId,
          contextKey,
          title: dto.title || null,
          draftData: serialized,
          createdAt: now,
          updatedAt: now,
        };
        this.devStore.taskDrafts.set(key, saved);
        return { ...saved, parsedDraft: this.safeParseJson(serialized, {}) };
      }
      throw err;
    }
  }

  async deleteTaskDraft(userId: string, workspaceId: string, contextKey = 'global') {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    const key = `${workspaceId}:${userId}:${contextKey}`;
    try {
      await this.prisma.taskDraft.deleteMany({
        where: { workspaceId, userId, contextKey },
      });
      return { success: true };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.taskDrafts.delete(key);
        return { success: true };
      }
      throw err;
    }
  }

  // =====================================================
  // TASK TEMPLATES
  // =====================================================

  async listTaskTemplates(
    userId: string,
    workspaceId: string,
    query?: { scopeType?: string; projectId?: string; departmentId?: string },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });

    try {
      // PHX-010: a project's template describes the project's work, so it is listed with the project
      const openProjects = this.projectAccess
        ? new Set(await this.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived: true }))
        : null;
      const templates = await this.prisma.taskTemplate.findMany({
        where: {
          workspaceId,
          isActive: true,
          ...(query?.scopeType ? { scopeType: query.scopeType } : {}),
        },
        orderBy: [{ updatedAt: 'desc' }],
      });

      return templates
        .filter((t) => {
          if (t.scopeType === 'PERSONAL' && t.createdBy !== userId) return false;
          if (t.scopeType !== 'PERSONAL' && t.projectId && openProjects && !openProjects.has(t.projectId)) return false;
          if (t.scopeType === 'PROJECT' && query?.projectId && t.projectId && t.projectId !== query.projectId) {
            return false;
          }
          if (t.scopeType === 'DEPARTMENT' && query?.departmentId && t.departmentId && t.departmentId !== query.departmentId) {
            return false;
          }
          return true;
        })
        .map((t) => ({
          ...t,
          parsedTemplate: this.safeParseJson(t.templateData, {}),
        }));
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        return Array.from(this.devStore.taskTemplates.values())
          .filter(
            (t) =>
              t.workspaceId === workspaceId &&
              t.isActive !== false &&
              (t.scopeType !== 'PERSONAL' || t.createdBy === userId),
          )
          .map((t) => ({ ...t, parsedTemplate: this.safeParseJson(t.templateData, {}) }));
      }
      throw err;
    }
  }

  /**
   * Serializes template data. Evidence rules inside it are validated like task rules, so a template can never
   * hand an invalid rule set to the tasks created from it.
   */
  private serializeTemplateData(data: unknown): string {
    const obj: Record<string, any> =
      typeof data === 'string' ? this.safeParseJson<Record<string, any>>(data, {}) : { ...((data as Record<string, any>) || {}) };
    if (obj.completionEvidenceRules !== undefined) {
      const { rules, issues } = validateEvidenceRules(obj.completionEvidenceRules);
      if (issues.length) {
        throw new BadRequestException({
          code: 'EVIDENCE_RULES_INVALID',
          message: issues.map((i) => i.message).join(' '),
          issues,
        });
      }
      obj.completionEvidenceRules = readEvidenceRules(rules);
    }
    return JSON.stringify(obj);
  }

  async createTaskTemplate(userId: string, workspaceId: string, dto: CreateTaskTemplateDto) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_CREATE, { workspaceId });
    const serialized = this.serializeTemplateData(dto.templateData || {});
    // PHX-006: a template may only name a project and a department of this workspace, and a project its author can open
    if (!this.devStore?.isDevModeActive()) {
      const deps = { prisma: this.prisma, devStore: this.devStore };
      await assertProjectInWorkspace(deps, workspaceId, dto.projectId);
      await assertDepartmentsInWorkspace(deps, workspaceId, dto.departmentId ? [dto.departmentId] : []);
      if (dto.projectId) await this.projectAccess?.assertProjectAction(userId, dto.projectId, 'view');
    }

    try {
      const created = await this.prisma.taskTemplate.create({
        data: {
          workspaceId,
          scopeType: dto.scopeType || 'WORKSPACE',
          departmentId: dto.departmentId || null,
          projectId: dto.projectId || null,
          category: dto.category || 'GENERAL',
          icon: dto.icon || '📋',
          color: dto.color || '#4f46e5',
          name: dto.name.trim(),
          description: dto.description || null,
          templateData: serialized,
          isActive: true,
          createdBy: userId,
        },
      });
      return { ...created, parsedTemplate: this.safeParseJson(created.templateData, {}) };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const now = new Date();
        const created = {
          id: this.devStore.nextId('ttmpl'),
          workspaceId,
          scopeType: dto.scopeType || 'WORKSPACE',
          departmentId: dto.departmentId || null,
          projectId: dto.projectId || null,
          category: dto.category || 'GENERAL',
          icon: dto.icon || '📋',
          color: dto.color || '#4f46e5',
          name: dto.name.trim(),
          description: dto.description || null,
          templateData: serialized,
          isActive: true,
          createdBy: userId,
          createdAt: now,
          updatedAt: now,
        };
        this.devStore.taskTemplates.set(created.id, created);
        return { ...created, parsedTemplate: this.safeParseJson(serialized, {}) };
      }
      throw err;
    }
  }

  /** A personal template is its author's alone. Nobody can make somebody else's shared template personal either. */
  private assertTemplateOwner(userId: string, template: { scopeType: string; createdBy: string }, nextScope?: string) {
    if ((template.scopeType === 'PERSONAL' || nextScope === 'PERSONAL') && template.createdBy !== userId) {
      throw new ForbiddenException({ code: 'TEMPLATE_ACCESS_DENIED', message: 'Personal templates belong to their creator.' });
    }
  }

  /** A shared template of a project is as private as the project. One whose project is gone can still be cleaned up. */
  private async assertTemplateProjectOpen(userId: string, template: { scopeType: string; projectId?: string | null }) {
    if (template.scopeType === 'PERSONAL' || !template.projectId) return;
    await this.projectAccess?.assertProjectAction(userId, template.projectId, 'view').catch((err: unknown) => {
      if (!(err instanceof NotFoundException)) throw err;
    });
  }

  async updateTaskTemplate(userId: string, templateId: string, dto: UpdateTaskTemplateDto) {
    const devTmpl = this.devStore?.taskTemplates.get(templateId);
    if (devTmpl && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: devTmpl.workspaceId });
      this.assertTemplateOwner(userId, devTmpl, dto.scopeType);
      Object.assign(devTmpl, {
        ...(dto.name ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.scopeType ? { scopeType: dto.scopeType } : {}),
        ...(dto.category ? { category: dto.category } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.templateData !== undefined
          ? { templateData: this.serializeTemplateData(dto.templateData) }
          : {}),
        updatedAt: new Date(),
      });
      return { ...devTmpl, parsedTemplate: this.safeParseJson(devTmpl.templateData, {}) };
    }

    const existing = await this.prisma.taskTemplate.findUnique({ where: { id: templateId } });
    if (!existing) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Task template not found.' });
    }
    this.assertTemplateOwner(userId, existing, dto.scopeType);
    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: existing.workspaceId });
    await this.assertTemplateProjectOpen(userId, existing);

    const updated = await this.prisma.taskTemplate.update({
      where: { id: templateId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.scopeType !== undefined ? { scopeType: dto.scopeType } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.templateData !== undefined
          ? {
              templateData: this.serializeTemplateData(dto.templateData),
            }
          : {}),
      },
    });
    return { ...updated, parsedTemplate: this.safeParseJson(updated.templateData, {}) };
  }

  /**
   * PHX-010: deletion follows the same personal-template policy as updates. A PERSONAL template can be
   * removed only by its creator; shared templates keep the workspace TASK_DELETE rule. Deletion is a
   * soft deactivation, so tasks already created from the template keep their history. Repeating the
   * deletion of an already-deactivated template is a no-op success (the established contract).
   */
  async deleteTaskTemplate(userId: string, templateId: string) {
    if (this.devStore?.taskTemplates.has(templateId)) {
      const t = this.devStore.taskTemplates.get(templateId)!;
      await this.authz.assertPermission(userId, PermissionKey.TASK_DELETE, { workspaceId: t.workspaceId });
      if (t.scopeType === 'PERSONAL' && t.createdBy !== userId) {
        throw new ForbiddenException({ code: 'TEMPLATE_ACCESS_DENIED', message: 'Personal templates belong to their creator.' });
      }
      this.devStore.taskTemplates.delete(templateId);
      return { success: true };
    }

    const existing = await this.prisma.taskTemplate.findUnique({ where: { id: templateId } });
    if (!existing) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Task template not found.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.TASK_DELETE, { workspaceId: existing.workspaceId });
    if (existing.scopeType === 'PERSONAL' && existing.createdBy !== userId) {
      throw new ForbiddenException({ code: 'TEMPLATE_ACCESS_DENIED', message: 'Personal templates belong to their creator.' });
    }
    await this.assertTemplateProjectOpen(userId, existing);
    // The write repeats the tenant, scope and creator conditions so a concurrent ownership change cannot slip through.
    const result = await this.prisma.taskTemplate.updateMany({
      where: {
        id: templateId,
        workspaceId: existing.workspaceId,
        ...(existing.scopeType === 'PERSONAL' ? { scopeType: 'PERSONAL', createdBy: userId } : {}),
      },
      data: { isActive: false },
    });
    if (result.count === 0) {
      throw new ForbiddenException({ code: 'TEMPLATE_ACCESS_DENIED', message: 'Task template could not be removed.' });
    }
    return { success: true };
  }

  /**
   * Resolves a TaskTemplate safely against current projects, members, departments, and settings
   * (never allowing deleted users, external clients, or restricted projects from template snapshots).
   */
  async resolveTemplateForAddTask(
    userId: string,
    workspaceId: string,
    templateId: string,
    overrideProjectId?: string | null,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });

    let tmpl: any = this.devStore?.taskTemplates.get(templateId) || null;
    if (!tmpl) {
      tmpl = await this.prisma.taskTemplate.findUnique({ where: { id: templateId } }).catch(() => null);
    }
    if (!tmpl || !tmpl.isActive || tmpl.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Task template not found.' });
    }
    if (tmpl.scopeType === 'PERSONAL' && tmpl.createdBy !== userId) {
      throw new ForbiddenException({ code: 'TEMPLATE_ACCESS_DENIED', message: 'Cannot access another user’s personal template.' });
    }
    if (!this.devStore?.isDevModeActive()) await this.assertTemplateProjectOpen(userId, tmpl);

    const raw = this.safeParseJson<Record<string, any>>(tmpl.templateData, {});
    const targetProjectId = overrideProjectId !== undefined ? overrideProjectId : raw.projectId || tmpl.projectId || null;

    const ctx = await this.getCreateContext(userId, workspaceId, {
      projectId: targetProjectId || undefined,
      templateId,
      taskType: raw.taskType,
    });

    const validProject = targetProjectId && ctx.projects.some((p: any) => p.id === targetProjectId);
    const eligibleUserSet = new Set((ctx.eligibleMembers || []).map((m: any) => m.userId));
    const eligibleDeptSet = new Set((ctx.departments || []).map((d: any) => d.id));

    const filteredAssignees = (Array.isArray(raw.assigneeIds) ? raw.assigneeIds : []).filter((uid: string) =>
      eligibleUserSet.has(uid),
    );
    const filteredDepts = (Array.isArray(raw.departmentIds) ? raw.departmentIds : []).filter((did: string) =>
      eligibleDeptSet.has(did),
    );

    // Only answers of fields that apply here and that this person may fill in
    const saved: Record<string, unknown> =
      raw.customFieldValues && typeof raw.customFieldValues === 'object' ? raw.customFieldValues : {};
    let customFieldValues: Record<string, string> = {};
    if (Object.keys(saved).length > 0 && this.customFieldsService) {
      const form = await this.customFieldsService
        .applicable(userId, workspaceId, {
          projectId: validProject ? targetProjectId : null,
          departmentIds: filteredDepts,
          taskType: raw.taskType || 'TASK',
        })
        .catch(() => null);
      const usable = new Set((form?.fields || []).filter((f: any) => f.canEdit).map((f: any) => f.id));
      customFieldValues = Object.fromEntries(
        Object.entries(saved)
          .filter(([id, v]) => usable.has(id) && typeof v === 'string' && v !== '')
          .map(([id, v]) => [id, String(v)]),
      );
    }

    const warnings: string[] = [];
    if (targetProjectId && !validProject) {
      warnings.push('Template project is unavailable or archived; cleared project selection.');
    }
    if (Array.isArray(raw.assigneeIds) && filteredAssignees.length < raw.assigneeIds.length) {
      warnings.push('Some default assignees from template are no longer eligible and were excluded.');
    }

    return {
      template: tmpl,
      resolvedFields: {
        title: raw.title || '',
        description: raw.description || '',
        priority: raw.priority || 'MEDIUM',
        taskType: raw.taskType || 'TASK',
        projectId: validProject ? targetProjectId : null,
        departmentIds: filteredDepts,
        assigneeIds: filteredAssignees,
        assignmentMode: raw.assignmentMode || 'COLLABORATIVE',
        estimatedMinutes: raw.estimatedMinutes ?? null,
        untilDone: Boolean(raw.untilDone),
        checklists: Array.isArray(raw.checklists) ? raw.checklists : [],
        subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
        inlineTags: Array.isArray(raw.inlineTags) ? raw.inlineTags : [],
        requiresApproval: ctx.effectiveSettings.approvalMasterEnabled || Boolean(raw.requiresApproval),
        requiresCompletionProof: Boolean(raw.requiresCompletionProof),
        completionProofType: raw.completionProofType || null,
        completionProofPrompt: raw.completionProofPrompt || null,
        completionProofMode: raw.completionProofMode === 'ALL_SELECTED' ? 'ALL_SELECTED' : 'ANY_ONE',
        completionProofTypes: Array.isArray(raw.completionProofTypes) ? raw.completionProofTypes.map(String).slice(0, 10) : [],
        completionProofMinAttachments: Number.isInteger(raw.completionProofMinAttachments)
          ? Math.max(0, Math.min(20, raw.completionProofMinAttachments))
          : null,
        completionEvidenceRules: readEvidenceRules(raw.completionEvidenceRules),
        customFieldValues,
        dueTime: DUE_TIME_PATTERN.test(raw.dueTime || '') ? raw.dueTime : null,
      },
      warnings,
    };
  }

  private safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return typeof raw === 'string' ? (JSON.parse(raw) as T) : (raw as T);
    } catch {
      return fallback;
    }
  }
}
