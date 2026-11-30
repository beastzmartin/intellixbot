import { apiClient } from './client';

export interface AutomationRule {
  id: string;
  workspaceId: string;
  name: string;
  description?: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'DISABLED' | 'ARCHIVED';
  executionPolicy: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT';
  activeVersion: number;
  scopeType: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT';
  scopeId?: string | null;
  createdAt: string;
  updatedAt: string;
  versions?: AutomationRuleVersion[];
  _count?: {
    executions: number;
  };
}

export interface AutomationRuleVersion {
  id: string;
  version: number;
  triggerType: string;
  triggerConfig: any;
  conditionsConfig: any;
  actionsConfig: any;
  createdAt: string;
}

export interface AutomationExecution {
  id: string;
  ruleId: string;
  triggerEvent: string;
  status: 'SUCCESS' | 'PARTIAL_SUCCESS' | 'FAILURE' | 'SKIPPED';
  durationMs?: number;
  errorDetails?: string | null;
  startedAt: string;
  completedAt?: string | null;
  actionExecutions?: AutomationActionExecution[];
}

export interface AutomationActionExecution {
  id: string;
  actionType: string;
  status: 'SUCCESS' | 'FAILURE' | 'SKIPPED';
  outputPayload?: any;
  errorDetails?: string | null;
  durationMs?: number;
}

export interface CreateAutomationRuleDto {
  name: string;
  description?: string;
  executionPolicy?: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT';
  scopeType?: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT';
  scopeId?: string;
  trigger: {
    type: string;
    config?: Record<string, any>;
  };
  conditionGroup?: {
    operator: 'AND' | 'OR';
    conditions: Array<{
      field: string;
      operator: string;
      value: any;
    }>;
  };
  actions: Array<{
    type: string;
    config: Record<string, any>;
  }>;
}

export const automationsApi = {
  async listRules(workspaceId: string): Promise<AutomationRule[]> {
    return apiClient<AutomationRule[]>(`/workspaces/${workspaceId}/automations`);
  },

  async getRule(workspaceId: string, ruleId: string): Promise<AutomationRule> {
    return apiClient<AutomationRule>(`/workspaces/${workspaceId}/automations/${ruleId}`);
  },

  async createRule(workspaceId: string, data: CreateAutomationRuleDto): Promise<AutomationRule> {
    return apiClient<AutomationRule>(`/workspaces/${workspaceId}/automations`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  async updateRule(
    workspaceId: string,
    ruleId: string,
    data: Partial<CreateAutomationRuleDto>,
  ): Promise<AutomationRule> {
    return apiClient<AutomationRule>(`/workspaces/${workspaceId}/automations/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },

  async activateRule(workspaceId: string, ruleId: string): Promise<AutomationRule> {
    return apiClient<AutomationRule>(`/workspaces/${workspaceId}/automations/${ruleId}/activate`, {
      method: 'POST',
    });
  },

  async pauseRule(workspaceId: string, ruleId: string): Promise<AutomationRule> {
    return apiClient<AutomationRule>(`/workspaces/${workspaceId}/automations/${ruleId}/pause`, {
      method: 'POST',
    });
  },

  async archiveRule(workspaceId: string, ruleId: string): Promise<void> {
    return apiClient<void>(`/workspaces/${workspaceId}/automations/${ruleId}`, {
      method: 'DELETE',
    });
  },

  async simulateRule(
    workspaceId: string,
    ruleId: string,
    sampleTask: Record<string, any>,
  ): Promise<{
    conditionsPassed: boolean;
    simulatedActions: Array<{ type: string; config: any; wouldExecute: boolean }>;
  }> {
    return apiClient<{
      conditionsPassed: boolean;
      simulatedActions: Array<{ type: string; config: any; wouldExecute: boolean }>;
    }>(`/workspaces/${workspaceId}/automations/${ruleId}/simulate`, {
      method: 'POST',
      body: JSON.stringify({ sampleTask }),
    });
  },

  async getExecutions(
    workspaceId: string,
    ruleId?: string,
    limit = 50,
  ): Promise<AutomationExecution[]> {
    const url = ruleId
      ? `/workspaces/${workspaceId}/automations/${ruleId}/executions?limit=${limit}`
      : `/workspaces/${workspaceId}/automations/executions?limit=${limit}`;
    return apiClient<AutomationExecution[]>(url);
  },
};
