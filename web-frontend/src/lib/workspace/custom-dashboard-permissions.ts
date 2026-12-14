export interface CustomDashboardLike {
  id: string;
  ownerId: string;
  visibility?: string | null;
  scopeType?: string | null;
}

export function isSharedCustomDashboard(dashboard?: CustomDashboardLike | null): boolean {
  if (!dashboard) return false;
  return (dashboard.visibility || 'WORKSPACE').toUpperCase() !== 'PRIVATE';
}

export function partitionCustomDashboards<T extends CustomDashboardLike>(
  dashboards: T[],
  currentUserId?: string | null,
): { personalDashboards: T[]; sharedDashboards: T[] } {
  const personalDashboards: T[] = [];
  const sharedDashboards: T[] = [];

  for (const d of dashboards) {
    if ((d.visibility || '').toUpperCase() === 'PRIVATE') {
      if (!currentUserId || d.ownerId === currentUserId) {
        personalDashboards.push(d);
      }
    } else {
      sharedDashboards.push(d);
    }
  }

  return { personalDashboards, sharedDashboards };
}

export function canCreatePersonalDashboard(params: {
  hasResolvedContext: boolean;
  isGuest?: boolean;
  isExternalClientOnly?: boolean;
  hasPermission: (key: string) => boolean;
}): boolean {
  if (!params.hasResolvedContext || params.isGuest || params.isExternalClientOnly) return false;
  return params.hasPermission('dashboard.view') || params.hasPermission('dashboard.manage');
}

export function canCreateSharedDashboard(params: {
  hasResolvedContext: boolean;
  isGuest?: boolean;
  isExternalClientOnly?: boolean;
  workspaceType?: string | null;
  hasPermission: (key: string) => boolean;
}): boolean {
  if (!params.hasResolvedContext || params.isGuest || params.isExternalClientOnly) return false;
  if ((params.workspaceType || '').toUpperCase() === 'PERSONAL') return false;
  return params.hasPermission('dashboard.manage');
}

export function canMutateCustomDashboard(params: {
  dashboard?: CustomDashboardLike | null;
  currentUserId?: string | null;
  hasResolvedContext: boolean;
  isGuest?: boolean;
  isExternalClientOnly?: boolean;
  hasPermission: (key: string) => boolean;
}): boolean {
  if (!params.dashboard || !params.hasResolvedContext || params.isGuest || params.isExternalClientOnly) {
    return false;
  }
  if (isSharedCustomDashboard(params.dashboard)) {
    return params.hasPermission('dashboard.manage');
  }
  return Boolean(
    params.currentUserId &&
      params.dashboard.ownerId === params.currentUserId &&
      (params.hasPermission('dashboard.view') || params.hasPermission('dashboard.manage')),
  );
}

export function canPromoteDashboardToWorkspace(params: {
  dashboard?: CustomDashboardLike | null;
  currentUserId?: string | null;
  hasResolvedContext: boolean;
  isGuest?: boolean;
  isExternalClientOnly?: boolean;
  workspaceType?: string | null;
  hasPermission: (key: string) => boolean;
}): boolean {
  if (!params.dashboard || isSharedCustomDashboard(params.dashboard)) return false;
  if (!canCreateSharedDashboard(params)) return false;
  return Boolean(params.currentUserId && params.dashboard.ownerId === params.currentUserId);
}
