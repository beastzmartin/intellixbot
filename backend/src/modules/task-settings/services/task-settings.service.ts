import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional, Inject, forwardRef } from '@nestjs/common';
import { ApprovalRulesService } from '../../approvals/services/approval-rules.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { TaskConfigurationService } from './task-configuration.service';
import { TaskDeadlineService } from './task-deadline.service';
import {
  CreateTaskApprovalRuleDto,
  CreateTimeTrackingRuleDto,
  ReorderApprovalRulesDto,
  SimulateApprovalRuleDto,
  UpdateApprovalPolicyDto,
  UpdateChecklistPolicyDto,
  UpdateFiltersDefaultsPolicyDto,
  UpdatePersonalTaskPreferencesDto,
  UpdateRemindersSettingsDto,
  UpdateTaskApprovalRuleDto,
  UpdateTimeTrackingPolicyDto,
  UpdateTimeTrackingRuleDto,
  UpdateWorkloadPolicyDto,
  UpsertScopedConfigOverrideDto,
} from '../dto/task-settings.dto';
import {
  DEFAULT_DUE_TIME_PRESETS,
  PREDEFINED_TASK_FILTER_DEFINITIONS,
  REMINDER_PRESET_INTERVALS,
  formatReminderOffsetLabel,
  normalizeAndCapReminderIntervals,
} from '../task-settings.constants';

@Injectable()
export class TaskSettingsService {
  @Optional() @Inject(forwardRef(() => ApprovalRulesService)) private readonly approvalRules?: ApprovalRulesService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly configService: TaskConfigurationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  async getPredefinedFilters(actorId: string, workspaceId: string) {
    await this.assertWorkspaceMembership(actorId, workspaceId);
    return PREDEFINED_TASK_FILTER_DEFINITIONS;
  }

  private get deadlines() {
    return new TaskDeadlineService(this.configService);
  }

  private async assertWorkspaceMembership(userId: string, workspaceId: string) {
    try {
      if (this.tenantSecurity) {
        await this.tenantSecurity.assertActiveWorkspaceMembership(userId, workspaceId, {
          disallowClient: true,
        });
        return;
      }
      const member = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
        select: { id: true, status: true, memberType: true, expiresAt: true },
      });
      const isExpired = Boolean(member?.expiresAt && new Date(member.expiresAt).getTime() <= Date.now());
      if (!member || member.status !== 'ACTIVE' || isExpired || member.memberType === 'CLIENT') {
        throw new ForbiddenException({
          code: 'WORKSPACE_ACCESS_DENIED',
          message: 'Active workspace membership is required to access task settings.',
        });
      }
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const canRead = await this.authz.can(userId, PermissionKey.WORKSPACE_READ, { workspaceId }).catch(() => false);
        if (canRead) return;
      }
      throw err;
    }
  }

  private async assertActorHasWorkspaceRuleVisibility(
    userId: string,
    workspaceId: string,
    notFoundCode: string,
    notFoundMessage: string,
  ) {
    const member = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { status: true, memberType: true, expiresAt: true },
    });
    const isExpired = Boolean(member?.expiresAt && new Date(member.expiresAt).getTime() <= Date.now());
    if (!member || member.status !== 'ACTIVE' || isExpired || member.memberType === 'CLIENT') {
      throw new NotFoundException({ code: notFoundCode, message: notFoundMessage });
    }
  }

  private async assertScopedReferencesBelongToWorkspace(
    workspaceId: string,
    refs: {
      departmentId?: string | null;
      projectId?: string | null;
      templateId?: string | null;
      workflowId?: string | null;
    },
  ) {
    const specs: Array<{ model: string; ids: Array<string | null | undefined>; field: string }> = [
      { model: 'department', ids: [refs.departmentId], field: 'departmentId' },
      { model: 'project', ids: [refs.projectId], field: 'projectId' },
      { model: 'taskTemplate', ids: [refs.templateId], field: 'templateId' },
      { model: 'approvalWorkflow', ids: [refs.workflowId], field: 'workflowId' },
    ];
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, specs);
      return;
    }
    if (refs.departmentId) {
      const row = await this.prisma.department.findFirst({ where: { id: refs.departmentId, workspaceId }, select: { id: true } });
      if (!row) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid departmentId for this workspace.' });
    }
    if (refs.projectId) {
      const row = await this.prisma.project.findFirst({ where: { id: refs.projectId, workspaceId }, select: { id: true } });
      if (!row) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid projectId for this workspace.' });
    }
    if (refs.templateId) {
      const row = await (this.prisma as any).taskTemplate.findFirst({ where: { id: refs.templateId, workspaceId }, select: { id: true } });
      if (!row) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid templateId for this workspace.' });
    }
    if (refs.workflowId) {
      const row = await (this.prisma as any).approvalWorkflow.findFirst({ where: { id: refs.workflowId, workspaceId }, select: { id: true } });
      if (!row) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid workflowId for this workspace.' });
    }
  }

  private async assertTimeTrackingTargetBelongsToWorkspace(
    workspaceId: string,
    applyToType?: string | null,
    targetId?: string | null,
  ) {
    if (!targetId) return;
    if (applyToType === 'PROJECT') {
      await this.assertScopedReferencesBelongToWorkspace(workspaceId, { projectId: targetId });
      return;
    }
    if (applyToType === 'DEPARTMENT') {
      await this.assertScopedReferencesBelongToWorkspace(workspaceId, { departmentId: targetId });
      return;
    }
    if (applyToType === 'EMPLOYEE') {
      const [member, emp] = await Promise.all([
        this.prisma.workspaceMembership.findFirst({
          where: { workspaceId, userId: targetId, status: 'ACTIVE' },
          select: { id: true },
        }),
        this.prisma.employee.findFirst({
          where: { id: targetId, workspaceId, deletedAt: null },
          select: { id: true },
        }),
      ]);
      if (!member && !emp) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_REFERENCE',
          message: 'targetId does not belong to an active member or employee in this workspace.',
        });
      }
    }
  }

  private async assertSettingsManagePermission(
    userId: string,
    workspaceId: string,
    specificPermission: PermissionKey,
  ) {
    const [hasSpecific, hasGeneral] = await Promise.all([
      this.authz.can(userId, specificPermission, { workspaceId }).catch(() => false),
      this.authz.can(userId, PermissionKey.SETTINGS_UPDATE, { workspaceId }).catch(() => false),
    ]);
    if (!hasSpecific && !hasGeneral) {
      throw new ForbiddenException({
        code: 'TASK_SETTINGS_PERMISSION_DENIED',
        message: `Missing required permission (${specificPermission} or ${PermissionKey.SETTINGS_UPDATE}).`,
      });
    }
  }

  private safeParse<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  /**
   * Returns complete workspace task settings bundle (resolved effective config, sources, capabilities, personal prefs, usage estimate summary).
   */
  async getWorkspaceTaskSettingsBundle(
    userId: string,
    workspaceId: string,
    query?: { departmentId?: string; projectId?: string; templateId?: string },
  ) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    if (query?.departmentId || query?.projectId || query?.templateId) {
      await this.assertScopedReferencesBelongToWorkspace(workspaceId, {
        departmentId: query?.departmentId,
        projectId: query?.projectId,
        templateId: query?.templateId,
      });
    }

    const resolved = await this.configService.resolveEffectiveConfiguration({
      workspaceId,
      departmentId: query?.departmentId,
      projectId: query?.projectId,
      templateId: query?.templateId,
      userId,
    });

    const userPref = await (this.prisma as any).userWorkspacePreference
      ?.findUnique({ where: { userId } })
      .catch(() => null);

    return {
      workspaceId,
      ...resolved,
      personalPreferences: {
        defaultDueTimeOverride: await this.configService.personalDueTime(userId, workspaceId),
        reminderDefaultModeOverride: userPref?.reminderDefaultModeOverride ?? null,
        defaultSavedViewId: userPref?.defaultSavedViewId ?? null,
      },
      reminderIntervalsCatalog: REMINDER_PRESET_INTERVALS,
      predefinedFilters: PREDEFINED_TASK_FILTER_DEFINITIONS,
    };
  }

  /**
   * TAB 01 — Update Task Reminder Settings
   */
  async updateRemindersSettings(
    userId: string,
    workspaceId: string,
    dto: UpdateRemindersSettingsDto,
  ) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_REMINDERS_MANAGE,
    );
    const { policy: before } = await this.configService.ensureWorkspacePolicyRecord(workspaceId);
    const prevEffective = (await this.configService.resolveEffectiveConfiguration({ workspaceId })).effective;

    const nextMax =
      dto.maxRemindersPerTask !== undefined
        ? dto.maxRemindersPerTask
        : prevEffective.maxRemindersPerTask;

    const rawIntervals =
      dto.defaultReminderIntervals !== undefined
        ? dto.defaultReminderIntervals
        : prevEffective.defaultReminderIntervals;

    const normalized = normalizeAndCapReminderIntervals(rawIntervals, nextMax);
    const nextMode =
      nextMax === 0
        ? 'NO_REMINDER'
        : dto.defaultReminderMode ?? prevEffective.defaultReminderMode;

    const updated = await (this.prisma as any).workspaceTaskPolicy.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        maxRemindersPerTask: nextMax,
        defaultReminderMode: nextMode,
        defaultReminderIntervals: JSON.stringify(normalized.intervals),
        allowCreatorReminderOverride:
          dto.allowCreatorReminderOverride ?? prevEffective.allowCreatorReminderOverride,
        reminderSmartSuggestEnabled:
          dto.reminderSmartSuggestEnabled ?? prevEffective.reminderSmartSuggestEnabled,
        reminderChannels: JSON.stringify(
          dto.reminderChannels ?? prevEffective.reminderChannels,
        ),
      },
      update: {
        maxRemindersPerTask: nextMax,
        defaultReminderMode: nextMode,
        defaultReminderIntervals: JSON.stringify(normalized.intervals),
        ...(dto.allowCreatorReminderOverride !== undefined
          ? { allowCreatorReminderOverride: dto.allowCreatorReminderOverride }
          : {}),
        ...(dto.reminderSmartSuggestEnabled !== undefined
          ? { reminderSmartSuggestEnabled: dto.reminderSmartSuggestEnabled }
          : {}),
        ...(dto.reminderChannels !== undefined
          ? { reminderChannels: JSON.stringify(dto.reminderChannels) }
          : {}),
      },
    });

    // Keep legacy WorkspaceSettings.taskReminders aligned cleanly
    await this.prisma.workspaceSettings
      .upsert({
        where: { workspaceId },
        create: { workspaceId, taskReminders: nextMax > 0 },
        update: { taskReminders: nextMax > 0 },
      })
      .catch(() => null);

    // If maxRemindersPerTask === 0, cancel all currently pending reminders cleanly
    if (nextMax === 0) {
      await this.prisma.taskReminder
        .updateMany({
          where: { workspaceId, status: 'PENDING' },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            lastError: 'Workspace disabled deadline reminders (maxRemindersPerTask = 0).',
          },
        })
        .catch(() => null);
    }

    this.configService.invalidateWorkspaceCache(workspaceId);
    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'REMINDERS',
      action: 'task_settings.reminders.updated',
      previousValues: before,
      newValues: {
        maxRemindersPerTask: updated.maxRemindersPerTask,
        defaultReminderMode: updated.defaultReminderMode,
        defaultReminderIntervals: normalized.intervals,
        truncated: normalized.truncated,
      },
    });

    return {
      bundle: await this.getWorkspaceTaskSettingsBundle(userId, workspaceId),
      warnings: [
        ...(normalized.truncated
          ? [
              `Selection exceeded maximum limit (${nextMax}); retained reminders closest to task deadline.`,
            ]
          : []),
        ...(normalized.removedDuplicates ? ['Duplicate reminder intervals were deduplicated.'] : []),
      ],
    };
  }

  /**
   * TAB 01 — Dynamic WhatsApp Usage Estimator
   */
  async estimateWhatsAppReminderUsage(workspaceId: string, userId: string) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    const { effective } = await this.configService.resolveEffectiveConfiguration({ workspaceId });

    const [activeMembersCount, activeTasksWithDueCount, pendingScheduledCount, departmentsCount] =
      await Promise.all([
        this.prisma.workspaceMembership.count({
          where: { workspaceId, status: 'ACTIVE' },
        }),
        this.prisma.task.count({
          where: {
            workspaceId,
            deletedAt: null,
            isArchived: false,
            remindersDisabled: false,
            dueDate: { not: null },
            status: { category: { in: ['NOT_STARTED', 'ACTIVE'] } },
          },
        }),
        this.prisma.taskReminder.count({
          where: { workspaceId, status: 'PENDING', channels: { contains: 'WHATSAPP' } },
        }),
        this.prisma.department.count({
          where: { workspaceId, deletedAt: null },
        }),
      ]);

    const remindersPerTask =
      effective.maxRemindersPerTask === 0 || effective.defaultReminderMode === 'NO_REMINDER'
        ? 0
        : Math.min(effective.maxRemindersPerTask, effective.defaultReminderIntervals.length || 1);

    const estimatedPerTaskAvgAssignees = activeMembersCount > 0 ? Math.min(2, Math.max(1, Math.round(activeMembersCount / Math.max(1, departmentsCount)))) : 1;
    const estimatedMonthlyMessages =
      remindersPerTask * Math.max(activeTasksWithDueCount, 10) * estimatedPerTaskAvgAssignees;

    return {
      workspaceId,
      maxRemindersPerTask: effective.maxRemindersPerTask,
      defaultReminderMode: effective.defaultReminderMode,
      activeIntervals: effective.defaultReminderIntervals.map((m) => ({
        minutes: m,
        label: formatReminderOffsetLabel(m),
      })),
      activeMembersCount,
      activeTasksWithDueCount,
      pendingWhatsAppRemindersCount: pendingScheduledCount,
      estimatedMessagesPerTask: remindersPerTask * estimatedPerTaskAvgAssignees,
      estimatedMonthlyMessages,
      templateConfigured: Boolean(process.env.INTELLIX_TASK_REMINDER_TEMPLATE),
      accessTokenConfigured: Boolean(process.env.INTELLIX_ACCESS_TOKEN),
    };
  }

  /**
   * TAB 02 — Approval Policy Master Control & Rule Engine
   */
  async updateApprovalPolicy(
    userId: string,
    workspaceId: string,
    dto: UpdateApprovalPolicyDto,
  ) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE,
    );
    // PHX-006: a default approval workflow must be an active workflow of this workspace (null clears it).
    if (dto.defaultApprovalWorkflowId) {
      const workflow = await (this.prisma as any).approvalWorkflow.findFirst({
        where: { id: dto.defaultApprovalWorkflowId, workspaceId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!workflow) {
        throw new BadRequestException({
          code: 'INVALID_TASK_REFERENCE',
          message: 'The default approval workflow does not belong to this workspace.',
          field: 'defaultApprovalWorkflowId',
        });
      }
    }
    const { policy: before } = await this.configService.ensureWorkspacePolicyRecord(workspaceId);

    const updated = await (this.prisma as any).workspaceTaskPolicy.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        approvalMasterEnabled: dto.approvalMasterEnabled ?? false,
        defaultApprovalWorkflowId: dto.defaultApprovalWorkflowId ?? null,
        requireCommentOnApprove: dto.requireCommentOnApprove ?? false,
        requireCommentOnReject: dto.requireCommentOnReject ?? true,
        blockCompletionOnPendingAppr: dto.blockCompletionOnPendingApproval ?? true,
      },
      update: {
        ...(dto.approvalMasterEnabled !== undefined
          ? { approvalMasterEnabled: dto.approvalMasterEnabled }
          : {}),
        ...(dto.defaultApprovalWorkflowId !== undefined
          ? { defaultApprovalWorkflowId: dto.defaultApprovalWorkflowId }
          : {}),
        ...(dto.requireCommentOnApprove !== undefined
          ? { requireCommentOnApprove: dto.requireCommentOnApprove }
          : {}),
        ...(dto.requireCommentOnReject !== undefined
          ? { requireCommentOnReject: dto.requireCommentOnReject }
          : {}),
        ...(dto.blockCompletionOnPendingApproval !== undefined
          ? { blockCompletionOnPendingAppr: dto.blockCompletionOnPendingApproval }
          : {}),
      },
    });

    // Keep legacy WorkspaceSettings.requireTaskApproval & ApprovalSettings synced
    if (dto.approvalMasterEnabled !== undefined) {
      await this.prisma.workspaceSettings
        .upsert({
          where: { workspaceId },
          create: { workspaceId, requireTaskApproval: dto.approvalMasterEnabled },
          update: { requireTaskApproval: dto.approvalMasterEnabled },
        })
        .catch(() => null);
    }

    this.configService.invalidateWorkspaceCache(workspaceId);
    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'APPROVAL',
      action: 'task_settings.approval_policy.updated',
      previousValues: before,
      newValues: updated,
    });

    return this.getWorkspaceTaskSettingsBundle(userId, workspaceId);
  }

  async listApprovalRules(userId: string, workspaceId: string, includeArchived = false) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    const rows = await (this.prisma as any).taskApprovalRule.findMany({
      where: {
        workspaceId,
        ...(includeArchived ? {} : { isArchived: false }),
      },
      orderBy: [{ priorityOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((r: any) => this.formatApprovalRule(r));
  }

  private formatApprovalRule(row: any) {
    return {
      ...row,
      matchConditions: this.safeParse<Record<string, any>>(row.matchConditions, {}),
      triggerStatusIds: this.safeParse<string[]>(row.triggerStatusIds, []),
      approverConfig: this.safeParse<Record<string, any>>(row.approverConfig, {}),
    };
  }

  async createApprovalRule(userId: string, workspaceId: string, dto: CreateTaskApprovalRuleDto) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE,
    );
    if (dto.workflowId) {
      await this.assertScopedReferencesBelongToWorkspace(workspaceId, { workflowId: dto.workflowId });
    }

    const existingCount = await (this.prisma as any).taskApprovalRule.count({
      where: { workspaceId },
    });

    const created = await (this.prisma as any).taskApprovalRule.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        description: dto.description || null,
        priorityOrder: dto.priorityOrder ?? existingCount + 1,
        isActive: dto.isActive ?? true,
        workflowId: dto.workflowId || null,
        matchConditions: JSON.stringify(dto.matchConditions || {}),
        triggerMode: dto.triggerMode || 'ON_COMPLETION',
        triggerStatusIds: dto.triggerStatusIds ? JSON.stringify(dto.triggerStatusIds) : null,
        approverConfig: JSON.stringify(
          dto.approverConfig || {
            mode: 'SINGLE',
            approverType: 'WORKSPACE_OWNER',
            allowSelfApproval: false,
          },
        ),
        autoCompleteOnApprove: dto.autoCompleteOnApprove ?? true,
        fallbackBehavior: dto.fallbackBehavior || 'ESCALATE_TO_ADMIN',
        createdById: userId,
      },
    });

    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'APPROVAL_RULES',
      action: 'task_settings.approval_rule.created',
      newValues: created,
    });

    await this.approvalRules?.syncLegacyRule(created.id);
    return this.formatApprovalRule(created);
  }

  async updateApprovalRule(userId: string, ruleId: string, dto: UpdateTaskApprovalRuleDto) {
    const existing = await (this.prisma as any).taskApprovalRule.findUnique({
      where: { id: ruleId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'APPROVAL_RULE_NOT_FOUND', message: 'Approval rule not found.' });
    }
    await this.assertActorHasWorkspaceRuleVisibility(
      userId,
      existing.workspaceId,
      'APPROVAL_RULE_NOT_FOUND',
      'Approval rule not found.',
    );
    await this.assertSettingsManagePermission(
      userId,
      existing.workspaceId,
      PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE,
    );
    if (dto.workflowId) {
      await this.assertScopedReferencesBelongToWorkspace(existing.workspaceId, { workflowId: dto.workflowId });
    }

    const updateData = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.priorityOrder !== undefined ? { priorityOrder: dto.priorityOrder } : {}),
      ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      ...(dto.isArchived !== undefined ? { isArchived: dto.isArchived } : {}),
      ...(dto.workflowId !== undefined ? { workflowId: dto.workflowId } : {}),
      ...(dto.matchConditions !== undefined
        ? { matchConditions: JSON.stringify(dto.matchConditions) }
        : {}),
      ...(dto.triggerMode !== undefined ? { triggerMode: dto.triggerMode } : {}),
      ...(dto.triggerStatusIds !== undefined
        ? { triggerStatusIds: JSON.stringify(dto.triggerStatusIds) }
        : {}),
      ...(dto.approverConfig !== undefined
        ? { approverConfig: JSON.stringify(dto.approverConfig) }
        : {}),
      ...(dto.autoCompleteOnApprove !== undefined
        ? { autoCompleteOnApprove: dto.autoCompleteOnApprove }
        : {}),
      ...(dto.fallbackBehavior !== undefined
        ? { fallbackBehavior: dto.fallbackBehavior }
        : {}),
    };
    const res = await (this.prisma as any).taskApprovalRule.updateMany({
      where: { id: ruleId, workspaceId: existing.workspaceId },
      data: updateData,
    });
    if (res.count === 0) {
      throw new NotFoundException({ code: 'APPROVAL_RULE_NOT_FOUND', message: 'Approval rule not found.' });
    }
    const updated = await (this.prisma as any).taskApprovalRule.findFirstOrThrow({
      where: { id: ruleId, workspaceId: existing.workspaceId },
    });

    await this.configService.logSettingsAudit({
      workspaceId: existing.workspaceId,
      actorId: userId,
      section: 'APPROVAL_RULES',
      action: 'task_settings.approval_rule.updated',
      previousValues: existing,
      newValues: updated,
    });

    await this.approvalRules?.syncLegacyRule(ruleId);
    return this.formatApprovalRule(updated);
  }

  async reorderApprovalRules(
    userId: string,
    workspaceId: string,
    dto: ReorderApprovalRulesDto,
  ) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE,
    );

    await Promise.all(
      dto.orderedRuleIds.map((id, idx) =>
        (this.prisma as any).taskApprovalRule.updateMany({
          where: { id, workspaceId },
          data: { priorityOrder: idx + 1 },
        }),
      ),
    );

    return this.listApprovalRules(userId, workspaceId);
  }

  async deleteOrArchiveApprovalRule(userId: string, ruleId: string) {
    const existing = await (this.prisma as any).taskApprovalRule.findUnique({
      where: { id: ruleId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'APPROVAL_RULE_NOT_FOUND', message: 'Approval rule not found.' });
    }
    await this.assertActorHasWorkspaceRuleVisibility(
      userId,
      existing.workspaceId,
      'APPROVAL_RULE_NOT_FOUND',
      'Approval rule not found.',
    );
    await this.assertSettingsManagePermission(
      userId,
      existing.workspaceId,
      PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE,
    );

    const res = await (this.prisma as any).taskApprovalRule.updateMany({
      where: { id: ruleId, workspaceId: existing.workspaceId },
      data: { isActive: false, isArchived: true },
    });
    if (res.count === 0) {
      throw new NotFoundException({ code: 'APPROVAL_RULE_NOT_FOUND', message: 'Approval rule not found.' });
    }
    const archived = await (this.prisma as any).taskApprovalRule.findFirstOrThrow({
      where: { id: ruleId, workspaceId: existing.workspaceId },
    });

    await this.configService.logSettingsAudit({
      workspaceId: existing.workspaceId,
      actorId: userId,
      section: 'APPROVAL_RULES',
      action: 'task_settings.approval_rule.archived',
      previousValues: existing,
      newValues: archived,
    });

    await this.approvalRules?.syncLegacyRule(ruleId);
    return { success: true, rule: this.formatApprovalRule(archived) };
  }

  /**
   * Deterministically evaluates active TaskApprovalRules against task characteristics.
   */
  async findMatchingApprovalRuleForTask(
    workspaceId: string,
    candidate: {
      projectId?: string | null;
      departmentId?: string | null;
      departmentIds?: string[];
      assigneeIds?: string[];
      priority?: string | null;
      taskType?: string | null;
      labelIds?: string[];
      isRecurring?: boolean;
      parentTaskId?: string | null;
      statusId?: string | null;
      customValues?: Array<{ customFieldId: string; value: string }>;
    },
  ) {
    try {
      const rules = await (this.prisma as any).taskApprovalRule.findMany({
        where: { workspaceId, isActive: true, isArchived: false },
        orderBy: [{ priorityOrder: 'asc' }, { createdAt: 'asc' }],
      });

      for (const rawRule of rules) {
        const rule = this.formatApprovalRule(rawRule);
        if (this.doesTaskMatchApprovalCondition(rule.matchConditions, candidate)) {
          return rule;
        }
      }
      return null;
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const rules = (this.devStore.approvalRules.get(workspaceId) || []).filter(
          (r) => r.isActive && !r.isArchived,
        );
        for (const r of rules) {
          if (this.doesTaskMatchApprovalCondition(r.matchConditions || {}, candidate)) return r;
        }
        return null;
      }
      throw err;
    }
  }

  private doesTaskMatchApprovalCondition(
    cond: Record<string, any>,
    candidate: {
      projectId?: string | null;
      departmentId?: string | null;
      departmentIds?: string[];
      assigneeIds?: string[];
      priority?: string | null;
      taskType?: string | null;
      labelIds?: string[];
      isRecurring?: boolean;
      parentTaskId?: string | null;
      customValues?: Array<{ customFieldId: string; value: string }>;
    },
  ): boolean {
    if (!cond || Object.keys(cond).length === 0) return true;

    if (candidate.parentTaskId && cond.includeSubtasks === false) {
      return false;
    }

    if (Array.isArray(cond.projectIds) && cond.projectIds.length > 0) {
      if (!candidate.projectId || !cond.projectIds.includes(candidate.projectId)) return false;
    }

    if (Array.isArray(cond.departmentIds) && cond.departmentIds.length > 0) {
      const taskDepts = new Set([
        ...(candidate.departmentId ? [candidate.departmentId] : []),
        ...(candidate.departmentIds || []),
      ]);
      if (!cond.departmentIds.some((d: string) => taskDepts.has(d))) return false;
    }

    if (Array.isArray(cond.employeeIds) && cond.employeeIds.length > 0) {
      const assignees = new Set(candidate.assigneeIds || []);
      if (!cond.employeeIds.some((u: string) => assignees.has(u))) return false;
    }

    if (Array.isArray(cond.priorities) && cond.priorities.length > 0) {
      if (!candidate.priority || !cond.priorities.includes(candidate.priority)) return false;
    }

    if (Array.isArray(cond.taskTypes) && cond.taskTypes.length > 0) {
      if (!candidate.taskType || !cond.taskTypes.includes(candidate.taskType)) return false;
    }

    if (Array.isArray(cond.labelIds) && cond.labelIds.length > 0) {
      const labels = new Set(candidate.labelIds || []);
      if (!cond.labelIds.some((l: string) => labels.has(l))) return false;
    }

    if (cond.recurringOnly === true && !candidate.isRecurring) {
      return false;
    }

    if (Array.isArray(cond.customFieldFilters) && cond.customFieldFilters.length > 0) {
      const valMap = new Map(
        (candidate.customValues || []).map((cv) => [cv.customFieldId, cv.value]),
      );
      for (const cf of cond.customFieldFilters) {
        const val = valMap.get(cf.customFieldId);
        if (cf.operator === 'EQUALS' && val !== String(cf.value)) return false;
        if (cf.operator === 'NOT_EMPTY' && (!val || val.trim() === '')) return false;
      }
    }

    return true;
  }

  async simulateApprovalRule(
    userId: string,
    workspaceId: string,
    ruleId: string,
    dto: SimulateApprovalRuleDto,
  ) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    const rule = await (this.prisma as any).taskApprovalRule.findUnique({ where: { id: ruleId } });
    if (!rule || rule.workspaceId !== workspaceId) {
      throw new NotFoundException({ code: 'APPROVAL_RULE_NOT_FOUND', message: 'Approval rule not found.' });
    }

    let candidate: any = {
      projectId: dto.projectId || null,
      departmentId: dto.departmentId || null,
      priority: dto.priority || null,
      taskType: dto.taskType || null,
      assigneeIds: dto.assigneeIds || [],
      isRecurring: dto.isRecurring ?? false,
    };

    if (dto.taskId) {
      const task = await this.prisma.task.findUnique({
        where: { id: dto.taskId },
        include: {
          assignments: { select: { userId: true } },
          departments: { select: { departmentId: true } },
          labels: { select: { labelId: true } },
          customValues: { select: { customFieldId: true, value: true } },
        },
      });
      if (!task || task.workspaceId !== workspaceId) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found in workspace.' });
      }
      candidate = {
        projectId: task.projectId,
        departmentId: task.departmentId,
        departmentIds: task.departments.map((d) => d.departmentId),
        assigneeIds: task.assignments.map((a) => a.userId),
        priority: task.priority,
        taskType: task.taskType,
        labelIds: task.labels.map((l) => l.labelId),
        isRecurring: task.isRecurrenceOccurrence || Boolean(task.recurrenceSeriesId),
        parentTaskId: task.parentTaskId,
        customValues: task.customValues,
      };
    }

    const formatted = this.formatApprovalRule(rule);
    const matched = this.doesTaskMatchApprovalCondition(formatted.matchConditions, candidate);
    return {
      ruleId,
      ruleName: rule.name,
      matched,
      evaluatedInput: candidate,
      approverConfig: formatted.approverConfig,
      triggerMode: formatted.triggerMode,
    };
  }

  /**
   * TAB 03 — Update Checklist Settings Policy
   */
  async updateChecklistPolicy(
    userId: string,
    workspaceId: string,
    dto: UpdateChecklistPolicyDto,
  ) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_CHECKLISTS_MANAGE,
    );
    const { policy: before } = await this.configService.ensureWorkspacePolicyRecord(workspaceId);

    const updated = await (this.prisma as any).workspaceTaskPolicy.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        ...(dto.checklistShowPage !== undefined ? { checklistShowPage: dto.checklistShowPage } : {}),
        ...(dto.checklistAutoCompleteTask !== undefined
          ? { checklistAutoCompleteTask: dto.checklistAutoCompleteTask }
          : {}),
        ...(dto.checklistBlockCompletionOpen !== undefined
          ? { checklistBlockCompletionOpen: dto.checklistBlockCompletionOpen }
          : {}),
        ...(dto.checklistRequireApprovalItem !== undefined
          ? { checklistRequireApprovalItem: dto.checklistRequireApprovalItem }
          : {}),
        ...(dto.checklistReviewerStrategy !== undefined
          ? { checklistReviewerStrategy: dto.checklistReviewerStrategy }
          : {}),
        ...(dto.checklistDefaultReviewerUserId !== undefined
          ? { checklistDefaultReviewerUserId: dto.checklistDefaultReviewerUserId }
          : {}),
        ...(dto.checklistAllowSelfApproval !== undefined
          ? { checklistAllowSelfApproval: dto.checklistAllowSelfApproval }
          : {}),
        ...(dto.checklistRequireProof !== undefined
          ? { checklistRequireProof: dto.checklistRequireProof }
          : {}),
        ...(dto.checklistAllowedProofTypes !== undefined
          ? { checklistAllowedProofTypes: JSON.stringify(dto.checklistAllowedProofTypes) }
          : {}),
        ...(dto.checklistProofCustomSchema !== undefined
          ? {
              checklistProofCustomSchema: dto.checklistProofCustomSchema
                ? JSON.stringify(dto.checklistProofCustomSchema)
                : null,
            }
          : {}),
        ...(dto.checklistAllowItemOverride !== undefined
          ? { checklistAllowItemOverride: dto.checklistAllowItemOverride }
          : {}),
      },
      update: {
        ...(dto.checklistShowPage !== undefined ? { checklistShowPage: dto.checklistShowPage } : {}),
        ...(dto.checklistAutoCompleteTask !== undefined
          ? { checklistAutoCompleteTask: dto.checklistAutoCompleteTask }
          : {}),
        ...(dto.checklistBlockCompletionOpen !== undefined
          ? { checklistBlockCompletionOpen: dto.checklistBlockCompletionOpen }
          : {}),
        ...(dto.checklistRequireApprovalItem !== undefined
          ? { checklistRequireApprovalItem: dto.checklistRequireApprovalItem }
          : {}),
        ...(dto.checklistReviewerStrategy !== undefined
          ? { checklistReviewerStrategy: dto.checklistReviewerStrategy }
          : {}),
        ...(dto.checklistDefaultReviewerUserId !== undefined
          ? { checklistDefaultReviewerUserId: dto.checklistDefaultReviewerUserId }
          : {}),
        ...(dto.checklistAllowSelfApproval !== undefined
          ? { checklistAllowSelfApproval: dto.checklistAllowSelfApproval }
          : {}),
        ...(dto.checklistRequireProof !== undefined
          ? { checklistRequireProof: dto.checklistRequireProof }
          : {}),
        ...(dto.checklistAllowedProofTypes !== undefined
          ? { checklistAllowedProofTypes: JSON.stringify(dto.checklistAllowedProofTypes) }
          : {}),
        ...(dto.checklistProofCustomSchema !== undefined
          ? {
              checklistProofCustomSchema: dto.checklistProofCustomSchema
                ? JSON.stringify(dto.checklistProofCustomSchema)
                : null,
            }
          : {}),
        ...(dto.checklistAllowItemOverride !== undefined
          ? { checklistAllowItemOverride: dto.checklistAllowItemOverride }
          : {}),
      },
    });

    this.configService.invalidateWorkspaceCache(workspaceId);
    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'CHECKLISTS',
      action: 'task_settings.checklists.updated',
      previousValues: before,
      newValues: updated,
    });

    return this.getWorkspaceTaskSettingsBundle(userId, workspaceId);
  }

  /**
   * TAB 04 — Update Filters & Default Due Time Settings (Workspace-level)
   */
  async updateFiltersDefaultsPolicy(
    userId: string,
    workspaceId: string,
    dto: UpdateFiltersDefaultsPolicyDto,
  ) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_FILTERS_MANAGE,
    );
    const { policy: before } = await this.configService.ensureWorkspacePolicyRecord(workspaceId);

    const preset = dto.defaultDueTimePreset;
    const resolvedTime =
      dto.defaultDueTime ||
      (preset && DEFAULT_DUE_TIME_PRESETS[preset] ? DEFAULT_DUE_TIME_PRESETS[preset] : undefined);
    const stamp = resolvedTime
      ? { defaultDueTimeUpdatedBy: userId, defaultDueTimeUpdatedAt: new Date() }
      : {};

    const updated = await (this.prisma as any).workspaceTaskPolicy.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        ...stamp,
        ...(resolvedTime ? { defaultDueTime: resolvedTime } : {}),
        ...(preset ? { defaultDueTimePreset: preset } : {}),
        ...(dto.allowPersonalDueTimeOverride !== undefined
          ? { allowPersonalDueTimeOverride: dto.allowPersonalDueTimeOverride }
          : {}),
        ...(dto.defaultTaskViewFilter !== undefined
          ? { defaultTaskViewFilter: dto.defaultTaskViewFilter }
          : {}),
      },
      update: {
        ...stamp,
        ...(resolvedTime ? { defaultDueTime: resolvedTime } : {}),
        ...(preset ? { defaultDueTimePreset: preset } : {}),
        ...(dto.allowPersonalDueTimeOverride !== undefined
          ? { allowPersonalDueTimeOverride: dto.allowPersonalDueTimeOverride }
          : {}),
        ...(dto.defaultTaskViewFilter !== undefined
          ? { defaultTaskViewFilter: dto.defaultTaskViewFilter }
          : {}),
      },
    });

    this.configService.invalidateWorkspaceCache(workspaceId);
    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'FILTERS_DEFAULTS',
      action: 'task_settings.filters_defaults.updated',
      previousValues: before,
      newValues: updated,
    });

    return this.getWorkspaceTaskSettingsBundle(userId, workspaceId);
  }

  /**
   * TAB 04 / TAB 01 — Personal Preference Overrides (Just Me — Overrides Workspace Default Due Time / Reminder Mode)
   */
  async updatePersonalTaskPreferences(
    userId: string,
    workspaceId: string,
    dto: UpdatePersonalTaskPreferencesDto,
  ) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    const { effective } = await this.configService.resolveEffectiveConfiguration({ workspaceId });

    if (
      dto.defaultDueTimeOverride !== undefined &&
      dto.defaultDueTimeOverride !== null &&
      !effective.allowPersonalDueTimeOverride
    ) {
      throw new ForbiddenException({
        code: 'PERSONAL_DUE_TIME_RESTRICTED',
        message: 'Workspace administrator has restricted personal due time overrides.',
      });
    }

    if (dto.defaultDueTimeOverride !== undefined) {
      const value = { defaultDueTimeOverride: dto.defaultDueTimeOverride ?? null, defaultDueTimeUpdatedAt: new Date() };
      await this.prisma.userWorkspaceState.upsert({
        where: { userId_workspaceId: { userId, workspaceId } },
        create: { userId, workspaceId, ...value },
        update: value,
      });
    }
    const updated = await (this.prisma as any).userWorkspacePreference.upsert({
      where: { userId },
      create: {
        userId,
        lastActiveWorkspaceId: workspaceId,
        reminderDefaultModeOverride: dto.reminderDefaultModeOverride ?? null,
        defaultSavedViewId: dto.defaultSavedViewId ?? null,
      },
      update: {
        ...(dto.reminderDefaultModeOverride !== undefined
          ? { reminderDefaultModeOverride: dto.reminderDefaultModeOverride }
          : {}),
        ...(dto.defaultSavedViewId !== undefined
          ? { defaultSavedViewId: dto.defaultSavedViewId }
          : {}),
      },
    });

    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'FILTERS_DEFAULTS',
      scopeType: 'PERSONAL',
      scopeId: userId,
      action: 'task_settings.personal_preferences.updated',
      newValues: {
        ...updated,
        ...(dto.defaultDueTimeOverride !== undefined ? { defaultDueTimeOverride: dto.defaultDueTimeOverride } : {}),
      },
    });

    return this.getWorkspaceTaskSettingsBundle(userId, workspaceId);
  }

  // ------------------------------------------------------------------ Default due time

  private presetOf(time: string): string {
    return Object.entries(DEFAULT_DUE_TIME_PRESETS).find(([, t]) => t === time)?.[0] || 'CUSTOM';
  }

  /** Workspace time, own time and what a new task of this person gets. */
  async getDueTimeSettings(userId: string, workspaceId: string) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    const [everyone, mine, record] = await Promise.all([
      this.deadlines.defaultTime(workspaceId, null),
      this.deadlines.defaultTime(workspaceId, userId),
      this.configService.ensureWorkspacePolicyRecord(workspaceId),
    ]);
    const policy = record.policy;
    const [personal, canManage, editor] = await Promise.all([
      this.configService.personalDueTime(userId, workspaceId),
      this.canManageDueTime(userId, workspaceId),
      policy?.defaultDueTimeUpdatedBy
        ? this.prisma.user.findUnique({ where: { id: policy.defaultDueTimeUpdatedBy }, select: { displayName: true } })
        : null,
    ]);
    return {
      timezone: everyone.timezone,
      workspace: {
        time: everyone.time,
        preset: this.presetOf(everyone.time),
        allowPersonal: policy?.allowPersonalDueTimeOverride !== false,
        updatedAt: policy?.defaultDueTimeUpdatedAt ?? null,
        updatedBy: editor?.displayName ?? null,
        canManage,
      },
      personal: { time: personal, preset: personal ? this.presetOf(personal) : null },
      effective: { time: mine.time, source: mine.source },
    };
  }

  private async canManageDueTime(userId: string, workspaceId: string): Promise<boolean> {
    const [specific, general] = await Promise.all([
      this.authz.can(userId, PermissionKey.TASK_SETTINGS_FILTERS_MANAGE, { workspaceId }).catch(() => false),
      this.authz.can(userId, PermissionKey.SETTINGS_UPDATE, { workspaceId }).catch(() => false),
    ]);
    return specific || general;
  }

  async setWorkspaceDueTime(userId: string, workspaceId: string, dto: { time?: string; allowPersonal?: boolean }) {
    await this.assertSettingsManagePermission(userId, workspaceId, PermissionKey.TASK_SETTINGS_FILTERS_MANAGE);
    const { policy } = await this.configService.ensureWorkspacePolicyRecord(workspaceId);
    const data = {
      ...(dto.time
        ? {
            defaultDueTime: dto.time,
            defaultDueTimePreset: this.presetOf(dto.time),
            defaultDueTimeUpdatedBy: userId,
            defaultDueTimeUpdatedAt: new Date(),
          }
        : {}),
      ...(dto.allowPersonal !== undefined ? { allowPersonalDueTimeOverride: dto.allowPersonal } : {}),
    };
    const updated = await this.prisma.workspaceTaskPolicy.upsert({
      where: { workspaceId },
      create: { workspaceId, ...data },
      update: data,
    });
    this.configService.invalidateWorkspaceCache(workspaceId);
    const picked = (p: { defaultDueTime?: string; allowPersonalDueTimeOverride?: boolean } | null) => ({
      defaultDueTime: p?.defaultDueTime,
      allowPersonalDueTimeOverride: p?.allowPersonalDueTimeOverride,
    });
    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'DUE_TIME',
      action: 'task_settings.due_time.updated',
      previousValues: picked(policy),
      newValues: picked(updated),
    });
    return this.getDueTimeSettings(userId, workspaceId);
  }

  async setPersonalDueTime(userId: string, workspaceId: string, time: string | null) {
    await this.updatePersonalTaskPreferences(userId, workspaceId, { defaultDueTimeOverride: time });
    return this.getDueTimeSettings(userId, workspaceId);
  }

  /** What a date (and time) picked in a form would become. */
  async previewDeadline(
    userId: string,
    workspaceId: string,
    q: { date: string; time?: string; projectId?: string; departmentId?: string; templateId?: string },
  ) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    if (q.projectId || q.departmentId || q.templateId) {
      await this.assertScopedReferencesBelongToWorkspace(workspaceId, {
        projectId: q.projectId,
        departmentId: q.departmentId,
        templateId: q.templateId,
      });
    }
    return this.deadlines.resolve({
      workspaceId,
      creatorId: userId,
      dueDate: q.time ? `${q.date}T${q.time}` : q.date,
      hasExplicitTime: Boolean(q.time),
      projectId: q.projectId,
      departmentId: q.departmentId,
      templateId: q.templateId,
    });
  }

  /**
   * TAB 05 — Update Workload Criteria & Thresholds with strict continuity/increasing validation
   */
  async updateWorkloadPolicy(
    userId: string,
    workspaceId: string,
    dto: UpdateWorkloadPolicyDto,
  ) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_WORKLOAD_MANAGE,
    );
    const { policy: before, effective } = await (async () => {
      const rec = await this.configService.ensureWorkspacePolicyRecord(workspaceId);
      const res = await this.configService.resolveEffectiveConfiguration({ workspaceId });
      return { policy: rec.policy, effective: res.effective };
    })();

    const freeMax = dto.workloadFreeMax ?? effective.workloadFreeMax;
    const balMin = dto.workloadBalancedMin ?? effective.workloadBalancedMin;
    const balMax = dto.workloadBalancedMax ?? effective.workloadBalancedMax;
    const busyMin = dto.workloadBusyMin ?? effective.workloadBusyMin;
    const busyMax = dto.workloadBusyMax ?? effective.workloadBusyMax;
    const overMin = dto.workloadOverloadedMin ?? effective.workloadOverloadedMin;

    // Strict increasing & non-overlapping range validation
    if (
      freeMax < 0 ||
      balMin < 1 ||
      balMin <= freeMax ||
      balMax < balMin ||
      busyMin <= balMax ||
      busyMax < busyMin ||
      overMin <= busyMax
    ) {
      throw new BadRequestException({
        code: 'INVALID_WORKLOAD_THRESHOLDS',
        message:
          'Workload thresholds must satisfy 0 <= Free Max < Balanced Min <= Balanced Max < Busy Min <= Busy Max < Overloaded Min, with Balanced Min >= 1.',
      });
    }

    const updated = await (this.prisma as any).workspaceTaskPolicy.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        workloadFreeMax: freeMax,
        workloadBalancedMin: balMin,
        workloadBalancedMax: balMax,
        workloadBusyMin: busyMin,
        workloadBusyMax: busyMax,
        workloadOverloadedMin: overMin,
        workloadCalculationMode: dto.workloadCalculationMode ?? effective.workloadCalculationMode,
        workloadIncludedCategories: JSON.stringify(
          dto.workloadIncludedCategories ?? effective.workloadIncludedCategories,
        ),
        workloadIncludedStatusIds: dto.workloadIncludedStatusIds
          ? JSON.stringify(dto.workloadIncludedStatusIds)
          : null,
        workloadIncludeSubtasks: dto.workloadIncludeSubtasks ?? effective.workloadIncludeSubtasks,
        workloadPriorityWeights: JSON.stringify(
          dto.workloadPriorityWeights ?? effective.workloadPriorityWeights,
        ),
        workloadOverloadAction: dto.workloadOverloadAction ?? effective.workloadOverloadAction,
      },
      update: {
        workloadFreeMax: freeMax,
        workloadBalancedMin: balMin,
        workloadBalancedMax: balMax,
        workloadBusyMin: busyMin,
        workloadBusyMax: busyMax,
        workloadOverloadedMin: overMin,
        ...(dto.workloadCalculationMode !== undefined
          ? { workloadCalculationMode: dto.workloadCalculationMode }
          : {}),
        ...(dto.workloadIncludedCategories !== undefined
          ? { workloadIncludedCategories: JSON.stringify(dto.workloadIncludedCategories) }
          : {}),
        ...(dto.workloadIncludedStatusIds !== undefined
          ? { workloadIncludedStatusIds: JSON.stringify(dto.workloadIncludedStatusIds) }
          : {}),
        ...(dto.workloadIncludeSubtasks !== undefined
          ? { workloadIncludeSubtasks: dto.workloadIncludeSubtasks }
          : {}),
        ...(dto.workloadPriorityWeights !== undefined
          ? { workloadPriorityWeights: JSON.stringify(dto.workloadPriorityWeights) }
          : {}),
        ...(dto.workloadOverloadAction !== undefined
          ? { workloadOverloadAction: dto.workloadOverloadAction }
          : {}),
      },
    });

    this.configService.invalidateWorkspaceCache(workspaceId);
    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'WORKLOAD',
      action: 'task_settings.workload.updated',
      previousValues: before,
      newValues: updated,
    });

    return this.getWorkspaceTaskSettingsBundle(userId, workspaceId);
  }

  /**
   * TAB 06 — Time Tracking Policy & Rule Management
   */
  async updateTimeTrackingPolicy(
    userId: string,
    workspaceId: string,
    dto: UpdateTimeTrackingPolicyDto,
  ) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_TIME_TRACKING_MANAGE,
    );
    const { policy: before } = await this.configService.ensureWorkspacePolicyRecord(workspaceId);

    const updated = await (this.prisma as any).workspaceTaskPolicy.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        ...(dto.timeTrackingEnabled !== undefined ? { timeTrackingEnabled: dto.timeTrackingEnabled } : {}),
        ...(dto.autoStartTimerOnInProgress !== undefined
          ? { autoStartTimerOnInProgress: dto.autoStartTimerOnInProgress }
          : {}),
        ...(dto.allowSimultaneousTimers !== undefined
          ? { allowSimultaneousTimers: dto.allowSimultaneousTimers }
          : {}),
        ...(dto.autoPauseRunningTimers !== undefined
          ? { autoPauseRunningTimers: dto.autoPauseRunningTimers }
          : {}),
        ...(dto.requireEstimateForAutoTrack !== undefined
          ? { requireEstimateForAutoTrack: dto.requireEstimateForAutoTrack }
          : {}),
        ...(dto.requireApprovalForManualEdits !== undefined
          ? { requireApprovalForManualEdits: dto.requireApprovalForManualEdits }
          : {}),
        ...(dto.timeAlertPercent1 !== undefined ? { timeAlertPercent1: dto.timeAlertPercent1 } : {}),
        ...(dto.timeAlertPercent2 !== undefined ? { timeAlertPercent2: dto.timeAlertPercent2 } : {}),
        ...(dto.timeAlertOnExceeded !== undefined ? { timeAlertOnExceeded: dto.timeAlertOnExceeded } : {}),
        ...(dto.trackingRulePriorityStrategy !== undefined
          ? { trackingRulePriorityStrategy: dto.trackingRulePriorityStrategy }
          : {}),
      },
      update: {
        ...(dto.timeTrackingEnabled !== undefined ? { timeTrackingEnabled: dto.timeTrackingEnabled } : {}),
        ...(dto.autoStartTimerOnInProgress !== undefined
          ? { autoStartTimerOnInProgress: dto.autoStartTimerOnInProgress }
          : {}),
        ...(dto.allowSimultaneousTimers !== undefined
          ? { allowSimultaneousTimers: dto.allowSimultaneousTimers }
          : {}),
        ...(dto.autoPauseRunningTimers !== undefined
          ? { autoPauseRunningTimers: dto.autoPauseRunningTimers }
          : {}),
        ...(dto.requireEstimateForAutoTrack !== undefined
          ? { requireEstimateForAutoTrack: dto.requireEstimateForAutoTrack }
          : {}),
        ...(dto.requireApprovalForManualEdits !== undefined
          ? { requireApprovalForManualEdits: dto.requireApprovalForManualEdits }
          : {}),
        ...(dto.timeAlertPercent1 !== undefined ? { timeAlertPercent1: dto.timeAlertPercent1 } : {}),
        ...(dto.timeAlertPercent2 !== undefined ? { timeAlertPercent2: dto.timeAlertPercent2 } : {}),
        ...(dto.timeAlertOnExceeded !== undefined ? { timeAlertOnExceeded: dto.timeAlertOnExceeded } : {}),
        ...(dto.trackingRulePriorityStrategy !== undefined
          ? { trackingRulePriorityStrategy: dto.trackingRulePriorityStrategy }
          : {}),
      },
    });

    this.configService.invalidateWorkspaceCache(workspaceId);
    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'TIME_TRACKING',
      action: 'task_settings.time_tracking.updated',
      previousValues: before,
      newValues: updated,
    });

    return this.getWorkspaceTaskSettingsBundle(userId, workspaceId);
  }

  async listTimeTrackingRules(userId: string, workspaceId: string) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    const rules = await (this.prisma as any).taskTimeTrackingRule.findMany({
      where: { workspaceId },
      orderBy: [{ priorityOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const now = new Date();
    return rules.map((r: any) => ({
      ...r,
      effectiveStatus:
        r.status === 'ACTIVE' &&
        r.durationMode === 'FIXED_PERIOD' &&
        r.effectiveUntil &&
        new Date(r.effectiveUntil) < now
          ? 'EXPIRED'
          : r.status,
    }));
  }

  async createTimeTrackingRule(userId: string, workspaceId: string, dto: CreateTimeTrackingRuleDto) {
    await this.assertSettingsManagePermission(
      userId,
      workspaceId,
      PermissionKey.TASK_SETTINGS_TIME_TRACKING_MANAGE,
    );
    await this.assertTimeTrackingTargetBelongsToWorkspace(workspaceId, dto.applyToType, dto.targetId);

    if (
      dto.durationMode === 'FIXED_PERIOD' &&
      dto.effectiveFrom &&
      dto.effectiveUntil &&
      new Date(dto.effectiveUntil) <= new Date(dto.effectiveFrom)
    ) {
      throw new BadRequestException({
        code: 'INVALID_RULE_DATES',
        message: 'Rule end date must be after start date.',
      });
    }

    const existingCount = await (this.prisma as any).taskTimeTrackingRule.count({
      where: { workspaceId },
    });

    const created = await (this.prisma as any).taskTimeTrackingRule.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        applyToType: dto.applyToType,
        targetId: dto.targetId || null,
        targetValue: dto.targetValue || null,
        targetLabel: dto.targetLabel || null,
        effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date(),
        durationMode: dto.durationMode || 'ONGOING',
        effectiveUntil: dto.effectiveUntil ? new Date(dto.effectiveUntil) : null,
        status: dto.status || 'ACTIVE',
        autoStartOnStatus: dto.autoStartOnStatus || 'IN_PROGRESS',
        autoStopOnExit: dto.autoStopOnExit ?? true,
        priorityOrder: dto.priorityOrder ?? existingCount + 1,
        isBillableDefault: dto.isBillableDefault ?? true,
        allowManualOverride: dto.allowManualOverride ?? true,
        createdById: userId,
      },
    });

    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'TIME_TRACKING_RULES',
      action: 'task_settings.time_tracking_rule.created',
      newValues: created,
    });

    return created;
  }

  async updateTimeTrackingRule(userId: string, ruleId: string, dto: UpdateTimeTrackingRuleDto) {
    const existing = await (this.prisma as any).taskTimeTrackingRule.findUnique({
      where: { id: ruleId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'TRACKING_RULE_NOT_FOUND', message: 'Time tracking rule not found.' });
    }
    await this.assertActorHasWorkspaceRuleVisibility(
      userId,
      existing.workspaceId,
      'TRACKING_RULE_NOT_FOUND',
      'Time tracking rule not found.',
    );
    await this.assertSettingsManagePermission(
      userId,
      existing.workspaceId,
      PermissionKey.TASK_SETTINGS_TIME_TRACKING_MANAGE,
    );
    const effectiveApplyType = dto.applyToType ?? existing.applyToType;
    const effectiveTargetId = dto.targetId !== undefined ? dto.targetId : existing.targetId;
    if (dto.applyToType !== undefined || dto.targetId !== undefined) {
      await this.assertTimeTrackingTargetBelongsToWorkspace(existing.workspaceId, effectiveApplyType, effectiveTargetId);
    }

    const updateData = {
      ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
      ...(dto.applyToType !== undefined ? { applyToType: dto.applyToType } : {}),
      ...(dto.targetId !== undefined ? { targetId: dto.targetId } : {}),
      ...(dto.targetValue !== undefined ? { targetValue: dto.targetValue } : {}),
      ...(dto.targetLabel !== undefined ? { targetLabel: dto.targetLabel } : {}),
      ...(dto.effectiveFrom !== undefined
        ? { effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : null }
        : {}),
      ...(dto.durationMode !== undefined ? { durationMode: dto.durationMode } : {}),
      ...(dto.effectiveUntil !== undefined
        ? { effectiveUntil: dto.effectiveUntil ? new Date(dto.effectiveUntil) : null }
        : {}),
      ...(dto.overrideStatus || dto.status
        ? { status: dto.overrideStatus || dto.status }
        : {}),
      ...(dto.autoStartOnStatus !== undefined ? { autoStartOnStatus: dto.autoStartOnStatus } : {}),
      ...(dto.autoStopOnExit !== undefined ? { autoStopOnExit: dto.autoStopOnExit } : {}),
      ...(dto.priorityOrder !== undefined ? { priorityOrder: dto.priorityOrder } : {}),
      ...(dto.isBillableDefault !== undefined ? { isBillableDefault: dto.isBillableDefault } : {}),
      ...(dto.allowManualOverride !== undefined ? { allowManualOverride: dto.allowManualOverride } : {}),
    };
    const res = await (this.prisma as any).taskTimeTrackingRule.updateMany({
      where: { id: ruleId, workspaceId: existing.workspaceId },
      data: updateData,
    });
    if (res.count === 0) {
      throw new NotFoundException({ code: 'TRACKING_RULE_NOT_FOUND', message: 'Time tracking rule not found.' });
    }
    const updated = await (this.prisma as any).taskTimeTrackingRule.findFirstOrThrow({
      where: { id: ruleId, workspaceId: existing.workspaceId },
    });

    await this.configService.logSettingsAudit({
      workspaceId: existing.workspaceId,
      actorId: userId,
      section: 'TIME_TRACKING_RULES',
      action: 'task_settings.time_tracking_rule.updated',
      previousValues: existing,
      newValues: updated,
    });

    return updated;
  }

  async deleteTimeTrackingRule(userId: string, ruleId: string) {
    const existing = await (this.prisma as any).taskTimeTrackingRule.findUnique({
      where: { id: ruleId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'TRACKING_RULE_NOT_FOUND', message: 'Time tracking rule not found.' });
    }
    await this.assertActorHasWorkspaceRuleVisibility(
      userId,
      existing.workspaceId,
      'TRACKING_RULE_NOT_FOUND',
      'Time tracking rule not found.',
    );
    await this.assertSettingsManagePermission(
      userId,
      existing.workspaceId,
      PermissionKey.TASK_SETTINGS_TIME_TRACKING_MANAGE,
    );

    await (this.prisma as any).taskTimeTrackingRule.deleteMany({
      where: { id: ruleId, workspaceId: existing.workspaceId },
    });
    await this.configService.logSettingsAudit({
      workspaceId: existing.workspaceId,
      actorId: userId,
      section: 'TIME_TRACKING_RULES',
      action: 'task_settings.time_tracking_rule.deleted',
      previousValues: existing,
    });
    return { success: true };
  }

  /**
   * Matches the highest-priority active time tracking rule for a task & assignee.
   */
  async matchTimeTrackingRuleForTask(
    workspaceId: string,
    task: {
      projectId?: string | null;
      departmentId?: string | null;
      priority?: string;
      taskType?: string;
      assignments?: Array<{ userId: string }>;
      departments?: Array<{ departmentId: string }>;
    },
    actorUserId: string,
  ) {
    const rules = await (this.prisma as any).taskTimeTrackingRule.findMany({
      where: { workspaceId, status: 'ACTIVE' },
      orderBy: [{ priorityOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const now = new Date();
    const activeRules = rules.filter((r: any) => {
      if (r.effectiveFrom && new Date(r.effectiveFrom) > now) return false;
      if (r.durationMode === 'FIXED_PERIOD' && r.effectiveUntil && new Date(r.effectiveUntil) < now) {
        return false;
      }
      return true;
    });

    const specificityRank: Record<string, number> = {
      EMPLOYEE: 1,
      PROJECT: 2,
      DEPARTMENT: 3,
      TEAM: 4,
      TASK_TYPE: 5,
      PRIORITY: 6,
      WORKSPACE: 7,
    };

    const taskDeptIds = new Set([
      ...(task.departmentId ? [task.departmentId] : []),
      ...(task.departments?.map((d) => d.departmentId) || []),
    ]);
    const taskAssigneeIds = new Set(task.assignments?.map((a) => a.userId) || []);
    taskAssigneeIds.add(actorUserId);

    const matching = activeRules.filter((r: any) => {
      switch (r.applyToType) {
        case 'WORKSPACE':
          return true;
        case 'EMPLOYEE':
          return Boolean(r.targetId && taskAssigneeIds.has(r.targetId));
        case 'PROJECT':
          return Boolean(r.targetId && task.projectId === r.targetId);
        case 'DEPARTMENT':
          return Boolean(r.targetId && taskDeptIds.has(r.targetId));
        case 'TASK_TYPE':
          return Boolean(r.targetValue && task.taskType === r.targetValue);
        case 'PRIORITY':
          return Boolean(r.targetValue && task.priority === r.targetValue);
        default:
          return true;
      }
    });

    matching.sort(
      (a: any, b: any) =>
        (specificityRank[a.applyToType] ?? 99) - (specificityRank[b.applyToType] ?? 99) ||
        a.priorityOrder - b.priorityOrder,
    );

    return matching[0] || null;
  }

  /**
   * Scoped Configuration Overrides (Department, Project, Template) & Restore Inherited Defaults
   */
  async listScopedOverrides(userId: string, workspaceId: string, scopeType?: string) {
    await this.assertWorkspaceMembership(userId, workspaceId);
    const list = await (this.prisma as any).scopedTaskConfigOverride.findMany({
      where: { workspaceId, ...(scopeType ? { scopeType } : {}) },
      orderBy: { updatedAt: 'desc' },
    });
    return list.map((item: any) => ({
      ...item,
      settings: this.safeParse<Record<string, any>>(item.settingsJson, {}),
    }));
  }

  async upsertScopedOverride(
    userId: string,
    workspaceId: string,
    dto: UpsertScopedConfigOverrideDto,
  ) {
    await this.assertSettingsManagePermission(userId, workspaceId, PermissionKey.SETTINGS_UPDATE);
    const scopeUpper = String(dto.scopeType || '').toUpperCase();
    if (scopeUpper === 'DEPARTMENT') {
      await this.assertScopedReferencesBelongToWorkspace(workspaceId, { departmentId: dto.scopeId });
    } else if (scopeUpper === 'PROJECT') {
      await this.assertScopedReferencesBelongToWorkspace(workspaceId, { projectId: dto.scopeId });
    } else if (scopeUpper === 'TEMPLATE') {
      await this.assertScopedReferencesBelongToWorkspace(workspaceId, { templateId: dto.scopeId });
    } else {
      throw new BadRequestException({
        code: 'INVALID_OVERRIDE_SCOPE',
        message: 'scopeType must be DEPARTMENT, PROJECT, or TEMPLATE.',
      });
    }

    const { effective: wsEffective } = await this.configService.resolveEffectiveConfiguration({
      workspaceId,
    });
    const sanitized: Record<string, any> = { ...dto.settings };
    if (
      sanitized.maxRemindersPerTask !== undefined &&
      Number(sanitized.maxRemindersPerTask) > wsEffective.maxRemindersPerTask
    ) {
      sanitized.maxRemindersPerTask = wsEffective.maxRemindersPerTask;
    }

    const saved = await (this.prisma as any).scopedTaskConfigOverride.upsert({
      where: {
        workspaceId_scopeType_scopeId: {
          workspaceId,
          scopeType: dto.scopeType,
          scopeId: dto.scopeId,
        },
      },
      create: {
        workspaceId,
        scopeType: dto.scopeType,
        scopeId: dto.scopeId,
        settingsJson: JSON.stringify(sanitized),
        updatedById: userId,
      },
      update: {
        settingsJson: JSON.stringify(sanitized),
        updatedById: userId,
      },
    });

    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'SCOPED_OVERRIDE',
      scopeType: dto.scopeType,
      scopeId: dto.scopeId,
      action: 'task_settings.scoped_override.saved',
      newValues: sanitized,
    });

    return {
      ...saved,
      settings: sanitized,
    };
  }

  async resetScopedOverride(
    userId: string,
    workspaceId: string,
    scopeType: string,
    scopeId: string,
  ) {
    await this.assertSettingsManagePermission(userId, workspaceId, PermissionKey.SETTINGS_UPDATE);
    await (this.prisma as any).scopedTaskConfigOverride.deleteMany({
      where: { workspaceId, scopeType, scopeId },
    });
    await this.configService.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'SCOPED_OVERRIDE',
      scopeType,
      scopeId,
      action: 'task_settings.scoped_override.reset_to_inherited',
    });
    return { success: true };
  }

  async getAuditLogs(userId: string, workspaceId: string, section?: string) {
    const [canAudit, canView] = await Promise.all([
      this.authz.can(userId, PermissionKey.AUDIT_READ, { workspaceId }).catch(() => false),
      this.authz.can(userId, PermissionKey.TASK_SETTINGS_VIEW, { workspaceId }).catch(() => false),
    ]);
    if (!canAudit && !canView) {
      throw new ForbiddenException({ code: 'AUDIT_READ_DENIED', message: 'Insufficient permission to view audit logs.' });
    }

    return (this.prisma as any).taskSettingsAuditLog.findMany({
      where: { workspaceId, ...(section ? { section } : {}) },
      include: {
        actor: { select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
}
