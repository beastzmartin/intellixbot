/**
 * Repo unit 14 — bindings (verified in openapi.json).
 *
 * Scoped (workspace in the path or required query) reads use scopedRead so a
 * stale answer from a previous workspace is dropped; cross-workspace reads
 * (/me/*) use the session directly. View editing and dashboard layout are
 * online only.
 *
 * Query names follow the DTO whitelists (unknown query fields answer 400):
 * search {workspaceId, q}; activity ActivityQueryDto {category, search,
 * datePreset, limit≤100, offset}; views {projectId, viewType}; tasks of a
 * view {limit, offset}.
 */

import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {parseResult} from '../../api/parse';
import {scopedRead, scopedWrite} from '../../api/scoped';
import {API_PATHS, apiPaths} from '../../config/api';
import {fetchSecureText} from '../../infrastructure/downloads/secureAttachment';
import {sessionManager} from '../../session';
import type {ConfirmedScope} from '../workspaces/types';

import {
  ActionCenterSchema,
  ActionResultSchema,
  ActivityCountsSchema,
  ActivityItemSchema,
  ActivityPageSchema,
  InsightsSchema,
  LayoutSchema,
  MyWorkSchema,
  OverviewSchema,
  PresetTasksSchema,
  ReorderWorkspacesResultSchema,
  ResolveSchema,
  SavedViewSchema,
  SavedViewsSchema,
  SearchResultsSchema,
  TablePreferenceSchema,
  ViewTasksSchema,
  WidgetCatalogSchema,
  WorkspacePreferenceSchema,
  type LayoutSlot,
  type MyWork,
} from './schemas';

type S = ConfirmedScope;
type Sig = AbortSignal | undefined;

// ------------------------------------------------------------ search

export const searchWorkspace = (s: S, q: string, signal: Sig) => scopedRead(s, API_PATHS.SEARCH, SearchResultsSchema, {signal, query: {workspaceId: s.workspaceId, q}});

// ------------------------------------------------------------ My Work and workspace list (account-level)

export async function loadMyWork(workspaceIds: ReadonlyArray<string> | null, signal?: AbortSignal): Promise<ApiResult<MyWork>> {
  const path = workspaceIds != null && workspaceIds.length > 0 ? `${API_PATHS.ME_MY_WORK}?workspaceIds=${workspaceIds.map(encodeURIComponent).join(',')}` : API_PATHS.ME_MY_WORK;
  return parseResult(await sessionManager.performProtectedRequest<unknown>(path, {method: 'GET', ...(signal != null ? {signal} : {})}), MyWorkSchema);
}

export async function setWorkspacePreference(workspaceId: string, pref: {isPinned?: boolean; isFavorite?: boolean}): Promise<ApiResult<unknown>> {
  const body = pref as unknown as Schemas['UpdateWorkspacePreferenceDto'];
  return parseResult(await sessionManager.performProtectedRequest<unknown>(apiPaths.meWorkspacePreference(workspaceId), {method: 'PUT', body}), WorkspacePreferenceSchema);
}

export async function reorderWorkspaces(orderedWorkspaceIds: ReadonlyArray<string>): Promise<ApiResult<unknown>> {
  const body = {orderedWorkspaceIds: [...orderedWorkspaceIds]} as unknown as Schemas['ReorderWorkspacesDto'];
  return parseResult(await sessionManager.performProtectedRequest<unknown>(API_PATHS.ME_WORKSPACES_REORDER, {method: 'PUT', body}), ReorderWorkspacesResultSchema);
}

export async function resolveMyDashboard(workspaceId: string): Promise<ApiResult<unknown>> {
  return parseResult(await sessionManager.performProtectedRequest<unknown>(`${API_PATHS.ME_DASHBOARDS_RESOLVE}?workspaceId=${encodeURIComponent(workspaceId)}`, {method: 'GET'}), ResolveSchema);
}

// ------------------------------------------------------------ saved views (editing online only)

export const loadViews = (s: S, signal: Sig) => scopedRead(s, apiPaths.workspaceViews(s.workspaceId), SavedViewsSchema, {signal});
export const loadViewTasks = (s: S, viewId: string, offset: number, signal: Sig) => scopedRead(s, apiPaths.savedViewSub(viewId, 'tasks'), ViewTasksSchema, {signal, query: {limit: 30, offset}});
export const loadPreset = (s: S, presetKey: string, signal: Sig) => scopedRead(s, apiPaths.workspaceViewPreset(s.workspaceId, presetKey), PresetTasksSchema, {signal});

export const createView = (s: S, input: {name: string; viewType: (typeof import('./schemas').VIEW_TYPES)[number]; presetKey?: string; filters?: Record<string, unknown>}) => {
  const body = input as unknown as Schemas['CreateSavedViewDto'];
  return scopedWrite(s, apiPaths.workspaceViews(s.workspaceId), SavedViewSchema, {method: 'POST', body});
};
export const updateView = (s: S, viewId: string, patch: {name?: string; viewType?: string; isPinned?: boolean}) => {
  const body = patch as unknown as Schemas['UpdateSavedViewDto'];
  return scopedWrite(s, apiPaths.savedView(viewId), SavedViewSchema, {method: 'PATCH', body});
};
export const duplicateView = (s: S, viewId: string) => scopedWrite(s, apiPaths.savedViewSub(viewId, 'duplicate'), SavedViewSchema, {method: 'POST'});
export const deleteView = (s: S, viewId: string) => scopedWrite(s, apiPaths.savedView(viewId), ActionResultSchema, {method: 'DELETE'});
export const reorderViews = (s: S, orderedViewIds: ReadonlyArray<string>) => {
  const body: Schemas['ReorderSavedViewsDto'] = {orderedViewIds: [...orderedViewIds]};
  return scopedWrite(s, apiPaths.workspaceViewsReorder(s.workspaceId), SavedViewsSchema, {method: 'PATCH', body});
};

export const loadTablePreference = (s: S, contextKey: string, signal: Sig) => scopedRead(s, apiPaths.taskTablePreferences(s.workspaceId), TablePreferenceSchema, {signal, query: {contextKey}});
export const saveTablePreference = (s: S, pref: {contextKey: string; viewMode: 'TABLE' | 'LIST' | 'BOARD' | 'CALENDAR'; sortDirection: 'asc' | 'desc'; sortBy?: string}) => {
  const body = pref as unknown as Schemas['UpsertTaskTablePreferenceDto'];
  return scopedWrite(s, apiPaths.taskTablePreferences(s.workspaceId), TablePreferenceSchema, {method: 'PUT', body});
};

// ------------------------------------------------------------ dashboards

export const resolveDashboard = (s: S, signal: Sig) => scopedRead(s, apiPaths.workspaceDashboardPart(s.workspaceId, 'resolve'), ResolveSchema, {signal});
export const loadOverview = (s: S, perspective: string | null, signal: Sig) =>
  scopedRead(s, apiPaths.workspaceDashboardPart(s.workspaceId, 'overview'), OverviewSchema, {signal, query: {perspective: perspective ?? undefined}});
export const loadLayout = (s: S, perspective: string | null, signal: Sig) =>
  scopedRead(s, apiPaths.workspaceDashboardPart(s.workspaceId, 'layout'), LayoutSchema, {signal, query: {perspective: perspective ?? undefined}});
export const loadWidgetCatalog = (s: S, perspective: string, signal: Sig) => scopedRead(s, apiPaths.workspaceDashboardPart(s.workspaceId, 'widgets/catalog'), WidgetCatalogSchema, {signal, query: {perspective}});
export const saveLayout = (s: S, perspective: string, widgets: ReadonlyArray<LayoutSlot>, expectedRevision: number) => {
  const body = {
    perspective,
    expectedRevision,
    widgets: widgets.map((w, i) => ({instanceId: w.instanceId, widgetId: w.widgetId, colSpan: w.colSpan, rowOrder: i, ...(w.title != null ? {title: w.title} : {})})),
  } as unknown as Schemas['SaveDashboardLayoutDto'];
  return scopedWrite(s, apiPaths.workspaceDashboardPart(s.workspaceId, 'layout'), LayoutSchema, {method: 'PUT', body});
};
export const resetLayout = (s: S, perspective: string) => {
  const body: Schemas['ResetDashboardLayoutDto'] = {perspective};
  return scopedWrite(s, apiPaths.workspaceDashboardPart(s.workspaceId, 'layout/reset'), LayoutSchema, {method: 'POST', body});
};

export const loadActionCenter = (s: S, includeSnoozed: boolean, signal: Sig) =>
  scopedRead(s, apiPaths.workspaceDashboardPart(s.workspaceId, 'action-center'), ActionCenterSchema, {signal, query: {includeSnoozed: includeSnoozed ? 'true' : undefined}});
export const snoozeAction = (s: S, actionKey: string, minutes: number) => {
  const body: Schemas['SnoozeActionItemDto'] = {minutes};
  return scopedWrite(s, apiPaths.actionCenterItem(s.workspaceId, actionKey, 'snooze'), ActionResultSchema, {method: 'POST', body});
};
export const dismissAction = (s: S, actionKey: string, category: string) => {
  const body: Schemas['DismissActionItemDto'] = {category};
  return scopedWrite(s, apiPaths.actionCenterItem(s.workspaceId, actionKey, 'dismiss'), ActionResultSchema, {method: 'POST', body});
};
export const restoreActions = (s: S) => scopedWrite(s, apiPaths.workspaceDashboardPart(s.workspaceId, 'action-center/restore'), ActionResultSchema, {method: 'POST'});

// ------------------------------------------------------------ activity and insights

export interface ActivityFilter {
  category: string;
  search: string;
  datePreset: string | null;
}

const activityQuery = (f: ActivityFilter): Record<string, string | undefined> => ({
  category: f.category === 'ALL' ? undefined : f.category,
  search: f.search.trim() === '' ? undefined : f.search.trim(),
  datePreset: f.datePreset ?? undefined,
});

export const loadActivity = (s: S, f: ActivityFilter, offset: number, signal: Sig) =>
  scopedRead(s, apiPaths.workspaceActivity(s.workspaceId), ActivityPageSchema, {signal, query: {...activityQuery(f), limit: 30, offset}});
export const loadActivityCounts = (s: S, f: ActivityFilter, signal: Sig) => scopedRead(s, apiPaths.workspaceActivityPart(s.workspaceId, 'counts'), ActivityCountsSchema, {signal, query: activityQuery(f)});
export const loadActivityItem = (s: S, activityId: string, signal: Sig) => scopedRead(s, apiPaths.workspaceActivityItem(s.workspaceId, activityId), ActivityItemSchema, {signal});
export const loadInsights = (s: S, signal: Sig) => scopedRead(s, apiPaths.workspaceInsights(s.workspaceId), InsightsSchema, {signal});

/** CSV export (online). Uses the secure text download (type and size checked) and returns text for the share sheet. */
export async function exportActivityCsv(s: S, f: ActivityFilter): Promise<{ok: true; text: string} | {ok: false; message: string}> {
  const qs = Object.entries({...activityQuery(f), format: 'csv'})
    .filter(([, v]) => v != null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const r = await fetchSecureText(`${apiPaths.workspaceActivityPart(s.workspaceId, 'export')}?${qs}`, 'text/csv');
  return r.ok ? {ok: true, text: r.text} : {ok: false, message: r.reason === 'offline' ? 'Export needs a connection.' : r.reason === 'denied' ? 'You can’t export this activity.' : r.message};
}
