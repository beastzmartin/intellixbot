'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth/AuthContext';
import {
  workspacesApi,
  Workspace,
  WorkspaceRoleSummary,
  UserWorkspaceSecurityContext,
  ResolvedDashboardContext,
  DashboardPerspectiveKey,
  NavigationGroupOutput,
  NavigationRegistryItem,
} from '@/lib/api/workspaces.api';
import {
  abortStaleWorkspaceRequests,
  setClientWorkspaceEpoch,
} from '@/lib/api/client';
import {
  getRequiredModuleForRoute,
  isModuleVisibleInContext,
  isWorkspaceModuleVisible,
  WorkspaceModuleKey,
} from './module-visibility';
import { canOpenRoute, evaluateRouteAccess } from './route-access';

interface WorkspaceContextType {
  workspaces: Workspace[];
  organizations: any[];
  accountType: string;
  isExternalClientOnly: boolean;
  /** May create, duplicate and manage workspaces, and has a private personal one */
  canUseWorkspaces: boolean;
  clientPortalAccess: any[];
  activeWorkspace: Workspace | null;
  activeWorkspaceId: string | null;
  personalWorkspace: Workspace | null;
  activePermissions: string[];
  activePermissionMatrix: {
    isOwner: boolean;
    workspaceStatus: string;
    workspaceType?: string;
    enabledModules?: string[];
    memberType?: string;
    memberModuleAccess?: Record<string, boolean>;
    scopedProjectIds?: string[];
    scopedTaskIds?: string[];
    guestExpiresAt?: string | null;
    permissionRevision?: number;
    role: WorkspaceRoleSummary | null;
    permissions: Record<string, { granted: boolean; scope: string; source: string }>;
  } | null;
  securityContext: UserWorkspaceSecurityContext | null;
  dashboardContext: ResolvedDashboardContext | null;
  navigationGroups: NavigationGroupOutput[];
  navigationItems: NavigationRegistryItem[];
  navigationMeta: {
    attendanceAvailable: boolean;
    hrmsAvailable: boolean;
    workplaceAvailable?: boolean;
    workplaceFeatures?: Record<string, boolean>;
  } | null;
  workplaceAvailable: boolean;
  workplaceFeatures: Record<string, boolean>;
  permissionRevision: number;
  pendingInvitations: any[];
  workspaceEpoch: number;
  hasResolvedContext: boolean;
  isLoading: boolean;
  isSwitching: boolean;
  switchError: string | null;
  switchWorkspace: (workspaceId: string, options?: { force?: boolean; redirectTo?: string }) => Promise<boolean>;
  selectDashboardPerspective: (perspectiveKey: DashboardPerspectiveKey) => Promise<void>;
  refreshContext: () => Promise<void>;
  hasPermission: (permissionKey: string) => boolean;
  hasWorkplacePermission: (permissionKey: string) => boolean;
  getPermissionScope: (permissionKey: string) => string;
  isModuleEnabled: (moduleKey: WorkspaceModuleKey) => boolean;
  toggleFavoriteWorkspace: (workspaceId: string) => Promise<void>;
  togglePinWorkspace: (workspaceId: string) => Promise<void>;
  reorderWorkspaces: (orderedIds: string[]) => Promise<void>;
  registerUnsavedGuard: (key: string, dirty: boolean) => void;
  hasUnsavedChanges: () => boolean;
}

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

// Per-tab storage prevents switching workspaces in Tab A from hijacking Tab B
const TAB_WORKSPACE_STORAGE_KEY = 'atmp_tab_active_workspace_id';
const LAST_DEFAULT_WORKSPACE_STORAGE_KEY = 'active_workspace_id';

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [organizations, setOrganizations] = useState<any[]>([]);
  const [accountType, setAccountType] = useState<string>('INTERNAL');
  const [canUseWorkspaces, setCanUseWorkspaces] = useState(false);
  const [isExternalClientOnly, setIsExternalClientOnly] = useState<boolean>(false);
  const [clientPortalAccess, setClientPortalAccess] = useState<any[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [activePermissions, setActivePermissions] = useState<string[]>([]);
  const [activePermissionMatrix, setActivePermissionMatrix] =
    useState<WorkspaceContextType['activePermissionMatrix']>(null);
  const [securityContext, setSecurityContext] = useState<UserWorkspaceSecurityContext | null>(null);
  const [dashboardContext, setDashboardContext] = useState<ResolvedDashboardContext | null>(null);
  const [navigationGroups, setNavigationGroups] = useState<NavigationGroupOutput[]>([]);
  const [navigationItems, setNavigationItems] = useState<NavigationRegistryItem[]>([]);
  const [navigationMeta, setNavigationMeta] = useState<{
    attendanceAvailable: boolean;
    hrmsAvailable: boolean;
    workplaceAvailable?: boolean;
    workplaceFeatures?: Record<string, boolean>;
  } | null>(null);
  const [permissionRevision, setPermissionRevision] = useState<number>(1);
  const [pendingInvitations, setPendingInvitations] = useState<any[]>([]);
  const [workspaceEpoch, setWorkspaceEpoch] = useState(0);
  const [hasResolvedContext, setHasResolvedContext] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const switchSeqRef = useRef(0);
  const unsavedGuardsRef = useRef<Map<string, boolean>>(new Map());

  const registerUnsavedGuard = useCallback((key: string, dirty: boolean) => {
    if (dirty) {
      unsavedGuardsRef.current.set(key, true);
    } else {
      unsavedGuardsRef.current.delete(key);
    }
  }, []);

  const hasUnsavedChanges = useCallback(() => {
    return Array.from(unsavedGuardsRef.current.values()).some(Boolean);
  }, []);

  const persistTabWorkspaceId = (wsId: string) => {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.setItem(TAB_WORKSPACE_STORAGE_KEY, wsId);
      localStorage.setItem(LAST_DEFAULT_WORKSPACE_STORAGE_KEY, wsId);
    } catch { }
  };

  const activeWorkspaceIdRef = useRef<string | null>(null);
  activeWorkspaceIdRef.current = activeWorkspaceId;

  const loadContext = useCallback(async () => {
    if (!isAuthenticated) {
      setWorkspaces([]);
      setOrganizations([]);
      setAccountType('INTERNAL');
      setIsExternalClientOnly(false);
      setClientPortalAccess([]);
      setActiveWorkspaceId(null);
      setActivePermissions([]);
      setActivePermissionMatrix(null);
      setSecurityContext(null);
      setDashboardContext(null);
      setNavigationGroups([]);
      setNavigationItems([]);
      setNavigationMeta(null);
      setPermissionRevision(1);
      setPendingInvitations([]);
      setHasResolvedContext(true);
      return;
    }

    const seq = ++switchSeqRef.current;
    try {
      setIsLoading(true);
      const snapshot = await workspacesApi.getContext();
      if (seq !== switchSeqRef.current) return;

      const wsList = snapshot.workspaces || [];
      setWorkspaces(wsList);
      setOrganizations(snapshot.organizations || []);
      setAccountType(snapshot.accountType || snapshot.user?.accountType || 'INTERNAL');
      setCanUseWorkspaces(snapshot.workspaceSystem !== false);
      setIsExternalClientOnly(Boolean(snapshot.isExternalClientOnly));
      setClientPortalAccess(snapshot.clientPortalAccess || []);
      setPendingInvitations(snapshot.pendingInvitations || []);

      const urlWsId =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('workspaceId')
          : null;
      const tabStoredId =
        typeof window !== 'undefined' ? sessionStorage.getItem(TAB_WORKSPACE_STORAGE_KEY) : null;
      const localStoredId =
        typeof window !== 'undefined' ? localStorage.getItem(LAST_DEFAULT_WORKSPACE_STORAGE_KEY) : null;

      const candidateId = urlWsId || tabStoredId || localStoredId;
      const validCandidate = candidateId
        ? wsList.find((w) => w.id === candidateId && w.status !== 'DELETED')
        : null;

      const resolvedId =
        validCandidate?.id ||
        snapshot.activeContext?.activeWorkspaceId ||
        snapshot.activeContext?.defaultWorkspaceId ||
        wsList.find((w) => w.status === 'ACTIVE')?.id ||
        wsList[0]?.id ||
        null;

      const previousWorkspaceId = activeWorkspaceIdRef.current;
      if (previousWorkspaceId && previousWorkspaceId !== resolvedId) {
        abortStaleWorkspaceRequests();
        setWorkspaceEpoch((prev) => {
          const next = prev + 1;
          setClientWorkspaceEpoch(next);
          return next;
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('atmp:workspace-switched', { detail: { workspaceId: resolvedId } }),
          );
        }
      }

      setActiveWorkspaceId(resolvedId);
      if (resolvedId) {
        persistTabWorkspaceId(resolvedId);
      }

      if (resolvedId && resolvedId !== snapshot.activeContext?.activeWorkspaceId) {
        try {
          const switched = await workspacesApi.switchWorkspace(resolvedId);
          if (seq !== switchSeqRef.current) return;
          setActivePermissions(switched.effectivePermissions || []);
          setActivePermissionMatrix(switched.permissionMatrix || null);
          setSecurityContext(switched.securityContext || null);
          setDashboardContext(switched.dashboardContext || null);
          setNavigationGroups(switched.navigation?.groups || []);
          setNavigationItems(switched.navigation?.items || []);
          setNavigationMeta(
            switched.navigation
              ? {
                attendanceAvailable: Boolean(switched.navigation.attendanceAvailable),
                hrmsAvailable: Boolean(switched.navigation.hrmsAvailable),
                workplaceAvailable: Boolean(switched.navigation.workplaceAvailable),
                workplaceFeatures: switched.navigation.workplaceFeatures || {},
              }
              : null,
          );
          setPermissionRevision(
            switched.securityContext?.permissionRevision ||
            switched.permissionMatrix?.permissionRevision ||
            1,
          );
        } catch {
          setActivePermissions(snapshot.activePermissions || []);
          setActivePermissionMatrix(snapshot.activePermissionMatrix || null);
          setSecurityContext(snapshot.securityContext || null);
          setDashboardContext(snapshot.dashboardContext || null);
          setNavigationGroups(snapshot.navigation?.groups || []);
          setNavigationItems(snapshot.navigation?.items || []);
          setNavigationMeta(
            snapshot.navigation
              ? {
                attendanceAvailable: Boolean(snapshot.navigation.attendanceAvailable),
                hrmsAvailable: Boolean(snapshot.navigation.hrmsAvailable),
                workplaceAvailable: Boolean(snapshot.navigation.workplaceAvailable),
                workplaceFeatures: snapshot.navigation.workplaceFeatures || {},
              }
              : null,
          );
          setPermissionRevision(snapshot.securityContext?.permissionRevision || 1);
        }
      } else {
        setActivePermissions(snapshot.activePermissions || []);
        setActivePermissionMatrix(snapshot.activePermissionMatrix || null);
        setSecurityContext(snapshot.securityContext || null);
        setDashboardContext(snapshot.dashboardContext || null);
        setNavigationGroups(snapshot.navigation?.groups || []);
        setNavigationItems(snapshot.navigation?.items || []);
        setNavigationMeta(
          snapshot.navigation
            ? {
              attendanceAvailable: Boolean(snapshot.navigation.attendanceAvailable),
              hrmsAvailable: Boolean(snapshot.navigation.hrmsAvailable),
              workplaceAvailable: Boolean(snapshot.navigation.workplaceAvailable),
              workplaceFeatures: snapshot.navigation.workplaceFeatures || {},
            }
            : null,
        );
        setPermissionRevision(snapshot.securityContext?.permissionRevision || 1);
      }
    } catch {
      // Soft fail on initial context load
    } finally {
      if (seq === switchSeqRef.current) {
        setIsLoading(false);
        setHasResolvedContext(true);
      }
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadContext();
  }, [loadContext, user?.id]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePermissionsChanged = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail || {};
      if (detail?.workspaceId && activeWorkspaceId && detail.workspaceId !== activeWorkspaceId) {
        return;
      }
      abortStaleWorkspaceRequests();
      setWorkspaceEpoch((prev) => {
        const next = prev + 1;
        setClientWorkspaceEpoch(next);
        return next;
      });
      void loadContext();
    };
    window.addEventListener('atmp:permissions-changed', handlePermissionsChanged);
    return () => window.removeEventListener('atmp:permissions-changed', handlePermissionsChanged);
  }, [activeWorkspaceId, loadContext]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) || null,
    [workspaces, activeWorkspaceId]
  );

  const personalWorkspace = useMemo(
    () => workspaces.find((w) => w.type === 'PERSONAL') || null,
    [workspaces]
  );

  const switchWorkspace = useCallback(
    async (workspaceId: string, options?: { force?: boolean; redirectTo?: string }): Promise<boolean> => {
      if (!workspaceId) return false;
      if (workspaceId === activeWorkspaceId && !options?.redirectTo) return true;

      if (!options?.force && hasUnsavedChanges() && typeof window !== 'undefined') {
        const proceed = window.confirm(
          'You have unsaved changes in the current workspace. Switch workspaces and discard unsaved edits?'
        );
        if (!proceed) return false;
        unsavedGuardsRef.current.clear();
      }

      const seq = ++switchSeqRef.current;
      try {
        setIsSwitching(true);
        setSwitchError(null);
        // Cancel slow in-flight requests from the previous workspace immediately
        abortStaleWorkspaceRequests();

        const nextEpoch = workspaceEpoch + 1;
        setClientWorkspaceEpoch(nextEpoch);

        const inferredPathModule = pathname?.startsWith('/hrms')
          ? 'hrms'
          : pathname === '/leave' || pathname?.startsWith('/attendance')
            ? 'attendance'
            : 'tasks';
        const res = await workspacesApi.switchWorkspace(workspaceId, inferredPathModule);
        // Drop outdated response if user clicked another workspace mid-flight
        if (seq !== switchSeqRef.current) return false;

        setActiveWorkspaceId(res.activeWorkspaceId);
        setActivePermissions(res.effectivePermissions || []);
        setActivePermissionMatrix(res.permissionMatrix || null);
        setSecurityContext(res.securityContext || null);
        setDashboardContext(res.dashboardContext || null);
        setNavigationGroups(res.navigation?.groups || []);
        setNavigationItems(res.navigation?.items || []);
        setNavigationMeta(
          res.navigation
            ? {
              attendanceAvailable: Boolean(res.navigation.attendanceAvailable),
              hrmsAvailable: Boolean(res.navigation.hrmsAvailable),
              workplaceAvailable: Boolean(res.navigation.workplaceAvailable),
              workplaceFeatures: res.navigation.workplaceFeatures || {},
            }
            : null,
        );
        setPermissionRevision(
          res.securityContext?.permissionRevision ||
          res.permissionMatrix?.permissionRevision ||
          1,
        );
        persistTabWorkspaceId(res.activeWorkspaceId);

        setWorkspaces((prev) =>
          prev.map((w) =>
            w.id === res.activeWorkspaceId
              ? {
                ...w,
                ...res.workspace,
                lastVisitedAt: new Date().toISOString(),
              }
              : w
          )
        );
        setWorkspaceEpoch(nextEpoch);
        if (typeof window !== 'undefined') {
          if (res.activeModule) {
            try {
              localStorage.setItem('atmp_active_module', res.activeModule);
            } catch { }
          }
          window.dispatchEvent(
            new CustomEvent('atmp:workspace-switched', { detail: { workspaceId: res.activeWorkspaceId, activeModule: res.activeModule } })
          );
        }

        const nextExternalClientOnly = Boolean(
          typeof (res as any).isExternalClientOnly === 'boolean'
            ? (res as any).isExternalClientOnly
            : isExternalClientOnly,
        );
        if (typeof (res as any).isExternalClientOnly === 'boolean') {
          setIsExternalClientOnly(nextExternalClientOnly);
        }

        // Redirect cleanly if current route is forbidden by module, personal/guest, or RBAC in the new workspace
        const nextWs = res.workspace;
        const nextIsOwner = Boolean(res.permissionMatrix?.isOwner || nextWs?.isOwner);
        const nextPermSet = new Set(res.effectivePermissions || []);
        const nextWorkplaceSet = new Set(res.securityContext?.workplacePermissions || res.effectivePermissions || []);
        const nextDecision = evaluateRouteAccess({
          href: pathname,
          workspaceType: nextWs?.type,
          memberType: res.permissionMatrix?.memberType,
          roleKey: res.permissionMatrix?.role?.key || null,
          isExternalClientOnly: nextExternalClientOnly,
          hasClientPortalAccess: clientPortalAccess.length > 0,
          isOwner: nextIsOwner,
          enabledModules: nextWs?.enabledModules || res.permissionMatrix?.enabledModules || null,
          memberModuleAccess: res.permissionMatrix?.memberModuleAccess || null,
          workplaceAvailable: res.navigation?.workplaceAvailable ?? res.securityContext?.myWorkplace?.available,
          hasPermission: (key) => nextPermSet.has(key),
          hasWorkplacePermission: (key) => nextWorkplaceSet.has(key),
          isModuleVisible: (moduleKey) =>
            res.securityContext?.moduleAvailability?.[moduleKey]?.available !== false &&
            isWorkspaceModuleVisible({
              moduleKey: moduleKey as WorkspaceModuleKey,
              workspaceType: nextWs?.type,
              enabledModules:
                nextWs?.enabledModules || res.permissionMatrix?.enabledModules || null,
              memberModuleAccess: res.permissionMatrix?.memberModuleAccess || null,
              isOwner: nextIsOwner,
            }),
        });
        if (options?.redirectTo) {
          router.push(options.redirectTo);
        } else if (!nextDecision.allowed) {
          router.push(nextDecision.redirectTo);
        }

        return true;
      } catch (err: any) {
        if (seq === switchSeqRef.current) {
          setSwitchError(err?.message || 'Unable to switch workspace.');
        }
        return false;
      } finally {
        if (seq === switchSeqRef.current) {
          setIsSwitching(false);
        }
      }
    },
    [activeWorkspaceId, workspaceEpoch, pathname, router, hasUnsavedChanges, isExternalClientOnly, clientPortalAccess]
  );

  const hasPermission = useCallback(
    (permissionKey: string) => {
      if (!activeWorkspace) return false;
      if (Array.isArray(activeWorkspace.signInRequirements) && activeWorkspace.signInRequirements.length > 0) {
        return false;
      }
      if (securityContext?.accessRestrictions?.unmetSignInRequirements?.length) {
        return false;
      }
      if (
        (activeWorkspace.status || '').toUpperCase() === 'ARCHIVED' &&
        permissionKey !== 'workspace.restore' &&
        permissionKey !== 'workspace.delete'
      ) {
        return false;
      }
      if (activePermissionMatrix?.permissions?.[permissionKey]) {
        return activePermissionMatrix.permissions[permissionKey].granted;
      }
      if (!activePermissionMatrix && activeWorkspace.isOwner) {
        return true;
      }
      return activePermissions.includes(permissionKey);
    },
    [activeWorkspace, activePermissionMatrix, activePermissions, securityContext]
  );

  const hasWorkplacePermission = useCallback(
    (permissionKey: string) => {
      if (hasPermission(permissionKey)) return true;
      if (!activeWorkspace) return false;
      if (Array.isArray(activeWorkspace.signInRequirements) && activeWorkspace.signInRequirements.length > 0) {
        return false;
      }
      if (securityContext?.accessRestrictions?.unmetSignInRequirements?.length) {
        return false;
      }
      if ((activeWorkspace.status || '').toUpperCase() === 'ARCHIVED') {
        return false;
      }
      return Array.isArray(securityContext?.workplacePermissions)
        ? securityContext!.workplacePermissions!.includes(permissionKey)
        : false;
    },
    [hasPermission, activeWorkspace, securityContext],
  );

  const workplaceAvailable = Boolean(
    activeWorkspace &&
    !isExternalClientOnly &&
    (navigationMeta?.workplaceAvailable ?? securityContext?.myWorkplace?.available),
  );

  const workplaceFeatures = useMemo(
    () =>
      navigationMeta?.workplaceFeatures ||
      securityContext?.myWorkplace?.features ||
      {},
    [navigationMeta, securityContext],
  );

  const getPermissionScope = useCallback(
    (permissionKey: string) => {
      if (!activeWorkspace) return 'NO_ACCESS';
      if (Array.isArray(activeWorkspace.signInRequirements) && activeWorkspace.signInRequirements.length > 0) {
        return 'NO_ACCESS';
      }
      if (securityContext?.accessRestrictions?.unmetSignInRequirements?.length) {
        return 'NO_ACCESS';
      }
      if ((activeWorkspace.status || '').toUpperCase() === 'ARCHIVED') {
        return permissionKey === 'workspace.restore' || permissionKey === 'workspace.delete' ? 'ALL' : 'NO_ACCESS';
      }
      if (activePermissionMatrix?.permissions?.[permissionKey]) {
        return activePermissionMatrix.permissions[permissionKey].scope || 'NO_ACCESS';
      }
      if (securityContext?.permissionScopes?.[permissionKey]) {
        return securityContext.permissionScopes[permissionKey];
      }
      if (!activePermissionMatrix && activeWorkspace.isOwner) return 'ALL';
      return 'NO_ACCESS';
    },
    [activeWorkspace, activePermissionMatrix, securityContext]
  );

  const isModuleEnabled = useCallback(
    (moduleKey: WorkspaceModuleKey) => {
      if (securityContext?.moduleAvailability?.[moduleKey]?.available === false) {
        return false;
      }
      // Fails closed until a workspace is confirmed (P1-7)
      return isModuleVisibleInContext({
        moduleKey,
        isExternalClientOnly,
        workspace: activeWorkspace
          ? {
            type: activeWorkspace.type,
            enabledModules:
              activeWorkspace.enabledModules || activePermissionMatrix?.enabledModules || null,
            memberModuleAccess:
              activeWorkspace.memberModuleAccess || activePermissionMatrix?.memberModuleAccess || null,
            isOwner: Boolean(activeWorkspace.isOwner || activePermissionMatrix?.isOwner),
          }
          : null,
      });
    },
    [isExternalClientOnly, activeWorkspace, activePermissionMatrix, securityContext]
  );

  const toggleFavoriteWorkspace = useCallback(
    async (workspaceId: string) => {
      const target = workspaces.find((w) => w.id === workspaceId);
      const nextVal = !target?.isFavorite;
      setWorkspaces((prev) =>
        prev.map((w) => (w.id === workspaceId ? { ...w, isFavorite: nextVal } : w))
      );
      await workspacesApi.updateWorkspacePreference(workspaceId, { isFavorite: nextVal }).catch(() => { });
    },
    [workspaces]
  );

  const togglePinWorkspace = useCallback(
    async (workspaceId: string) => {
      const target = workspaces.find((w) => w.id === workspaceId);
      const nextVal = !target?.isPinned;
      setWorkspaces((prev) => {
        const updated = prev.map((w) => (w.id === workspaceId ? { ...w, isPinned: nextVal } : w));
        return [...updated].sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)));
      });
      await workspacesApi.updateWorkspacePreference(workspaceId, { isPinned: nextVal }).catch(() => { });
    },
    [workspaces]
  );

  const reorderWorkspaces = useCallback(async (orderedIds: string[]) => {
    setWorkspaces((prev) => {
      const rank = new Map(orderedIds.map((id, i) => [id, i]));
      return [...prev].sort((a, b) => (rank.get(a.id) ?? 9999) - (rank.get(b.id) ?? 9999));
    });
    await workspacesApi.reorderWorkspaces(orderedIds).catch(() => { });
  }, []);

  const selectDashboardPerspective = useCallback(
    async (perspectiveKey: DashboardPerspectiveKey) => {
      if (!activeWorkspaceId) return;
      const target = dashboardContext?.eligibleDashboards?.find((d) => d.key === perspectiveKey);
      if (!target) return;

      setDashboardContext((prev) =>
        prev
          ? {
            ...prev,
            activeDashboard: perspectiveKey,
            preferredDashboard: perspectiveKey,
            redirectPath: target.route,
          }
          : prev,
      );

      await workspacesApi
        .updateWorkspacePreference(activeWorkspaceId, { preferredDashboard: perspectiveKey })
        .catch(() => null);

      if (target.route && typeof window !== 'undefined') {
        const nextUrl = target.route;
        if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
          router.push(nextUrl);
        }
      }
    },
    [activeWorkspaceId, dashboardContext, router],
  );

  return (
    <WorkspaceContext.Provider
      value={{
        workspaces,
        organizations,
        accountType,
        isExternalClientOnly,
        canUseWorkspaces,
        clientPortalAccess,
        activeWorkspace,
        activeWorkspaceId,
        personalWorkspace,
        activePermissions,
        activePermissionMatrix,
        securityContext,
        dashboardContext,
        navigationGroups,
        navigationItems,
        navigationMeta,
        workplaceAvailable,
        workplaceFeatures,
        permissionRevision,
        pendingInvitations,
        workspaceEpoch,
        hasResolvedContext,
        isLoading,
        isSwitching,
        switchError,
        switchWorkspace,
        selectDashboardPerspective,
        refreshContext: loadContext,
        hasPermission,
        hasWorkplacePermission,
        getPermissionScope,
        isModuleEnabled,
        toggleFavoriteWorkspace,
        togglePinWorkspace,
        reorderWorkspaces,
        registerUnsavedGuard,
        hasUnsavedChanges,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within WorkspaceProvider');
  }
  return ctx;
}
