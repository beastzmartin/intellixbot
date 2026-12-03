import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';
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
