'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export type AppModule = 'tasks' | 'attendance' | 'hrms';

interface ModuleContextType {
  activeModule: AppModule;
  setActiveModule: (module: AppModule) => void;
  switchModule: (module: AppModule) => void;
  attendanceAvailable: boolean;
  hrmsAvailable: boolean;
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

function isAttendancePath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === '/attendance' || pathname.startsWith('/attendance/') || pathname === '/leave';
}

function isHrmsPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === '/hrms' || pathname.startsWith('/hrms/');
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
  const hrmsAvailable = useMemo(
    () => !isExternalClientOnly && !isPersonal && isModuleEnabled('hrms'),
    [isExternalClientOnly, isPersonal, isModuleEnabled],
  );

  useEffect(() => {
    if (isHrmsPath(pathname)) {
      if (hrmsAvailable) {
        setActiveModuleState('hrms');
      } else {
        setActiveModuleState('tasks');
      }
      return;
    }

    if (isAttendancePath(pathname)) {
      if (attendanceAvailable) {
        setActiveModuleState('attendance');
      } else {
        setActiveModuleState('tasks');
        router.replace('/dashboard');
      }
      return;
    }

    if (isTasksPath(pathname)) {
      setActiveModuleState('tasks');
      return;
    }

    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('atmp_active_module');
      if (saved === 'hrms' && hrmsAvailable) {
        setActiveModuleState('hrms');
      } else if (saved === 'attendance' && attendanceAvailable) {
        setActiveModuleState('attendance');
      } else {
        setActiveModuleState('tasks');
      }
    }
  }, [pathname, attendanceAvailable, hrmsAvailable, router]);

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
        localStorage.setItem('atmp_active_module', next);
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
      if (next === 'hrms') {
        if (!isHrmsPath(pathname)) {
          router.push('/hrms');
        }
      } else if (next === 'attendance') {
        if (!isAttendancePath(pathname)) {
          router.push('/attendance');
        }
      } else if (isAttendancePath(pathname) || isHrmsPath(pathname)) {
        router.push('/dashboard');
      }
    },
    [attendanceAvailable, hrmsAvailable, pathname, router, setActiveModule],
  );

  return (
    <ModuleContext.Provider
      value={{
        activeModule,
        setActiveModule,
        switchModule,
        attendanceAvailable,
        hrmsAvailable,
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
