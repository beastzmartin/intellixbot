'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Archive, Bell, BellOff, Check, CheckCheck, Clock, RotateCcw, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Avatar } from '@/components/ui/Avatar';
import { notificationsApi, AppNotification } from '@/lib/api/notifications.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeUser } from '@/lib/realtime/useRealtime';
import { cn } from '@/lib/utils';
import {
  formatRelativeTime,
  groupNotifications,
  MODULE_FILTERS,
  MUTABLE_RESOURCE_TYPES,
  needsAcknowledgement,
  PRIORITY_FILTERS,
  resolveNotificationTargetPath,
} from '@/lib/notifications/inbox';
import { buildInboxQuery, InboxTab, INBOX_TABS } from '@/lib/notifications/inbox-query';

const SNOOZE_OPTIONS: Array<{ hours: number; label: string }> = [
  { hours: 1, label: '1 hour' },
  { hours: 4, label: '4 hours' },
  { hours: 24, label: 'Until tomorrow' },
  { hours: 168, label: 'Next week' },
];

export default function NotificationsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { activeWorkspaceId, workspaceEpoch, switchWorkspace } = useWorkspace();
  const [tab, setTab] = useState<InboxTab>('all');
  const [moduleFilter, setModuleFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [snoozeMenuId, setSnoozeMenuId] = useState<string | null>(null);

  const fetchNotifications = useCallback(async () => {
    if (!activeWorkspaceId) {
      setNotifications([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await notificationsApi.getNotifications(
        buildInboxQuery(tab, {
          workspaceId: activeWorkspaceId,
          module: moduleFilter,
          priority: priorityFilter,
          search: searchTerm,
        }),
      );
      setNotifications(res.data || []);
    } catch (err) {
      setNotifications([]);
      setLoadError(err instanceof Error && err.message ? err.message : 'Notifications could not be loaded.');
    } finally {
      setIsLoading(false);
    }
    // workspaceEpoch refetches after a permission change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, activeWorkspaceId, workspaceEpoch, moduleFilter, priorityFilter, searchTerm]);

  useEffect(() => {
    void fetchNotifications();
  }, [fetchNotifications]);

  useRealtimeUser(user?.id, {
    'notification.created': (event: { workspaceId?: string; data?: { notification?: AppNotification } }) => {
      const notif = event?.data?.notification;
      if (!notif) return;
      const targetWs = notif.workspaceId || event.workspaceId;
      if (activeWorkspaceId && targetWs && targetWs !== activeWorkspaceId) return;
      // Filtered views ask the server, which applies the same filters and access checks.
      if (tab !== 'all' || moduleFilter || priorityFilter || searchTerm.trim()) {
        void fetchNotifications();
        return;
      }
      setNotifications((prev) => [notif, ...prev.filter((x) => x.id !== notif.id)]);
    },
    'notification.read': (event: { data?: { notificationId?: string; all?: boolean; readAt?: string } }) => {
      const ts = event?.data?.readAt || new Date().toISOString();
      if (event?.data?.all) {
        setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt || ts })));
      } else if (event?.data?.notificationId) {
        setNotifications((prev) => prev.map((n) => (n.id === event.data!.notificationId ? { ...n, readAt: ts } : n)));
      }
    },
    'notification.updated': () => {
      void fetchNotifications();
    },
  });

  const groups = useMemo(() => groupNotifications(notifications), [notifications]);

  const run = async (action: () => Promise<unknown>, failure: string) => {
    try {
      await action();
      return true;
    } catch (err) {
      setActionMessage(err instanceof Error && err.message ? err.message : failure);
      return false;
    }
  };

  const setRead = async (ids: string[], read: boolean) => {
    const ok = await run(
      () => Promise.all(ids.map((id) => (read ? notificationsApi.markAsRead(id) : notificationsApi.markAsUnread(id)))),
      'Could not update the notification.',
    );
    if (!ok) return;
    const ts = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, readAt: read ? n.readAt || ts : null } : n)));
  };

  const removeFromList = (ids: string[]) => setNotifications((prev) => prev.filter((n) => !ids.includes(n.id)));

  const archive = async (ids: string[]) => {
    if (await run(() => Promise.all(ids.map((id) => notificationsApi.archiveNotification(id))), 'Could not archive.')) {
      removeFromList(ids);
    }
  };

  const snooze = async (ids: string[], hours: number) => {
    const until = new Date(Date.now() + hours * 3_600_000).toISOString();
    setSnoozeMenuId(null);
    if (await run(() => Promise.all(ids.map((id) => notificationsApi.snoozeNotification(id, until))), 'Could not snooze.')) {
      removeFromList(ids);
    }
  };

  const acknowledge = async (n: AppNotification) => {
    if (!(await run(() => notificationsApi.acknowledge(n.id), 'Could not acknowledge.'))) return;
    const ts = new Date().toISOString();
    setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, acknowledgedAt: ts, readAt: x.readAt || ts } : x)));
    if (tab === 'needs_ack') removeFromList([n.id]);
  };

  const mute = async (n: AppNotification) => {
    const ok = await run(
      () =>
        notificationsApi.muteResource({
          workspaceId: n.workspaceId,
          resourceType: n.resourceType.toUpperCase(),
          resourceId: n.resourceId,
        }),
      'Could not mute updates.',
    );
    if (ok) setActionMessage('Muted. You can unmute it in notification preferences.');
  };

  const markAllAsRead = async () => {
    if (!(await run(() => notificationsApi.markAllAsRead(activeWorkspaceId || undefined), 'Could not mark all as read.'))) return;
    const ts = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt || ts })));
  };

  /** Opens the item, switching workspace first when it belongs to another one (as the bell popover does). */
  const open = async (n: AppNotification) => {
    let deepLink = n.deepLink;
    let workspaceId = n.workspaceId;
    try {
      const opened = await notificationsApi.openNotification(n.id);
      if (opened?.deepLink) deepLink = opened.deepLink;
      if (opened?.workspaceId) workspaceId = opened.workspaceId;
    } catch (err) {
      setActionMessage(err instanceof Error && err.message ? err.message : 'You no longer have access to this item.');
      return;
    }
    if (!n.readAt) {
      notificationsApi.markAsRead(n.id).catch(() => null);
      const ts = new Date().toISOString();
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, readAt: ts } : x)));
    }
    const target = resolveNotificationTargetPath({ ...n, deepLink });
    if (workspaceId && workspaceId !== activeWorkspaceId) {
      await switchWorkspace(workspaceId, { redirectTo: target });
      return;
    }
    router.push(target);
  };

  const fieldClass =
    'rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary';

  return (
    <div className="max-w-4xl space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Notifications</h1>
          <p className="mt-1 text-xs text-muted-foreground">Assignments, mentions, approvals and HR updates for this workspace.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={markAllAsRead} className="text-xs">
            <CheckCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            Mark all read
          </Button>
          <Link
            href="/settings/notifications"
            className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
            Preferences
          </Link>
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-border" role="tablist" aria-label="Notification views">
        {INBOX_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'shrink-0 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors',
              tab === t.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search"
          aria-label="Search notifications"
          className={cn(fieldClass, 'w-48')}
        />
        <select aria-label="Module" value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)} className={fieldClass}>
          {MODULE_FILTERS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        <select aria-label="Priority" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className={fieldClass}>
          {PRIORITY_FILTERS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {actionMessage && (
        <div role="status" className="flex items-center justify-between rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
          <span>{actionMessage}</span>
          <button type="button" onClick={() => setActionMessage(null)} className="text-muted-foreground hover:text-foreground">
            Dismiss
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-border bg-surface">
        {isLoading ? (
          <p className="py-14 text-center text-xs text-muted-foreground">Loading notifications…</p>
        ) : loadError ? (
          <div role="alert" className="py-12 text-center">
            <p className="text-sm font-medium text-destructive">Notifications could not be loaded</p>
            <p className="mt-1 text-xs text-muted-foreground">{loadError}</p>
            <Button variant="outline" size="sm" className="mt-3 text-xs" onClick={() => void fetchNotifications()}>
              Try again
            </Button>
          </div>
        ) : groups.length === 0 ? (
          <div className="py-16 text-center">
            <Bell className="mx-auto mb-2 h-5 w-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            <p className="text-sm font-medium text-foreground">Nothing here</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tab === 'unread'
                ? 'You have read everything.'
                : tab === 'needs_ack'
                  ? 'Nothing is waiting for your acknowledgement.'
                  : 'New activity for you will show up here.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {groups.map((g) => {
              const n = g.latest;
              const ids = g.items.map((x) => x.id);
              const unread = g.unreadCount > 0;
              const ack = needsAcknowledgement(n);
              const mutable = MUTABLE_RESOURCE_TYPES.has((n.resourceType || '').toUpperCase()) && Boolean(n.resourceId);
              const important = n.priority === 'URGENT' || n.priority === 'HIGH';
              return (
                <li key={g.key} className={cn('flex items-start gap-3 px-4 py-3.5 hover:bg-muted/40', unread && 'bg-muted/30')}>
                  <div className="relative mt-0.5 shrink-0">
                    {n.actor ? (
                      <Avatar name={n.actor.displayName || 'User'} size="md" />
                    ) : (
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                        <Bell className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden />
                      </span>
                    )}
                    {unread && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-primary" aria-label="Unread" />}
                  </div>

                  <button type="button" onClick={() => void open(n)} className="min-w-0 flex-1 text-left">
                    <span className="flex items-baseline gap-2">
                      <span className={cn('truncate text-sm text-foreground', unread && 'font-semibold')}>{n.title}</span>
                      {g.items.length > 1 && <span className="shrink-0 text-[11px] text-muted-foreground">{g.items.length} updates</span>}
                      <span className="ml-auto shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {formatRelativeTime(n.createdAt)}
                      </span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{n.body}</span>
                    {(important || ack) && (
                      <span className="mt-1.5 flex gap-1.5">
                        {important && (
                          <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                            {n.priority === 'URGENT' ? 'Urgent' : 'High'}
                          </span>
                        )}
                        {ack && (
                          <span className="rounded border border-primary/40 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                            Acknowledgement needed
                          </span>
                        )}
                      </span>
                    )}
                  </button>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {ack && (
                      <Button variant="outline" size="sm" className="mr-1 h-7 px-2 text-[11px]" onClick={() => void acknowledge(n)}>
                        <ShieldCheck className="mr-1 h-3.5 w-3.5" aria-hidden />
                        Acknowledge
                      </Button>
                    )}
                    <IconButton label={unread ? 'Mark as read' : 'Mark as unread'} onClick={() => void setRead(ids, unread)}>
                      {unread ? <Check className="h-4 w-4" /> : <RotateCcw className="h-3.5 w-3.5" />}
                    </IconButton>
                    {mutable && (
                      <IconButton label="Mute updates" onClick={() => void mute(n)}>
                        <BellOff className="h-4 w-4" />
                      </IconButton>
                    )}
                    {tab !== 'archived' && (
                      <div className="relative">
                        <IconButton label="Snooze" onClick={() => setSnoozeMenuId(snoozeMenuId === g.key ? null : g.key)}>
                          <Clock className="h-4 w-4" />
                        </IconButton>
                        {snoozeMenuId === g.key && (
                          <div
                            className="absolute right-0 top-8 z-30 w-40 rounded-md border border-border bg-surface py-1 text-xs shadow-md"
                            onMouseLeave={() => setSnoozeMenuId(null)}
                          >
                            {SNOOZE_OPTIONS.map((o) => (
                              <button
                                key={o.hours}
                                type="button"
                                onClick={() => void snooze(ids, o.hours)}
                                className="block w-full px-3 py-1.5 text-left text-foreground hover:bg-muted"
                              >
                                {o.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {tab !== 'archived' && (
                      <IconButton label="Archive" onClick={() => void archive(ids)}>
                        <Archive className="h-4 w-4" />
                      </IconButton>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      {children}
    </button>
  );
}
