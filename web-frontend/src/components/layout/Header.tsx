'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bell,
  ChevronDown,
  Layers,
  Menu,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react';
import { AssetImage } from '@/components/ui/AssetImage';
import { Avatar } from '@/components/ui/Avatar';
import { Tooltip } from '@/components/ui/Tooltip';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useTheme } from '@/components/theme/ThemeProvider';
import { notificationsApi } from '@/lib/api/notifications.api';
import { saasApi } from '@/lib/api/saas.api';
import { FALLBACK_NAVIGATION_REGISTRY } from '@/lib/navigation/navigation-fallback';
import { TONE_CLASSES, type StatusToken } from '@/lib/ui/status-tokens';
import { cn } from '@/lib/utils';
import { NotificationsPopover } from './NotificationsPopover';
import { AccountCenterModal } from './AccountCenterModal';

interface HeaderProps {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenMobileNav?: () => void;
  onOpenCommandPalette: () => void;
  onOpenQuickCreate: () => void;
  onOpenAiAssistant?: () => void;
}

const DEFAULT_APP_NAME = 'IntellixBot';

const ROUTE_TITLES: Array<{ prefix: string; label: string }> = [
  { prefix: '/dashboard', label: 'Dashboard' },
  { prefix: '/dashboards', label: 'Dashboards' },
  { prefix: '/reports/analytics', label: 'Live analytics' },
  { prefix: '/settings/tasks', label: 'Tasks settings' },
  { prefix: '/settings/notifications', label: 'Notifications settings' },
  { prefix: '/settings/data-retention', label: 'Data & retention' },
  { prefix: '/organizations', label: 'Organizations' },
  { prefix: '/teams', label: 'Teams' },
  { prefix: '/account', label: 'Account' },
  { prefix: '/billing', label: 'Billing' },
  { prefix: '/support', label: 'Support' },
];

/** Shared sizing for every icon-only header control: 36px target, visible focus ring. */
const ICON_BUTTON =
  'relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all duration-150 hover:bg-surface-hover hover:text-foreground active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer';

export function Header({
  sidebarCollapsed,
  onToggleSidebar,
  onOpenMobileNav,
  onOpenCommandPalette,
  onOpenQuickCreate,
  onOpenAiAssistant,
}: HeaderProps) {
  const pathname = usePathname() || '';
  const { user } = useAuth();
  const {
    activeWorkspace,
    activeWorkspaceId,
    activePermissionMatrix,
    navigationItems,
    canUseWorkspaces,
    isExternalClientOnly,
    hasResolvedContext,
    isLoading,
    isSwitching,
    hasPermission,
    isModuleEnabled,
    pendingInvitations,
  } = useWorkspace();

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
  const isGuestMember = ['GUEST', 'PROJECT_COLLABORATOR', 'CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(
    memberTypeOrRole,
  );
  const canPollNotifications =
    contextSettled &&
    !isExternalClientOnly &&
    Boolean(activeWorkspaceId) &&
    memberTypeOrRole !== 'GUEST' &&
    !['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(memberTypeOrRole) &&
    (Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner) ||
      hasPermission('notifications.view') ||
      hasPermission('notifications.manage'));
  const canQuickCreateTask =
    contextSettled &&
    !isExternalClientOnly &&
    !isGuestMember &&
    Boolean(activeWorkspaceId) &&
    isModuleEnabled('tasks') &&
    hasPermission('task.create');
  const canUseAiAssistant =
    contextSettled &&
    !isExternalClientOnly &&
    !isGuestMember &&
    Boolean(activeWorkspaceId) &&
    hasPermission('ai.use');
  const { resolvedTheme, setTheme } = useTheme();

  const [appName, setAppName] = useState(DEFAULT_APP_NAME);
  const [scrolled, setScrolled] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountTab, setAccountTab] = useState<'profile' | 'workspaces' | 'my-work' | 'invitations'>('profile');

  const notifRef = useRef<HTMLDivElement>(null);

  // Website branding (Site Admin controlled); keeps the default name if unavailable.
  useEffect(() => {
    let alive = true;
    saasApi
      .site()
      .then((site) => {
        if (alive && site?.appName) setAppName(site.appName);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Adds a soft elevation once the page scrolls beneath the bar.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!canPollNotifications || !activeWorkspaceId) {
      setUnreadCount(0);
      return;
    }
    const fetchCount = () => {
      notificationsApi
        .getUnreadCount(activeWorkspaceId)
        .then((res) => setUnreadCount(res?.unreadCount || 0))
        .catch(() => null);
    };
    fetchCount();

    const onNotifUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail?.byWorkspace && activeWorkspaceId in detail.byWorkspace) {
        setUnreadCount(Number(detail.byWorkspace[activeWorkspaceId] || 0));
      } else {
        fetchCount();
      }
    };
    window.addEventListener('atmp:notifications-updated', onNotifUpdated);
    return () => window.removeEventListener('atmp:notifications-updated', onNotifUpdated);
  }, [canPollNotifications, activeWorkspaceId]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    if (notificationsOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [notificationsOpen]);

  const currentPageLabel = useMemo(() => {
    const allItems =
      navigationItems && navigationItems.length > 0
        ? navigationItems
        : FALLBACK_NAVIGATION_REGISTRY;
    const matchNav = [...allItems]
      .sort((a, b) => b.href.length - a.href.length)
      .find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
    if (matchNav) return matchNav.label;
    const matchRoute = ROUTE_TITLES.find(
      (r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`),
    );
    return matchRoute?.label || 'Workspace';
  }, [navigationItems, pathname]);

  const brandInitial = (activeWorkspace?.name || appName).trim().charAt(0).toUpperCase();
  const onTasks = /^\/(tasks|my-tasks)(\/|$)/.test(pathname);
  const workspaceStatus: StatusToken | null = !activeWorkspace?.status
    ? null
    : activeWorkspace.access === 'BLOCKED' || activeWorkspace.status === 'SUSPENDED'
      ? { label: 'Suspended', tone: 'danger' }
      : activeWorkspace.access === 'READ_ONLY'
        ? { label: 'Read only', tone: 'warning' }
        : activeWorkspace.status === 'ACTIVE'
          ? { label: 'Active', tone: 'success' }
          : { label: 'Archived', tone: 'neutral' };

  const unreadLabel = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <>
      <header
        className={cn(
          'sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-slate-200/75 bg-surface/90 px-3 backdrop-blur-md transition-shadow duration-200 dark:border-border sm:gap-3 sm:px-5 md:h-[60px] lg:px-7',
          scrolled && 'shadow-[0_4px_20px_-4px_rgba(15,23,42,0.06)] dark:shadow-sm',
        )}
      >
        {/* Left: navigation triggers, brand and location */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          {onOpenMobileNav && (
            <button
              type="button"
              onClick={onOpenMobileNav}
              className={cn(
                ICON_BUTTON,
                'border border-border bg-background hover:border-border-strong md:hidden',
              )}
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" strokeWidth={1.5} />
            </button>
          )}

          <Tooltip
            label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            side="bottom"
          >
            <button
              type="button"
              onClick={onToggleSidebar}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!sidebarCollapsed}
              className={cn(ICON_BUTTON, 'hidden md:inline-flex')}
            >
              <PanelLeft className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </Tooltip>

          <Link
            href={isExternalClientOnly ? '/client-portal' : '/dashboard'}
            aria-label={`${appName} home`}
            className="group flex shrink-0 items-center gap-2 rounded-lg py-1 pl-0.5 pr-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-lg bg-brand-gradient text-[13px] font-bold text-white shadow-xs"
            >
              {activeWorkspace?.logoUrl ? (
                <AssetImage
                  src={activeWorkspace.logoUrl}
                  alt=""
                  className="h-full w-full object-cover"
                  fallback={brandInitial}
                />
              ) : (
                brandInitial
              )}
            </span>
            {!activeWorkspace && (
              <span className="hidden text-[15px] font-semibold tracking-tight text-foreground sm:inline">
                {appName}
              </span>
            )}
          </Link>

          {/* Breadcrumb: workspace / current page */}
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
            {activeWorkspace && (
              <>
                <span className="hidden max-w-[180px] shrink-0 truncate text-[13px] text-muted-foreground lg:inline">
                  {activeWorkspace.name}
                </span>
                <span className="hidden shrink-0 text-border-strong lg:inline" aria-hidden>
                  /
                </span>
              </>
            )}
            <span
              aria-current="page"
              className="min-w-0 truncate text-sm font-semibold text-foreground md:text-[13px]"
            >
              {currentPageLabel}
            </span>
            {workspaceStatus && (
              <span
                title="Workspace status"
                className={cn(
                  'ml-1 hidden h-5 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium leading-none lg:inline-flex',
                  TONE_CLASSES[workspaceStatus.tone].pill,
                )}
              >
                <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', TONE_CLASSES[workspaceStatus.tone].dot)} />
                {workspaceStatus.label}
              </span>
            )}
          </nav>
        </div>

        {/* Right: search, quick actions, notifications and account */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {/* Global command search: icon on small screens, full field from md up */}
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="Search workspace (Command K)"
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-muted/45 text-muted-foreground transition-all duration-150 hover:border-border-strong hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
              'md:w-44 md:justify-between md:px-2.5 lg:w-56 xl:w-64',
            )}
          >
            <span className="flex min-w-0 items-center gap-2 text-xs">
              <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
              <span className="hidden truncate md:inline">{onTasks ? 'Search tasks...' : 'Search'}</span>
            </span>
            <kbd className="hidden items-center rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground lg:inline-flex">
              ⌘K
            </kbd>
          </button>

          {contextSettled && !isExternalClientOnly && canUseWorkspaces && !isGuestMember && (
            <Tooltip label="Cross-workspace tasks" side="bottom">
              <button
                type="button"
                onClick={() => {
                  setAccountTab('my-work');
                  setAccountOpen(true);
                }}
                aria-label="My work"
                className={cn(
                  ICON_BUTTON,
                  'hidden border border-border/80 bg-surface text-foreground hover:border-border-strong hover:bg-surface-hover md:inline-flex xl:w-auto xl:gap-1.5 xl:px-3 xl:text-xs xl:font-medium',
                )}
              >
                <Layers className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden />
                <span className="hidden whitespace-nowrap xl:inline">My work</span>
              </button>
            </Tooltip>
          )}

          {canUseAiAssistant && onOpenAiAssistant && (
            <Tooltip label="Ask AI assistant" side="bottom">
              <button
                type="button"
                onClick={onOpenAiAssistant}
                aria-label="Ask AI assistant"
                className={cn(
                  ICON_BUTTON,
                  'hidden border border-border/80 bg-surface text-foreground hover:border-border-strong hover:bg-surface-hover sm:inline-flex xl:w-auto xl:gap-1.5 xl:px-3 xl:text-xs xl:font-medium',
                )}
              >
                <Sparkles className="h-4 w-4 shrink-0 text-primary-ink" strokeWidth={1.5} aria-hidden />
                <span className="hidden whitespace-nowrap xl:inline">Ask AI</span>
              </button>
            </Tooltip>
          )}

          {canQuickCreateTask && (
            <button
              type="button"
              onClick={onOpenQuickCreate}
              aria-label="New task"
              className="ml-0.5 inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-brand-gradient px-2.5 text-xs font-semibold text-white shadow-[0_4px_12px_-4px_rgba(109,40,217,0.5)] transition-all duration-150 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] sm:px-3 cursor-pointer"
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              <span className="hidden whitespace-nowrap sm:inline">New task</span>
            </button>
          )}

          <div className="mx-0.5 hidden h-5 w-px bg-border sm:block" aria-hidden="true" />

          <Tooltip
            label={resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}
            side="bottom"
          >
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              className={ICON_BUTTON}
              aria-label={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
          </Tooltip>

          <div ref={notifRef} className="relative">
            <Tooltip
              label="Notifications"
              meta={unreadCount > 0 ? unreadLabel : undefined}
              side="bottom"
              disabled={notificationsOpen}
            >
              <button
                type="button"
                onClick={() => setNotificationsOpen((v) => !v)}
                aria-expanded={notificationsOpen}
                aria-haspopup="dialog"
                className={cn(ICON_BUTTON, notificationsOpen && 'bg-surface-hover text-foreground')}
                aria-label={
                  unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'
                }
              >
                <Bell className="h-4 w-4" strokeWidth={1.5} />
                {unreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground ring-2 ring-surface"
                  >
                    {unreadLabel}
                  </span>
                )}
              </button>
            </Tooltip>

            <NotificationsPopover
              isOpen={notificationsOpen}
              onClose={() => setNotificationsOpen(false)}
              onCountChange={setUnreadCount}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setAccountTab(pendingInvitations.length > 0 ? 'invitations' : 'profile');
              setAccountOpen(true);
            }}
            className="relative ml-0.5 flex h-9 items-center gap-2 rounded-lg px-1 transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer xl:pr-2"
            aria-label="Open account menu"
          >
            <Avatar
              src={user?.avatarUrl}
              name={user?.displayName || user?.phoneNumber || 'U'}
              size="sm"
              className="h-7 w-7 text-[11px] ring-2 ring-surface"
            />
            <span className="hidden max-w-28 truncate text-xs font-medium text-foreground xl:inline">
              {user?.displayName || 'Account'}
            </span>
            {pendingInvitations.length > 0 && (
              <span
                className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-warning ring-2 ring-surface lg:static lg:ring-0"
                title="Pending workspace invitations"
              />
            )}
            <ChevronDown
              className="hidden h-3.5 w-3.5 text-muted-foreground xl:inline"
              strokeWidth={1.5}
              aria-hidden
            />
          </button>
        </div>
      </header>

      <AccountCenterModal
        isOpen={accountOpen}
        onClose={() => setAccountOpen(false)}
        initialTab={accountTab}
      />
    </>
  );
}
