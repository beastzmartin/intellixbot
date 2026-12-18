/**
 * Pure helpers for the Role Management & Permission Matrix UI (searchable, ceiling-aware,
 * unsaved-change diffing, and role impact calculation). Kept framework-free for unit tests.
 */

export type MatrixScope =
  | 'NO_ACCESS'
  | 'OWN'
  | 'ASSIGNED'
  | 'TEAM'
  | 'DEPARTMENT'
  | 'SELECTED_PROJECTS'
  | 'ALL';

export interface RoleDraftEntry {
  granted: boolean;
  scope: MatrixScope;
}

export const OWNER_ONLY_PERMISSION_KEYS = new Set<string>([
  'workspace.delete',
  'workspace.transfer_ownership',
  'personal.billing.manage',
  'organization.delete',
  'organization.transfer_ownership',
]);

export const MATRIX_SCOPE_RANK: Record<MatrixScope, number> = {
  NO_ACCESS: 0,
  OWN: 1,
  ASSIGNED: 2,
  TEAM: 3,
  SELECTED_PROJECTS: 4,
  DEPARTMENT: 5,
  ALL: 6,
};

export type RoleDraftChangeKind = 'added' | 'removed' | 'scope_changed';

export interface RoleConfigDiffItem {
  key: string;
  kind: RoleConfigDiffKind;
  previous: RoleDraftEntry;
  next: RoleDraftEntry;
}

export type RoleConfigDiffKind = RoleDraftChangeKind;

export function isOwnerOnlyPermissionKey(key: string): boolean {
  return OWNER_ONLY_PERMISSION_KEYS.has(key);
}

/** Whether the current actor can grant a given permission at a specific scope under delegation ceiling. */
export function canDelegatePermissionAtScope(params: {
  permissionKey: string;
  requestedScope: MatrixScope;
  isOwner: boolean;
  actorPermissions?: Record<string, { granted: boolean; scope: string }> | null;
}): { allowed: boolean; actorScope: MatrixScope | null; reason?: string } {
  if (params.requestedScope === 'NO_ACCESS') {
    return { allowed: true, actorScope: null };
  }
  if (isOwnerOnlyPermissionKey(params.permissionKey)) {
    if (params.isOwner) {
      return { allowed: true, actorScope: 'ALL' };
    }
    return {
      allowed: false,
      actorScope: null,
      reason: 'Owner-only permission cannot be delegated.',
    };
  }
  if (params.isOwner) {
    return { allowed: true, actorScope: 'ALL' };
  }
  const entry = params.actorPermissions?.[params.permissionKey];
  if (!entry?.granted || entry.scope === 'NO_ACCESS') {
    return {
      allowed: false,
      actorScope: null,
      reason: 'Delegation ceiling: you do not hold this permission yourself.',
    };
  }
  const actorScope = (entry.scope as MatrixScope) || 'ALL';
  if ((MATRIX_SCOPE_RANK[params.requestedScope] ?? 6) > (MATRIX_SCOPE_RANK[actorScope] ?? 0)) {
    return {
      allowed: false,
      actorScope,
      reason: `Delegation ceiling: you can grant up to ${actorScope.replace(/_/g, ' ').toLowerCase()} scope.`,
    };
  }
  return { allowed: true, actorScope };
}

export function diffRoleDraftConfigs(
  saved: Record<string, RoleDraftEntry>,
  draft: Record<string, RoleDraftEntry>,
): Record<string, RoleConfigDiffItem> {
  const keys = new Set([...Object.keys(saved), ...Object.keys(draft)]);
  const diffs: Record<string, RoleConfigDiffItem> = {};

  for (const key of keys) {
    const prev = saved[key] || { granted: false, scope: 'NO_ACCESS' as MatrixScope };
    const next = draft[key] || { granted: false, scope: 'NO_ACCESS' as MatrixScope };
    const prevGranted = prev.granted && prev.scope !== 'NO_ACCESS';
    const nextGranted = next.granted && next.scope !== 'NO_ACCESS';

    if (!prevGranted && !nextGranted) continue;
    if (!prevGranted && nextGranted) {
      diffs[key] = { key, kind: 'added', previous: prev, next };
    } else if (prevGranted && !nextGranted) {
      diffs[key] = { key, kind: 'removed', previous: prev, next };
    } else if (prev.scope !== next.scope) {
      diffs[key] = { key, kind: 'scope_changed', previous: prev, next };
    }
  }
  return diffs;
}

export interface SearchablePermissionItem {
  key: string;
  name: string;
  description?: string;
  module?: string;
  category?: string;
}

export function filterPermissionGroups<T extends SearchablePermissionItem>(params: {
  groups: Array<[string, T[]]>;
  searchQuery: string;
  filterMode: 'all' | 'granted' | 'changed';
  draftConfigs: Record<string, RoleDraftEntry>;
  diffMap: Record<string, RoleConfigDiffItem>;
  isOwnerRole?: boolean;
}): Array<[string, T[]]> {
  const q = params.searchQuery.trim().toLowerCase();
  const out: Array<[string, T[]]> = [];

  for (const [moduleName, items] of params.groups) {
    const modMatch = q.length > 0 && moduleName.toLowerCase().includes(q);
    const filtered = items.filter((p) => {
      if (params.filterMode === 'changed' && !params.diffMap[p.key]) {
        return false;
      }
      if (params.filterMode === 'granted' && !params.isOwnerRole) {
        const entry = params.draftConfigs[p.key];
        if (!entry?.granted || entry.scope === 'NO_ACCESS') return false;
      }
      if (!q || modMatch) return true;
      return (
        p.key.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
      );
    });
    if (filtered.length > 0) {
      out.push([moduleName, filtered]);
    }
  }
  return out;
}

export function explainPermissionSource(source?: string | null): {
  label: string;
  tone: 'default' | 'override' | 'blocked';
} {
  switch ((source || '').toUpperCase()) {
    case 'OWNER':
      return { label: 'Workspace owner', tone: 'default' };
    case 'ORG_INHERITED':
      return { label: 'Inherited from organization', tone: 'default' };
    case 'OVERRIDE_ALLOW':
      return { label: 'Member override (Allow)', tone: 'override' };
    case 'OVERRIDE_DENY':
      return { label: 'Blocked by override / isolation', tone: 'blocked' };
    case 'MODULE_DISABLED':
      return { label: 'Module disabled or restricted', tone: 'blocked' };
    case 'ROLE':
    default:
      return { label: 'From assigned role', tone: 'default' };
  }
}
