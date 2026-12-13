import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  ConfigOriginLevel,
  PLATFORM_DEFAULT_TASK_POLICY,
  ResolvedTaskPolicyState,
  normalizeAndCapReminderIntervals,
} from '../task-settings.constants';

export interface ResolutionContextInput {
  workspaceId: string;
  departmentId?: string | null;
  projectId?: string | null;
  templateId?: string | null;
  userId?: string | null;
  taskOverrides?: {
    maxReminders?: number;
    defaultDueTime?: string;
    approvalRequired?: boolean;
    checklistRequireProof?: boolean;
    checklistRequireApprovalItem?: boolean;
    checklistBlockCompletionOpen?: boolean;
  } | null;
}

export interface ResolvedTaskConfigurationResult {
  effective: ResolvedTaskPolicyState;
  sources: Record<keyof ResolvedTaskPolicyState, ConfigOriginLevel>;
  workspaceTimezone: string;
  layersApplied: Array<{ level: ConfigOriginLevel; scopeId?: string | null; keysOverridden: string[] }>;
  mandatoryFloors: {
    maxRemindersCeiling: number;
    approvalMandatory: boolean;
    checklistBlockCompletionMandatory: boolean;
    checklistApprovalMandatory: boolean;
    checklistProofMandatory: boolean;
    selfApprovalLockedOff: boolean;
  };
  capabilities?: {
    canView: boolean;
    canManageReminders: boolean;
    canManageApprovals: boolean;
    canManageChecklists: boolean;
    canReviewChecklists: boolean;
    canManageFilters: boolean;
    canManageWorkload: boolean;
    canManageTimeTracking: boolean;
    canApproveTimeLogs: boolean;
    canManageFields: boolean;
    canEditPersonalPreferences: boolean;
  };
}

@Injectable()
export class TaskConfigurationService {
  private readonly logger = new Logger(TaskConfigurationService.name);
  private readonly cache = new Map<string, { expiresAt: number; policy: any; legacySettings: any; approvalSettings: any; workspace: any }>();
  private readonly TTL_MS = 10_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  invalidateWorkspaceCache(workspaceId: string) {
    this.cache.delete(workspaceId);
  }

  private safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  /**
   * Ensures a WorkspaceTaskPolicy record exists cleanly (backfilling from legacy WorkspaceSettings/ApprovalSettings).
   */
  async ensureWorkspacePolicyRecord(workspaceId: string) {
    const cached = this.cache.get(workspaceId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }

    try {
      const [workspace, legacySettings, approvalSettings] = await Promise.all([
        this.prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { id: true, timezone: true, name: true, status: true },
        }),
        this.prisma.workspaceSettings.findUnique({ where: { workspaceId } }).catch(() => null),
        (this.prisma as any).approvalSettings?.findUnique
          ? (this.prisma as any).approvalSettings.findUnique({ where: { workspaceId } }).catch(() => null)
          : Promise.resolve(null),
      ]);

      let policy = await (this.prisma as any).workspaceTaskPolicy?.findUnique
        ? await (this.prisma as any).workspaceTaskPolicy.findUnique({ where: { workspaceId } }).catch(() => null)
        : null;

      if (!policy && (this.prisma as any).workspaceTaskPolicy?.upsert && workspace) {
        const legacyIntervals = legacySettings?.defaultReminderMinutes
          ? [legacySettings.defaultReminderMinutes]
          : PLATFORM_DEFAULT_TASK_POLICY.defaultReminderIntervals;
        const legacyAppr = Boolean(legacySettings?.requireTaskApproval || false);

        try {
          policy = await (this.prisma as any).workspaceTaskPolicy.upsert({
            where: { workspaceId },
            create: {
              workspaceId,
              defaultReminderMode: legacySettings?.taskReminders === false ? 'NO_REMINDER' : 'REMINDERS',
              defaultReminderIntervals: JSON.stringify(legacyIntervals),
              approvalMasterEnabled: legacyAppr,
            },
            update: {},
          });
        } catch (err: any) {
          this.logger.warn(`Unable to upsert default workspace task policy for ${workspaceId}: ${err?.message}`);
        }
      }

      if (!workspace && this.devStore?.isDevModeActive() && this.devStore.isDevEntityId(workspaceId)) {
        const devWs = this.devStore.workspaces.get(workspaceId);
        const devPolicy = this.devStore.ensurePolicy(workspaceId);
        return { expiresAt: Date.now() + this.TTL_MS, workspace: devWs, legacySettings: null, approvalSettings: null, policy: devPolicy };
      }

      const entry = {
        expiresAt: Date.now() + this.TTL_MS,
        workspace,
        legacySettings,
        approvalSettings,
        policy,
      };
      this.cache.set(workspaceId, entry);
      return entry;
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devWs = this.devStore.workspaces.get(workspaceId) || { id: workspaceId, timezone: 'Asia/Kolkata', name: 'Workspace', status: 'ACTIVE' };
        const devPolicy = this.devStore.ensurePolicy(workspaceId);
        return { expiresAt: Date.now() + this.TTL_MS, workspace: devWs, legacySettings: null, approvalSettings: null, policy: devPolicy };
      }
      throw err;
    }
  }

  /** A person's own default due time in one workspace; null means "Same as workspace". */
  async personalDueTime(userId: string, workspaceId: string): Promise<string | null> {
    const states = (this.prisma as any).userWorkspaceState;
    if (!states?.findUnique) return null;
    const row = await states
      .findUnique({
        where: { userId_workspaceId: { userId, workspaceId } },
        select: { defaultDueTimeOverride: true },
      })
      .catch((err: any) => {
        if (this.devStore?.isDatabaseConnectionError(err)) return null;
        throw err;
      });
    return row?.defaultDueTimeOverride ?? null;
  }

  /**
   * Resolves effective Task Settings across the full hierarchy:
   * Platform Default -> Workspace -> Department -> Project -> Template -> Personal -> Task,
   * while enforcing non-bypassable workspace security/approval/proof/completion floors.
   */
  async resolveEffectiveConfiguration(
    ctx: ResolutionContextInput,
  ): Promise<ResolvedTaskConfigurationResult> {
    const { workspace, legacySettings, approvalSettings, policy } =
      await this.ensureWorkspacePolicyRecord(ctx.workspaceId);

    const effective: ResolvedTaskPolicyState = {
      ...PLATFORM_DEFAULT_TASK_POLICY,
      defaultReminderIntervals: [...PLATFORM_DEFAULT_TASK_POLICY.defaultReminderIntervals],
      reminderChannels: [...PLATFORM_DEFAULT_TASK_POLICY.reminderChannels],
      checklistAllowedProofTypes: [...PLATFORM_DEFAULT_TASK_POLICY.checklistAllowedProofTypes],
      workloadIncludedCategories: [...PLATFORM_DEFAULT_TASK_POLICY.workloadIncludedCategories],
      workloadIncludedStatusIds: [...PLATFORM_DEFAULT_TASK_POLICY.workloadIncludedStatusIds],
      workloadPriorityWeights: { ...PLATFORM_DEFAULT_TASK_POLICY.workloadPriorityWeights },
    };

    const sources = {} as Record<keyof ResolvedTaskPolicyState, ConfigOriginLevel>;
    (Object.keys(effective) as Array<keyof ResolvedTaskPolicyState>).forEach((k) => {
      sources[k] = 'PLATFORM_DEFAULT';
    });

    const layersApplied: ResolvedTaskConfigurationResult['layersApplied'] = [];

    // 1. Apply WORKSPACE layer from WorkspaceTaskPolicy (+ legacy fallback)
    if (policy) {
      const mapped: Partial<ResolvedTaskPolicyState> = {
        maxRemindersPerTask: policy.maxRemindersPerTask,
        defaultReminderMode: policy.defaultReminderMode as any,
        defaultReminderIntervals: this.safeJsonParse<number[]>(
          policy.defaultReminderIntervals,
          PLATFORM_DEFAULT_TASK_POLICY.defaultReminderIntervals,
        ),
        allowCreatorReminderOverride: policy.allowCreatorReminderOverride,
        reminderSmartSuggestEnabled: policy.reminderSmartSuggestEnabled,
        reminderChannels: this.safeJsonParse<string[]>(
          policy.reminderChannels,
          PLATFORM_DEFAULT_TASK_POLICY.reminderChannels,
        ),
        approvalMasterEnabled: Boolean(
          policy.approvalMasterEnabled || legacySettings?.requireTaskApproval,
        ),
        defaultApprovalWorkflowId: policy.defaultApprovalWorkflowId ?? null,
        requireCommentOnApprove: policy.requireCommentOnApprove,
        requireCommentOnReject: policy.requireCommentOnReject,
        blockCompletionOnPendingApproval: policy.blockCompletionOnPendingAppr,
        checklistShowPage: policy.checklistShowPage,
        checklistAutoCompleteTask: policy.checklistAutoCompleteTask as any,
        checklistBlockCompletionOpen: policy.checklistBlockCompletionOpen,
        checklistRequireApprovalItem: policy.checklistRequireApprovalItem,
        checklistReviewerStrategy: policy.checklistReviewerStrategy,
        checklistDefaultReviewerUserId: policy.checklistDefaultReviewerUserId ?? null,
        checklistAllowSelfApproval: policy.checklistAllowSelfApproval,
        checklistRequireProof: policy.checklistRequireProof,
        checklistAllowedProofTypes: this.safeJsonParse<string[]>(
          policy.checklistAllowedProofTypes,
          PLATFORM_DEFAULT_TASK_POLICY.checklistAllowedProofTypes,
        ),
        checklistProofCustomSchema: this.safeJsonParse<any>(policy.checklistProofCustomSchema, null),
        checklistAllowItemOverride: policy.checklistAllowItemOverride,
        defaultDueTime: policy.defaultDueTime,
        defaultDueTimePreset: policy.defaultDueTimePreset,
        allowPersonalDueTimeOverride: policy.allowPersonalDueTimeOverride,
        defaultTaskViewFilter: policy.defaultTaskViewFilter,
        workloadFreeMax: policy.workloadFreeMax,
        workloadBalancedMin: policy.workloadBalancedMin,
        workloadBalancedMax: policy.workloadBalancedMax,
        workloadBusyMin: policy.workloadBusyMin,
        workloadBusyMax: policy.workloadBusyMax,
        workloadOverloadedMin: policy.workloadOverloadedMin,
        workloadCalculationMode: policy.workloadCalculationMode as any,
        workloadIncludedCategories: this.safeJsonParse<string[]>(
          policy.workloadIncludedCategories,
          PLATFORM_DEFAULT_TASK_POLICY.workloadIncludedCategories,
        ),
        workloadIncludedStatusIds: this.safeJsonParse<string[]>(
          policy.workloadIncludedStatusIds,
          [],
        ),
        workloadIncludeSubtasks: policy.workloadIncludeSubtasks,
        workloadPriorityWeights: this.safeJsonParse<Record<string, number>>(
          policy.workloadPriorityWeights,
          PLATFORM_DEFAULT_TASK_POLICY.workloadPriorityWeights,
        ),
        workloadOverloadAction: policy.workloadOverloadAction as any,
        timeTrackingEnabled: policy.timeTrackingEnabled,
        autoStartTimerOnInProgress: policy.autoStartTimerOnInProgress,
        allowSimultaneousTimers: policy.allowSimultaneousTimers,
        autoPauseRunningTimers: policy.autoPauseRunningTimers,
        requireEstimateForAutoTrack: policy.requireEstimateForAutoTrack,
        requireApprovalForManualEdits: policy.requireApprovalForManualEdits,
        timeAlertPercent1: policy.timeAlertPercent1,
        timeAlertPercent2: policy.timeAlertPercent2,
        timeAlertOnExceeded: policy.timeAlertOnExceeded,
        trackingRulePriorityStrategy: policy.trackingRulePriorityStrategy,
      };

      const keysChanged: string[] = [];
      for (const [k, v] of Object.entries(mapped)) {
        if (v !== undefined) {
          (effective as any)[k] = v;
          (sources as any)[k] = 'WORKSPACE';
          keysChanged.push(k);
        }
      }
      layersApplied.push({ level: 'WORKSPACE', scopeId: ctx.workspaceId, keysOverridden: keysChanged });
    } else if (approvalSettings) {
      effective.approvalMasterEnabled = Boolean(
        legacySettings?.requireTaskApproval || false,
      );
    }

    // Track mandatory workspace floors BEFORE lower scopes attempt overrides
    const wsMaxReminders = effective.maxRemindersPerTask;
    const wsApprovalMandatory = effective.approvalMasterEnabled;
    const wsChecklistBlockMandatory = effective.checklistBlockCompletionOpen;
    const wsChecklistApprovalMandatory = effective.checklistRequireApprovalItem;
    const wsChecklistProofMandatory = effective.checklistRequireProof;
    const wsSelfApprovalLockedOff = !effective.checklistAllowSelfApproval;

    // Helper for applying scoped overrides cleanly while respecting security/policy ceilings
    const applyScopedLayer = (
      level: 'DEPARTMENT' | 'PROJECT' | 'TEMPLATE',
      scopeId: string,
      partial: Record<string, any>,
    ) => {
      const appliedKeys: string[] = [];
      for (const [rawKey, rawVal] of Object.entries(partial)) {
        if (rawVal === undefined || !(rawKey in effective)) continue;
        const key = rawKey as keyof ResolvedTaskPolicyState;

        // Enforce non-bypassable floors/ceilings:
        if (key === 'maxRemindersPerTask') {
          const requestedMax = Number(rawVal);
          if (requestedMax > wsMaxReminders) {
            effective.maxRemindersPerTask = wsMaxReminders;
            sources.maxRemindersPerTask = 'RESTRICTED_BY_ADMIN';
            continue;
          }
        }
        if (key === 'approvalMasterEnabled' && wsApprovalMandatory && rawVal === false) {
          effective.approvalMasterEnabled = true;
          sources.approvalMasterEnabled = 'RESTRICTED_BY_ADMIN';
          continue;
        }
        if (key === 'checklistBlockCompletionOpen' && wsChecklistBlockMandatory && rawVal === false) {
          effective.checklistBlockCompletionOpen = true;
          sources.checklistBlockCompletionOpen = 'RESTRICTED_BY_ADMIN';
          continue;
        }
        if (key === 'checklistRequireApprovalItem' && wsChecklistApprovalMandatory && rawVal === false) {
          effective.checklistRequireApprovalItem = true;
          sources.checklistRequireApprovalItem = 'RESTRICTED_BY_ADMIN';
          continue;
        }
        if (key === 'checklistRequireProof' && wsChecklistProofMandatory && rawVal === false) {
          effective.checklistRequireProof = true;
          sources.checklistRequireProof = 'RESTRICTED_BY_ADMIN';
          continue;
        }
        if (key === 'checklistAllowSelfApproval' && wsSelfApprovalLockedOff && rawVal === true) {
          effective.checklistAllowSelfApproval = false;
          sources.checklistAllowSelfApproval = 'RESTRICTED_BY_ADMIN';
          continue;
        }

        (effective as any)[key] = rawVal;
        (sources as any)[key] = level;
        appliedKeys.push(rawKey);
      }
      if (appliedKeys.length > 0) {
        layersApplied.push({ level, scopeId, keysOverridden: appliedKeys });
      }
    };

    // 2. Load Scoped Overrides (Department, Project, Template) in a single query
    const scopeLookups: Array<{ scopeType: 'DEPARTMENT' | 'PROJECT' | 'TEMPLATE'; scopeId: string }> = [];
    if (ctx.departmentId) scopeLookups.push({ scopeType: 'DEPARTMENT', scopeId: ctx.departmentId });
    if (ctx.projectId) scopeLookups.push({ scopeType: 'PROJECT', scopeId: ctx.projectId });
    if (ctx.templateId) scopeLookups.push({ scopeType: 'TEMPLATE', scopeId: ctx.templateId });

    if (scopeLookups.length > 0 && (this.prisma as any).scopedTaskConfigOverride?.findMany) {
      const overrides = await (this.prisma as any).scopedTaskConfigOverride.findMany({
        where: {
          workspaceId: ctx.workspaceId,
          OR: scopeLookups.map((l) => ({ scopeType: l.scopeType, scopeId: l.scopeId })),
        },
      }).catch(() => []);

      for (const scopeType of ['DEPARTMENT', 'PROJECT', 'TEMPLATE'] as const) {
        const lookup = scopeLookups.find((s) => s.scopeType === scopeType);
        if (!lookup) continue;
        const found = overrides.find(
          (o: any) => o.scopeType === scopeType && o.scopeId === lookup.scopeId,
        );
        if (found) {
          const parsed = this.safeJsonParse<Record<string, any>>(found.settingsJson, {});
          applyScopedLayer(scopeType, lookup.scopeId, parsed);
        }
      }
    }

    // 3. Apply PERSONAL overrides (e.g. Just Me default due time)
    if (ctx.userId && (this.prisma as any).userWorkspacePreference?.findUnique) {
      const [userPref, ownDueTime] = await Promise.all([
        (this.prisma as any).userWorkspacePreference.findUnique({ where: { userId: ctx.userId } }).catch(() => null),
        this.personalDueTime(ctx.userId, ctx.workspaceId),
      ]);

      const personalKeys: string[] = [];
      // A time fixed by the task template is deliberate, so it beats a personal habit
      if (ownDueTime && sources.defaultDueTime !== 'TEMPLATE') {
        if (effective.allowPersonalDueTimeOverride) {
          effective.defaultDueTime = ownDueTime;
          effective.defaultDueTimePreset = 'PERSONAL';
          sources.defaultDueTime = 'PERSONAL';
          sources.defaultDueTimePreset = 'PERSONAL';
          personalKeys.push('defaultDueTime');
        } else {
          sources.defaultDueTime = 'RESTRICTED_BY_ADMIN';
        }
      }
      if (userPref?.reminderDefaultModeOverride) {
        if (effective.allowCreatorReminderOverride && effective.maxRemindersPerTask > 0) {
          effective.defaultReminderMode = userPref.reminderDefaultModeOverride as any;
          sources.defaultReminderMode = 'PERSONAL';
          personalKeys.push('defaultReminderMode');
        } else if (!effective.allowCreatorReminderOverride) {
          sources.defaultReminderMode = 'RESTRICTED_BY_ADMIN';
        }
      }
      if (personalKeys.length > 0) {
        layersApplied.push({ level: 'PERSONAL', scopeId: ctx.userId, keysOverridden: personalKeys });
      }
    }

    // 4. Apply individual TASK overrides safely (stricter allowed, weakening mandatory forbidden)
    if (ctx.taskOverrides) {
      const taskKeys: string[] = [];
      if (ctx.taskOverrides.defaultDueTime) {
        effective.defaultDueTime = ctx.taskOverrides.defaultDueTime;
        sources.defaultDueTime = 'TASK';
        taskKeys.push('defaultDueTime');
      }
      if (ctx.taskOverrides.approvalRequired === true) {
        effective.approvalMasterEnabled = true;
        sources.approvalMasterEnabled = 'TASK';
        taskKeys.push('approvalMasterEnabled');
      }
      if (ctx.taskOverrides.checklistBlockCompletionOpen === true) {
        effective.checklistBlockCompletionOpen = true;
        sources.checklistBlockCompletionOpen = 'TASK';
        taskKeys.push('checklistBlockCompletionOpen');
      }
      if (ctx.taskOverrides.checklistRequireProof === true) {
        effective.checklistRequireProof = true;
        sources.checklistRequireProof = 'TASK';
        taskKeys.push('checklistRequireProof');
      }
      if (ctx.taskOverrides.checklistRequireApprovalItem === true) {
        effective.checklistRequireApprovalItem = true;
        sources.checklistRequireApprovalItem = 'TASK';
        taskKeys.push('checklistRequireApprovalItem');
      }
      if (taskKeys.length > 0) {
        layersApplied.push({ level: 'TASK', keysOverridden: taskKeys });
      }
    }

    // Re-normalize reminder intervals to effective maxRemindersPerTask
    effective.defaultReminderIntervals = normalizeAndCapReminderIntervals(
      effective.defaultReminderIntervals,
      effective.maxRemindersPerTask,
    ).intervals;

    if (effective.maxRemindersPerTask === 0) {
      effective.defaultReminderMode = 'NO_REMINDER';
      sources.defaultReminderMode = 'RESTRICTED_BY_ADMIN';
    }

    // Compute user capability flags when userId supplied
    let capabilities: ResolvedTaskConfigurationResult['capabilities'];
    if (ctx.userId) {
      const checkPerm = (key: PermissionKey) =>
        this.authz.can(ctx.userId!, key, { workspaceId: ctx.workspaceId }).catch(() => false);

      const [
        canViewSettings,
        canUpdateSettings,
        canReminders,
        canApprovals,
        canChecklists,
        canReviewChecklists,
        canFilters,
        canWorkload,
        canTimeTracking,
        canApproveTime,
        canFields,
        canCustomFields,
        canCreateFields,
      ] = await Promise.all([
        checkPerm(PermissionKey.TASK_SETTINGS_VIEW),
        checkPerm(PermissionKey.SETTINGS_UPDATE),
        checkPerm(PermissionKey.TASK_SETTINGS_REMINDERS_MANAGE),
        checkPerm(PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE),
        checkPerm(PermissionKey.TASK_SETTINGS_CHECKLISTS_MANAGE),
        checkPerm(PermissionKey.CHECKLIST_REVIEW),
        checkPerm(PermissionKey.TASK_SETTINGS_FILTERS_MANAGE),
        checkPerm(PermissionKey.TASK_SETTINGS_WORKLOAD_MANAGE),
        checkPerm(PermissionKey.TASK_SETTINGS_TIME_TRACKING_MANAGE),
        checkPerm(PermissionKey.TIME_TRACKING_APPROVE),
        checkPerm(PermissionKey.TASK_SETTINGS_FIELDS_MANAGE),
        checkPerm(PermissionKey.CUSTOM_FIELD_MANAGE),
        checkPerm(PermissionKey.CUSTOM_FIELD_CREATE),
      ]);

      capabilities = {
        canView: canViewSettings || canUpdateSettings,
        canManageReminders: canReminders || canUpdateSettings,
        canManageApprovals: canApprovals || canUpdateSettings,
        canManageChecklists: canChecklists || canUpdateSettings,
        canReviewChecklists: canReviewChecklists || canChecklists || canUpdateSettings,
        canManageFilters: canFilters || canUpdateSettings,
        canManageWorkload: canWorkload || canUpdateSettings,
        canManageTimeTracking: canTimeTracking || canUpdateSettings,
        canApproveTimeLogs: canApproveTime || canTimeTracking || canUpdateSettings,
        canManageFields: canFields || canCustomFields || canCreateFields,
        canEditPersonalPreferences: true,
      };
    }

    return {
      effective,
      sources,
      workspaceTimezone: workspace?.timezone || 'UTC',
      layersApplied,
      mandatoryFloors: {
        maxRemindersCeiling: wsMaxReminders,
        approvalMandatory: wsApprovalMandatory,
        checklistBlockCompletionMandatory: wsChecklistBlockMandatory,
        checklistApprovalMandatory: wsChecklistApprovalMandatory,
        checklistProofMandatory: wsChecklistProofMandatory,
        selfApprovalLockedOff: wsSelfApprovalLockedOff,
      },
      capabilities,
    };
  }

  /**
   * HTTP-facing authorization-enforced effective policy resolver.
   * - Requires active workspace membership and valid task/settings read permissions.
   * - Validates optional departmentId / projectId / templateId belong to workspaceId.
   * - Returns full policy only when actor holds TASK_SETTINGS_VIEW or SETTINGS_UPDATE;
   *   ordinary employees receive only sanitized execution policy fields needed by workflows.
   */
  async resolveEffectiveConfigurationForActor(
    actorId: string,
    workspaceId: string,
    query: { departmentId?: string | null; projectId?: string | null; templateId?: string | null } = {},
  ): Promise<ResolvedTaskConfigurationResult | Record<string, unknown>> {
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertActiveWorkspaceMembership(actorId, workspaceId, {
        disallowClient: true,
        anyPermissions: [
          PermissionKey.TASK_SETTINGS_VIEW,
          PermissionKey.SETTINGS_UPDATE,
          PermissionKey.TASK_READ,
          PermissionKey.TASK_CREATE,
        ],
      });
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'department', ids: [query.departmentId], field: 'departmentId' },
        { model: 'project', ids: [query.projectId], field: 'projectId', requireNotDeleted: true },
        { model: 'taskTemplate', ids: [query.templateId], field: 'templateId' },
      ]);
    } else {
      const allowed = await Promise.all([
        this.authz.can(actorId, PermissionKey.TASK_SETTINGS_VIEW, { workspaceId }).catch(() => false),
        this.authz.can(actorId, PermissionKey.SETTINGS_UPDATE, { workspaceId }).catch(() => false),
        this.authz.can(actorId, PermissionKey.TASK_READ, { workspaceId }).catch(() => false),
        this.authz.can(actorId, PermissionKey.TASK_CREATE, { workspaceId }).catch(() => false),
      ]);
      if (!allowed.some(Boolean)) {
        await this.authz.assertPermission(actorId, PermissionKey.TASK_SETTINGS_VIEW, { workspaceId });
      }
    }

    const full = await this.resolveEffectiveConfiguration({
      workspaceId,
      departmentId: query.departmentId,
      projectId: query.projectId,
      templateId: query.templateId,
      userId: actorId,
    });

    if (full.capabilities?.canView) {
      return full;
    }

    // Sanitized workflow-only view for ordinary employees without administrative settings access
    return {
      sanitized: true,
      workspaceTimezone: full.workspaceTimezone,
      effective: {
        maxRemindersPerTask: full.effective.maxRemindersPerTask,
        defaultReminderMode: full.effective.defaultReminderMode,
        defaultReminderIntervals: full.effective.defaultReminderIntervals,
        allowCreatorReminderOverride: full.effective.allowCreatorReminderOverride,
        reminderSmartSuggestEnabled: full.effective.reminderSmartSuggestEnabled,
        reminderChannels: full.effective.reminderChannels,
        approvalMasterEnabled: full.effective.approvalMasterEnabled,
        checklistBlockCompletionOpen: full.effective.checklistBlockCompletionOpen,
        checklistRequireApprovalItem: full.effective.checklistRequireApprovalItem,
        checklistRequireProof: full.effective.checklistRequireProof,
        checklistAllowedProofTypes: full.effective.checklistAllowedProofTypes,
        checklistAllowItemOverride: full.effective.checklistAllowItemOverride,
        defaultDueTime: full.effective.defaultDueTime,
        defaultDueTimePreset: full.effective.defaultDueTimePreset,
        allowPersonalDueTimeOverride: full.effective.allowPersonalDueTimeOverride,
        defaultTaskViewFilter: full.effective.defaultTaskViewFilter,
        timeTrackingEnabled: full.effective.timeTrackingEnabled,
        autoStartTimerOnInProgress: full.effective.autoStartTimerOnInProgress,
        allowSimultaneousTimers: full.effective.allowSimultaneousTimers,
        requireEstimateForAutoTrack: full.effective.requireEstimateForAutoTrack,
        requireApprovalForManualEdits: full.effective.requireApprovalForManualEdits,
      },
      mandatoryFloors: full.mandatoryFloors,
      capabilities: {
        canView: false,
        canEditPersonalPreferences: true,
      },
    };
  }

  /**
   * Records a persistent Task Settings Audit Log entry cleanly.
   */
  async logSettingsAudit(entry: {
    workspaceId: string;
    actorId: string;
    section: string;
    scopeType?: string;
    scopeId?: string | null;
    action: string;
    previousValues?: unknown;
    newValues?: unknown;
  }) {
    try {
      if (!(this.prisma as any).taskSettingsAuditLog?.create) return;
      await (this.prisma as any).taskSettingsAuditLog.create({
        data: {
          workspaceId: entry.workspaceId,
          actorId: entry.actorId,
          section: entry.section,
          scopeType: entry.scopeType || 'WORKSPACE',
          scopeId: entry.scopeId || null,
          action: entry.action,
          previousValues:
            entry.previousValues !== undefined ? JSON.stringify(entry.previousValues) : null,
          newValues: entry.newValues !== undefined ? JSON.stringify(entry.newValues) : null,
        },
      });
    } catch (err: any) {
      this.logger.warn(`Failed to write TaskSettingsAuditLog: ${err?.message}`);
    }
  }
}
