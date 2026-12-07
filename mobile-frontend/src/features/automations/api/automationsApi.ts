import {z} from 'zod';

import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';
import {EstimateSchema, type Estimate} from '../studio/mobileCost';
import {
  AutomationDetailSchema,
  AutomationExecutionsSchema,
  AutomationListSchema,
  AutomationSimulationResultSchema,
  AutomationStatusUpdateSchema,
  type ActionConfig,
  type AutomationDetail,
  type AutomationExecution,
  type AutomationListItem,
  type AutomationSimulationResult,
  type ConditionsInput,
} from '../types';
import {CapabilityContractSchema, type CapabilityContract} from '../types/capabilities';
import {
  HistoryPageSchema,
  MetricsSchema,
  RunViewSchema,
  StepDeliveriesSchema,
  TemplateListSchema,
  type HistoryPage,
  type Metrics,
  type RunView,
  type StepDeliveries,
  type TemplateList,
} from '../types/governance';
import {ModuleMatrixSchema, type ModuleMatrix} from '../types/moduleMatrix';
import {
  AutomationRuleDefinitionViewSchema,
  type AutomationRuleDefinitionView,
  type StudioDefinition,
} from '../types/studioDefinition';

export function fetchAutomations(
  scope: ConfirmedScope,
  status?: string,
  signal?: AbortSignal,
): Promise<ApiResult<AutomationListItem[]> | null> {
  return scopedRead(scope, apiPaths.workspaceAutomations(scope.workspaceId), AutomationListSchema, {
    signal,
    ...(status ? {query: {status}} : {}),
  });
}

export function fetchAutomationDetail(
  scope: ConfirmedScope,
  automationId: string,
  signal?: AbortSignal,
): Promise<ApiResult<AutomationDetail> | null> {
  return scopedRead(scope, apiPaths.automation(automationId), AutomationDetailSchema, {signal});
}

export function activateAutomation(
  scope: ConfirmedScope,
  automationId: string,
): Promise<ScopedWriteResult<{success?: boolean | undefined; status: string}>> {
  return scopedWrite(scope, apiPaths.automationActivate(automationId), AutomationStatusUpdateSchema, {
    method: 'POST',
    body: {},
  });
}

export function pauseAutomation(
  scope: ConfirmedScope,
  automationId: string,
): Promise<ScopedWriteResult<{success?: boolean | undefined; status: string}>> {
  return scopedWrite(scope, apiPaths.automationPause(automationId), AutomationStatusUpdateSchema, {
    method: 'POST',
    body: {},
  });
}

export function archiveAutomation(
  scope: ConfirmedScope,
  automationId: string,
): Promise<ScopedWriteResult<{success?: boolean | undefined; status: string}>> {
  return scopedWrite(scope, apiPaths.automationArchive(automationId), AutomationStatusUpdateSchema, {
    method: 'POST',
    body: {},
  });
}

export function simulateAutomation(
  scope: ConfirmedScope,
  body: {
    taskId: string;
    triggerType: string;
    conditions?: ConditionsInput;
    actions: ReadonlyArray<ActionConfig>;
  },
): Promise<ScopedWriteResult<AutomationSimulationResult>> {
  return scopedWrite(scope, apiPaths.automationSimulate(), AutomationSimulationResultSchema, {
    method: 'POST',
    body,
  });
}

export function fetchAutomationExecutions(
  scope: ConfirmedScope,
  automationId: string,
  signal?: AbortSignal,
): Promise<ApiResult<AutomationExecution[]> | null> {
  return scopedRead(scope, apiPaths.automationExecutions(automationId), AutomationExecutionsSchema, {
    signal,
  });
}

/** Automation Studio capability contract, already filtered by the server for this person and workspace. */
export function fetchAutomationCapabilities(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<CapabilityContract> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceAutomationCapabilities(scope.workspaceId),
    CapabilityContractSchema,
    {signal},
  );
}

/** Part 5 module capability matrix: what automations can connect to here, with server-decided states. */
export function fetchAutomationModuleMatrix(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<ModuleMatrix> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceAutomationModuleMatrix(scope.workspaceId),
    ModuleMatrixSchema,
    {signal},
  );
}

/** Shared schema v1 definition for both classic and Studio automations, preserving advanced graphs intact. */
export function fetchAutomationDefinition(
  scope: ConfirmedScope,
  automationId: string,
  signal?: AbortSignal,
): Promise<ApiResult<AutomationRuleDefinitionView> | null> {
  return scopedRead(
    scope,
    apiPaths.automationDefinition(automationId),
    AutomationRuleDefinitionViewSchema,
    {signal},
  );
}

// ---------------------------------------------------------------- Automation Studio Parts 6–7

export function fetchAutomationHistory(
  scope: ConfirmedScope,
  query: {from?: string; to?: string; tz?: string; status?: string; cursor?: string; limit?: number},
  signal?: AbortSignal,
): Promise<ApiResult<HistoryPage> | null> {
  return scopedRead(scope, apiPaths.workspaceAutomationHistory(scope.workspaceId), HistoryPageSchema, {
    signal,
    query,
  });
}

export function fetchAutomationAnalytics(
  scope: ConfirmedScope,
  query: {from?: string; to?: string; tz?: string},
  signal?: AbortSignal,
): Promise<ApiResult<Metrics> | null> {
  return scopedRead(scope, apiPaths.workspaceAutomationAnalytics(scope.workspaceId), MetricsSchema, {
    signal,
    query,
  });
}

export function fetchAutomationRun(
  scope: ConfirmedScope,
  runId: string,
  signal?: AbortSignal,
): Promise<ApiResult<RunView> | null> {
  return scopedRead(scope, apiPaths.automationRun(runId), RunViewSchema, {signal});
}

export function fetchAutomationStepDeliveries(
  scope: ConfirmedScope,
  runId: string,
  stepId: string,
  signal?: AbortSignal,
): Promise<ApiResult<StepDeliveries> | null> {
  return scopedRead(scope, apiPaths.automationRunStepDeliveries(runId, stepId), StepDeliveriesSchema, {
    signal,
  });
}

export function fetchAutomationTemplates(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<TemplateList> | null> {
  return scopedRead(scope, apiPaths.workspaceAutomationTemplates(scope.workspaceId), TemplateListSchema, {
    signal,
  });
}

// ---------------------------------------------------------------- Automation Studio Part 8: authoring from mobile

const RuleRefSchema = z.object({ruleId: z.string()}).passthrough();
const PublishResultSchema = z.object({version: z.number()}).passthrough();
const StatusResultSchema = z.object({id: z.string(), status: z.string()}).passthrough();
const RunStartSchema = z.object({runId: z.string(), created: z.boolean(), status: z.string()}).passthrough();
export const StudioDashboardSchema = z
  .object({
    window: z.object({days: z.number()}).passthrough(),
    rules: z.object({total: z.number(), active: z.number()}),
    executions: z
      .object({executions: z.number(), succeeded: z.number(), failed: z.number(), pending: z.number()})
      .passthrough(),
    successRate: z.number().nullable(),
  })
  .passthrough();
export type StudioDashboard = z.infer<typeof StudioDashboardSchema>;

/** One key per user intent: a retried or double-tapped request is the same request to the server. */
export function intentKey(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function fetchStudioDashboard(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<StudioDashboard> | null> {
  return scopedRead(scope, apiPaths.workspaceAutomationDashboard(scope.workspaceId), StudioDashboardSchema, {
    signal,
    query: {days: 7},
  });
}

export function createStudioAutomation(
  scope: ConfirmedScope,
  body: {name: string; description?: string; definition: StudioDefinition},
  idempotencyKey: string,
): Promise<ScopedWriteResult<z.infer<typeof RuleRefSchema>>> {
  return scopedWrite(scope, apiPaths.workspaceAutomationStudioCreate(scope.workspaceId), RuleRefSchema, {
    method: 'POST',
    body,
    idempotencyKey,
  });
}

/** Saves only if `expectedRevision` is still the stored draft revision (409 otherwise: stale draft). */
export function saveStudioDraft(
  scope: ConfirmedScope,
  automationId: string,
  body: {definition: StudioDefinition; expectedRevision: number; name?: string; description?: string},
): Promise<ScopedWriteResult<z.infer<typeof RuleRefSchema>>> {
  return scopedWrite(scope, apiPaths.automationDraft(automationId), RuleRefSchema, {method: 'PUT', body});
}

export function publishStudioAutomation(
  scope: ConfirmedScope,
  automationId: string,
  expectedRevision: number,
): Promise<ScopedWriteResult<z.infer<typeof PublishResultSchema>>> {
  return scopedWrite(scope, apiPaths.automationPublish(automationId), PublishResultSchema, {
    method: 'POST',
    body: {expectedRevision},
  });
}

export function setStudioStatus(
  scope: ConfirmedScope,
  automationId: string,
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED',
  expectedStatus: string,
): Promise<ScopedWriteResult<z.infer<typeof StatusResultSchema>>> {
  return scopedWrite(scope, apiPaths.automationStatus(automationId), StatusResultSchema, {
    method: 'POST',
    body: {status, expectedStatus},
  });
}

/** Starts a manual run. The idempotency key makes a double tap or a retry after reconnect the same run. */
export function startStudioRun(
  scope: ConfirmedScope,
  automationId: string,
  body: {taskId?: string; idempotencyKey: string},
): Promise<ScopedWriteResult<z.infer<typeof RunStartSchema>>> {
  return scopedWrite(scope, apiPaths.automationRuns(automationId), RunStartSchema, {
    method: 'POST',
    body,
    idempotencyKey: body.idempotencyKey,
  });
}

/** Server cost estimate for a definition (preview only; never authorises spending). */
export function estimateStudioDefinition(
  scope: ConfirmedScope,
  definition: StudioDefinition,
): Promise<ScopedWriteResult<Estimate>> {
  return scopedWrite(scope, apiPaths.workspaceAutomationEstimate(scope.workspaceId), EstimateSchema, {
    method: 'POST',
    body: {definition},
  });
}
