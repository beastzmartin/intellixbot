/**
 * Mapping between the web automation form and the backend contract
 * (`backend/src/modules/automations/dto/automation.dto.ts`, `AutomationsController`).
 * Pure functions, no imports, so they run under `node --test`.
 */

export interface AutomationFormDraft {
  name: string;
  description?: string;
  executionPolicy?: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT';
  scopeType?: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT';
  scopeId?: string;
  trigger: { type: string; config?: Record<string, unknown> };
  conditionGroup?: {
    operator: 'AND' | 'OR';
    conditions: Array<{ field: string; operator: string; value: unknown }>;
  };
  actions: Array<{ type: string; config: Record<string, unknown> }>;
}

export interface CreateAutomationRuleRequest {
  name: string;
  description?: string;
  executionPolicy?: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT';
  scopeType?: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT';
  scopeId?: string;
  trigger: { triggerType: string; options?: Record<string, unknown> };
  conditions?: {
    logicalOperator: 'AND' | 'OR';
    conditions: Array<{ field: string; operator: string; value: unknown }>;
  };
  actions: Array<{ actionType: string; config: Record<string, unknown> }>;
}

/** Backend run statuses (`automation_executions.status`). */
export type AutomationExecutionStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'PARTIALLY_SUCCEEDED'
  | 'FAILED'
  | 'SKIPPED'
  | 'CANCELLED';

export const automationPaths = {
  list: (workspaceId: string) => `/workspaces/${workspaceId}/automations`,
  create: (workspaceId: string) => `/workspaces/${workspaceId}/automations`,
  rule: (ruleId: string) => `/automations/${ruleId}`,
  activate: (ruleId: string) => `/automations/${ruleId}/activate`,
  pause: (ruleId: string) => `/automations/${ruleId}/pause`,
  archive: (ruleId: string) => `/automations/${ruleId}/archive`,
  executions: (ruleId: string) => `/automations/${ruleId}/executions`,
  simulate: () => '/automations/simulate',
  capabilities: (workspaceId: string) => `/workspaces/${workspaceId}/automations/capabilities`,
  validateDefinition: (workspaceId: string) => `/workspaces/${workspaceId}/automations/definitions/validate`,
  definition: (ruleId: string) => `/automations/${ruleId}/definition`,
} as const;

function cleanConfig(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([, v]) => v !== undefined && v !== ''));
}

/** Form draft -> request body the backend validates (`forbidNonWhitelisted`). */
export function toCreateAutomationRequest(draft: AutomationFormDraft): CreateAutomationRuleRequest {
  const conditions = (draft.conditionGroup?.conditions || []).filter((c) => c.field && c.operator);
  return {
    name: draft.name.trim(),
    ...(draft.description?.trim() ? { description: draft.description.trim() } : {}),
    ...(draft.executionPolicy ? { executionPolicy: draft.executionPolicy } : {}),
    ...(draft.scopeType ? { scopeType: draft.scopeType } : {}),
    ...(draft.scopeId ? { scopeId: draft.scopeId } : {}),
    trigger: {
      triggerType: draft.trigger.type,
      ...(draft.trigger.config && Object.keys(draft.trigger.config).length ? { options: draft.trigger.config } : {}),
    },
    ...(conditions.length
      ? { conditions: { logicalOperator: draft.conditionGroup?.operator === 'OR' ? 'OR' : 'AND', conditions } }
      : {}),
    actions: draft.actions.map((a) => ({ actionType: a.type, config: cleanConfig(a.config) })),
  };
}

/** Short label for a run status. */
export function executionStatusTone(status: string): 'success' | 'warning' | 'destructive' | 'secondary' {
  if (status === 'SUCCEEDED') return 'success';
  if (status === 'PARTIALLY_SUCCEEDED' || status === 'SKIPPED') return 'warning';
  if (status === 'FAILED' || status === 'CANCELLED') return 'destructive';
  return 'secondary';
}
