/**
 * Integrations hub bindings (Mobile Part 15). Workspace calls are scoped (answers for a workspace the person
 * left are dropped); personal Google Calendar calls belong to the signed-in account. The server checks
 * integrations.read / integrations.manage and connection ownership on every call.
 */
import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {parseResult} from '../../api/parse';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import {sessionManager} from '../../session';
import type {ConfirmedScope} from '../workspaces/types';

import {
  ActivityPageSchema,
  AuthorizeUrlSchema,
  CalendarStatusSchema,
  CatalogSchema,
  ConnectionListSchema,
  ConnectionSchema,
  ConnectionTestSchema,
  JobListSchema,
  McpExecutionPageSchema,
  type ActivityPage,
  type CalendarStatus,
  type CatalogEntry,
  type Connection,
  type IntegrationJob,
} from './schemas';

type Signal = AbortSignal | undefined;

export function loadCatalog(scope: ConfirmedScope, signal: Signal): Promise<ApiResult<CatalogEntry[]> | null> {
  return scopedRead(scope, apiPaths.workspaceIntegrations(scope.workspaceId, 'catalog'), CatalogSchema, {signal});
}

export function loadConnections(scope: ConfirmedScope, signal: Signal): Promise<ApiResult<Connection[]> | null> {
  return scopedRead(scope, apiPaths.workspaceIntegrations(scope.workspaceId, 'connections'), ConnectionListSchema, {signal});
}

export function loadJobs(scope: ConfirmedScope, connectionId: string, signal: Signal): Promise<ApiResult<IntegrationJob[]> | null> {
  return scopedRead(scope, apiPaths.workspaceIntegrationConnection(scope.workspaceId, connectionId, 'jobs'), JobListSchema, {signal});
}

export function loadActivity(
  scope: ConfirmedScope,
  q: {connectionId?: string | null; status?: string | null; page?: number},
  signal: Signal,
): Promise<ApiResult<ActivityPage> | null> {
  const query: Record<string, string | number> = {page: q.page ?? 1, pageSize: 25};
  if (q.connectionId) {
    query.connectionId = q.connectionId;
  }
  if (q.status) {
    query.status = q.status;
  }
  return scopedRead(scope, apiPaths.workspaceIntegrations(scope.workspaceId, 'activity'), ActivityPageSchema, {signal, query});
}

export function loadPendingMcpApprovals(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.workspaceIntegrations(scope.workspaceId, 'mcp-executions'), McpExecutionPageSchema, {
    signal,
    query: {status: 'PENDING_APPROVAL', direction: 'OUTBOUND', pageSize: 25},
  });
}

/** Personal connections use the /me routes; workspace ones the workspace routes (ownership checked server-side). */
function connectionPath(scope: ConfirmedScope, c: Pick<Connection, 'id' | 'scope'>, action?: 'test' | 'enabled'): string {
  return c.scope === 'PERSONAL' ? apiPaths.myIntegrationConnection(c.id, action) : apiPaths.workspaceIntegrationConnection(scope.workspaceId, c.id, action);
}

export function testConnection(scope: ConfirmedScope, c: Pick<Connection, 'id' | 'scope'>) {
  return scopedWrite(scope, connectionPath(scope, c, 'test'), ConnectionTestSchema, {method: 'POST', timeout: 45_000});
}

export function setConnectionEnabled(scope: ConfirmedScope, c: Pick<Connection, 'id' | 'scope'>, enabled: boolean): Promise<ScopedWriteResult<Connection>> {
  return scopedWrite(scope, connectionPath(scope, c, 'enabled'), ConnectionSchema, {method: 'PATCH', body: {enabled}});
}

/** Revokes remote access where possible and erases stored credentials; external records are not deleted. */
export function disconnectConnection(scope: ConfirmedScope, c: Pick<Connection, 'id' | 'scope'>) {
  return scopedWrite(scope, connectionPath(scope, c), z.unknown(), {method: 'DELETE'});
}

export function decideMcpExecution(scope: ConfirmedScope, executionId: string, approve: boolean, note?: string) {
  return scopedWrite(scope, apiPaths.workspaceMcpDecision(scope.workspaceId, executionId), z.unknown(), {
    method: 'POST',
    body: note ? {approve, note} : {approve},
  });
}

// ---------------------------------------------------------------- personal Google Calendar

async function me<T>(path: string, method: 'GET' | 'POST' | 'PATCH', schema: z.ZodType<T, z.ZodTypeDef, unknown>, body?: unknown, signal?: AbortSignal): Promise<ApiResult<T>> {
  const raw = await sessionManager.performProtectedRequest<unknown>(path, {method, ...(body !== undefined ? {body} : {}), ...(signal != null ? {signal} : {})});
  return parseResult(raw, schema);
}

export function loadMyCalendar(signal?: AbortSignal): Promise<ApiResult<CalendarStatus>> {
  return me(apiPaths.myGoogleCalendar(), 'GET', CalendarStatusSchema, undefined, signal);
}

/** Server creates one-time state + PKCE and returns Google's consent URL; the result lands on the web dashboard. */
export function startCalendarConnect(): Promise<ApiResult<{authorizeUrl: string}>> {
  return me(apiPaths.myGoogleCalendarConnect(), 'POST', AuthorizeUrlSchema, {});
}

export function resyncCalendar(id: string): Promise<ApiResult<unknown>> {
  return me(apiPaths.myGoogleCalendarResync(id), 'POST', z.unknown(), {});
}

export function setCalendarAutoSync(id: string, autoSync: boolean): Promise<ApiResult<unknown>> {
  return me(apiPaths.myGoogleCalendarSettings(id), 'PATCH', z.unknown(), {autoSync});
}
