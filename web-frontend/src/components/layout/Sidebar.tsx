'use client';

import React, { useCallback, useMemo, useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  UserPlus,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useModule } from '@/lib/module/ModuleContext';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { ModuleSwitcher } from './ModuleSwitcher';
import { Tooltip } from '@/components/ui/Tooltip';
import { notificationsApi } from '@/lib/api/notifications.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { projectsApi } from '@/lib/api/projects.api';
import { approvalsApi } from '@/lib/api/approvals.api';
import type { NavigationRegistryItem } from '@/lib/api/workspaces.api';
import {
  resolveFallbackNavigationGroups,
  resolveNavIcon,
} from '@/lib/navigation/navigation-registry';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useLocationNavVisible } from '@/lib/location-intel/useLocationNav';
import { evaluateRouteAccess } from '@/lib/workspace/route-access';
import type { WorkspaceModuleKey } from '@/lib/workspace/module-visibility';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const PRESERVED_ACRONYMS = new Set(['HR', 'AI', 'UI', 'QA']);

function formatGroupLabel(label: string): string {
  const words = label.trim().split(/\s+/);
  return words
    .map((word, idx) => {
      if (PRESERVED_ACRONYMS.has(word)) return word;
      if (idx === 0) return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      return word.toLowerCase();
    })
    .join(' ');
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
    workplaceAvailable,
    hasPermission,
    hasWorkplacePermission,
    isModuleEnabled,
    isExternalClientOnly,
    hasResolvedContext,
    isLoading,
    isSwitching,
  } = useWorkspace();
  const { activeModule, attendanceAvailable, hrmsAvailable } = useModule();
  const locationNavVisible = useLocationNavVisible(
    activeWorkspaceId,
    !!hasPermission?.('location_intel.settings_manage'),
    ['location_intel.tracked', 'location_intel.live_view', 'location_intel.reports_view', 'location_intel.settings_manage'].some((p) => hasPermission?.(p)),
  );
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
    window.addEventListener('atmp:notifications-updated', onRefresh);
    return () => {
      window.removeEventListener('task:created', onRefresh);
      window.removeEventListener('task:updated', onRefresh);
      window.removeEventListener('atmp:notifications-updated', onRefresh);
    };
  }, [activeWorkspaceId, isExternalClientOnly, loadCounts]);

  useRealtimeChannel(
    activeWorkspaceId && !isExternalClientOnly ? `workspace:${activeWorkspaceId}` : null,
    {
      'task.created': () => void loadCounts(),
      'task.updated': () => void loadCounts(),
      'task.deleted': () => void loadCounts(),
      'task.status.changed': () => void loadCounts(),
      'checklist.updated': () => void loadCounts(),
    },
  );

  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const contextSettled =
    hasResolvedContext &&
    !isLoading &&
    !isSwitching &&
    (Boolean(activeWorkspace) || isExternalClientOnly);

  const canInviteInActive =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspace) &&
    !isPersonal &&
    (activeWorkspace?.isOwner || hasPermission('invitation.create'));

  const visibleGroups = useMemo(() => {
    if (!contextSettled) return [];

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
            activeWorkspace?.memberModuleAccess ||
            activePermissionMatrix?.memberModuleAccess ||
            null,
          workplaceAvailable,
          hasPermission,
          hasWorkplacePermission,
        });

    const targetModGroup =
      activeModule === 'hrms' && hrmsAvailable
        ? 'hrms'
        : activeModule === 'attendance' && attendanceAvailable
          ? 'attendance'
          : 'tasks';
    return groups
      .map((g) => ({
        ...g,
        items: g.items.filter((i) => {
          if (i.moduleGroup !== targetModGroup && i.moduleGroup !== 'client') return false;
          if (i.id === 'location-intelligence' && !locationNavVisible) return false;
          if (isPersonal && i.excludeInPersonal) return false;
          const isGuestMember = (activePermissionMatrix?.memberType || activePermissionMatrix?.role?.key || '').toUpperCase() === 'GUEST';
          if (isGuestMember && i.excludeForGuest) return false;
          if (i.requiredModule && !isModuleEnabled(i.requiredModule as WorkspaceModuleKey)) return false;
          return evaluateRouteAccess({
            href: i.href,
            workspaceType: activeWorkspace?.type,
            memberType: activePermissionMatrix?.memberType || activePermissionMatrix?.role?.key,
            isExternalClientOnly,
            isOwner: Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner),
            enabledModules: activeWorkspace?.enabledModules || activePermissionMatrix?.enabledModules || null,
            memberModuleAccess: activeWorkspace?.memberModuleAccess || activePermissionMatrix?.memberModuleAccess || null,
            workplaceAvailable,
            hasPermission,
            hasWorkplacePermission,
            isModuleVisible: (m) => isModuleEnabled(m as WorkspaceModuleKey),
          }).allowed;
        }),
      }))
      .filter((g) => g.items.length > 0);
  }, [
    contextSettled,
    navigationGroups,
    activeWorkspace,
    activePermissionMatrix,
    isExternalClientOnly,
    isPersonal,
    workplaceAvailable,
    hasPermission,
    hasWorkplacePermission,
    isModuleEnabled,
    activeModule,
    attendanceAvailable,
    hrmsAvailable,
    locationNavVisible,
  ]);

  const activePerspectiveShort =
    dashboardContext?.eligibleDashboards.find(
      (d) => d.key === dashboardContext?.activeDashboard,
    )?.shortLabel || 'Work';

  const renderLink = (item: NavigationRegistryItem) => {
    const Icon = resolveNavIcon(item.icon);
    const active =
      pathname === item.href || (item.href !== '/' && pathname?.startsWith(`${item.href}/`));
    const count = navCounts[item.href];
    const hasCount = typeof count === 'number' && count > 0;
    const countLabel = hasCount ? (count > 99 ? '99+' : String(count)) : undefined;

    const linkEl = (
      <Link
        href={item.href}
        aria-current={active ? 'page' : undefined}
        aria-label={
          collapsed
            ? hasCount
              ? `${item.label} (${countLabel})`
              : item.label
            : undefined
        }
        className={cn(
          'group relative flex items-center rounded-lg border text-[13px] transition-colors duration-150 ease-unslop',
          collapsed ? 'mx-auto h-9 w-9 justify-center px-0' : 'h-8 gap-2.5 px-2',
          active
            ? 'bg-sidebar-active border-border text-foreground font-medium shadow-card dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
            : 'border-transparent text-muted-foreground hover:bg-sidebar-hover hover:text-foreground font-normal',
        )}
      >
        {active && (
          <span
            aria-hidden="true"
            className={cn(
              'absolute left-0 w-0.5 rounded-full bg-primary',
              collapsed ? 'top-2 bottom-2' : 'top-1.5 bottom-1.5',
            )}
          />
        )}
        <span className="flex h-4 w-4 shrink-0 items-center justify-center [&_svg]:stroke-[1.5]">
          <Icon
            className={cn(
              'h-4 w-4 transition-colors duration-150',
              active ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground',
            )}
            aria-hidden
          />
        </span>
        {!collapsed && <span className="truncate flex-1">{item.label}</span>}
        {!collapsed && hasCount && (
          <span className="ml-auto font-mono text-xs tabular-nums text-muted-foreground">
            {countLabel}
          </span>
        )}
        {collapsed && hasCount && (
          <span
            aria-hidden="true"
            className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary"
          />
        )}
      </Link>
    );

    return (
      <li key={item.id}>
        <Tooltip label={item.label} meta={countLabel} side="right" disabled={!collapsed}>
          {linkEl}
        </Tooltip>
      </li>
    );
  };

  return (
    <aside
      aria-label="Primary sidebar"
      className={cn(
        'fixed inset-y-0 left-0 z-40 hidden md:flex flex-col border-r border-sidebar-border bg-sidebar',
        collapsed ? 'w-16' : 'w-[248px]',
      )}
    >
      {/* Workspace Switcher Header */}
      <div
        className={cn(
          'flex h-14 shrink-0 items-center border-b border-sidebar-border',
          collapsed ? 'px-2 justify-center' : 'px-3',
        )}
      >
        {isExternalClientOnly ? (
          <Tooltip label="Client portal" side="right" disabled={!collapsed}>
            <Link
              href="/client-portal"
              className={cn(
                'flex items-center gap-2.5 rounded-lg text-foreground transition-colors hover:bg-sidebar-hover',
                collapsed ? 'h-9 w-9 justify-center' : 'w-full px-2 py-1.5',
              )}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-medium text-primary-foreground">
                CP
              </span>
              {!collapsed && (
                <span className="truncate text-[13px] font-medium">Client portal</span>
              )}
            </Link>
          </Tooltip>
        ) : (
          <div className="w-full min-w-0">
            <WorkspaceSwitcher collapsed={collapsed} />
          </div>
        )}
      </div>

      {/* Role & Perspective Sub-header */}
      {!collapsed && activeWorkspace && (
        <div className="flex items-center justify-between gap-2 border-b border-sidebar-border px-4 py-2 text-xs">
          <span className="truncate font-medium text-muted-foreground">
            {securityContext?.role?.name ||
              (activeWorkspace.isOwner ? 'Workspace Owner' : 'Member')}
          </span>
          {dashboardContext?.activeDashboard && (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {activePerspectiveShort}
            </span>
          )}
        </div>
      )}

      {/* Module Switcher (Tasks / Attendance / HRMS) */}
      {(attendanceAvailable || hrmsAvailable) && (
        <div
          className={cn(
            'border-b border-sidebar-border',
            collapsed ? 'px-2 py-2' : 'px-3 py-2.5',
          )}
        >
          <ModuleSwitcher collapsed={collapsed} />
        </div>
      )}

      {/* Navigation Groups */}
      <nav
        aria-label="Workspace navigation"
        className={cn('flex-1 overflow-y-auto py-3', collapsed ? 'px-2' : 'px-2')}
      >
        {(!contextSettled || (isLoading && visibleGroups.length === 0)) ? (
          <div className="space-y-2 px-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-8 rounded-lg bg-muted/60 animate-pulse" />
            ))}
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="px-2 py-4 text-xs text-muted-foreground">
            {!collapsed && 'No authorized navigation available.'}
          </div>
        ) : (
          <div>
            {visibleGroups.map((group, idx) => {
              const isGroupCollapsed = Boolean(collapsedSections[group.key]);
              const listId = `sidebar-group-${group.key}`;
              return (
                <div key={group.key} className={cn(idx > 0 && (collapsed ? 'mt-2' : 'mt-5'))}>
                  {collapsed ? (
                    idx > 0 && (
                      <div
                        aria-hidden="true"
                        className="mx-auto mb-2 h-px w-6 bg-sidebar-border"
                      />
                    )
                  ) : (
                    <button
                      type="button"
                      aria-expanded={!isGroupCollapsed}
                      aria-controls={listId}
                      onClick={() =>
                        setCollapsedSections((prev) => ({
                          ...prev,
                          [group.key]: !prev[group.key],
                        }))
                      }
                      className="mb-1.5 flex w-full items-center justify-between px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground cursor-pointer"
                    >
                      <span>{formatGroupLabel(group.label)}</span>
                      <ChevronDown
                        className={cn(
                          'h-3.5 w-3.5 transition-transform duration-150 ease-unslop',
                          isGroupCollapsed && '-rotate-90',
                        )}
                        strokeWidth={1.5}
                        aria-hidden
                      />
                    </button>
                  )}

                  {(collapsed || !isGroupCollapsed) && (
                    <ul id={listId} className="space-y-0.5">
                      {group.items.map(renderLink)}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </nav>

      {/* Footer Actions */}
      <div className="border-t border-sidebar-border p-2 space-y-0.5">
        {canInviteInActive && (
          <Tooltip label="Add person" side="right" disabled={!collapsed}>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('workspace:open-invite'))}
              aria-label={collapsed ? 'Add person' : undefined}
              className={cn(
                'flex items-center rounded-lg text-[13px] font-medium text-muted-foreground transition-colors duration-150 hover:bg-sidebar-hover hover:text-foreground cursor-pointer',
                collapsed ? 'mx-auto h-9 w-9 justify-center px-0' : 'h-8 w-full gap-2.5 px-2',
              )}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                <UserPlus className="h-4 w-4" strokeWidth={1.5} aria-hidden />
              </span>
              {!collapsed && <span className="truncate">Add person</span>}
            </button>
          </Tooltip>
        )}

        <Tooltip
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          side="right"
          disabled={!collapsed}
        >
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            className={cn(
              'flex items-center rounded-lg text-[13px] font-normal text-muted-foreground transition-colors duration-150 hover:bg-sidebar-hover hover:text-foreground cursor-pointer',
              collapsed ? 'mx-auto h-9 w-9 justify-center px-0' : 'h-8 w-full gap-2.5 px-2',
            )}
          >
            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} aria-hidden />
              ) : (
                <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} aria-hidden />
              )}
            </span>
            {!collapsed && <span className="truncate">Collapse sidebar</span>}
          </button>
        </Tooltip>
      </div>
    </aside>
  );
}
