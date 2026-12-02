'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Sun,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Tooltip } from '@/components/ui/Tooltip';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useTheme } from '@/components/theme/ThemeProvider';
import { notificationsApi } from '@/lib/api/notifications.api';
import { FALLBACK_NAVIGATION_REGISTRY } from '@/lib/navigation/navigation-fallback';
import { NotificationsPopover } from './NotificationsPopover';
import { AccountCenterModal } from './AccountCenterModal';

interface HeaderProps {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenMobileNav?: () => void;
  onOpenCommandPalette: () => void;
  onOpenQuickCreate: () => void;
}

const ROUTE_TITLES: Array<{ prefix: string; label: string }> = [
  { prefix: '/dashboard', label: 'Dashboard' },
  { prefix: '/dashboards', label: 'Dashboards' },
  { prefix: '/reports/analytics', label: 'Live analytics' },
  { prefix: '/settings/tasks', label: 'Tasks settings' },
  { prefix: '/settings/notifications', label: 'Notifications settings' },
  { prefix: '/account', label: 'Account' },
  { prefix: '/billing', label: 'Billing' },
  { prefix: '/support', label: 'Support' },
];

export function Header({
  sidebarCollapsed,
  onToggleSidebar,
  onOpenMobileNav,
  onOpenCommandPalette,
  onOpenQuickCreate,
}: HeaderProps) {
  const pathname = usePathname() || '';
  const { user } = useAuth();
  const {
    activeWorkspace,
    activeWorkspaceId,
    navigationItems,
    canUseWorkspaces,
    isExternalClientOnly,
    pendingInvitations,
  } = useWorkspace();
  const { resolvedTheme, setTheme } = useTheme();

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountTab, setAccountTab] = useState<'profile' | 'workspaces' | 'my-work' | 'invitations'>('profile');

  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!activeWorkspaceId) {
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
  }, [activeWorkspaceId]);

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

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur-xs md:px-6">
        <div className="flex items-center gap-2 min-w-0">
          {onOpenMobileNav && (
            <button
              type="button"
              onClick={onOpenMobileNav}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-foreground transition-colors hover:bg-surface-hover md:hidden"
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
              className="hidden md:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-surface-hover hover:text-foreground cursor-pointer"
            >
              <PanelLeft className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </Tooltip>

          {/* Subtle Breadcrumb Context */}
          <div className="hidden lg:flex items-center gap-1.5 min-w-0 text-xs text-muted-foreground pl-1">
            {activeWorkspace && (
              <>
                <span className="truncate max-w-[140px]">{activeWorkspace.name}</span>
                <span className="text-border-strong" aria-hidden>/</span>
              </>
            )}
            <span className="truncate font-medium text-foreground">{currentPageLabel}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
          {/* Global Command Search */}
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="Search workspace (Command K)"
            className="flex h-8 w-28 sm:w-44 md:w-36 lg:w-56 xl:w-64 items-center justify-between rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors duration-150 hover:border-border-strong hover:text-foreground cursor-pointer"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
              <span className="truncate">Search</span>
            </span>
            <kbd className="hidden sm:inline-flex items-center rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">
              ⌘K
            </kbd>
          </button>

          {!isExternalClientOnly && canUseWorkspaces && (
            <Tooltip label="Cross-workspace tasks" side="bottom">
              <button
                type="button"
                onClick={() => {
                  setAccountTab('my-work');
                  setAccountOpen(true);
                }}
                className="hidden sm:inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-surface-hover hover:text-foreground cursor-pointer"
              >
                <Layers className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
                <span className="hidden whitespace-nowrap xl:inline">My work</span>
              </button>
            </Tooltip>
          )}

          {!isExternalClientOnly && (
            <button
              type="button"
              onClick={onOpenQuickCreate}
              aria-label="New task"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-2.5 sm:px-3 text-xs font-medium text-primary-foreground shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-primary-hover active:scale-[0.98] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
              <span className="hidden sm:inline whitespace-nowrap">New task</span>
            </button>
          )}

          <div className="hidden sm:block h-4 w-px bg-border mx-0.5" aria-hidden="true" />

          <Tooltip
            label={resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}
            side="bottom"
          >
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-surface-hover hover:text-foreground cursor-pointer"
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
              meta={unreadCount > 0 ? (unreadCount > 99 ? '99+' : unreadCount) : undefined}
              side="bottom"
              disabled={notificationsOpen}
            >
              <button
                type="button"
                onClick={() => setNotificationsOpen((v) => !v)}
                aria-expanded={notificationsOpen}
                aria-haspopup="dialog"
                className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-surface-hover hover:text-foreground cursor-pointer"
                aria-label={
                  unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'
                }
              >
                <Bell className="h-4 w-4" strokeWidth={1.5} />
                {unreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-primary ring-2 ring-surface"
                  />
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
            className="relative flex h-8 items-center gap-2 rounded-lg px-1.5 transition-colors duration-150 hover:bg-surface-hover cursor-pointer"
            aria-label="Open account menu"
          >
            <Avatar
              src={user?.avatarUrl}
              name={user?.displayName || user?.phoneNumber || 'U'}
              size="sm"
              className="h-6 w-6 text-[11px]"
            />
            <span className="hidden lg:inline max-w-28 truncate text-xs font-medium text-foreground">
              {user?.displayName || 'Account'}
            </span>
            {pendingInvitations.length > 0 && (
              <span
                className="h-1.5 w-1.5 rounded-full bg-warning"
                title="Pending workspace invitations"
              />
            )}
            <ChevronDown
              className="hidden lg:inline h-3.5 w-3.5 text-muted-foreground"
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
