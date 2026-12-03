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
  | {readonly kind: 'workload_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'attendance_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'leave_home'; readonly workspaceId?: string | undefined; readonly tab?: 'approvals' | undefined}
  | {readonly kind: 'reports_home'; readonly workspaceId?: string | undefined}
  | {readonly kind: 'report'; readonly workspaceId?: string | undefined; readonly reportId: string};

const ALLOWED_SCHEMES = new Set(['atmp:', 'https:', 'http:']);
const ALLOWED_HOSTS = new Set([
  'app.atmp.io',
  'workspaces',
  'approvals',
  'automations',
  'ideas',
  'tasks',
  'checklists',
  'ai',
  'analytics',
  'workload',
  'attendance',
  'leave',
  'reports',
]);

function parseSectionSegments(
  segments: ReadonlyArray<string>,
  workspaceId: string | undefined,
): DeepLinkTarget | null {
  const section = segments[0];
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
  if (section === 'analytics') {
    return {kind: 'analytics_home', workspaceId};
  }
  if (section === 'workload') {
    return {kind: 'workload_home', workspaceId};
  }
  if (section === 'attendance') {
    return {kind: 'attendance_home', workspaceId};
  }
  if (section === 'leave') {
    return entityId === 'approvals' ? {kind: 'leave_home', workspaceId, tab: 'approvals'} : {kind: 'leave_home', workspaceId};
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
  const atmpMatch = /^atmp:\/\/(.+)$/i.exec(normalized);
  if (atmpMatch != null && atmpMatch[1] != null) {
    const rawPath = atmpMatch[1].split('?')[0] ?? '';
    pathSegments = rawPath.split('/').filter(Boolean);
  } else {
    try {
      const parsed = new URL(normalized);
      if (!ALLOWED_SCHEMES.has(parsed.protocol) || !ALLOWED_HOSTS.has(parsed.hostname)) {
        return null;
      }
      pathSegments = parsed.pathname.split('/').filter(Boolean);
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
    return parseSectionSegments(pathSegments.slice(2), workspaceId);
  }

  return parseSectionSegments(pathSegments, undefined);
}

export function isDeepLinkInScope(target: DeepLinkTarget, activeWorkspaceId: string): boolean {
  if (target.workspaceId == null) {
    return true;
  }
  return target.workspaceId === activeWorkspaceId;
}
