import { apiClient } from './client';
import {
  automationPaths,
  toCreateAutomationRequest,
  type AutomationExecutionStatus,
  type AutomationFormDraft,
} from '../automations/contract';

export interface AutomationRule {
  id: string;
  workspaceId: string;
  name: string;
  description?: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'DISABLED' | 'ARCHIVED';
  executionPolicy?: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT';
  activeVersion: number;
  scopeType: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT';
  scopeId?: string | null;
  createdAt: string;
  updatedAt?: string;
  activeConfig?: {
    trigger: { triggerType: string; options?: Record<string, unknown> };
    conditions: unknown;
    actions: Array<{ actionType: string; config: Record<string, unknown> }>;
  } | null;
}

export interface AutomationExecution {
  id: string;
  ruleId: string;
  triggerEvent: string;
  status: AutomationExecutionStatus;
  durationMs?: number | null;
  failureCode?: string | null;
  /** Failure code or stored details, whichever the run has. */
  errorDetails?: string | null;
  startedAt: string;
  completedAt?: string | null;
  actions?: Array<{
    id: string;
    actionIndex: number;
    actionType: string;
    status: 'SUCCEEDED' | 'FAILED' | 'SKIPPED';
    failureCode?: string | null;
  }>;
}

export type CreateAutomationRuleDto = AutomationFormDraft;

export const automationsApi = {
  async listRules(workspaceId: string): Promise<AutomationRule[]> {
    return apiClient<AutomationRule[]>(automationPaths.list(workspaceId));
  },

  async getRule(_workspaceId: string, ruleId: string): Promise<AutomationRule> {
    return apiClient<AutomationRule>(automationPaths.rule(ruleId));
  },

  async createRule(workspaceId: string, draft: AutomationFormDraft): Promise<AutomationRule> {
    return apiClient<AutomationRule>(automationPaths.create(workspaceId), {
      method: 'POST',
      body: JSON.stringify(toCreateAutomationRequest(draft)),
    });
  },

  async activateRule(_workspaceId: string, ruleId: string): Promise<{ success: boolean; status: string }> {
    return apiClient(automationPaths.activate(ruleId), { method: 'POST' });
  },

  async pauseRule(_workspaceId: string, ruleId: string): Promise<{ success: boolean; status: string }> {
    return apiClient(automationPaths.pause(ruleId), { method: 'POST' });
  },

  async archiveRule(_workspaceId: string, ruleId: string): Promise<{ success: boolean; status: string }> {
    return apiClient(automationPaths.archive(ruleId), { method: 'POST' });
  },

  /**
   * Dry run against a real task of the workspace. The backend never evaluates invented sample data, so a task id
   * is required; without one this fails with a message instead of calling a route that does not exist.
   */
  async simulateRule(
    _workspaceId: string,
    rule: AutomationRule,
    taskId: string | null,
  ): Promise<{
    conditionsPassed: boolean;
    actionsPlanned: Array<{ actionType: string; config: Record<string, unknown>; willExecute: boolean }>;
  }> {
    if (!taskId) throw new Error('Choose a task to test this automation against.');
    if (!rule.activeConfig) throw new Error('This automation has no saved version to test.');
    return apiClient(automationPaths.simulate(), {
      method: 'POST',
      body: JSON.stringify({
        taskId,
        triggerType: rule.activeConfig.trigger.triggerType,
        ...(rule.activeConfig.conditions ? { conditions: rule.activeConfig.conditions } : {}),
        actions: rule.activeConfig.actions,
      }),
    });
  },

  async getExecutions(_workspaceId: string, ruleId: string): Promise<AutomationExecution[]> {
    const rows = await apiClient<AutomationExecution[]>(automationPaths.executions(ruleId));
    return (Array.isArray(rows) ? rows : []).map((r) => ({ ...r, errorDetails: r.errorDetails ?? r.failureCode ?? null }));
  },
};
