/**
 * Automations (Quick Rules) on mobile — Mobile Part 12. Reads and on/off only, over the existing
 * `workspaces/{id}/automations` API: rules + counts (automation.read), plan usage (automation.read), run
 * history (automation.history), activate / pause (automation.activate). Creating and editing rules is the
 * Web Quick Rules form (owner decision DEC-300/301: no canvas builder). The server re-checks every call,
 * revalidates module entitlements at execution and charges through the central wallet; nothing is priced here.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const nstr = z.string().nullable().optional();

export const AutomationRuleSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: nstr,
    status: z.string(),
    summary: z.string().nullable().optional(),
    triggerLabel: nstr,
    module: nstr,
    actionLabels: z.array(z.string()).catch([]),
    publishedVersion: z.number().nullable().optional(),
    errorReason: nstr,
    nextFireAt: nstr,
    totalRuns: z.number().catch(0),
    lastRunAt: nstr,
    lastRunStatus: nstr,
    createdByName: nstr,
  })
  .passthrough();
export type AutomationRule = z.infer<typeof AutomationRuleSchema>;

export const AutomationListSchema = z.object({
  rules: z.array(AutomationRuleSchema),
  stats: z
    .object({total: z.number(), active: z.number(), paused: z.number(), draft: z.number(), error: z.number()})
    .partial()
    .passthrough(),
});
export type AutomationList = z.infer<typeof AutomationListSchema>;

const Limit = z.object({used: z.number().optional(), limit: z.number().nullable().optional()}).passthrough();
export const AutomationUsageSchema = z.object({rules: Limit, activeRules: Limit, monthlyRuns: Limit}).passthrough();
export type AutomationUsage = z.infer<typeof AutomationUsageSchema>;

export const AutomationRunSchema = z
  .object({
    id: z.string(),
    ruleId: z.string(),
    status: z.string(),
    mode: z.string(),
    triggerLabel: nstr,
    ruleName: z.string(),
    version: z.number().nullable().optional(),
    error: nstr,
    createdAt: z.string(),
    durationMs: z.number().nullable().optional(),
  })
  .passthrough();
export type AutomationRun = z.infer<typeof AutomationRunSchema>;
export const AutomationRunsSchema = z.object({total: z.number(), page: z.number(), runs: z.array(AutomationRunSchema)});

export type RuleStatusFilter = 'ACTIVE' | 'PAUSED' | 'DRAFT' | 'ERROR' | null;

export function fetchAutomationRules(scope: ConfirmedScope, q: {search?: string; status?: RuleStatusFilter}, signal: AbortSignal): Promise<ApiResult<AutomationList> | null> {
  return scopedRead(scope, apiPaths.automations(scope.workspaceId), AutomationListSchema, {
    signal,
    query: {...(q.search ? {search: q.search} : {}), ...(q.status ? {status: q.status} : {}), sort: 'updated'},
  });
}

export function fetchAutomationUsage(scope: ConfirmedScope, signal: AbortSignal): Promise<ApiResult<AutomationUsage> | null> {
  return scopedRead(scope, `${apiPaths.automations(scope.workspaceId)}/usage`, AutomationUsageSchema, {signal});
}

/** Live runs of one rule, newest first (50 per page, server-paged). */
export function fetchAutomationRuns(scope: ConfirmedScope, ruleId: string, page: number, signal: AbortSignal) {
  return scopedRead(scope, `${apiPaths.automations(scope.workspaceId)}/runs`, AutomationRunsSchema, {
    signal,
    query: {ruleId, mode: 'LIVE', page: String(page)},
  });
}

export function setAutomationActive(scope: ConfirmedScope, ruleId: string, active: boolean): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, `${apiPaths.automations(scope.workspaceId)}/${encodeURIComponent(ruleId)}/${active ? 'activate' : 'pause'}`, z.unknown(), {
    method: 'POST',
  });
}

/** "12 of 50", "12" (no limit) or "—" (unknown). */
export function usageText(l: {used?: number | undefined; limit?: number | null | undefined}): string {
  if (l.used == null) {
    return '—';
  }
  return l.limit != null && Number.isFinite(l.limit) ? `${l.used} of ${l.limit}` : String(l.used);
}

export const RUN_STATUS_TEXT: Record<string, string> = {
  SUCCEEDED: 'Succeeded',
  PARTIAL: 'Partly done',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
  QUEUED: 'Queued',
  RUNNING: 'Running',
  WAITING: 'Waiting',
  SKIPPED: 'Skipped',
};
