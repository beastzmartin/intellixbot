/**
 * Deep-link parser for `atmp://` and `https://app.atmp.io` URLs.
 *
 * Supports both workspace-scoped URLs (`/workspaces/{wsId}/...`) and short
 * tenant-routed paths (`atmp://approvals/{id}`, `atmp://automations`, `atmp://ideas/{id}`,
 * `atmp://ai/create-task`). Enforces strict scheme/host checks and workspace isolation:
 * cross-workspace targets are blocked by `isDeepLinkInScope`.
 */

export type DeepLinkTarget =
  | {readonly kind: 'approvals_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'approval'; readonly workspaceId?: string | undefined; readonly approvalId: string}
  | {
      readonly kind: 'task';
      readonly workspaceId?: string | undefined;
      readonly taskId: string;
      /** Repo unit 10: `/tasks/{id}/comments|files|activity` opens that tab. */
      readonly tab?: 'comments' | 'files' | 'activity' | undefined;
    }
  | {readonly kind: 'automations_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'automation_run'; readonly workspaceId?: string | undefined; readonly runId: string}
  | {
      readonly kind: 'automation';
      readonly workspaceId?: string | undefined;
      readonly automationId: string;
      readonly tab?: 'executions' | undefined;
    }
  | {readonly kind: 'ideas_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'idea'; readonly workspaceId?: string | undefined; readonly ideaId: string}
  | {readonly kind: 'ai_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'ai_tasks'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'checklist_reviews'; readonly workspaceId?: string | undefined}
  // Part 9
  | {readonly kind: 'analytics_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'projects_home'; readonly workspaceId?: string | undefined}
  | {
      readonly kind: 'project';
      readonly workspaceId?: string | undefined;
      readonly projectId: string;
      /** Repo unit 12: `/projects/{id}/milestones|files|discussion`. */
      readonly tab?: 'milestones' | 'files' | 'discussion' | undefined;
    }
  | {readonly kind: 'workload_home'; readonly workspaceId?: string | undefined}
  | {
      readonly kind: 'attendance_home';
      readonly workspaceId?: string | undefined;
      readonly tab?: 'home' | 'history' | 'calendar' | 'team' | 'approvals' | 'crew' | 'field' | 'policy' | 'requests' | 'sync' | undefined;
      readonly recordId?: string | undefined;
      readonly requestId?: string | undefined;
    }
  | {
      readonly kind: 'leave_home';
      readonly workspaceId?: string | undefined;
      readonly tab?: 'approvals' | 'conflicts' | 'comp_off' | undefined;
    }
  | {
      readonly kind: 'hrms_home';
      readonly workspaceId?: string | undefined;
      readonly tab?: 'shifts' | 'leave' | 'policies' | 'payslips' | 'self_service' | 'manager_hub' | undefined;
    }
  | {readonly kind: 'tracking_self'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'tracking_team'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'reports_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'report'; readonly workspaceId?: string | undefined; readonly reportId: string}
  // Repo units 13–14
  | {readonly kind: 'notifications'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'search'; readonly workspaceId?: string | undefined; readonly q?: string | undefined}
  | {readonly kind: 'my_work'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'dashboard'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'activity'; readonly workspaceId?: string | undefined};

const ALLOWED_SCHEMES = new Set(['atmp:', 'https:', 'http:']);
const ALLOWED_HOSTS = new Set([
  'app.atmp.io',
  'workspaces',
  'approvals',
  'automations',
  'ideas',
  'tasks',
  'projects',
  'checklists',
  'ai',
  'analytics',
  'workload',
  'attendance',
  'leave',
  'hrms',
  'location',
  'reports',
  'notifications',
  'search',
  'my-work',
  'dashboard',
  'activity',
]);

function parseSectionSegments(
  segments: ReadonlyArray<string>,
  workspaceId: string | undefined,
  query = '',
): DeepLinkTarget | null {
  const section = segments[0];
  if (segments.length === 1) {
    if (section === 'notifications') {
      return {kind: 'notifications', workspaceId};
    }
    if (section === 'search') {
      // The query is plain text for the search box only (max 100 chars, never stored by the link itself).
      const q = new URLSearchParams(query).get('q')?.slice(0, 100);
      return {kind: 'search', workspaceId, ...(q != null && q.trim() !== '' ? {q} : {})};
    }
    if (section === 'my-work') {
      return {kind: 'my_work', workspaceId};
    }
    if (section === 'dashboard') {
      return {kind: 'dashboard', workspaceId};
    }
    if (section === 'activity') {
      return {kind: 'activity', workspaceId};
    }
  }
  const entityId = segments[1] != null ? decodeURIComponent(segments[1]) : null;
  const sub = segments[2];

  if (section === 'approvals') {
    if (entityId != null) {
      return {kind: 'approval', workspaceId, approvalId: entityId};
    }
    return {kind: 'approvals_home', workspaceId};
  }
  if (section === 'tasks' && entityId != null) {
    if (sub === 'comments' || sub === 'files' || sub === 'activity') {
      return {kind: 'task', workspaceId, taskId: entityId, tab: sub};
    }
    if (sub != null) {
      return null; // unknown task sub-route: refuse rather than guess
    }
    return {kind: 'task', workspaceId, taskId: entityId};
  }
  if (section === 'automations') {
    // Part 8: `/automations/runs/{runId}` (the web history link) opens the run timeline
    if (entityId === 'runs') {
      return sub != null ? {kind: 'automation_run', workspaceId, runId: decodeURIComponent(sub)} : null;
    }
    if (entityId != null) {
      return {
        kind: 'automation',
        workspaceId,
        automationId: entityId,
        ...(sub === 'executions' ? {tab: 'executions' as const} : {}),
      };
    }
    return {kind: 'automations_home', workspaceId};
  }
  if (section === 'ideas') {
    if (entityId != null) {
      return {kind: 'idea', workspaceId, ideaId: entityId};
    }
    return {kind: 'ideas_home', workspaceId};
  }
  if (section === 'projects') {
    if (entityId == null) {
      return {kind: 'projects_home', workspaceId};
    }
    if (sub === 'milestones' || sub === 'files' || sub === 'discussion') {
      return {kind: 'project', workspaceId, projectId: entityId, tab: sub};
    }
    return sub == null ? {kind: 'project', workspaceId, projectId: entityId} : null;
  }
  if (section === 'analytics') {
    return {kind: 'analytics_home', workspaceId};
  }
  if (section === 'workload') {
    return {kind: 'workload_home', workspaceId};
  }
  if (section === 'attendance' || section === 'team-attendance') {
    const queryTab = new URLSearchParams(query).get('tab')?.toLowerCase() ?? null;
    const resolvedTab =
      entityId === 'history' ||
      entityId === 'calendar' ||
      entityId === 'team' ||
      entityId === 'approvals' ||
      entityId === 'crew' ||
      entityId === 'field' ||
      entityId === 'policy' ||
      entityId === 'requests' ||
      entityId === 'sync'
        ? entityId
        : queryTab === 'history' ||
            queryTab === 'calendar' ||
            queryTab === 'team' ||
            queryTab === 'approvals' ||
            queryTab === 'crew' ||
            queryTab === 'field' ||
            queryTab === 'policy' ||
            queryTab === 'requests' ||
            queryTab === 'sync'
          ? queryTab
          : section === 'team-attendance'
            ? 'team'
            : undefined;
    if (resolvedTab != null) {
      return {
        kind: 'attendance_home',
        workspaceId,
        tab: resolvedTab,
        ...(sub != null ? {requestId: decodeURIComponent(sub)} : {}),
      };
    }
    if (entityId === 'operations') {
      return {kind: 'attendance_home', workspaceId, tab: 'approvals'};
    }
    if (entityId != null) {
      return {kind: 'attendance_home', workspaceId, tab: 'history', recordId: entityId};
    }
    return {kind: 'attendance_home', workspaceId};
  }
  if (section === 'leave') {
    if (entityId === 'approvals' || entityId === 'conflicts' || entityId === 'comp_off') {
      return {kind: 'leave_home', workspaceId, tab: entityId};
    }
    if (entityId === 'comp-off') {
      return {kind: 'leave_home', workspaceId, tab: 'comp_off'};
    }
    return {kind: 'leave_home', workspaceId};
  }
  if (section === 'hrms') {
    if (entityId === 'shifts') {
      return {kind: 'hrms_home', workspaceId, tab: 'shifts'};
    }
    if (entityId === 'leave') {
      return {kind: 'hrms_home', workspaceId, tab: 'leave'};
    }
    if (entityId === 'policies') {
      return {kind: 'hrms_home', workspaceId, tab: 'policies'};
    }
    if (entityId === 'payslips' || entityId === 'payroll') {
      return {kind: 'hrms_home', workspaceId, tab: 'payslips'};
    }
    if (entityId === 'me' || entityId === 'self-service') {
      return {kind: 'hrms_home', workspaceId, tab: 'self_service'};
    }
    if (entityId === 'manager' || entityId === 'team') {
      return {kind: 'hrms_home', workspaceId, tab: 'manager_hub'};
    }
    return {kind: 'hrms_home', workspaceId};
  }
  if (section === 'location' || section === 'location-intelligence') {
    return entityId === 'team' ? {kind: 'tracking_team', workspaceId} : {kind: 'tracking_self', workspaceId};
  }
  if (section === 'reports') {
    if (entityId != null) {
      return {kind: 'report', workspaceId, reportId: entityId};
    }
    return {kind: 'reports_home', workspaceId};
  }
  if (section === 'checklists' && entityId === 'review') {
    return {kind: 'checklist_reviews', workspaceId};
  }
  if (section === 'ai') {
    if (entityId === 'tasks' || entityId === 'create-task') {
      return {kind: 'ai_tasks', workspaceId};
    }
    return {kind: 'ai_home', workspaceId};
  }
  return null;
}

export function parseDeepLink(rawUrl: string): DeepLinkTarget | null {
  const normalized = rawUrl.trim();
  if (normalized === '') {
    return null;
  }

  let pathSegments: string[];
  let query = '';
  const atmpMatch = /^atmp:\/\/(.+)$/i.exec(normalized);
  if (atmpMatch != null && atmpMatch[1] != null) {
    const [rawPath = '', rawQuery = ''] = atmpMatch[1].split('?');
    query = rawQuery.split('#')[0] ?? '';
    pathSegments = rawPath.split('/').filter(Boolean);
  } else {
    try {
      const parsed = new URL(normalized);
      if (!ALLOWED_SCHEMES.has(parsed.protocol) || !ALLOWED_HOSTS.has(parsed.hostname)) {
        return null;
      }
      pathSegments = parsed.pathname.split('/').filter(Boolean);
      query = parsed.search.replace(/^\?/, '');
    } catch {
      return null;
    }
  }

  if (pathSegments.length === 0) {
    return null;
  }

  if (pathSegments[0] === 'workspaces') {
    if (pathSegments[1] == null) {
      return null;
    }
    const workspaceId = decodeURIComponent(pathSegments[1]);
    return parseSectionSegments(pathSegments.slice(2), workspaceId, query);
  }

  return parseSectionSegments(pathSegments, undefined, query);
}

export function isDeepLinkInScope(target: DeepLinkTarget, activeWorkspaceId: string): boolean {
  if (target.workspaceId == null) {
    return true;
  }
  return target.workspaceId === activeWorkspaceId;
}
