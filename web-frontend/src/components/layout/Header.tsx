'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Briefcase,
  Layers,
  Menu,
  Moon,
  Plus,
  Search,
  Sun,
  UserPlus,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { resolveWorkspaceTypeLabel } from '@/lib/workspace/module-visibility';
import { useTheme } from '@/components/theme/ThemeProvider';
import { notificationsApi } from '@/lib/api/notifications.api';
import { NotificationsPopover } from './NotificationsPopover';
import { AccountCenterModal } from './AccountCenterModal';

interface HeaderProps {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenCommandPalette: () => void;
  onOpenQuickCreate: () => void;
}

export function Header({
  onToggleSidebar,
  onOpenCommandPalette,
  onOpenQuickCreate,
}: HeaderProps) {
  const { user } = useAuth();
  const {
    activeWorkspace,
    activeWorkspaceId,
    canUseWorkspaces,
    isExternalClientOnly,
    pendingInvitations,
    hasPermission,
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

  const isPersonal = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const canInviteInActive =
    !isExternalClientOnly &&
    Boolean(activeWorkspace) &&
    !isPersonal &&
    (activeWorkspace?.isOwner ||
      hasPermission('invitation.create'));

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-surface/90 px-4 backdrop-blur-md md:px-6">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onToggleSidebar}
            className="hidden md:inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            aria-label="Toggle sidebar"
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="flex h-9 w-48 sm:w-64 md:w-80 items-center justify-between rounded-xl border border-border bg-background px-3 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Search tasks and projects...</span>
            </span>
            <kbd className="hidden sm:inline-block rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] border border-border">
              ⌘K
            </kbd>
          </button>

          {activeWorkspace && canUseWorkspaces && !isExternalClientOnly && (
            <button
              type="button"
              onClick={() => {
                setAccountTab('workspaces');
                setAccountOpen(true);
              }}
              className="hidden lg:inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-hover"
              title="Open Account Workspace Switcher"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: activeWorkspace.brandColor || '#4f46e5' }}
              />
              <span className="max-w-36 truncate">{activeWorkspace.name}</span>
              <Badge variant="secondary" className="text-[10px]">
                {resolveWorkspaceTypeLabel(activeWorkspace.type)}
              </Badge>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {!isExternalClientOnly && canUseWorkspaces && (
            <button
              type="button"
              onClick={() => {
                setAccountTab('my-work');
                setAccountOpen(true);
              }}
              className="hidden sm:inline-flex h-8 items-center gap-1.5 rounded-xl border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              title="Global My Work across all workspaces"
            >
              <Layers className="h-3.5 w-3.5 text-primary" />
              <span className="hidden whitespace-nowrap xl:inline">My Work</span>
            </button>
          )}

          {canInviteInActive && (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('workspace:open-invite'))}
              className="hidden sm:inline-flex h-8 items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-2.5 text-xs font-semibold text-primary hover:bg-primary/15"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">Add Person</span>
            </button>
          )}

          {!isExternalClientOnly && (
            <button
              type="button"
              onClick={onOpenQuickCreate}
              className="inline-flex h-8 items-center gap-1 rounded-xl bg-primary px-2.5 text-xs font-semibold text-primary-foreground shadow-xs hover:bg-primary-hover"
              title="Quick Create Task"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Add Task</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-border bg-background text-muted-foreground hover:bg-surface-hover hover:text-foreground"
            aria-label="Toggle theme"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <div ref={notifRef} className="relative">
            <button
              type="button"
              onClick={() => setNotificationsOpen((v) => !v)}
              className="relative inline-flex h-8 w-8 items-center justify-center rounded-xl border border-border bg-background text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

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
            className="relative flex items-center gap-2 rounded-xl border border-border bg-background py-1 pl-1 pr-2 hover:bg-surface-hover"
            aria-label="Open Account Center"
          >
            <Avatar
              src={user?.avatarUrl}
              name={user?.displayName || user?.phoneNumber || 'U'}
              size="sm"
            />
            <span className="hidden md:inline max-w-28 truncate text-xs font-semibold text-foreground">
              {user?.displayName || 'Account'}
            </span>
            {pendingInvitations.length > 0 ? (
              <span className="h-2 w-2 rounded-full bg-amber-500" title="Pending workspace invitations" />
            ) : (
              <Briefcase className="hidden md:inline h-3 w-3 text-muted-foreground" />
            )}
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
