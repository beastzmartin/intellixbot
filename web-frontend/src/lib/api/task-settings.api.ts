import { apiClient } from './client';

export type ConfigOriginLevel =
  | 'PLATFORM_DEFAULT'
  | 'WORKSPACE'
  | 'DEPARTMENT'
  | 'PROJECT'
  | 'TEMPLATE'
  | 'PERSONAL'
  | 'TASK'
  | 'RESTRICTED_BY_ADMIN';

export interface ResolvedTaskPolicy {
  maxRemindersPerTask: number;
  defaultReminderMode: 'REMINDERS' | 'NO_REMINDER';
  defaultReminderIntervals: number[];
  allowCreatorReminderOverride: boolean;
  reminderSmartSuggestEnabled: boolean;
  reminderChannels: string[];

  approvalMasterEnabled: boolean;
  defaultApprovalWorkflowId: string | null;
  requireCommentOnApprove: boolean;
  requireCommentOnReject: boolean;
  blockCompletionOnPendingApproval: boolean;

  checklistShowPage: boolean;
  checklistAutoCompleteTask: 'OFF' | 'RECURRING_ONLY' | 'ALL_TASKS';
  checklistBlockCompletionOpen: boolean;
  checklistRequireApprovalItem: boolean;
  checklistReviewerStrategy: string;
  checklistDefaultReviewerUserId: string | null;
  checklistAllowSelfApproval: boolean;
  checklistRequireProof: boolean;
  checklistAllowedProofTypes: string[];
  checklistProofCustomSchema: any | null;
  checklistAllowItemOverride: boolean;

  defaultDueTime: string;
  defaultDueTimePreset: string;
  allowPersonalDueTimeOverride: boolean;
  defaultTaskViewFilter: string;

  workloadFreeMax: number;
  workloadBalancedMin: number;
  workloadBalancedMax: number;
  workloadBusyMin: number;
  workloadBusyMax: number;
  workloadOverloadedMin: number;
  workloadCalculationMode:
    | 'TASK_COUNT'
    | 'ESTIMATED_HOURS'
    | 'REMAINING_HOURS'
    | 'PRIORITY_WEIGHTED'
    | 'CAPACITY_BASED';
  workloadIncludedCategories: string[];
  workloadIncludedStatusIds: string[];
  workloadIncludeSubtasks: boolean;
  workloadPriorityWeights: Record<string, number>;
  workloadOverloadAction: 'WARN' | 'CONFIRM' | 'BLOCK';

  timeTrackingEnabled: boolean;
  autoStartTimerOnInProgress: boolean;
  allowSimultaneousTimers: boolean;
  autoPauseRunningTimers: boolean;
  requireEstimateForAutoTrack: boolean;
  requireApprovalForManualEdits: boolean;
  timeAlertPercent1: number;
  timeAlertPercent2: number;
  timeAlertOnExceeded: boolean;
  trackingRulePriorityStrategy: string;
}

export interface TaskSettingsCapabilities {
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
}

export interface WorkspaceTaskSettingsBundle {
  workspaceId: string;
  effective: ResolvedTaskPolicy;
  sources: Record<keyof ResolvedTaskPolicy, ConfigOriginLevel>;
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
  capabilities: TaskSettingsCapabilities;
  personalPreferences: {
    defaultDueTimeOverride: string | null;
    reminderDefaultModeOverride: 'REMINDERS' | 'NO_REMINDER' | null;
    defaultSavedViewId: string | null;
  };
  reminderIntervalsCatalog: Array<{ key: string; label: string; minutes: number }>;
  predefinedFilters: Array<{ key: string; label: string; description: string }>;
}

export interface DueTimeSettings {
  timezone: string;
  workspace: {
    time: string;
    preset: string;
    allowPersonal: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
    canManage: boolean;
  };
  personal: { time: string | null; preset: string | null };
  effective: { time: string; source: string };
}

export interface TaskApprovalRule {
  id: string;
  workspaceId: string;
  name: string;
  description?: string | null;
  priorityOrder: number;
  isActive: boolean;
  isArchived: boolean;
  workflowId?: string | null;
  matchConditions: Record<string, any>;
  triggerMode: 'ON_COMPLETION' | 'ON_STATUS_CHANGE' | 'MANUAL_SUBMIT';
  triggerStatusIds: string[];
  approverConfig: Record<string, any>;
  autoCompleteOnApprove: boolean;
  fallbackBehavior: 'ESCALATE_TO_ADMIN' | 'BLOCK_PENDING';
  createdAt: string;
  updatedAt: string;
}

export interface TaskTimeTrackingRule {
  id: string;
  workspaceId: string;
  name: string;
  applyToType: 'WORKSPACE' | 'DEPARTMENT' | 'PROJECT' | 'EMPLOYEE' | 'TEAM' | 'TASK_TYPE' | 'PRIORITY';
  targetId?: string | null;
  targetValue?: string | null;
  targetLabel?: string | null;
  effectiveFrom?: string | null;
  durationMode: 'ONGOING' | 'FIXED_PERIOD';
  effectiveUntil?: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'EXPIRED' | 'DISABLED';
  effectiveStatus?: 'ACTIVE' | 'PAUSED' | 'EXPIRED' | 'DISABLED';
  autoStartOnStatus: string;
  autoStopOnExit: boolean;
  priorityOrder: number;
  isBillableDefault: boolean;
  allowManualOverride: boolean;
  createdAt: string;
  updatedAt: string;
}

export const ORIGIN_LABELS: Record<ConfigOriginLevel, string> = {
  PLATFORM_DEFAULT: 'Platform default',
  WORKSPACE: 'From workspace settings',
  DEPARTMENT: 'From department configuration',
  PROJECT: 'From project configuration',
  TEMPLATE: 'From task template',
  PERSONAL: 'Personal override (Just Me)',
  TASK: 'Individual task override',
  RESTRICTED_BY_ADMIN: 'Restricted by administrator',
};

export const taskSettingsApi = {
  getBundle: async (
    workspaceId: string,
    ctx?: { departmentId?: string; projectId?: string; templateId?: string },
  ): Promise<WorkspaceTaskSettingsBundle> => {
    const params = new URLSearchParams();
    if (ctx?.departmentId) params.set('departmentId', ctx.departmentId);
    if (ctx?.projectId) params.set('projectId', ctx.projectId);
    if (ctx?.templateId) params.set('templateId', ctx.templateId);
    const qs = params.toString();
    return apiClient<WorkspaceTaskSettingsBundle>(
      `/workspaces/${workspaceId}/task-settings${qs ? `?${qs}` : ''}`,
    );
  },

  updateReminders: async (
    workspaceId: string,
    payload: Partial<ResolvedTaskPolicy>,
  ): Promise<{ bundle: WorkspaceTaskSettingsBundle; warnings: string[] }> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/reminders`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getWhatsAppEstimate: async (workspaceId: string): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/reminders/estimate`);
  },

  updateApprovalPolicy: async (
    workspaceId: string,
    payload: {
      approvalMasterEnabled?: boolean;
      defaultApprovalWorkflowId?: string | null;
      requireCommentOnApprove?: boolean;
      requireCommentOnReject?: boolean;
      blockCompletionOnPendingApproval?: boolean;
    },
  ): Promise<WorkspaceTaskSettingsBundle> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/approval`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  listApprovalRules: async (workspaceId: string, includeArchived = false): Promise<TaskApprovalRule[]> => {
    return apiClient(
      `/workspaces/${workspaceId}/task-settings/approval-rules?includeArchived=${includeArchived}`,
    );
  },

  createApprovalRule: async (workspaceId: string, payload: any): Promise<TaskApprovalRule> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/approval-rules`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateApprovalRule: async (ruleId: string, payload: any): Promise<TaskApprovalRule> => {
    return apiClient(`/task-settings/approval-rules/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  reorderApprovalRules: async (
    workspaceId: string,
    orderedRuleIds: string[],
  ): Promise<TaskApprovalRule[]> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/approval-rules/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ orderedRuleIds }),
    });
  },

  simulateApprovalRule: async (workspaceId: string, ruleId: string, payload: any): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/approval-rules/${ruleId}/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  archiveApprovalRule: async (ruleId: string): Promise<any> => {
    return apiClient(`/task-settings/approval-rules/${ruleId}`, { method: 'DELETE' });
  },

  updateChecklists: async (
    workspaceId: string,
    payload: Partial<ResolvedTaskPolicy>,
  ): Promise<WorkspaceTaskSettingsBundle> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/checklists`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  updateFiltersDefaults: async (
    workspaceId: string,
    payload: {
      defaultDueTime?: string;
      defaultDueTimePreset?: string;
      allowPersonalDueTimeOverride?: boolean;
      defaultTaskViewFilter?: string;
    },
  ): Promise<WorkspaceTaskSettingsBundle> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/filters-defaults`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getDueTime: async (workspaceId: string): Promise<DueTimeSettings> =>
    apiClient(`/workspaces/${workspaceId}/task-settings/due-time`),

  setWorkspaceDueTime: async (
    workspaceId: string,
    payload: { time?: string; allowPersonal?: boolean },
  ): Promise<DueTimeSettings> =>
    apiClient(`/workspaces/${workspaceId}/task-settings/due-time/workspace`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  setPersonalDueTime: async (workspaceId: string, time: string | null): Promise<DueTimeSettings> =>
    apiClient(`/workspaces/${workspaceId}/task-settings/due-time/personal`, {
      method: 'PUT',
      body: JSON.stringify({ time }),
    }),

  updatePersonalPreferences: async (
    workspaceId: string,
    payload: {
      defaultDueTimeOverride?: string | null;
      reminderDefaultModeOverride?: 'REMINDERS' | 'NO_REMINDER' | null;
      defaultSavedViewId?: string | null;
    },
  ): Promise<WorkspaceTaskSettingsBundle> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/personal-preferences`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  updateWorkload: async (
    workspaceId: string,
    payload: Partial<ResolvedTaskPolicy>,
  ): Promise<WorkspaceTaskSettingsBundle> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/workload`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  updateTimeTracking: async (
    workspaceId: string,
    payload: Partial<ResolvedTaskPolicy>,
  ): Promise<WorkspaceTaskSettingsBundle> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/time-tracking`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  listTimeTrackingRules: async (workspaceId: string): Promise<TaskTimeTrackingRule[]> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/time-tracking-rules`);
  },

  createTimeTrackingRule: async (
    workspaceId: string,
    payload: any,
  ): Promise<TaskTimeTrackingRule> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/time-tracking-rules`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTimeTrackingRule: async (
    ruleId: string,
    payload: any,
  ): Promise<TaskTimeTrackingRule> => {
    return apiClient(`/task-settings/time-tracking-rules/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteTimeTrackingRule: async (ruleId: string): Promise<{ success: boolean }> => {
    return apiClient(`/task-settings/time-tracking-rules/${ruleId}`, { method: 'DELETE' });
  },

  listScopedOverrides: async (workspaceId: string, scopeType?: string): Promise<any[]> => {
    return apiClient(
      `/workspaces/${workspaceId}/task-settings/overrides${scopeType ? `?scopeType=${scopeType}` : ''}`,
    );
  },

  upsertScopedOverride: async (
    workspaceId: string,
    payload: { scopeType: 'DEPARTMENT' | 'PROJECT' | 'TEMPLATE'; scopeId: string; settings: Record<string, any> },
  ): Promise<any> => {
    return apiClient(`/workspaces/${workspaceId}/task-settings/overrides`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  resetScopedOverride: async (
    workspaceId: string,
    scopeType: string,
    scopeId: string,
  ): Promise<{ success: boolean }> => {
    return apiClient(
      `/workspaces/${workspaceId}/task-settings/overrides?scopeType=${scopeType}&scopeId=${scopeId}`,
      { method: 'DELETE' },
    );
  },

  getAuditLogs: async (workspaceId: string, section?: string): Promise<any[]> => {
    return apiClient(
      `/workspaces/${workspaceId}/task-settings/audit-logs${section ? `?section=${section}` : ''}`,
    );
  },
};
