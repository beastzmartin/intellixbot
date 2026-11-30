'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Archive, Bell, Check, CheckCheck, ExternalLink, Loader2 } from 'lucide-react';
import { notificationsApi, AppNotification } from '@/lib/api/notifications.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

interface NotificationsPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  onCountChange?: (count: number) => void;
}

function resolveNotificationTargetPath(n: AppNotification): string {
  const type = (n.resourceType || '').toUpperCase();
  if (type === 'TASK' && n.resourceId) return `/tasks/${n.resourceId}`;
  if (type === 'PROJECT' && n.resourceId) return `/projects/${n.resourceId}`;
  if (type === 'APPROVAL') return '/approvals';
  if (type === 'LEAVE') return '/attendance/leave';
  if (type === 'ATTENDANCE') return '/attendance';
  if (type === 'INVITATION') return '/account?tab=invitations';
  if (type === 'IDEA') return n.resourceId ? `/ideas?idea=${n.resourceId}` : '/ideas';
  return '/notifications';
}

export function NotificationsPopover({
  isOpen,
  onClose,
  onCountChange,
}: NotificationsPopoverProps) {
  const router = useRouter();
  const { workspaces, activeWorkspaceId, switchWorkspace } = useWorkspace();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [loading, setLoading] = useState(false);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const [res, unreadRes] = await Promise.all([
        notificationsApi.getNotifications({
          limit: 12,
          isArchived: false,
          ...(activeWorkspaceId ? { workspaceId: activeWorkspaceId } : {}),
          ...(filter === 'unread' ? { isRead: false } : {}),
        }),
        notificationsApi.getUnreadCount(activeWorkspaceId || undefined).catch(() => ({ unreadCount: 0 })),
      ]);
      setItems(res?.data || []);
      onCountChange?.(unreadRes?.unreadCount || 0);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [filter, onCountChange, activeWorkspaceId]);

  useEffect(() => {
    if (isOpen) {
      void loadNotifications();
    }
  }, [isOpen, loadNotifications]);

  const handleOpenNotification = async (n: AppNotification) => {
    onClose();
    if (!n.readAt) {
      notificationsApi.markAsRead(n.id).catch(() => null);
      setItems((prev) => prev.map((it) => (it.id === n.id ? { ...it, readAt: new Date().toISOString() } : it)));
    }
    const targetPath = resolveNotificationTargetPath(n);
    if (n.workspaceId && n.workspaceId !== activeWorkspaceId) {
      await switchWorkspace(n.workspaceId, { redirectTo: targetPath });
      return;
    }
    router.push(targetPath);
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllAsRead(activeWorkspaceId || undefined);
      setItems((prev) => prev.map((it) => ({ ...it, readAt: it.readAt || new Date().toISOString() })));
      onCountChange?.(0);
      window.dispatchEvent(new CustomEvent('atmp:notifications-updated'));
    } catch {
      // Soft fail
    }
  };

  const handleArchive = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      await notificationsApi.archiveNotification(id);
      setItems((prev) => prev.filter((it) => it.id !== id));
    } catch {
      // Soft fail
    }
  };

  if (!isOpen) return null;

  return (
    <div className="absolute right-0 top-full z-50 mt-2 w-88 sm:w-96 overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-2xl">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-primary" />
          <span className="text-sm font-bold">Notifications</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleMarkAllRead()}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Mark all read
          </button>
        </div>
      </div>

      <div className="flex gap-1 border-b border-border bg-background/50 px-3 py-1.5">
        {(['all', 'unread'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={cn(
              'rounded-lg px-2.5 py-1 text-xs font-semibold capitalize transition-colors',
              filter === tab
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {tab}
          </button>
        ))}
      </div>

      <div className="max-h-96 divide-y divide-border overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading updates...
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground">
            You&apos;re all caught up.
          </div>
        ) : (
          items.map((n) => {
            const sourceWorkspace = workspaces.find((w) => w.id === n.workspaceId);
            const isCrossWorkspace = Boolean(n.workspaceId && n.workspaceId !== activeWorkspaceId);
            return (
              <div
                key={n.id}
                onClick={() => void handleOpenNotification(n)}
                className={cn(
                  'group flex cursor-pointer items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-hover',
                  !n.readAt && 'bg-primary/5',
                )}
              >
                <div
                  className={cn(
                    'mt-1.5 h-2 w-2 shrink-0 rounded-full',
                    !n.readAt ? 'bg-primary' : 'bg-transparent',
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-foreground">{n.title}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {new Date(n.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{n.body}</p>
                  {sourceWorkspace && (
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded border px-1.5 py-0 text-[10px] font-medium',
                          isCrossWorkspace
                            ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : 'border-border bg-background text-muted-foreground',
                        )}
                      >
                        {sourceWorkspace.name}
                        {isCrossWorkspace && ' (Switch)'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 flex-col gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                  {!n.readAt && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        notificationsApi.markAsRead(n.id).then(() => loadNotifications()).catch(() => null);
                      }}
                      className="rounded p-1 text-muted-foreground hover:bg-background hover:text-primary"
                      title="Mark as read"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => void handleArchive(e, n.id)}
                    className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                    title="Archive notification"
                  >
                    <Archive className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-border bg-background/50 p-2 text-center">
        <Link
          href="/notifications"
          onClick={onClose}
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
        >
          View all notifications
          <ExternalLink className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}
