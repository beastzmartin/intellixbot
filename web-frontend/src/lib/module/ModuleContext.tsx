'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { workspacesApi } from '@/lib/api/workspaces.api';
import {
  filterFallbackNavigationGroups,
  type ModuleVisibilityPredicate,
} from '@/lib/navigation/navigation-fallback';
import type { NavigationRegistryItem } from '@/lib/api/workspaces.api';
import { isWorkspaceModuleVisible, WorkspaceModuleKey } from '@/lib/workspace/module-visibility';

export type AppModule = 'tasks' | 'attendance' | 'hrms';

interface ModuleContextType {
  activeModule: AppModule;
  setActiveModule: (module: AppModule) => void;
  switchModule: (module: AppModule) => void;
  attendanceAvailable: boolean;
  hrmsAvailable: boolean;
  getLandingRoute: (module: AppModule) => string;
}

const ModuleContext = createContext<ModuleContextType | undefined>(undefined);

const TASKS_PATH_PREFIXES = [
  '/my-workplace',
  '/dashboard',
  '/my-tasks',
  '/ideas',
  '/calendar',
  '/checklists',
  '/projects',
  '/approvals',
  '/automations',
  '/reports',
  '/analytics',
  '/activity',
  '/notifications',
  '/inbox',
  '/today',
  '/upcoming',
  '/overdue',
  '/tasks',
  '/clients',
  '/client-portal',
  '/departments',
  '/people',
  '/members',
  '/templates',
  '/workspaces',
  '/archive',
  '/trash',
  '/workload',
  '/settings',
  '/dashboards',
  '/billing',
  '/integrations',
  '/location-intelligence',
  '/records',
  '/inventory',
];

function isTasksPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return TASKS_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isAttendancePath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === '/attendance' || pathname.startsWith('/attendance/') || pathname === '/leave';
}

function isHrmsPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === '/hrms' || pathname.startsWith('/hrms/');
}

const MODULE_HOME_PRIORITY: Record<AppModule, string[]> = {
  tasks: ['/dashboard', '/my-tasks', '/tasks', '/projects', '/client-portal'],
  attendance: ['/attendance', '/attendance/leave', '/attendance/calendar', '/attendance/corrections'],
  hrms: ['/hrms', '/hrms/me', '/hrms/directory', '/hrms/leave', '/hrms/shifts'],
};

export function ModuleProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    activeWorkspace,
    activeWorkspaceId,
    activePermissionMatrix,
    navigationItems,
    navigationMeta,
    isExternalClientOnly,
    hasPermission,
    isModuleEnabled,
    hasResolvedContext,
    isLoading,
    isSwitching,
  } = useWorkspace();

  const [activeModule, setActiveModuleState] = useState<AppModule>('tasks');

  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const mTypeOrRole = (
    activePermissionMatrix?.memberType ||
    activePermissionMatrix?.role?.key ||
    ''
  ).toUpperCase();
  const isGuest = ['GUEST', 'PROJECT_COLLABORATOR', 'CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(
    mTypeOrRole,
  );
  const contextSettled =
    hasResolvedContext && !isLoading && !isSwitching && (Boolean(activeWorkspace) || isExternalClientOnly);

  const authorizedNavItems = useMemo<NavigationRegistryItem[]>(() => {
    if (navigationItems && navigationItems.length > 0) {
      return navigationItems;
    }
    const visibilityCheck: ModuleVisibilityPredicate = (p) =>
      isWorkspaceModuleVisible({
        moduleKey: p.moduleKey as WorkspaceModuleKey,
        workspaceType: p.workspaceType,
        enabledModules: p.enabledModules,
        memberModuleAccess: p.memberModuleAccess,
        isOwner: p.isOwner,
      });
    const groups = filterFallbackNavigationGroups(
      {
        workspaceType: activeWorkspace?.type,
        isOwner: Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner),
        isExternalClientOnly,
        memberType: activePermissionMatrix?.memberType,
        roleKey: activePermissionMatrix?.role?.key || null,
        enabledModules:
          activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
        memberModuleAccess:
          activeWorkspace?.memberModuleAccess ||
          activePermissionMatrix?.memberModuleAccess ||
          null,
        hasPermission,
      },
      visibilityCheck,
    );
    return groups.flatMap((g) => g.items);
  }, [navigationItems, activeWorkspace, activePermissionMatrix, isExternalClientOnly, hasPermission]);

  const attendanceAvailable = useMemo(() => {
    if (isExternalClientOnly || isPersonal || isGuest || !activeWorkspace) return false;
    if (!(isModuleEnabled('attendance') || isModuleEnabled('leave'))) return false;
    if (navigationMeta !== null) return navigationMeta.attendanceAvailable;
    return authorizedNavItems.some(
      (i) =>
        i.moduleGroup === 'attendance' &&
        (i.requiredModule === 'attendance' || i.requiredModule === 'leave'),
    );
  }, [isExternalClientOnly, isPersonal, isGuest, activeWorkspace, isModuleEnabled, navigationMeta, authorizedNavItems]);

  const hrmsAvailable = useMemo(() => {
    if (isExternalClientOnly || isPersonal || isGuest || !activeWorkspace) return false;
    if (!isModuleEnabled('hrms')) return false;
    if (navigationMeta !== null) return navigationMeta.hrmsAvailable;
    // DEC-337: same rule as the server — HRMS opens only with hrms.view.
    if (!activeWorkspace.isOwner && !hasPermission('hrms.view')) return false;
    return authorizedNavItems.some((i) => i.moduleGroup === 'hrms');
  }, [isExternalClientOnly, isPersonal, isGuest, activeWorkspace, isModuleEnabled, navigationMeta, authorizedNavItems, hasPermission]);

  const getLandingRoute = useCallback(
    (mod: AppModule): string => {
      if (isExternalClientOnly) return '/client-portal';
      const modItems = authorizedNavItems.filter((i) => i.moduleGroup === mod);
      for (const preferredHref of MODULE_HOME_PRIORITY[mod]) {
        if (modItems.some((i) => i.href === preferredHref)) {
          return preferredHref;
        }
      }
      if (modItems.length > 0) return modItems[0].href;
      if (mod === 'hrms') return '/hrms';
      if (mod === 'attendance') return '/attendance';
      return '/dashboard';
    },
    [authorizedNavItems, isExternalClientOnly],
  );

  useEffect(() => {
    if (isHrmsPath(pathname)) {
      if (!contextSettled) {
        setActiveModuleState('hrms');
        return;
      }
      setActiveModuleState(hrmsAvailable ? 'hrms' : 'tasks');
      return;
    }

    if (isAttendancePath(pathname)) {
      if (!contextSettled) {
        setActiveModuleState('attendance');
        return;
      }
      if (attendanceAvailable) {
        setActiveModuleState('attendance');
      } else {
        setActiveModuleState('tasks');
        router.replace(getLandingRoute('tasks'));
      }
      return;
    }

    if (isTasksPath(pathname)) {
      setActiveModuleState('tasks');
      return;
    }

    if (contextSettled && typeof window !== 'undefined') {
      const saved = localStorage.getItem('atmp_active_module');
      if (saved === 'hrms' && hrmsAvailable) {
        setActiveModuleState('hrms');
      } else if (saved === 'attendance' && attendanceAvailable) {
        setActiveModuleState('attendance');
      } else {
        setActiveModuleState('tasks');
      }
    }
  }, [pathname, contextSettled, attendanceAvailable, hrmsAvailable, router, getLandingRoute]);

  const setActiveModule = useCallback(
    (mod: AppModule) => {
      const next: AppModule =
        mod === 'hrms' && !hrmsAvailable
          ? 'tasks'
          : mod === 'attendance' && !attendanceAvailable
            ? 'tasks'
            : mod;
      setActiveModuleState(next);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('atmp_active_module', next);
        } catch {}
      }
    },
    [attendanceAvailable, hrmsAvailable],
  );

  const switchModule = useCallback(
    (mod: AppModule) => {
      const next: AppModule =
        mod === 'hrms' && !hrmsAvailable
          ? 'tasks'
          : mod === 'attendance' && !attendanceAvailable
            ? 'tasks'
            : mod;
      setActiveModule(next);
      if (activeWorkspaceId) {
        void workspacesApi.updateWorkspacePreference(activeWorkspaceId, { lastModule: next }).catch(() => null);
      }
      const targetHref = getLandingRoute(next);
      if (next === 'hrms') {
        if (!isHrmsPath(pathname)) {
          router.push(targetHref);
        }
      } else if (next === 'attendance') {
        if (!isAttendancePath(pathname)) {
          router.push(targetHref);
        }
      } else if (isAttendancePath(pathname) || isHrmsPath(pathname)) {
        router.push(targetHref);
      }
    },
    [attendanceAvailable, hrmsAvailable, activeWorkspaceId, pathname, router, setActiveModule, getLandingRoute],
  );

  return (
    <ModuleContext.Provider
      value={{
        activeModule,
        setActiveModule,
        switchModule,
        attendanceAvailable,
        hrmsAvailable,
        getLandingRoute,
      }}
    >
      {children}
    </ModuleContext.Provider>
  );
}

export function useModule() {
  const ctx = useContext(ModuleContext);
  if (!ctx) {
    throw new Error('useModule must be used within a ModuleProvider');
  }
  return ctx;
}
