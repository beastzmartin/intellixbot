/// <reference types="node" />
/**
 * Repo unit 14 contract verification: every bound route exists in
 * openapi.json, one binding per operation, real RBAC keys, and the query
 * names sent match the DTO whitelists.
 */
import * as fs from 'fs';
import * as path from 'path';

import {CAPABILITIES} from '../../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../../src/access/permissionKeys.generated';
import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PATHS, API_PREFIX, apiPaths} from '../../../src/config/api';

const spec = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8')) as {paths: Record<string, Record<string, {parameters?: Array<{name: string; in: string}>}>>};
const W = '{workspaceId}';

export const PART14_BINDINGS: ReadonlyArray<[string, string]> = [
  ['get', API_PATHS.SEARCH],
  ['post', apiPaths.workspaceViews(W)],
  ['get', apiPaths.workspaceViews(W)],
  ['get', apiPaths.savedView('{viewId}')],
  ['patch', apiPaths.savedView('{viewId}')],
  ['delete', apiPaths.savedView('{viewId}')],
  ['post', apiPaths.savedViewSub('{viewId}', 'duplicate')],
  ['patch', apiPaths.workspaceViewsReorder(W)],
  ['get', apiPaths.workspaceViewPreset(W, '{presetKey}')],
  ['get', apiPaths.savedViewSub('{viewId}', 'tasks')],
  ['get', apiPaths.taskTablePreferences(W)],
  ['put', apiPaths.taskTablePreferences(W)],
  ['get', API_PATHS.ME_MY_WORK],
  ['get', API_PATHS.ME_ORGANIZATIONS],
  ['get', API_PATHS.ME_WORKSPACES],
  ['put', apiPaths.meWorkspacePreference(W)],
  ['put', API_PATHS.ME_WORKSPACES_REORDER],
  ['get', API_PATHS.ME_DASHBOARDS_RESOLVE],
  ['get', apiPaths.workspaceDashboardPart(W, 'overview')],
  ['get', apiPaths.workspaceDashboardPart(W, 'catalog')],
  ['get', apiPaths.workspaceDashboardPart(W, 'widgets/catalog')],
  ['get', apiPaths.workspaceDashboardPart(W, 'layout')],
  ['put', apiPaths.workspaceDashboardPart(W, 'layout')],
  ['post', apiPaths.workspaceDashboardPart(W, 'layout/reset')],
  ['get', apiPaths.workspaceDashboardPart(W, 'action-center')],
  ['post', apiPaths.actionCenterItem(W, '{actionKey}', 'snooze')],
  ['post', apiPaths.actionCenterItem(W, '{actionKey}', 'dismiss')],
  ['post', apiPaths.workspaceDashboardPart(W, 'action-center/restore')],
  ['get', apiPaths.workspaceDashboardPart(W, 'telemetry')],
  ['get', apiPaths.workspaceDashboardPart(W, 'resolve')],
  ['get', apiPaths.dashboard('{dashboardId}')],
  ['patch', apiPaths.dashboard('{dashboardId}')],
  ['delete', apiPaths.dashboard('{dashboardId}')],
  ['post', apiPaths.dashboardWidgets('{dashboardId}')],
  ['patch', apiPaths.dashboardWidget('{widgetId}')],
  ['delete', apiPaths.dashboardWidget('{widgetId}')],
  ['get', apiPaths.workspaceActivity(W)],
  ['get', apiPaths.workspaceActivityPart(W, 'counts')],
  ['get', apiPaths.workspaceActivityItem(W, '{activityId}')],
  ['get', apiPaths.workspaceActivityPart(W, 'export')],
  ['get', apiPaths.workspaceInsights(W)],
];

describe('repo unit 14 contract bindings', () => {
  it.each(PART14_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    expect(spec.paths[`${API_PREFIX}${decodeURIComponent(relative)}`]?.[verb]).toBeDefined();
  });

  it('binds each operation once', () => {
    const keys = PART14_BINDINGS.map(([v, p]) => `${v} ${p}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('sends only the query names the contract declares (search, my-work, views tasks)', () => {
    const names = (p: string, v: string): string[] => (spec.paths[`${API_PREFIX}${p}`]?.[v]?.parameters ?? []).filter(x => x.in === 'query').map(x => x.name);
    expect(names('/search', 'get').sort()).toEqual(['q', 'workspaceId']);
    expect(names('/me/my-work', 'get')).toEqual(['workspaceIds']);
    expect(names('/views/{viewId}/tasks', 'get').sort()).toEqual(['limit', 'offset']);
    const src = fs.readFileSync(path.resolve(__dirname, '../../../src/features/daily/api.ts'), 'utf8');
    expect(src).toMatch(/query: \{workspaceId: s\.workspaceId, q\}/);
    expect(src).toMatch(/query: \{limit: 30, offset\}/);
  });

  it('uses only real RBAC keys', () => {
    for (const id of ['search.read', 'views.read', 'views.manage', 'activity.feed'] as const) {
      for (const k of CAPABILITIES[id].all) {
        expect(PERMISSION_KEYS).toContain(k);
      }
    }
  });
});
