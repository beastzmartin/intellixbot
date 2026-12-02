'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Bell,
  CheckCheck,
  Check,
  Archive,
  Clock,
  Filter,
  UserCheck,
  AtSign,
  MessageSquare,
  Building2,
  Calendar,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { notificationsApi, AppNotification } from '@/lib/api/notifications.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeUser } from '@/lib/realtime/useRealtime';
import { Avatar } from '@/components/ui/Avatar';
import Link from 'next/link';

type TabKey = 'ALL' | 'UNREAD' | 'MENTIONS' | 'ASSIGNED' | 'REMINDERS' | 'ARCHIVED';

export default function NotificationsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [activeTab, setActiveTab] = useState<TabKey>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [snoozeMenuId, setSnoozeMenuId] = useState<string | null>(null);

  const fetchNotifications = useCallback(async () => {
    if (!activeWorkspaceId) {
      setNotifications([]);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      const query: Parameters<typeof notificationsApi.getNotifications>[0] = {
        limit: 50,
        isArchived: activeTab === 'ARCHIVED',
        workspaceId: activeWorkspaceId,
        ...(searchTerm.trim() ? { search: searchTerm.trim() } : {}),
      };

      if (activeTab === 'UNREAD') {
        query.isRead = false;
      } else if (activeTab === 'MENTIONS') {
        query.category = 'MENTION';
      } else if (activeTab === 'ASSIGNED') {
        query.category = 'TASK_ASSIGNED';
      } else if (activeTab === 'REMINDERS') {
        query.category = 'REMINDER';
      }

      const res = await notificationsApi.getNotifications(query);
      setNotifications(res.data || []);
    } catch {
      // Graceful error fallback
    } finally {
      setIsLoading(false);
    }
  }, [activeTab, activeWorkspaceId, workspaceEpoch, searchTerm]);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  // Realtime notification reception & multi-device read/archive sync
  useRealtimeUser(user?.id, {
    'notification.created': (event: { workspaceId?: string; data?: { notification?: AppNotification } }) => {
      const notif = event?.data?.notification;
      if (!notif) return;
      const targetWs = notif.workspaceId || event.workspaceId;
      if (activeWorkspaceId && targetWs && targetWs !== activeWorkspaceId) return;
      setNotifications((prev) => [notif, ...prev.filter((x) => x.id !== notif.id)]);
    },
    'notification.read': (event: { data?: { notificationId?: string; all?: boolean; readAt?: string } }) => {
      if (event?.data?.all) {
        const ts = new Date().toISOString();
        setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt || ts })));
      } else if (event?.data?.notificationId) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === event.data!.notificationId ? { ...n, readAt: event.data!.readAt || new Date().toISOString() } : n)),
        );
      }
    },
    'notification.updated': () => {
      void fetchNotifications();
    },
  });

  const handleMarkAsRead = async (id: string) => {
    try {
      await notificationsApi.markAsRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n))
      );
    } catch {
      // Ignore
    }
  };

  const handleMarkAsUnread = async (id: string) => {
    try {
      await notificationsApi.markAsUnread(id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: null } : n))
      );
    } catch {
      // Ignore
    }
  };

  const handleArchive = async (id: string) => {
    try {
      await notificationsApi.archiveNotification(id);
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    } catch {
      // Ignore
    }
  };

  const handleSnooze = async (id: string, hours: number) => {
    try {
      const until = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
      await notificationsApi.snoozeNotification(id, until);
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      setSnoozeMenuId(null);
    } catch {
      // Ignore
    }
  };

  const handleMarkAllAsRead = async () => {
    try {
      await notificationsApi.markAllAsRead(activeWorkspaceId || undefined);
      setNotifications((prev) =>
        prev.map((n) => ({ ...n, readAt: new Date().toISOString() }))
      );
    } catch {
      // Ignore
    }
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'TASK_ASSIGNED':
        return <UserCheck className="w-4 h-4 text-primary" />;
      case 'MENTION':
        return <AtSign className="w-4 h-4 text-warning" />;
      case 'COMMENT':
        return <MessageSquare className="w-4 h-4 text-info" />;
      case 'DEPARTMENT_UPDATE':
        return <Building2 className="w-4 h-4 text-emerald-500" />;
      default:
        return <Bell className="w-4 h-4 text-muted-foreground" />;
    }
  };

  const formatTime = (isoString: string) => {
    const diff = Math.floor((Date.now() - new Date(isoString).getTime()) / 1000);
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  };

  const tabs: Array<{ id: TabKey; label: string; icon: any }> = [
    { id: 'ALL', label: 'All', icon: Bell },
    { id: 'UNREAD', label: 'Unread', icon: CheckCheck },
    { id: 'MENTIONS', label: 'Mentions', icon: AtSign },
    { id: 'ASSIGNED', label: 'Assigned to Me', icon: UserCheck },
    { id: 'REMINDERS', label: 'Reminders', icon: Clock },
    { id: 'ARCHIVED', label: 'Archived', icon: Archive },
  ];

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center space-x-2.5">
            <Bell className="w-6 h-6 text-primary" />
            <span>Notifications Center</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Real-time updates, task assignments, mentions, and collaborative activity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search notifications..."
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={handleMarkAllAsRead}
            className="text-xs font-semibold"
          >
            <CheckCheck className="w-3.5 h-3.5 mr-1.5" />
            <span>Mark all read</span>
          </Button>
          <Link href="/settings?tab=notifications">
            <Button variant="ghost" size="sm" className="text-xs font-semibold text-muted-foreground">
              <SlidersHorizontal className="w-3.5 h-3.5 mr-1.5" />
              <span>Preferences</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* Tabs Filter Bar */}
      <div className="border-b border-border flex space-x-2 overflow-x-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`py-3 px-3 text-xs font-semibold border-b-2 flex items-center space-x-2 transition-colors cursor-pointer shrink-0 ${
                activeTab === tab.id
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* List Content */}
      <div className="bg-surface border border-border rounded-2xl shadow-xs overflow-hidden">
        {isLoading ? (
          <div className="py-16 text-center text-muted-foreground flex flex-col items-center">
            <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mb-3" />
            <p className="text-xs font-medium">Loading notifications...</p>
          </div>
        ) : notifications.length === 0 ? (
          <div className="py-20 text-center text-muted-foreground flex flex-col items-center">
            <div className="w-12 h-12 rounded-2xl bg-muted/60 flex items-center justify-center mb-3">
              <Bell className="w-6 h-6 text-muted-foreground/40" />
            </div>
            <h3 className="font-bold text-foreground text-sm">No notifications found</h3>
            <p className="text-xs text-muted-foreground max-w-xs mt-1">
              {activeTab === 'UNREAD'
                ? 'You have read all your notifications.'
                : 'Activity and mentions related to you will appear here.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {notifications.map((n) => {
              const isUnread = !n.readAt;
              return (
                <div
                  key={n.id}
                  className={`p-4 flex items-start justify-between gap-4 transition-colors hover:bg-surface-hover group ${
                    isUnread ? 'bg-primary/5' : ''
                  }`}
                >
                  <div className="flex items-start space-x-3.5 flex-1 min-w-0">
                    <div className="shrink-0 mt-0.5 relative">
                      {n.actor ? (
                        <Avatar name={n.actor.displayName || 'User'} size="md" />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center">
                          {getCategoryIcon(n.category)}
                        </div>
                      )}
                      {isUnread && (
                        <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-primary ring-2 ring-surface" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center space-x-2 mb-1">
                        <span className={`text-xs ${isUnread ? 'font-bold text-foreground' : 'font-semibold text-foreground/85'}`}>
                          {n.title}
                        </span>
                        <span className="text-[10px] text-muted-foreground">·</span>
                        <span className="text-[10px] text-muted-foreground">{formatTime(n.createdAt)}</span>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">{n.body}</p>

                      {/* Resource Context Link */}
                      {n.resourceType === 'report' && (
                        <div className="mt-2">
                          <Link
                            href={`/reports?report=${n.resourceId}`}
                            className="inline-flex items-center text-[11px] font-semibold text-primary hover:underline"
                          >
                            <span>Open report</span>
                            <span className="ml-1">→</span>
                          </Link>
                        </div>
                      )}
                      {n.resourceType === 'task' && (
                        <div className="mt-2">
                          <Link
                            href={`/my-tasks?taskId=${n.resourceId}`}
                            className="inline-flex items-center text-[11px] font-semibold text-primary hover:underline"
                          >
                            <span>Open Task</span>
                            <span className="ml-1">→</span>
                          </Link>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Actions Row */}
                  <div className="flex items-center space-x-1 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity">
                    {isUnread ? (
                      <button
                        onClick={() => handleMarkAsRead(n.id)}
                        title="Mark as read"
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-primary hover:bg-surface transition-colors"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        onClick={() => handleMarkAsUnread(n.id)}
                        title="Mark as unread"
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {/* Snooze button with dropdown */}
                    <div className="relative">
                      <button
                        onClick={() => setSnoozeMenuId(snoozeMenuId === n.id ? null : n.id)}
                        title="Snooze"
                        className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface transition-colors"
                      >
                        <Clock className="w-4 h-4" />
                      </button>
                      {snoozeMenuId === n.id && (
                        <div
                          className="absolute right-0 top-8 w-44 bg-surface border border-border rounded-xl shadow-xl py-1 z-30 text-xs animate-in fade-in"
                          onMouseLeave={() => setSnoozeMenuId(null)}
                        >
                          <div className="px-3 py-1 font-semibold text-muted-foreground text-[10px] uppercase">
                            Snooze for
                          </div>
                          <button
                            onClick={() => handleSnooze(n.id, 1)}
                            className="w-full text-left px-3 py-1.5 hover:bg-surface-hover text-foreground"
                          >
                            1 hour
                          </button>
                          <button
                            onClick={() => handleSnooze(n.id, 4)}
                            className="w-full text-left px-3 py-1.5 hover:bg-surface-hover text-foreground"
                          >
                            4 hours
                          </button>
                          <button
                            onClick={() => handleSnooze(n.id, 24)}
                            className="w-full text-left px-3 py-1.5 hover:bg-surface-hover text-foreground"
                          >
                            Until tomorrow
                          </button>
                          <button
                            onClick={() => handleSnooze(n.id, 168)}
                            className="w-full text-left px-3 py-1.5 hover:bg-surface-hover text-foreground"
                          >
                            Next week
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      onClick={() => handleArchive(n.id)}
                      title="Archive"
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-surface transition-colors"
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
