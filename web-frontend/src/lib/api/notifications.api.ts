import { apiClient } from './client';

export type NotificationChannelType = 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'WEB_PUSH' | 'MOBILE_PUSH';
export type NotificationPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type DeliveryRoutingMode = 'ALL_SELECTED' | 'PRIMARY_ONLY' | 'PRIMARY_WITH_FAILOVER';

export interface AppNotification {
  id: string;
  recipientUserId: string;
  workspaceId: string;
  actorId?: string | null;
  type: string;
  eventKey?: string | null;
  category: string;
  resourceType: string;
  resourceId: string;
  title: string;
  body: string;
  deepLink?: string | null;
  priority?: NotificationPriority;
  isMandatory?: boolean;
  requiresAck?: boolean;
  acknowledgedAt?: string | null;
  sourceModule?: string | null;
  metadata?: string | null;
  readAt?: string | null;
  archivedAt?: string | null;
  snoozedUntil?: string | null;
  createdAt: string;
  updatedAt: string;
  actor?: {
    id: string;
    displayName?: string | null;
    avatarUrl?: string | null;
    phoneNumber?: string | null;
  } | null;
}

export type NotificationView = 'all' | 'unread' | 'mentions' | 'important' | 'needs_ack';

export interface NotificationMute {
  id: string;
  workspaceId: string;
  resourceType: string;
  resourceId: string;
  mutedUntil: string | null;
  createdAt: string;
  /** Item name, or null when the person can no longer open it. */
  label?: string | null;
}

export interface AudienceSpec {
  teamIds?: string[];
  departmentIds?: string[];
  includeSubDepartments?: boolean;
  permissionKeys?: string[];
  clientIds?: string[];
  exclude?: {
    userIds?: string[];
    roleKeys?: string[];
    recipientTypes?: string[];
    departmentIds?: string[];
    teamIds?: string[];
    externalUsers?: boolean;
  };
}

export interface AudiencePreview {
  estimatedRecipients: number;
  truncated: boolean;
  channelCounts: Record<string, number>;
  unavailableChannels: Array<{ channel: string; reason: string }>;
  warnings: string[];
  recipients: Array<{ userId: string; displayName: string; sourceTypes: string[]; channels: Record<string, boolean> }>;
  excluded: Array<{ userId: string; displayName: string; sourceTypes: string[]; reason: string; reasonLabel: string }>;
  excludedCount: number;
  listLimit: number;
  resolvedAt: string;
}

export interface AudienceOptions {
  recipientTypes: Array<{ key: string; label: string; description: string }>;
  selectorRecipientTypes: string[];
  departments: Array<{ id: string; name: string; parentDepartmentId: string | null }>;
  teams: Array<{ id: string; name: string }>;
  roles: Array<{ key: string; name: string }>;
  clients: Array<{ id: string; name: string }>;
}

export interface NotificationQuery {
  view?: NotificationView;
  module?: string;
  resourceType?: string;
  category?: string;
  priority?: string;
  search?: string;
  isRead?: boolean;
  unreadOnly?: boolean;
  includeArchived?: boolean;
  isArchived?: boolean;
  workspaceId?: string;
  limit?: number;
  offset?: number;
}

export interface NotificationPreferenceItem {
  id: string;
  workspaceId?: string | null;
  eventKey?: string;
  category: string;
  channel: NotificationChannelType;
  enabled: boolean;
  deliveryFrequency?: string;
  soundEnabled?: boolean;
}

export interface QuietHours {
  id?: string;
  enabled: boolean;
  startTime: string;
  endTime: string;
  daysOfWeek: string | number[];
  timezone: string;
  dndUntil?: string | null;
  weekendPreference?: string;
  weekendDays?: string;
  holidayCalendarEnabled?: boolean;
  allowedUrgentCategories?: string[];
  allowedUrgentCategoriesList?: string[];
  digestEnabled?: boolean;
  digestFrequency?: 'DAILY' | 'WEEKLY';
  digestTime?: string;
  digestWeekday?: number;
  soundEnabled?: boolean;
}

export const notificationsApi = {
  getNotifications: (query: NotificationQuery = {}) => {
    const params = new URLSearchParams();
    if (query.view && query.view !== 'all') params.set('view', query.view);
    if (query.module) params.set('module', query.module);
    if (query.resourceType) params.set('resourceType', query.resourceType);
    if (query.category) params.set('category', query.category);
    if (query.priority) params.set('priority', query.priority);
    if (query.search) params.set('search', query.search);
    if (query.isRead !== undefined) params.set('isRead', String(query.isRead));
    if (query.unreadOnly) params.set('unreadOnly', 'true');
    if (query.includeArchived || query.isArchived) params.set('includeArchived', 'true');
    if (query.isArchived !== undefined) params.set('isArchived', String(query.isArchived));
    if (query.workspaceId) params.set('workspaceId', query.workspaceId);
    if (query.limit) params.set('limit', String(query.limit));
    if (query.offset) params.set('offset', String(query.offset));
    const qs = params.toString();
    return apiClient<{ data: AppNotification[]; meta: { total: number; limit: number; offset: number } }>(
      `/notifications${qs ? `?${qs}` : ''}`,
    );
  },

  getUnreadCount: (workspaceId?: string) => {
    const query = workspaceId ? `?workspaceId=${workspaceId}` : '';
    return apiClient<{ unreadCount: number }>(`/notifications/unread-count${query}`);
  },

  getUnreadByWorkspace: () => {
    return apiClient<{ total: number; byWorkspace: Record<string, number> }>(
      '/notifications/unread-by-workspace',
    );
  },

  markAsRead: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/read`, { method: 'POST' });
  },

  markAsUnread: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/unread`, { method: 'POST' });
  },

  markAllAsRead: (workspaceId?: string) => {
    return apiClient<{ count: number }>('/notifications/read-all', {
      method: 'POST',
      body: JSON.stringify(workspaceId ? { workspaceId } : {}),
    });
  },

  archiveNotification: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/archive`, { method: 'POST' });
  },

  restoreNotification: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/restore`, { method: 'POST' });
  },

  snoozeNotification: (id: string, until: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ snoozedUntil: until }),
    });
  },

  cancelSnooze: (id: string) => {
    return apiClient<AppNotification>(`/notifications/${id}/snooze`, { method: 'DELETE' });
  },

  acknowledge: (id: string) =>
    apiClient<AppNotification>(`/notifications/${id}/acknowledge`, { method: 'POST' }),

  openNotification: (id: string) =>
    apiClient<{ authorized?: boolean; deepLink?: string | null; resourceType?: string | null; resourceId?: string | null; workspaceId?: string | null }>(
      `/notifications/${encodeURIComponent(id)}/open`,
      { method: 'POST' },
    ),

  listMutes: (workspaceId?: string) =>
    apiClient<NotificationMute[]>(`/notifications/mutes${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ''}`),

  muteResource: (payload: { workspaceId: string; resourceType: string; resourceId: string; mutedUntil?: string }) =>
    apiClient<NotificationMute>('/notifications/mutes', { method: 'POST', body: JSON.stringify(payload) }),

  unmuteResource: (muteId: string) =>
    apiClient<{ removed: boolean }>(`/notifications/mutes/${muteId}`, { method: 'DELETE' }),

  confirmPushReceipt: (deliveryId: string) =>
    apiClient<{ confirmed: boolean; status: string }>('/notifications/push/receipts', {
      method: 'POST',
      body: JSON.stringify({ deliveryId }),
    }),

  getPreferences: (workspaceId?: string) => {
    const query = workspaceId ? `?workspaceId=${workspaceId}` : '';
    return apiClient<{
      workspaceId?: string | null;
      quietHours?: QuietHours;
      consents?: any[];
      preferences: any[];
      rawPreferences?: NotificationPreferenceItem[];
    }>(`/notifications/preferences${query}`);
  },

  updatePreferences: (
    preferences: Array<{
      workspaceId?: string | null;
      category: string;
      eventKey?: string;
      channel: string;
      enabled: boolean;
      deliveryFrequency?: string;
      soundEnabled?: boolean;
    }>,
    workspaceId?: string,
  ) => {
    return apiClient<any>('/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ preferences, workspaceId }),
    });
  },

  getQuietHours: () => apiClient<QuietHours>('/notifications/quiet-hours'),

  updateQuietHours: (data: Partial<QuietHours>) => {
    const payload: any = { ...data };
    if (Array.isArray(payload.daysOfWeek)) {
      payload.daysOfWeek = payload.daysOfWeek.map((d: number) => (d === 0 ? 7 : d)).join(',');
    }
    return apiClient<QuietHours>('/notifications/quiet-hours', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getConsents: (workspaceId?: string) =>
    apiClient<any[]>(`/notifications/consents${workspaceId ? `?workspaceId=${workspaceId}` : ''}`),

  updateConsent: (payload: {
    workspaceId?: string | null;
    channel: 'WHATSAPP' | 'EMAIL' | 'WEB_PUSH' | 'MOBILE_PUSH';
    category?: string;
    status: 'OPTED_IN' | 'OPTED_OUT';
  }) =>
    apiClient<any>('/notifications/consents', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getPushAvailability: () =>
    apiClient<{ webPushEnabled: boolean; vapidPublicKey: string | null; mobilePushEnabled: boolean }>(
      '/notifications/push-status',
    ),

  listDevices: () => apiClient<any[]>('/notifications/devices'),

  registerDevice: (payload: {
    platform: 'WEB' | 'ANDROID' | 'IOS';
    providerType?: 'WEB_PUSH' | 'FCM' | 'APNS';
    token: string;
    endpoint?: string;
    p256dh?: string;
    authSecret?: string;
    deviceName?: string;
    installationId?: string;
    environment?: 'development' | 'staging' | 'production';
  }) =>
    apiClient<any>('/notifications/devices', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeDevice: (id: string) =>
    apiClient<{ removed: boolean }>(`/notifications/devices/${id}`, { method: 'DELETE' }),
  listPushSubscriptions: () =>
    apiClient<Array<{ id: string; userId: string; endpoint: string; platform: string; createdAt?: string; updatedAt?: string }>>(
      '/push/subscriptions',
    ),
  registerPushSubscription: (payload: {
    endpoint: string;
    auth: string;
    p256dh: string;
    platform?: 'WEB' | 'ANDROID' | 'IOS';
  }) =>
    apiClient<{ id: string; userId: string; endpoint: string; platform: string }>(
      '/push/subscriptions',
      {
        method: 'POST',
        body: JSON.stringify({ platform: 'WEB', ...payload }),
      },
    ),
  deletePushSubscription: (id: string) =>
    apiClient<{ success?: boolean; deleted?: boolean }>(`/push/subscriptions/${id}`, {
      method: 'DELETE',
    }),
};

// =========================================================================
// Level 2: Workspace Notifications Studio API (/workspaces/:ws/notifications/*)
// =========================================================================
export const workspaceNotificationsApi = {
  getSettings: (workspaceId: string) =>
    apiClient<{ settings: any; channels: any[]; eventMatrix: any[] }>(
      `/workspaces/${workspaceId}/notifications/settings`,
    ),

  updateSettings: (workspaceId: string, body: Record<string, any>) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/settings`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  updateEventMatrix: (workspaceId: string, updates: any[]) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/events`, {
      method: 'PUT',
      body: JSON.stringify({ updates }),
    }),

  resetEventsToDefaults: (workspaceId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/events/reset-defaults`, { method: 'POST' }),

  enableAllEligible: (workspaceId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/events/enable-all-eligible`, { method: 'POST' }),

  disableAllOptional: (workspaceId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/events/disable-all-optional`, { method: 'POST' }),

  getAudienceOptions: (workspaceId: string) =>
    apiClient<AudienceOptions>(`/workspaces/${workspaceId}/notifications/audience/options`),

  previewAudience: (
    workspaceId: string,
    body: {
      eventKey?: string;
      recipientTypes: string[];
      specificUserIds?: string[];
      specificRoleKeys?: string[];
      audience?: AudienceSpec;
      channels?: string[];
    },
  ) =>
    apiClient<AudiencePreview>(`/workspaces/${workspaceId}/notifications/audience/preview`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  previewEffective: (workspaceId: string, eventKey: string, targetUserId?: string) => {
    const qs = new URLSearchParams({ eventKey, ...(targetUserId ? { targetUserId } : {}) });
    return apiClient<any>(`/workspaces/${workspaceId}/notifications/preview-effective?${qs.toString()}`);
  },

  getRecipientsCatalog: (workspaceId: string) =>
    apiClient<{ recipientTypes: Array<{ key: string; label: string; description: string }> }>(
      `/workspaces/${workspaceId}/notifications/recipients-catalog`,
    ),

  listRules: (workspaceId: string, params?: { eventKey?: string; status?: string }) => {
    const qs = new URLSearchParams(params as any).toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/notifications/rules${qs ? `?${qs}` : ''}`);
  },

  createRule: (workspaceId: string, body: any) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/rules`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateRule: (workspaceId: string, ruleId: string, body: any) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/rules/${ruleId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  duplicateRule: (workspaceId: string, ruleId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/rules/${ruleId}/duplicate`, { method: 'POST' }),

  toggleRuleStatus: (workspaceId: string, ruleId: string, status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED') =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/rules/${ruleId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  reorderRules: (workspaceId: string, orderedRuleIds: string[]) =>
    apiClient<any[]>(`/workspaces/${workspaceId}/notifications/rules/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ orderedRuleIds }),
    }),

  testRule: (workspaceId: string, body: any) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/rules/test`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  deleteRule: (workspaceId: string, ruleId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/rules/${ruleId}`, { method: 'DELETE' }),

  listEscalations: (workspaceId: string) =>
    apiClient<{ policies: any[]; activeStates: any[] }>(
      `/workspaces/${workspaceId}/notifications/escalations`,
    ),

  createEscalation: (workspaceId: string, body: any) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/escalations`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateEscalation: (workspaceId: string, id: string, body: any) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/escalations/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  deleteEscalation: (workspaceId: string, id: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/escalations/${id}`, { method: 'DELETE' }),

  listTemplates: (workspaceId: string, params?: { eventKey?: string; channel?: string }) => {
    const qs = new URLSearchParams(params as any).toString();
    return apiClient<any[]>(`/workspaces/${workspaceId}/notifications/templates${qs ? `?${qs}` : ''}`);
  },

  upsertTemplate: (workspaceId: string, body: any) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/templates`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  previewTemplate: (workspaceId: string, body: any) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/templates/preview`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  resetTemplate: (workspaceId: string, templateId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/templates/${templateId}`, { method: 'DELETE' }),

  listDeliveries: (workspaceId: string, query: Record<string, any> = {}) => {
    const qs = new URLSearchParams(
      Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return apiClient<{ total: number; page: number; pageSize: number; items: any[] }>(
      `/workspaces/${workspaceId}/notifications/deliveries${qs ? `?${qs}` : ''}`,
    );
  },

  retryDelivery: (workspaceId: string, deliveryId: string, reason?: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/deliveries/${deliveryId}/retry`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  getUsage: (workspaceId: string) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/usage`),

  listAuditLogs: (workspaceId: string, page = 1) =>
    apiClient<any>(`/workspaces/${workspaceId}/notifications/audit-logs?page=${page}`),
};

// =========================================================================
// Level 1: Platform Super Admin Notification Management API (/platform/notifications/*)
// =========================================================================
export const platformNotificationsApi = {
  getOverview: (params: Record<string, any> = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return apiClient<any>(`/platform/notifications/overview${qs ? `?${qs}` : ''}`);
  },

  listChannels: () => apiClient<any[]>('/platform/notifications/channels'),

  updateChannel: (channel: string, body: Record<string, any>) =>
    apiClient<any>(`/platform/notifications/channels/${channel}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  toggleKillSwitch: (channel: string, disabled: boolean, reason?: string) =>
    apiClient<any>(`/platform/notifications/channels/${channel}/kill-switch`, {
      method: 'POST',
      body: JSON.stringify({ disabled, reason }),
    }),

  listProviders: (channel?: string) =>
    apiClient<any[]>(`/platform/notifications/providers${channel ? `?channel=${channel}` : ''}`),

  createSmtpProvider: (body: any) =>
    apiClient<any>('/platform/notifications/providers/smtp', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateProvider: (id: string, body: any) =>
    apiClient<any>(`/platform/notifications/providers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  toggleProvider: (id: string, enabled: boolean, reason?: string) =>
    apiClient<any>(`/platform/notifications/providers/${id}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled, reason }),
    }),

  setProviderRole: (id: string, role: 'PRIMARY' | 'FALLBACK') =>
    apiClient<any>(`/platform/notifications/providers/${id}/role`, {
      method: 'POST',
      body: JSON.stringify({ role }),
    }),

  deleteProvider: (id: string) =>
    apiClient<any>(`/platform/notifications/providers/${id}`, { method: 'DELETE' }),

  testProviderConnection: (id: string) =>
    apiClient<any>(`/platform/notifications/providers/${id}/test`, { method: 'POST' }),

  sendTestPush: (id: string) =>
    apiClient<{
      ok: boolean;
      message: string;
      results: Array<{ deviceId: string; platform: string; deviceName: string | null; ok: boolean; status: string; message?: string }>;
    }>(`/platform/notifications/providers/${id}/test-push`, { method: 'POST' }),

  verifySmtpSender: (id: string) =>
    apiClient<any>(`/platform/notifications/providers/${id}/verify-sender`, { method: 'POST' }),

  sendTestEmail: (id: string, toEmail: string) =>
    apiClient<any>(`/platform/notifications/providers/${id}/test-email`, {
      method: 'POST',
      body: JSON.stringify({ toEmail }),
    }),

  syncWhatsAppTemplates: () =>
    apiClient<any>('/platform/notifications/whatsapp/sync-templates', { method: 'POST' }),

  sendTestWhatsAppTemplate: (body: {
    toPhone: string;
    templateName: string;
    languageCode?: string;
    bodyParams?: string[];
  }) =>
    apiClient<any>('/platform/notifications/whatsapp/test-template', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  generateVapidKeys: () =>
    apiClient<any>('/platform/notifications/push/vapid/generate', { method: 'POST' }),

  listEvents: (params?: { module?: string; search?: string }) => {
    const qs = new URLSearchParams(params as any).toString();
    return apiClient<any[]>(`/platform/notifications/events${qs ? `?${qs}` : ''}`);
  },

  updateEvent: (eventKey: string, body: Record<string, any>) =>
    apiClient<any>(`/platform/notifications/events/${encodeURIComponent(eventKey)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  listTemplates: (params?: { scopeKey?: string; eventKey?: string; channel?: string }) => {
    const qs = new URLSearchParams(
      Object.entries(params || {})
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return apiClient<any[]>(`/platform/notifications/templates${qs ? `?${qs}` : ''}`);
  },

  getTemplateDetail: (id: string) =>
    apiClient<any>(`/platform/notifications/templates/${id}`),

  upsertTemplate: (body: any) =>
    apiClient<any>('/platform/notifications/templates', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  previewTemplate: (body: any) =>
    apiClient<any>('/platform/notifications/templates/preview', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listWorkspacePolicies: (params?: { search?: string; page?: number; pageSize?: number }) => {
    const qs = new URLSearchParams(
      Object.entries(params || {})
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return apiClient<any>(`/platform/notifications/workspace-policies${qs ? `?${qs}` : ''}`);
  },

  updateWorkspacePolicy: (workspaceId: string, body: any) =>
    apiClient<any>(`/platform/notifications/workspace-policies/${workspaceId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  getUsage: (params?: { workspaceId?: string; periodKey?: string }) => {
    const qs = new URLSearchParams(params as any).toString();
    return apiClient<any>(`/platform/notifications/usage${qs ? `?${qs}` : ''}`);
  },

  listQueue: (params?: { workspaceId?: string; channel?: string; page?: number }) => {
    const qs = new URLSearchParams(
      Object.entries(params || {})
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return apiClient<any>(`/platform/notifications/queue${qs ? `?${qs}` : ''}`);
  },

  processQueueNow: () =>
    apiClient<any>('/platform/notifications/queue/process-now', { method: 'POST' }),

  listDeliveries: (params: Record<string, any> = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return apiClient<any>(`/platform/notifications/deliveries${qs ? `?${qs}` : ''}`);
  },

  retryDelivery: (id: string, reason?: string) =>
    apiClient<any>(`/platform/notifications/deliveries/${id}/retry`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  bulkRetryFailed: (body: { workspaceId?: string; channel?: string; limit?: number }) =>
    apiClient<any>('/platform/notifications/deliveries/bulk-retry', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  cancelDelivery: (id: string, reason?: string) =>
    apiClient<any>(`/platform/notifications/deliveries/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  getSystemSettings: () => apiClient<any>('/platform/notifications/system-settings'),

  updateSystemSettings: (body: Record<string, any>) =>
    apiClient<any>('/platform/notifications/system-settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  purgeRetention: () =>
    apiClient<any>('/platform/notifications/retention/purge', { method: 'POST' }),

  listWebhooks: (params?: { channel?: string; processingStatus?: string; page?: number }) => {
    const qs = new URLSearchParams(
      Object.entries(params || {})
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return apiClient<any>(`/platform/notifications/webhooks${qs ? `?${qs}` : ''}`);
  },

  listAuditLogs: (params?: { workspaceId?: string; action?: string; page?: number }) => {
    const qs = new URLSearchParams(
      Object.entries(params || {})
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return apiClient<any>(`/platform/notifications/audit-logs${qs ? `?${qs}` : ''}`);
  },
};
