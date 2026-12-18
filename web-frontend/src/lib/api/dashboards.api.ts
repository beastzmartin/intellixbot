import { apiClient } from './client';
import type { DashboardDefinition, DashboardPerspectiveKey } from './workspaces.api';

export type LayoutPerspectiveKey = DashboardPerspectiveKey | 'ATTENDANCE_COMMAND_CENTER';

export type CustomWidgetType =
  | 'KPI_CARD'
  | 'TASK_LIST'
  | 'BAR_CHART'
  | 'LINE_CHART'
  | 'DONUT_CHART'
  | 'WORKLOAD_SUMMARY'
  | 'APPROVAL_QUEUE'
  | 'RECENT_ACTIVITY';

export interface DashboardWidget {
  id: string;
  dashboardId: string;
  widgetType: CustomWidgetType;
  title: string;
  metricId?: string | null;
  queryConfig?: Record<string, any> | null;
  displayConfig?: Record<string, any> | null;
  layoutConfig?: { colSpan?: 4 | 6 | 8 | 12; w?: number; h?: number } | null;
  sortOrder?: number;
  data?: any;
}

export interface Dashboard {
  id: string;
  workspaceId: string;
  ownerId: string;
  owner?: { id: string; displayName: string; avatarUrl?: string | null };
  name: string;
  description?: string | null;
  scopeType?: 'PERSONAL' | 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT';
  scopeId?: string | null;
  isDefault: boolean;
  visibility: 'PRIVATE' | 'WORKSPACE';
  widgets: DashboardWidget[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateDashboardDto {
  name: string;
  description?: string;
  scopeType?: 'PERSONAL' | 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT';
  scopeId?: string | null;
  visibility?: 'PRIVATE' | 'WORKSPACE';
  isDefault?: boolean;
}

export type UpdateDashboardDto = Partial<CreateDashboardDto>;

export interface CreateWidgetDto {
  widgetType: CustomWidgetType;
  title: string;
  metricId?: string;
  queryConfig?: Record<string, any>;
  displayConfig?: Record<string, any>;
  layoutConfig?: Record<string, any>;
  sortOrder?: number;
}

export interface DashboardQueryResponse {
  dashboardId: string;
  refreshedAt: string;
  widgetData: Record<string, any>;
}

export type DashboardDateRangePreset =
  | 'TODAY'
  | 'YESTERDAY'
  | 'THIS_WEEK'
  | 'LAST_WEEK'
  | 'THIS_MONTH'
  | 'LAST_MONTH'
  | 'THIS_QUARTER'
  | 'LAST_QUARTER'
  | 'THIS_YEAR'
  | 'LAST_YEAR'
  | 'ALL'
  | 'CUSTOM';

export interface DashboardOverviewQuery {
  perspective?: DashboardPerspectiveKey;
  period?: DashboardDateRangePreset;
  startDate?: string;
  endDate?: string;
  departmentId?: string;
  projectId?: string;
  employeeId?: string;
  clientId?: string;
  status?: string;
  priority?: string;
  approvalStatus?: string;
  tag?: string;
  search?: string;
  fresh?: boolean;
}

export interface WidgetConfigFieldSchema {
  key: string;
  label: string;
  type: 'select' | 'number' | 'boolean' | 'text';
  defaultValue: any;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
}

export type WidgetSizePreset = 'COMPACT' | 'STANDARD' | 'WIDE' | 'LARGE' | 'FULL';
export type WidgetColSpan = 4 | 6 | 8 | 12;

export interface WidgetRegistryDescriptor {
  id: string;
  name: string;
  title: string;
  description: string;
  category: 'PERSONAL' | 'TEAM' | 'PROJECT' | 'BUSINESS' | 'HR' | 'CLIENT' | 'GENERAL';
  componentKey: string;
  supportedFilters: string[];
  defaultSize: WidgetSizePreset;
  sizePresets: WidgetSizePreset[];
  defaultColSpan: WidgetColSpan;
  minColSpan: WidgetColSpan;
  maxColSpan: WidgetColSpan;
  allowMultiple: boolean;
  configSchema: {
    version: number;
    fields: WidgetConfigFieldSchema[];
  };
  mobileBehavior: 'STACK' | 'COLLAPSIBLE' | 'HORIZONTAL_SCROLL';
}

export interface DashboardWidgetPlacement {
  instanceId: string;
  widgetId: string;
  title?: string;
  size: WidgetSizePreset;
  colSpan: WidgetColSpan;
  rowOrder: number;
  config: Record<string, any>;
}

export interface ResolvedLayoutResponse {
  workspaceId: string;
  perspective: LayoutPerspectiveKey;
  isCustomized: boolean;
  revision: number;
  presetVersion: number;
  widgets: DashboardWidgetPlacement[];
  defaultWidgets: DashboardWidgetPlacement[];
  availableWidgets: WidgetRegistryDescriptor[];
  removedWidgetIds: string[];
  savedFilters: Record<string, any> | null;
  updatedAt: string | null;
}

export interface DashboardFilterOptionsResponse {
  workspaceId: string;
  perspective: DashboardPerspectiveKey;
  supportedFilters: string[];
  options: {
    departments: Array<{ id: string; name: string }>;
    projects: Array<{ id: string; name: string; color?: string | null }>;
    employees: Array<{ id: string; name: string }>;
    clients: Array<{ id: string; name: string }>;
    statuses: Array<{ id: string; name: string; category: string; color?: string | null }>;
    priorities: string[];
    approvalStatuses: string[];
    dateRanges: DashboardDateRangePreset[];
  };
}

export type ActionPriorityCategory =
  | 'CRITICAL'
  | 'HIGH_PRIORITY'
  | 'DUE_TODAY'
  | 'UPCOMING'
  | 'AWAITING_ACTION'
  | 'INFORMATIONAL';

export interface SmartActionItem {
  actionKey: string;
  sourceModule: string;
  sourceResourceId: string;
  title: string;
  description: string;
  category: ActionPriorityCategory;
  priorityScore: number;
  reason: string;
  reasons: string[];
  deadline: string | null;
  status: string;
  destinationHref: string;
  availableActions: Array<'OPEN' | 'COMPLETE_TASK' | 'CHECK_IN' | 'APPROVE_LEAVE' | 'REJECT_LEAVE' | 'SNOOZE' | 'DISMISS'>;
  workspaceId: string;
  resourceScope: string;
  canDismiss: boolean;
  snoozedUntil?: string | null;
}

export interface SmartActionCenterResponse {
  workspaceId: string;
  perspective: DashboardPerspectiveKey;
  totalCount: number;
  snoozedCount: number;
  countsByCategory: Record<ActionPriorityCategory, number>;
  items: SmartActionItem[];
  generatedAt: string;
}

export interface DashboardAlertItem {
  id: string;
  severity: 'INFO' | 'WARNING' | 'ERROR';
  title: string;
  detail: string;
  href?: string;
}

export interface DashboardOverviewResponse {
  perspective: DashboardPerspectiveKey;
  definition: DashboardDefinition & {
    defaultLayout?: Array<{ widgetId: string; colSpan: WidgetColSpan; rowOrder: number }>;
    availableWidgets?: string[];
    quickActions?: string[];
    supportedFilters?: string[];
    resourceScope?: string;
  };
  context: {
    workspaceId: string;
    workspaceName: string;
    workspaceType: string;
    role: { id: string; key: string; name: string; isSystemRole: boolean } | null;
    isOwner: boolean;
    memberType: string;
    designation: string | null;
    permissionRevision: number;
    enabledModules: string[];
    isCustomRole: boolean;
  };
  workspaceMeta: {
    name: string;
    logoUrl: string | null;
    brandName?: string | null;
    brandColor?: string | null;
    timezone: string;
    workStartTime?: string;
    workEndTime?: string;
  };
  summary: Record<string, any>;
  charts: Record<string, any>;
  sections: Record<string, any> & {
    actionCenter?: SmartActionCenterResponse | null;
  };
  authorizedWidgets?: WidgetRegistryDescriptor[];
  appliedFilters?: Record<string, any>;
  alerts: DashboardAlertItem[];
  unavailableModules: Array<{ module: string; reason: string }>;
  periodApplied?: string;
  meta: {
    period: string;
    computedAt: string;
    durationMs: number;
    cacheHit: boolean;
  };
}

export const dashboardsApi = {
  async getOverview(
    workspaceId: string,
    query: DashboardOverviewQuery = {},
  ): Promise<DashboardOverviewResponse> {
    const params = new URLSearchParams();
    if (query.perspective) params.set('perspective', query.perspective);
    if (query.period) params.set('period', query.period);
    if (query.startDate) params.set('startDate', query.startDate);
    if (query.endDate) params.set('endDate', query.endDate);
    if (query.departmentId) params.set('departmentId', query.departmentId);
    if (query.projectId) params.set('projectId', query.projectId);
    if (query.employeeId) params.set('employeeId', query.employeeId);
    if (query.clientId) params.set('clientId', query.clientId);
    if (query.status) params.set('status', query.status);
    if (query.priority) params.set('priority', query.priority);
    if (query.approvalStatus) params.set('approvalStatus', query.approvalStatus);
    if (query.tag) params.set('tag', query.tag);
    if (query.search) params.set('search', query.search);
    if (query.fresh) params.set('fresh', '1');
    const qs = params.toString();
    const res = await apiClient.get<DashboardOverviewResponse>(
      `/workspaces/${workspaceId}/dashboards/overview${qs ? `?${qs}` : ''}`,
    );
    return res.data;
  },

  async getWidgetCatalog(workspaceId: string): Promise<WidgetRegistryDescriptor[]> {
    const res = await apiClient.get<WidgetRegistryDescriptor[]>(
      `/workspaces/${workspaceId}/dashboards/catalog`,
    );
    return res.data;
  },

  async getAuthorizedWidgets(
    workspaceId: string,
    perspective?: LayoutPerspectiveKey,
  ): Promise<{ workspaceId: string; perspective: LayoutPerspectiveKey; widgets: WidgetRegistryDescriptor[] }> {
    const qs = perspective ? `?perspective=${encodeURIComponent(perspective)}` : '';
    const res = await apiClient.get<{ workspaceId: string; perspective: LayoutPerspectiveKey; widgets: WidgetRegistryDescriptor[] }>(
      `/workspaces/${workspaceId}/dashboards/widgets/catalog${qs}`,
    );
    return res.data;
  },

  async getFilterOptions(
    workspaceId: string,
    perspective?: DashboardPerspectiveKey,
  ): Promise<DashboardFilterOptionsResponse> {
    const qs = perspective ? `?perspective=${encodeURIComponent(perspective)}` : '';
    const res = await apiClient.get<DashboardFilterOptionsResponse>(
      `/workspaces/${workspaceId}/dashboards/filters/options${qs}`,
    );
    return res.data;
  },

  async getLayout(
    workspaceId: string,
    perspective?: LayoutPerspectiveKey,
  ): Promise<ResolvedLayoutResponse> {
    const qs = perspective ? `?perspective=${encodeURIComponent(perspective)}` : '';
    const res = await apiClient.get<ResolvedLayoutResponse>(
      `/workspaces/${workspaceId}/dashboards/layout${qs}`,
    );
    return res.data;
  },

  async saveLayout(
    workspaceId: string,
    payload: {
      perspective: LayoutPerspectiveKey;
      widgets: DashboardWidgetPlacement[];
      savedFilters?: Record<string, any>;
      expectedRevision?: number;
    },
  ): Promise<ResolvedLayoutResponse> {
    const res = await apiClient.put<ResolvedLayoutResponse>(
      `/workspaces/${workspaceId}/dashboards/layout`,
      payload,
    );
    return res.data;
  },

  async resetLayout(
    workspaceId: string,
    perspective: LayoutPerspectiveKey,
  ): Promise<ResolvedLayoutResponse> {
    const res = await apiClient.post<ResolvedLayoutResponse>(
      `/workspaces/${workspaceId}/dashboards/layout/reset`,
      { perspective },
    );
    return res.data;
  },

  async getActionCenter(
    workspaceId: string,
    query: {
      perspective?: DashboardPerspectiveKey;
      category?: ActionPriorityCategory;
      includeSnoozed?: boolean;
      projectId?: string;
      departmentId?: string;
    } = {},
  ): Promise<SmartActionCenterResponse> {
    const params = new URLSearchParams();
    if (query.perspective) params.set('perspective', query.perspective);
    if (query.category) params.set('category', query.category);
    if (query.includeSnoozed) params.set('includeSnoozed', '1');
    if (query.projectId) params.set('projectId', query.projectId);
    if (query.departmentId) params.set('departmentId', query.departmentId);
    const qs = params.toString();
    const res = await apiClient.get<SmartActionCenterResponse>(
      `/workspaces/${workspaceId}/dashboards/action-center${qs ? `?${qs}` : ''}`,
    );
    return res.data;
  },

  async snoozeActionItem(
    workspaceId: string,
    actionKey: string,
    options: { minutes?: number; until?: string },
  ) {
    const res = await apiClient.post(
      `/workspaces/${workspaceId}/dashboards/action-center/${encodeURIComponent(actionKey)}/snooze`,
      options,
    );
    return res.data;
  },

  async dismissActionItem(workspaceId: string, actionKey: string, category?: string) {
    const res = await apiClient.post(
      `/workspaces/${workspaceId}/dashboards/action-center/${encodeURIComponent(actionKey)}/dismiss`,
      { category },
    );
    return res.data;
  },

  async restoreActionItems(workspaceId: string, actionKey?: string) {
    const res = await apiClient.post(
      `/workspaces/${workspaceId}/dashboards/action-center/restore`,
      actionKey ? { actionKey } : {},
    );
    return res.data;
  },

  async listDashboards(workspaceId: string): Promise<Dashboard[]> {
    const res = await apiClient.get<Dashboard[]>(`/workspaces/${workspaceId}/dashboards`);
    return res.data;
  },

  async getDashboard(_workspaceId: string, dashboardId: string): Promise<Dashboard> {
    const res = await apiClient.get<Dashboard>(`/dashboards/${dashboardId}`);
    return res.data;
  },

  async createDashboard(workspaceId: string, data: CreateDashboardDto): Promise<Dashboard> {
    const res = await apiClient.post<Dashboard>(`/workspaces/${workspaceId}/dashboards`, data);
    return res.data;
  },

  async updateDashboard(
    _workspaceId: string,
    dashboardId: string,
    data: UpdateDashboardDto,
  ): Promise<Dashboard> {
    const res = await apiClient.patch<Dashboard>(`/dashboards/${dashboardId}`, data);
    return res.data;
  },

  async queryDashboardData(
    _workspaceId: string,
    dashboardId: string,
  ): Promise<DashboardQueryResponse> {
    const res = await apiClient.post<DashboardQueryResponse>(`/dashboards/${dashboardId}/query`, {});
    return res.data;
  },

  async deleteDashboard(_workspaceId: string, dashboardId: string): Promise<void> {
    await apiClient.delete(`/dashboards/${dashboardId}`);
  },

  async addWidget(
    _workspaceId: string,
    dashboardId: string,
    data: CreateWidgetDto,
  ): Promise<DashboardWidget> {
    const res = await apiClient.post<DashboardWidget>(`/dashboards/${dashboardId}/widgets`, data);
    return res.data;
  },

  async updateWidget(
    _workspaceId: string,
    _dashboardId: string,
    widgetId: string,
    data: Partial<CreateWidgetDto>,
  ): Promise<DashboardWidget> {
    const res = await apiClient.patch<DashboardWidget>(`/dashboard-widgets/${widgetId}`, data);
    return res.data;
  },

  async removeWidget(_workspaceId: string, _dashboardId: string, widgetId: string): Promise<void> {
    await apiClient.delete(`/dashboard-widgets/${widgetId}`);
  },
};
