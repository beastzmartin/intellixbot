'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export type AppModule = 'tasks' | 'attendance';

interface ModuleContextType {
  activeModule: AppModule;
  setActiveModule: (module: AppModule) => void;
  switchModule: (module: AppModule) => void;
  attendanceAvailable: boolean;
}

const ModuleContext = createContext<ModuleContextType | undefined>(undefined);

const TASKS_PATH_PREFIXES = [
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
];

function isTasksPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return TASKS_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function ModuleProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { activeWorkspace, isExternalClientOnly, isModuleEnabled } = useWorkspace();

  const [activeModule, setActiveModuleState] = useState<AppModule>('tasks');

  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const attendanceAvailable = useMemo(
    () =>
      !isExternalClientOnly &&
      !isPersonal &&
      (isModuleEnabled('attendance') || isModuleEnabled('leave')),
    [isExternalClientOnly, isPersonal, isModuleEnabled],
  );

  useEffect(() => {
    if (!attendanceAvailable) {
      setActiveModuleState('tasks');
      if (pathname && (pathname === '/attendance' || pathname.startsWith('/attendance/') || pathname === '/leave')) {
        router.replace('/dashboard');
      }
      return;
    }

    if (pathname && (pathname === '/attendance' || pathname.startsWith('/attendance/') || pathname === '/leave')) {
      setActiveModuleState('attendance');
      return;
    }

    if (isTasksPath(pathname)) {
      setActiveModuleState('tasks');
      return;
    }

    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('atmp_active_module');
      if (saved === 'attendance' || saved === 'tasks') {
        setActiveModuleState(saved);
      }
    }
  }, [pathname, attendanceAvailable, router]);

  const setActiveModule = useCallback(
    (mod: AppModule) => {
      const next: AppModule = !attendanceAvailable ? 'tasks' : mod;
      setActiveModuleState(next);
      if (typeof window !== 'undefined') {
        localStorage.setItem('atmp_active_module', next);
      }
    },
    [attendanceAvailable],
  );

  const switchModule = useCallback(
    (mod: AppModule) => {
      const next: AppModule = !attendanceAvailable ? 'tasks' : mod;
      setActiveModule(next);
      if (next === 'attendance') {
        if (!pathname?.startsWith('/attendance')) {
          router.push('/attendance');
        }
      } else if (pathname?.startsWith('/attendance') || pathname === '/leave') {
        router.push('/dashboard');
      }
    },
    [attendanceAvailable, pathname, router, setActiveModule],
  );

  return (
    <ModuleContext.Provider
      value={{
        activeModule,
        setActiveModule,
        switchModule,
        attendanceAvailable,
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
