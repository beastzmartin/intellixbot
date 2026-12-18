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
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useModule } from '@/lib/module/ModuleContext';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { ModuleSwitcher } from './ModuleSwitcher';
import { Tooltip } from '@/components/ui/Tooltip';
import { Avatar } from '@/components/ui/Avatar';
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
import { resolveWorkspaceTypeLabel, type WorkspaceModuleKey } from '@/lib/workspace/module-visibility';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const PRESERVED_ACRONYMS = new Set(['HR', 'AI', 'UI', 'QA']);

/** Sidebar palette: a fixed midnight theme, independent of the app's light/dark token set. */
const SIDEBAR_SURFACE = 'bg-[#0F1221]';
const SIDEBAR_PANEL = 'bg-[#131728]';
const ACTIVE_GRADIENT = 'bg-brand-gradient';

/** Soft tinted counter pills; anything not listed uses the neutral pill. */
const BADGE_TONE: Record<string, string> = {
  '/notifications': 'bg-violet-500/20 text-violet-200',
  '/today': 'bg-amber-400/20 text-amber-200',
};

/** Icon colour by destination, so the list can be scanned by colour; anything else is indigo. */
const ICON_TONE: Record<string, string> = {
  '/dashboard': 'text-sky-400',
  '/dashboards': 'text-indigo-400',
  '/inbox': 'text-violet-400',
  '/notifications': 'text-fuchsia-400',
  '/analytics': 'text-emerald-400',
  '/activity': 'text-teal-400',
  '/my-workplace': 'text-cyan-400',
  '/tasks': 'text-indigo-400',
  '/my-tasks': 'text-blue-400',
  '/today': 'text-amber-400',
  '/upcoming': 'text-orange-400',
  '/projects': 'text-violet-400',
  '/calendar': 'text-rose-400',
  '/ideas': 'text-yellow-400',
  '/checklists': 'text-emerald-400',
  '/approvals': 'text-teal-400',
};

/** When this person last opened the Inbox page in this workspace, on this device. */
const inboxSeenKey = (workspaceId: string) => `atmp:inbox-seen:${workspaceId}`;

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
  const { user } = useAuth();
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
  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const contextSettled =
    hasResolvedContext &&
    !isLoading &&
    !isSwitching &&
    (Boolean(activeWorkspace) || isExternalClientOnly);
  const memberTypeOrRole = (
    activePermissionMatrix?.memberType ||
    activePermissionMatrix?.role?.key ||
    ''
  ).toUpperCase();
  const isGuestOnly = memberTypeOrRole === 'GUEST';
  const isGuestOrCollaborator =
    memberTypeOrRole === 'GUEST' || memberTypeOrRole === 'PROJECT_COLLABORATOR';
  const isClientMember = ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(
    memberTypeOrRole,
  );
  const isRestrictedMember = isGuestOrCollaborator || isClientMember;
  const isOwnerActor = Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner);
  const hasAnyLocationPerm = [
    'location_intel.tracked',
    'location_intel.live_view',
    'location_intel.history_view',
    'location_intel.reports_view',
    'location_intel.exceptions_review',
    'location_intel.settings_manage',
    'location_intel.places_manage',
  ].some((p) => hasPermission?.(p));

  const locationNavVisible = useLocationNavVisible(
    contextSettled &&
      !isExternalClientOnly &&
      !isPersonal &&
      !isRestrictedMember &&
      hasAnyLocationPerm
      ? activeWorkspaceId
      : null,
    Boolean(isOwnerActor || hasPermission?.('location_intel.settings_manage')),
    Boolean(
      contextSettled &&
        !isExternalClientOnly &&
        !isPersonal &&
        !isRestrictedMember &&
        (isOwnerActor || hasAnyLocationPerm),
    ),
  );
  const [navCounts, setNavCounts] = useState<Record<string, number>>({});
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  const [inboxUnread, setInboxUnread] = useState(false);

  const canPollNotificationsCount =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspaceId) &&
    !isGuestOnly &&
    !isClientMember &&
    (isOwnerActor || hasPermission('notifications.view') || hasPermission('notifications.manage'));
  const canPollTaskBucketsCount =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspaceId) &&
    !isRestrictedMember &&
    isModuleEnabled('tasks') &&
    (isOwnerActor || hasPermission('task.read'));
  const canPollProjectsCount =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspaceId) &&
    isModuleEnabled('projects') &&
    (isOwnerActor || hasPermission('project.read') || hasPermission('projects.view'));
  const canPollApprovalsCount =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspaceId) &&
    !isPersonal &&
    !isRestrictedMember &&
    isModuleEnabled('approvals') &&
    (isOwnerActor || hasPermission('approval.read'));

  const loadCounts = useCallback(async () => {
    if (!contextSettled || !activeWorkspaceId || isExternalClientOnly) return;
    if (
      !canPollNotificationsCount &&
      !canPollTaskBucketsCount &&
      !canPollProjectsCount &&
      !canPollApprovalsCount
    ) {
      setNavCounts({});
      return;
    }
    const [notifRes, todayRes, upcomingRes, projectsRes, approvalsRes] =
      await Promise.allSettled([
        canPollNotificationsCount
          ? notificationsApi.getUnreadCount(activeWorkspaceId)
          : Promise.resolve(null),
        canPollTaskBucketsCount
          ? tasksApi.getMyTasks('today', activeWorkspaceId)
          : Promise.resolve(null),
        canPollTaskBucketsCount
          ? tasksApi.getMyTasks('upcoming', activeWorkspaceId)
          : Promise.resolve(null),
        canPollProjectsCount
          ? projectsApi.getProjects(activeWorkspaceId)
          : Promise.resolve(null),
        canPollApprovalsCount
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
  }, [
    contextSettled,
    activeWorkspaceId,
    isExternalClientOnly,
    canPollNotificationsCount,
    canPollTaskBucketsCount,
    canPollProjectsCount,
    canPollApprovalsCount,
  ]);

  useEffect(() => {
    setNavCounts({});
    if (!contextSettled || !activeWorkspaceId || isExternalClientOnly) return;
    void loadCounts();
  }, [contextSettled, activeWorkspaceId, workspaceEpoch, isExternalClientOnly, loadCounts]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !contextSettled ||
      !activeWorkspaceId ||
      isExternalClientOnly
    ) {
      return;
    }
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
  }, [contextSettled, activeWorkspaceId, isExternalClientOnly, loadCounts]);

  useRealtimeChannel(
    contextSettled && activeWorkspaceId && !isExternalClientOnly ? `workspace:${activeWorkspaceId}` : null,
    {
      'task.created': () => void loadCounts(),
      'task.updated': () => void loadCounts(),
      'task.deleted': () => void loadCounts(),
      'task.status.changed': () => void loadCounts(),
      'checklist.updated': () => void loadCounts(),
    },
  );

  const canInviteInActive =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspace) &&
    !isPersonal &&
    !isRestrictedMember &&
    (isOwnerActor || hasPermission('invitation.create'));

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
          roleKey: activePermissionMatrix?.role?.key || null,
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
          if (isRestrictedMember && i.excludeForGuest) return false;
          if (i.requiredModule && !isModuleEnabled(i.requiredModule as WorkspaceModuleKey)) return false;
          return evaluateRouteAccess({
            href: i.href,
            workspaceType: activeWorkspace?.type,
            memberType: activePermissionMatrix?.memberType,
            roleKey: activePermissionMatrix?.role?.key || null,
            isExternalClientOnly,
            isOwner: isOwnerActor,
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

  // Inbox dot: something was captured there since this person last opened the page
  const onInbox = Boolean(pathname === '/inbox' || pathname?.startsWith('/inbox/'));
  const inboxInNav =
    contextSettled &&
    !isRestrictedMember &&
    isModuleEnabled('tasks') &&
    (isOwnerActor || hasPermission('task.read')) &&
    visibleGroups.some((g) => g.items.some((i) => i.href === '/inbox'));
  useEffect(() => {
    if (typeof window === 'undefined' || !contextSettled || !activeWorkspaceId || !inboxInNav) {
      setInboxUnread(false);
      return;
    }
    if (onInbox) {
      setInboxUnread(false);
      const markSeen = () => {
        try {
          window.localStorage.setItem(inboxSeenKey(activeWorkspaceId), new Date().toISOString());
        } catch {
          // Private browsing: the dot simply stays until the next load
        }
      };
      markSeen();
      return markSeen;
    }
    let alive = true;
    const check = async () => {
      try {
        const seen = window.localStorage.getItem(inboxSeenKey(activeWorkspaceId)) || undefined;
        const inbox = await tasksApi.getOrCreateInbox(activeWorkspaceId);
        const res = await tasksApi.queryTasks({
          workspaceId: activeWorkspaceId,
          taskListId: inbox.id,
          createdAfter: seen,
          limit: 1,
        });
        if (alive) setInboxUnread((res.data || []).length > 0);
      } catch {
        if (alive) setInboxUnread(false);
      }
    };
    void check();
    const onCreated = () => void check();
    window.addEventListener('task:created', onCreated);
    return () => {
      alive = false;
      window.removeEventListener('task:created', onCreated);
    };
  }, [activeWorkspaceId, workspaceEpoch, inboxInNav, onInbox]);

  const activePerspectiveShort =
    dashboardContext?.eligibleDashboards.find(
      (d) => d.key === dashboardContext?.activeDashboard,
    )?.shortLabel || 'Work';

  const isOwner = Boolean(activeWorkspace?.isOwner);
  const profileName = user?.displayName || user?.phoneNumber || 'Account';
  const profileMeta =
    [
      activeWorkspace?.type ? resolveWorkspaceTypeLabel(activeWorkspace.type) : null,
      isOwner ? 'Owner' : securityContext?.role?.name,
    ]
      .filter(Boolean)
      .join(' • ') || 'Account';

  const renderLink = (item: NavigationRegistryItem) => {
    const Icon = resolveNavIcon(item.icon);
    const active =
      pathname === item.href || (item.href !== '/' && pathname?.startsWith(`${item.href}/`));
    const count = navCounts[item.href];
    const hasCount = typeof count === 'number' && count > 0;
    const countLabel = hasCount ? (count > 99 ? '99+' : String(count)) : undefined;
    const showDot = item.href === '/inbox' && inboxUnread;

    const linkEl = (
      <Link
        href={item.href}
        aria-current={active ? 'page' : undefined}
        aria-label={
          collapsed
            ? hasCount
              ? `${item.label} (${countLabel})`
              : showDot
                ? `${item.label} (new items)`
                : item.label
            : undefined
        }
        className={cn(
          'group relative flex items-center rounded-[10px] text-[13px] transition-all duration-150 ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]/70',
          collapsed ? 'mx-auto h-9 w-9 justify-center px-0' : 'h-9 gap-2.5 px-2.5',
          active
            ? cn(ACTIVE_GRADIENT, 'font-medium text-white shadow-[0_0_20px_-6px_rgba(124,58,237,0.8)]')
            : 'font-normal text-slate-400 hover:bg-white/[0.05] hover:text-slate-100',
        )}
      >
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          <Icon
            className={cn(
              'h-4 w-4 transition-colors duration-150',
              // Duotone: coloured stroke over a faint fill of the same colour
              '[&_*]:fill-current [&_*]:[fill-opacity:0.16]',
              active ? 'text-white' : ICON_TONE[item.href] || 'text-indigo-300',
            )}
            aria-hidden
          />
        </span>
        {!collapsed && <span className="truncate flex-1">{item.label}</span>}
        {!collapsed && hasCount && (
          <span
            className={cn(
              'ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none tabular-nums',
              active ? 'bg-white/20 text-white' : BADGE_TONE[item.href] || 'bg-white/10 text-slate-300',
            )}
          >
            {countLabel}
          </span>
        )}
        {!collapsed && showDot && (
          <>
            <span aria-hidden="true" className="ml-auto mr-1.5 h-2 w-2 shrink-0 rounded-full bg-violet-400" />
            <span className="sr-only">(new items)</span>
          </>
        )}
        {collapsed && (hasCount || showDot) && (
          <span
            aria-hidden="true"
            className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-violet-400"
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
        // `dark` scopes the dark token set to this panel, so the embedded switchers and menus read correctly on navy.
        'dark sidebar-midnight fixed inset-y-0 left-0 z-40 hidden md:flex flex-col border-r border-[rgba(255,255,255,0.06)] text-slate-300',
        SIDEBAR_SURFACE,
        collapsed ? 'w-16' : 'w-[248px]',
      )}
    >
      {/* Workspace Switcher Header */}
      <div
        className={cn(
          'flex h-16 shrink-0 items-center border-b border-[rgba(255,255,255,0.06)]',
          SIDEBAR_PANEL,
          collapsed ? 'px-2 justify-center' : 'px-3',
        )}
      >
        {isExternalClientOnly ? (
          <Tooltip label="Client portal" side="right" disabled={!collapsed}>
            <Link
              href="/client-portal"
              className={cn(
                'flex items-center gap-2.5 rounded-lg text-foreground transition-colors hover:bg-white/[0.05]',
                collapsed ? 'h-9 w-9 justify-center' : 'w-full px-2 py-1.5',
              )}
            >
              <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white', ACTIVE_GRADIENT)}>
                CP
              </span>
              {!collapsed && (
                <span className="truncate text-[13px] font-semibold text-slate-100">Client portal</span>
              )}
            </Link>
          </Tooltip>
        ) : (
          <div className="w-full min-w-0">
            <WorkspaceSwitcher collapsed={collapsed} />
          </div>
        )}
      </div>

      {/* Role sub-header */}
      {!collapsed && activeWorkspace && (
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3 text-xs">
          <span className="truncate font-medium text-slate-400">
            {securityContext?.role?.name ||
              (isOwner ? 'Workspace Owner' : 'Member')}
          </span>
          {isOwner ? (
            <span className="shrink-0 rounded-full border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-200">
              Owner
            </span>
          ) : (
            dashboardContext?.activeDashboard && (
              <span className="shrink-0 font-mono text-[11px] text-slate-400">
                {activePerspectiveShort}
              </span>
            )
          )}
        </div>
      )}

      {/* Module Switcher (Tasks / Attendance / HRMS) */}
      {(attendanceAvailable || hrmsAvailable) && (
        <div className={cn(collapsed ? 'px-2 pb-2' : 'px-3 pb-3')}>
          <ModuleSwitcher collapsed={collapsed} variant="midnight" />
        </div>
      )}

      {/* Navigation Groups */}
      <nav
        aria-label="Workspace navigation"
        className={cn('flex-1 overflow-y-auto py-2 px-2.5 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.12)_transparent]')}
      >
        {(!contextSettled || (isLoading && visibleGroups.length === 0)) ? (
          <div className="space-y-2 px-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-9 rounded-[10px] bg-white/[0.04] animate-pulse" />
            ))}
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="px-2 py-4 text-xs text-slate-400">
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
                        className="mx-auto mb-2 h-px w-6 bg-white/10"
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
                      className="mb-1.5 flex w-full cursor-pointer items-center justify-between px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400 transition-colors duration-150 hover:text-slate-300"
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

      {/* Footer: actions and profile */}
      <div className={cn('border-t border-[rgba(255,255,255,0.06)] p-2', SIDEBAR_PANEL)}>
        {canInviteInActive && (
          <Tooltip label="Add member" side="right" disabled={!collapsed}>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('workspace:open-invite'))}
              aria-label={collapsed ? 'Add member' : undefined}
              className={cn(
                'flex items-center rounded-[10px] text-[13px] font-medium text-slate-400 transition-colors duration-150 hover:bg-white/[0.05] hover:text-slate-100 cursor-pointer',
                collapsed ? 'mx-auto h-9 w-9 justify-center px-0' : 'h-9 w-full gap-2.5 px-2.5',
              )}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                <UserPlus className="h-4 w-4 text-indigo-300/80" strokeWidth={1.75} aria-hidden />
              </span>
              {!collapsed && <span className="truncate">Add member</span>}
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
              'flex items-center rounded-[10px] text-[13px] font-normal text-slate-400 transition-colors duration-150 hover:bg-white/[0.05] hover:text-slate-100 cursor-pointer',
              collapsed ? 'mx-auto h-9 w-9 justify-center px-0' : 'h-9 w-full gap-2.5 px-2.5',
            )}
          >
            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              ) : (
                <PanelLeftClose className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              )}
            </span>
            {!collapsed && <span className="truncate">Collapse sidebar</span>}
          </button>
        </Tooltip>

        {!collapsed && !isExternalClientOnly && (
          <Link
            href="/account"
            className="mt-1.5 flex items-center gap-2.5 rounded-xl border border-[rgba(255,255,255,0.06)] bg-white/[0.03] p-2 transition-colors duration-150 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]/70"
          >
            <Avatar
              src={user?.avatarUrl}
              name={profileName}
              size="sm"
              className="h-8 w-8 shrink-0 text-[11px]"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-slate-100">{profileName}</p>
              <p className="truncate text-[11px] text-slate-400">{profileMeta}</p>
            </div>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" strokeWidth={1.5} aria-hidden />
          </Link>
        )}
      </div>
    </aside>
  );
}
