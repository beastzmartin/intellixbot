import { apiClient, getAccessToken, API_CONFIG } from './client';

export type ActivityCategory =
  | 'ALL'
  | 'CREATED'
  | 'STATUS'
  | 'COMMENTS'
  | 'COMPLETED'
  | 'ASSIGNED'
  | 'PRIORITY'
  | 'AUTOMATIONS'
  | 'PROJECTS'
  | 'DEPARTMENTS'
  | 'CHECKLISTS'
  | 'APPROVALS'
  | 'PROOF'
  | 'ATTACHMENTS'
  | 'REMINDERS'
  | 'DUE_DATE'
  | 'TIME_TRACKING'
  | 'CLIENTS'
  | 'ARCHIVED'
  | 'SETTINGS';

export type ActivitySource = 'WEB' | 'MOBILE' | 'AUTOMATION' | 'API' | 'SYSTEM';

export type ActivityDatePreset = 'all' | 'today' | 'yesterday' | 'last7days' | 'last30days' | 'custom';

export interface ActivityActor {
  id: string;
  displayName: string;
  email?: string;
  phoneNumber?: string;
  avatarUrl?: string | null;
}

export interface ActivityFeedItem {
  id: string;
  workspaceId: string;
  actor: ActivityActor;
  activityType: string;
  category: ActivityCategory;
  title: string;
  description: string;
  entityType: 'task' | 'project' | 'department' | 'client' | 'approval' | 'automation' | 'setting' | 'comment';
  entityId: string;
  entityTitle?: string;
  projectId?: string;
  projectName?: string;
  taskId?: string;
  taskTitle?: string;
  taskKey?: string;
  departmentId?: string;
  departmentName?: string;
  clientId?: string;
  clientName?: string;
  fieldChanged?: string | null;
  previousValue?: string | null;
  newValue?: string | null;
  activitySource: ActivitySource;
  visibility: 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';
  attachments?: Array<{ name: string; url?: string; type?: string; size?: number }>;
  proof?: {
    type?: string;
    url?: string;
    notes?: string;
    status?: string;
  };
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface ActivityDetailResponse {
  activity: ActivityFeedItem;
  relatedActivities: ActivityFeedItem[];
  automationRun?: {
    automationId: string;
    automationName: string;
    trigger: string;
    status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
    executedAt: string;
    details?: string;
  } | null;
}

export interface ActivityQuery {
  search?: string;
  category?: string;
  quickTab?: string;
  actorId?: string;
  assignedUserId?: string;
  departmentId?: string;
  projectId?: string;
  taskId?: string;
  clientId?: string;
  priority?: string;
  source?: string;
  datePreset?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export interface ActivityFeedResponse {
  items: ActivityFeedItem[];
  total: number;
  hasMore: boolean;
  categoryCounts: Record<string, number>;
}

export const activityApi = {
  /**
   * Fetch workspace activity feed with filters, search, and dynamic counts
   */
  getActivityFeed: async (
    workspaceId: string,
    query: ActivityQuery = {}
  ): Promise<ActivityFeedResponse> => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') {
        params.append(key, String(val));
      }
    });

    const queryString = params.toString() ? `?${params.toString()}` : '';
    return apiClient<ActivityFeedResponse>(`/workspaces/${workspaceId}/activity${queryString}`);
  },

  /**
   * Fetch dynamic category count breakdown
   */
  getActivityCounts: async (
    workspaceId: string,
    query: ActivityQuery = {}
  ): Promise<Record<string, number>> => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') {
        params.append(key, String(val));
      }
    });

    const queryString = params.toString() ? `?${params.toString()}` : '';
    return apiClient<Record<string, number>>(`/workspaces/${workspaceId}/activity/counts${queryString}`);
  },

  /**
   * Get single activity detail drawer payload with context and diffs
   */
  getActivityDetails: async (
    workspaceId: string,
    activityId: string
  ): Promise<ActivityDetailResponse> => {
    return apiClient<ActivityDetailResponse>(`/workspaces/${workspaceId}/activity/${activityId}`);
  },

  /**
   * Export workspace activity history in CSV or JSON
   */
  exportActivity: async (
    workspaceId: string,
    query: ActivityQuery & { format?: 'csv' | 'json' } = {}
  ): Promise<{ blob: Blob; filename: string }> => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') {
        params.append(key, String(val));
      }
    });

    const url = `${API_CONFIG.baseUrl}/workspaces/${workspaceId}/activity/export?${params.toString()}`;
    const token = getAccessToken();

    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new Error(`Export failed with HTTP status ${response.status}`);
    }

    const disposition = response.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/);
    const filename = match ? match[1] : `activity-export-${Date.now()}.${query.format || 'csv'}`;
    const blob = await response.blob();

    return { blob, filename };
  },
};
