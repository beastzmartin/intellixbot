'use client';

import React, { useCallback, useMemo, useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  Archive,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  CalendarOff,
  CalendarRange,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileEdit,
  Fingerprint,
  FolderKanban,
  Globe,
  Inbox,
  Layers,
  LayoutDashboard,
  LayoutTemplate,
  Lightbulb,
  Settings,
  SlidersHorizontal,
  Sun,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useModule } from '@/lib/module/ModuleContext';
import type { WorkspaceModuleKey } from '@/lib/workspace/module-visibility';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { ModuleSwitcher } from './ModuleSwitcher';
import { notificationsApi } from '@/lib/api/notifications.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { projectsApi } from '@/lib/api/projects.api';
import { approvalsApi } from '@/lib/api/approvals.api';
import type { NavigationRegistryItem } from '@/lib/api/workspaces.api';
import {
  resolveFallbackNavigationGroups,
  resolveNavIcon,
} from '@/lib/navigation/navigation-registry';
import { ChevronDown } from 'lucide-react';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export function Sidebar({ collapsed, onToggleCollapse }: SidebarProps) {
  const pathname = usePathname();
  const {
    activeWorkspace,
    activeWorkspaceId,
    activePermissionMatrix,
    navigationGroups,
    securityContext,
    dashboardContext,
    workspaceEpoch,
    hasPermission,
    isExternalClientOnly,
    isLoading,
  } = useWorkspace();
  const { activeModule, attendanceAvailable } = useModule();
  const [navCounts, setNavCounts] = useState<Record<string, number>>({});
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  const loadCounts = useCallback(async () => {
    if (!activeWorkspaceId || isExternalClientOnly) return;
    const [notifRes, todayRes, upcomingRes, projectsRes, approvalsRes] =
      await Promise.allSettled([
        notificationsApi.getUnreadCount(activeWorkspaceId),
        tasksApi.getMyTasks('today', activeWorkspaceId),
        tasksApi.getMyTasks('upcoming', activeWorkspaceId),
        hasPermission('project.read')
          ? projectsApi.getProjects(activeWorkspaceId)
          : Promise.resolve([]),
        !((activeWorkspace?.type || '').toUpperCase() === 'PERSONAL')
          ? approvalsApi.getDashboardSummary(activeWorkspaceId)
          : Promise.resolve(null),
      ]);

    const next: Record<string, number> = {};
    if (notifRes.status === 'fulfilled' && notifRes.value?.unreadCount) {
      next['/notifications'] = notifRes.value.unreadCount;
    }
    if (todayRes.status === 'fulfilled' && Array.isArray(todayRes.value)) {
      next['/today'] = todayRes.value.length;
    }
    if (upcomingRes.status === 'fulfilled' && Array.isArray(upcomingRes.value)) {
      next['/upcoming'] = upcomingRes.value.length;
    }
    if (projectsRes.status === 'fulfilled' && Array.isArray(projectsRes.value)) {
      next['/projects'] = projectsRes.value.length;
    }
    if (approvalsRes.status === 'fulfilled' && approvalsRes.value?.metrics?.awaitingMyApproval) {
      next['/approvals'] = approvalsRes.value.metrics.awaitingMyApproval;
    }
    setNavCounts(next);
  }, [activeWorkspaceId, isExternalClientOnly, activeWorkspace?.type, hasPermission]);

  useEffect(() => {
    setNavCounts({});
    if (!activeWorkspaceId || isExternalClientOnly) return;
    void loadCounts();
  }, [activeWorkspaceId, workspaceEpoch, isExternalClientOnly, loadCounts]);

  useEffect(() => {
    if (typeof window === 'undefined' || !activeWorkspaceId || isExternalClientOnly) return;
    const onRefresh = () => {
      void loadCounts();
    };
    window.addEventListener('task:created', onRefresh);
    window.addEventListener('task:updated', onRefresh);
    return () => {
      window.removeEventListener('task:created', onRefresh);
      window.removeEventListener('task:updated', onRefresh);
    };
  }, [activeWorkspaceId, isExternalClientOnly, loadCounts]);

  useRealtimeChannel(activeWorkspaceId && !isExternalClientOnly ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => void loadCounts(),
    'task.updated': () => void loadCounts(),
    'task.deleted': () => void loadCounts(),
    'task.status.changed': () => void loadCounts(),
    'checklist.updated': () => void loadCounts(),
  });

  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';

  const canInviteInActive =
    !isExternalClientOnly &&
    Boolean(activeWorkspace) &&
    !isPersonal &&
    (activeWorkspace?.isOwner ||
      hasPermission('invitation.create'));

  const visibleGroups = useMemo(() => {
    const groups =
      navigationGroups && navigationGroups.length > 0
        ? navigationGroups
        : resolveFallbackNavigationGroups({
          workspaceType: activeWorkspace?.type,
          isOwner: Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner),
          isExternalClientOnly,
          memberType: activePermissionMatrix?.memberType,
          enabledModules:
            activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
          memberModuleAccess:
            activeWorkspace?.memberModuleAccess || activePermissionMatrix?.memberModuleAccess || null,
          hasPermission,
        });

    const targetModGroup =
      activeModule === 'attendance' && attendanceAvailable ? 'attendance' : 'tasks';
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (i) => i.moduleGroup === targetModGroup || i.moduleGroup === 'client',
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [
    navigationGroups,
    activeWorkspace,
    activePermissionMatrix,
    isExternalClientOnly,
    hasPermission,
    activeModule,
    attendanceAvailable,
  ]);

  const renderLink = (item: NavigationRegistryItem) => {
    const Icon = resolveNavIcon(item.icon);
    const active = pathname === item.href || (item.href !== '/' && pathname?.startsWith(`${item.href}/`));
    return (
      <Link
        key={item.id}
        href={item.href}
        title={collapsed ? item.label : undefined}
        className={cn(
          'flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors',
          collapsed && 'justify-center px-0',
          active
            ? 'bg-primary text-primary-foreground shadow-xs font-semibold'
            : 'text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-foreground',
        )}
      >
        <Icon className="h-4 w-4 shrink-0" />
        {!collapsed && <span className="truncate flex-1">{item.label}</span>}
        {!collapsed && typeof navCounts[item.href] === 'number' && navCounts[item.href] > 0 && (
          <span className="ml-auto rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary tabular-nums">
            {navCounts[item.href] > 99 ? '99+' : navCounts[item.href]}
          </span>
        )}
      </Link>
    );
  };

  return (
    <aside
      className={cn(
        'fixed inset-y-0 left-0 z-40 hidden md:flex flex-col border-r border-sidebar-border bg-sidebar transition-all duration-300',
        collapsed ? 'w-16' : 'w-64',
      )}
    >
      {/* Workspace Switcher Header */}
      <div className="h-14 flex items-center px-3 border-b border-sidebar-border">
        {isExternalClientOnly ? (
          <Link
            href="/client-portal"
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground font-bold text-sm shadow-xs"
            title="Client Portal"
          >
            CP
          </Link>
        ) : (
          <div className="w-full min-w-0">
            <WorkspaceSwitcher collapsed={collapsed} />
          </div>
        )}
      </div>

      {/* Role & Responsibility Indicator */}
      {!collapsed && activeWorkspace && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-sidebar-border bg-muted/20 text-[11px] text-muted-foreground">
          <span className="truncate font-semibold text-foreground/80">
            {securityContext?.role?.name ||
              (activeWorkspace.isOwner ? 'Workspace Owner' : 'Member')}
          </span>
          {dashboardContext?.activeDashboard && (
            <span className="truncate rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
              {dashboardContext.eligibleDashboards.find((d) => d.key === dashboardContext.activeDashboard)?.shortLabel || 'Work'}
            </span>
          )}
        </div>
      )}

      {/* Module Switcher (Tasks vs Attendance) */}
      {attendanceAvailable && (
        <div className={cn('border-b border-sidebar-border', collapsed ? 'px-2 py-2' : 'px-3 py-2.5')}>
          <ModuleSwitcher collapsed={collapsed} />
        </div>
      )}

      {/* Navigation */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {isLoading && visibleGroups.length === 0 ? (
          <div className="space-y-2 px-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-8 rounded-xl bg-muted/50 animate-pulse" />
            ))}
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="px-2 py-4 text-xs text-muted-foreground">
            No authorized navigation available for this workspace.
          </div>
        ) : (
          visibleGroups.map((group, idx) => {
            const isGroupCollapsed = Boolean(collapsedSections[group.key]);
            return (
              <div
                key={group.key}
                className={cn('space-y-1', idx > 0 && 'border-t border-sidebar-border pt-3')}
              >
                {!collapsed && (
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedSections((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                    }
                    className="flex w-full items-center justify-between px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <span>{group.label}</span>
                    <ChevronDown
                      className={cn(
                        'h-3 w-3 transition-transform',
                        isGroupCollapsed && '-rotate-90',
                      )}
                    />
                  </button>
                )}
                {!isGroupCollapsed && group.items.map(renderLink)}
              </div>
            );
          })
        )}
      </div>

      {/* Footer Quick Actions */}
      <div className="border-t border-sidebar-border p-2.5 space-y-1.5">
        {canInviteInActive && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('workspace:open-invite'))}
            title={collapsed ? 'Add Person' : undefined}
            className={cn(
              'flex w-full items-center gap-2 rounded-xl bg-primary/10 px-2.5 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/15',
              collapsed && 'justify-center px-0',
            )}
          >
            <UserPlus className="h-4 w-4 shrink-0" />
            {!collapsed && <span>Add Person</span>}
          </button>
        )}

        <button
          type="button"
          onClick={onToggleCollapse}
          className={cn(
            'flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-sidebar-hover hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          {!collapsed && <span>Collapse Sidebar</span>}
        </button>
      </div>
    </aside>
  );
}
