import { apiClient } from './client';

export interface AppNotification {
  id: string;
  recipientUserId: string;
  workspaceId: string;
  eventId?: string | null;
  actorId?: string | null;
  type: string;
  category: 'TASK_ASSIGNED' | 'MENTION' | 'COMMENT' | 'STATUS_CHANGE' | 'REMINDER' | 'DEPARTMENT_UPDATE' | 'GENERAL';
  resourceType: string;
  resourceId: string;
  title: string;
  body: string;
  metadata?: Record<string, any> | null;
  deduplicationKey?: string | null;
  readAt?: string | null;
  archivedAt?: string | null;
  snoozedUntil?: string | null;
  createdAt: string;
  updatedAt: string;
  actor?: {
    id: string;
    displayName?: string | null;
    avatarUrl?: string | null;
  } | null;
}

export interface NotificationQuery {
  category?: string;
  isRead?: boolean;
  isArchived?: boolean;
  workspaceId?: string;
  limit?: number;
  offset?: number;
}

export interface NotificationPreferenceItem {
  id?: string;
  workspaceId?: string | null;
  category: string;
  channel: 'IN_APP' | 'WEB_PUSH' | 'EMAIL' | 'WHATSAPP';
  enabled: boolean;
}

export interface QuietHours {
  id?: string;
  userId?: string;
  enabled: boolean;
  startTime: string; // 'HH:mm' e.g. '22:00'
  endTime: string; // 'HH:mm' e.g. '08:00'
  daysOfWeek: number[]; // [0, 1, 2, 3, 4, 5, 6]
  timezone: string;
  dndUntil?: string | null;
}

export const notificationsApi = {
  getNotifications: (query: NotificationQuery = {}) => {
    const params = new URLSearchParams();
    if (query.category) params.set('category', query.category);
    if (query.isRead !== undefined) params.set('isRead', String(query.isRead));
    if (query.isArchived !== undefined) params.set('isArchived', String(query.isArchived));
    if (query.workspaceId) params.set('workspaceId', query.workspaceId);
    if (query.limit) params.set('limit', String(query.limit));
    if (query.offset) params.set('offset', String(query.offset));

    const qs = params.toString();
    return apiClient<{ data: AppNotification[]; total: number; hasMore: boolean }>(
      `/notifications${qs ? `?${qs}` : ''}`
    );
  },

  getUnreadCount: (workspaceId?: string) => {
    const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    return apiClient<{ unreadCount: number; workspaceId?: string }>(`/notifications/unread-count${qs}`);
  },

  getUnreadByWorkspace: () => {
    return apiClient<{ byWorkspace: Record<string, number>; total: number }>(
      '/notifications/unread-by-workspace'
    );
  },

  markAsRead: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/read`, {
      method: 'POST',
    });
  },

  markAsUnread: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/unread`, {
      method: 'POST',
    });
  },

  markAllAsRead: (workspaceId?: string) => {
    const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    return apiClient<{ count: number }>(`/notifications/read-all${query}`, {
      method: 'POST',
    });
  },

  archiveNotification: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/archive`, {
      method: 'POST',
    });
  },

  restoreNotification: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/restore`, {
      method: 'POST',
    });
  },

  snoozeNotification: (id: string, until: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ snoozedUntil: until }),
    });
  },

  cancelSnooze: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/snooze`, {
      method: 'DELETE',
    });
  },

  getPreferences: (workspaceId?: string) => {
    const query = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    return apiClient<{ preferences: NotificationPreferenceItem[] }>(`/notifications/preferences${query}`);
  },

  updatePreferences: (preferences: Array<{ category: string; channel: string; enabled: boolean }>, workspaceId?: string) => {
    return apiClient<{ preferences: NotificationPreferenceItem[] }>('/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ preferences, workspaceId }),
    });
  },

  getQuietHours: () => {
    return apiClient<QuietHours>('/notifications/quiet-hours');
  },

  updateQuietHours: (data: Partial<QuietHours>) => {
    return apiClient<QuietHours>('/notifications/quiet-hours', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
};
